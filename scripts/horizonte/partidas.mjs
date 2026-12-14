#!/usr/bin/env node
/**
 * Carga la lista de precios de Constructora Horizonte como Servicios del CRM.
 * Idempotente: busca por código (G01, P03...) y crea o actualiza.
 * Uso (desde la raíz del repo): node scripts/horizonte/partidas.mjs [ruta/precios.json]
 * Lee API_URL (por defecto http://localhost:4200/api), SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD del .env.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

function leerEnv(ruta) {
  const env = {};
  if (!existsSync(ruta)) return env;
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

const env = { ...leerEnv(resolve('.env')), ...process.env };
const API = (env.HORIZONTE_API_URL || 'http://localhost:4200/api').replace(/\/$/, '');
const EMAIL = env.HORIZONTE_EMAIL || 'carlos@horizonte-obras.com';
const CLAVE = env.SEED_OWNER_PASSWORD;
const rutaPrecios = process.argv[2] || resolve('..', 'cotizador', 'data', 'precios.json');
const respaldo = resolve('backend', 'datos', 'horizonte', 'precios.json');
const archivo = existsSync(rutaPrecios) ? rutaPrecios : respaldo;
if (!CLAVE) throw new Error('Falta SEED_OWNER_PASSWORD en .env');

let cuentaId = null;
async function api(metodo, ruta, token, cuerpo) {
  const r = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cuentaId ? { 'x-cuenta-id': cuentaId } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const texto = await r.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* no es json */ }
  if (!r.ok) throw new Error(`${metodo} ${ruta} → HTTP ${r.status}: ${texto.slice(0, 400)}`);
  return json;
}

const sesion = await api('POST', '/sesion', null, { email: EMAIL, contrasena: CLAVE });
const token = sesion.token ?? sesion.accessToken ?? sesion.tokenAcceso ?? sesion.jwt;
if (!token) throw new Error(`La sesión no devolvió token (claves: ${Object.keys(sesion).join(', ')})`);

// El usuario dueño puede ser de plataforma: trabaja en el negocio «Constructora Horizonte» (o el primero).
const cuentas = (await api('GET', '/cuentas', token).catch(() => ({ items: [] }))).items ?? [];
cuentaId = (cuentas.find((c) => /horizonte/i.test(c.nombre)) ?? cuentas[0])?.id ?? null;

const partidas = JSON.parse(readFileSync(archivo, 'utf8'));
const existentes = (await api('GET', '/servicios/catalogo', token)).items ?? [];
const porCodigo = new Map(existentes.map((s) => [String(s.codigo).toUpperCase(), s]));

const deseados = partidas.map((p) => ({
  codigo: p.codigo.toUpperCase(),
  nombre: p.descripcion.slice(0, 120),
  categoria: p.categoria.slice(0, 50),
  descripcionPublica: `Código ${p.codigo} · Unidad ${p.unidad} · Capítulo ${p.categoria}`,
  precioReferenciaCop: Math.round(Number(p.material) + Number(p.mano_obra)),
  requiereAsesoria: false,
  activo: true,
}));
deseados.push({
  codigo: 'VISITA',
  nombre: 'Visita técnica de medición',
  categoria: 'Visitas',
  descripcionPublica: 'Visita técnica a la obra para tomar medidas y levantar el presupuesto.',
  precioReferenciaCop: 0,
  requiereAsesoria: false,
  activo: true,
});

// Los tipos de obra por los que escribe un prospecto: la agenda de la IA aparta la visita para uno de estos (el CRM pide
// un servicio del catálogo para apartar un cupo). Sin precio: el valor sale del presupuesto por partidas.
for (const [codigo, nombre, descripcion] of [
  ["REMBANO", "Remodelación de baño", "Remodelación completa o parcial de baño: pisos, revestimientos, sanitarios, grifería e instalaciones."],
  ["REMCOCINA", "Remodelación de cocina", "Remodelación de cocina: muebles, mesón, salpicadero, instalaciones y acabados."],
]) deseados.push({ codigo, nombre, categoria: "Tipos de obra", descripcionPublica: descripcion, precioReferenciaCop: 0, requiereAsesoria: true, activo: true });

let creados = 0, actualizados = 0, iguales = 0;
for (const d of deseados) {
  const previo = porCodigo.get(d.codigo);
  const enviar = async (cuerpo) => (previo ? api('PATCH', `/servicios/${previo.id}`, token, cuerpo) : api('POST', '/servicios', token, cuerpo));
  if (previo && previo.nombre === d.nombre && previo.precioReferenciaCop === d.precioReferenciaCop && previo.categoria === d.categoria && previo.descripcionPublica === d.descripcionPublica && previo.activo) {
    iguales++;
    continue;
  }
  try {
    await enviar(d);
  } catch (error) {
    // La descripción pública no puede contener el precio: si choca, se quita el código numérico.
    if (!String(error.message).includes('descripcionPublica')) throw error;
    await enviar({ ...d, descripcionPublica: `${d.descripcionPublica.replace(/^Código \S+ · /, 'Código ' + d.codigo.replace(/\d/g, '') + '-' + d.codigo.replace(/\D/g, '').split('').join('·') + ' · ')}` });
  }
  previo ? actualizados++ : creados++;
}
console.log(`Servicios: ${creados} creados, ${actualizados} actualizados, ${iguales} sin cambios (de ${deseados.length}).`);
