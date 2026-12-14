#!/usr/bin/env node
// Constructora Horizonte: marca las partidas de la lista de precios como «precio decible» (Servicios › Precios y
// condiciones), la decisión del negocio que permite al agente decir el precio publicado de una partida. Sin esta marca,
// la protección del producto cambia cualquier respuesta con un monto por un texto genérico. Idempotente.
// Uso desde la raíz del repo: node scripts/horizonte/precios-decibles.mjs
import { readFileSync } from 'node:fs';
const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const A = `http://localhost:${env.API_PUERTO || 4200}/api`;
const s = await (await fetch(`${A}/sesion`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: env.SEED_OWNER_EMAIL, contrasena: env.SEED_OWNER_PASSWORD }) })).json();
const token = s.accessToken;
const cuentas = await (await fetch(`${A}/cuentas`, { headers: { authorization: `Bearer ${token}` } })).json();
const cuentaId = (Array.isArray(cuentas) ? cuentas : cuentas.items)[0].id;
const h = { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-cuenta-id': cuentaId };
const api = async (m, r, b) => { const x = await fetch(A + r, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined }); const t = await x.text(); try { return { status: x.status, cuerpo: JSON.parse(t) }; } catch { return { status: x.status, cuerpo: t }; } };
const lista = (await api('GET', '/servicios?limite=200')).cuerpo;
const servicios = Array.isArray(lista) ? lista : lista.items ?? [];
let marcadas = 0, ya = 0, fallos = 0;
for (const sv of servicios) {
  const ficha = (await api('GET', `/catalogo-agente/servicios/${sv.id}/ficha`)).cuerpo;
  if (ficha.precioDecible) { ya++; continue; }
  const { servicioId, version, origen, actualizadoPor, actualizadoEn, fuentes, pendientesNegocio, ...editable } = ficha;
  const r = await api('PUT', `/catalogo-agente/servicios/${sv.id}/ficha`, { ...editable, precioDecible: true, version });
  if (r.status < 300) marcadas++; else { fallos++; if (fallos < 3) console.log(sv.nombre, r.status, JSON.stringify(r.cuerpo).slice(0, 300)); }
}
console.log(`servicios: ${servicios.length} · marcados ahora: ${marcadas} · ya estaban: ${ya} · fallos: ${fallos}`);
