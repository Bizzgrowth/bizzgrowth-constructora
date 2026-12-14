#!/usr/bin/env node
// Prueba de punta a punta de Constructora Horizonte, solo con el simulador de Meta (ningún número real):
//   1. Un prospecto (Gabriela López, 573909990102) escribe por WhatsApp; la IA responde, califica y aparta la visita técnica.
//   2. El maestro (Julio Quispe, 573909990104) manda la nota de voz del baño; la IA arma el borrador por partidas y pregunta
//      lo que falta; él responde y escribe «Aprobar».
//   3. Se comprueba en el CRM: presupuesto aprobado, orden emitida con el mismo total, PDF y lead en «Presupuesto enviado».
//
// Uso (desde la raíz del repo, con todo levantado):  node scripts/horizonte/prueba-punta-a-punta.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const SIM = `http://localhost:${env.SIMULADOR_PUERTO || 4310}`;
const API = `http://localhost:${env.API_PUERTO || 4200}/api`;
const PROSPECTO = process.env.PROSPECTO || '573909990102';
const MAESTRO = (env.HORIZONTE_CONTRATISTAS || '573909990104').split(',')[0].trim();
const authSim = 'Basic ' + Buffer.from(`simulador:${env.SIMULADOR_CLAVE}`).toString('base64');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let fallos = 0;
const ok = (cond, texto) => {
  console.log(`${cond ? '[ok]  ' : '[FALLA]'} ${texto}`);
  if (!cond) fallos++;
};

async function sim(metodo, ruta, cuerpo) {
  const r = await fetch(SIM + ruta, {
    method: metodo,
    headers: { authorization: authSim, 'content-type': 'application/json', origin: SIM },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}
const salientes = async (tel) => (await sim('GET', `/api/clientes/${tel}/mensajes`)).filter((m) => m.direccion === 'saliente');

/** Manda un mensaje y espera la respuesta nueva del negocio (hasta `plazo` ms). */
async function conversar(tel, cuerpo, plazo = 150_000) {
  const antes = (await salientes(tel)).length;
  const r = await sim('POST', '/simular/entrante', { telefono: tel, ...cuerpo });
  if (!r.wamid) throw new Error(`el simulador no aceptó el mensaje: ${JSON.stringify(r)}`);
  console.log(`\n> ${tel}: ${cuerpo.texto ?? `[${cuerpo.tipo}: ${cuerpo.muestra}]`}`);
  const fin = Date.now() + plazo;
  let ultimo = antes;
  let quieto = 0;
  while (Date.now() < fin) {
    await esperar(3000);
    const s = await salientes(tel);
    if (s.length > ultimo) { ultimo = s.length; quieto = 0; continue; }
    if (s.length > antes && ++quieto >= 3) break; // la ráfaga de respuestas terminó
  }
  const nuevas = (await salientes(tel)).slice(antes);
  for (const m of nuevas) console.log(`< ${m.texto ?? m.pie ?? `[${m.tipo}]`}`);
  return nuevas.map((m) => m.texto ?? m.pie ?? '').join('\n');
}

let token = '';
let cuentaId = '';
async function api(metodo, ruta, cuerpo) {
  const r = await fetch(API + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cuentaId ? { 'x-cuenta-id': cuentaId } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}

// ── 1. Prospecto (PARTE=maestro salta este paso)
const PARTE = process.env.PARTE || "todo";
if (PARTE !== "maestro") {
const r1 = await conversar(PROSPECTO, { tipo: 'texto', texto: 'Hola, buenas tardes. Quiero remodelar el baño de mi departamento en Cumbayá, mide más o menos 2 por 2.5. ¿Cuánto me costaría?' });
ok(r1.length > 0, 'la IA responde al prospecto');
const r2 = await conversar(PROSPECTO, { tipo: 'texto', texto: 'Quiero cambiar piso, azulejos, el inodoro y la ducha. Me llamo Gabriela López. ¿Pueden venir a ver el baño el martes en la mañana?' });
ok(/visita|martes|agend|hora/i.test(r2), 'la IA ofrece o agenda la visita técnica');
const r3 = await conversar(PROSPECTO, { tipo: 'texto', texto: 'El martes a las 10 de la mañana está perfecto. La dirección es Calle Francisco de Orellana 120, Cumbayá.' });
ok(/martes|10|confirm|agend|apart/i.test(r3), 'la IA aparta la visita del martes a las 10');

}
if (PARTE === "prospecto") process.exit(fallos ? 1 : 0);
// ── 2. Maestro: nota de voz → borrador → respuesta → aprobar
const v1 = await conversar(MAESTRO, { tipo: 'audio', muestra: 'nota-voz-bano' }, 200_000);
ok(/\$|total|partida/i.test(v1), 'el borrador por partidas llega al maestro');
const v2 = await conversar(MAESTRO, { tipo: 'texto', texto: 'El WC y la regadera los pone Horizonte, gama media. El plafón es de 5 metros cuadrados.' }, 150_000);
ok(v2.length > 0, 'la IA aplica la respuesta del maestro');
const v3 = await conversar(MAESTRO, { tipo: 'texto', texto: 'Aprobar' }, 150_000);
ok(/P-\d{4}/.test(v3), 'el presupuesto queda aprobado con folio');

// ── 3. Comprobación en el CRM
const sesion = await api('POST', '/sesion', { email: env.SEED_OWNER_EMAIL, contrasena: env.SEED_OWNER_PASSWORD });
token = sesion.token ?? sesion.accessToken ?? sesion.tokenAcceso ?? '';
const cuentas = await api('GET', '/cuentas');
cuentaId = (Array.isArray(cuentas) ? cuentas : cuentas.items ?? [])[0]?.id ?? '';
const lista = await api('GET', '/presupuestos-obra');
const p = (Array.isArray(lista) ? lista : lista.items ?? []).find((x) => x.estado === 'aprobado');
ok(!!p, `presupuesto aprobado en el CRM${p ? ` (${p.folio}, ${p.clienteNombre}, total $${p.total})` : ''}`);
if (p) {
  const orden = await api('GET', `/ordenes/${p.ordenId}`);
  ok(orden && orden.estado === 'emitida', `orden ${orden?.numero ?? '?'} emitida en Órdenes`);
  ok(orden && Math.round(orden.totalCop) === Math.round(p.subtotal), `total de la orden = subtotal del presupuesto ($${p.subtotal})`);
  const pdf = await fetch(`${API}/presupuestos-obra/${p.id}/pdf`, { headers: { authorization: `Bearer ${token}`, 'x-cuenta-id': cuentaId } });
  const bytes = Buffer.from(await pdf.arrayBuffer());
  ok(pdf.ok && bytes.subarray(0, 4).toString() === '%PDF', `PDF generado (${bytes.length} bytes)`);
  if (pdf.ok) writeFileSync(`prueba-${p.folio}.pdf`, bytes);
}
console.log(fallos ? `\n${fallos} comprobación(es) fallaron` : '\nTodo en orden');
process.exit(fallos ? 1 : 0);
