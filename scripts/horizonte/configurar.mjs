#!/usr/bin/env node
// Configura Bizzgrowth CRM para Constructora Horizonte S.A.C. (remodelación de baños y cocinas en Quito).
//
// Usa SOLO la API HTTP pública (login + Bearer), igual que scripts/datos-demo.mjs. No toca código ni la base.
// Idempotente: busca por nombre antes de crear y no duplica. No envía mensajes reales (los disparadores solo crean
// tareas internas; los interruptores CRM_* del .env no se cambian).
//
// Uso (desde la raíz del CRM):
//   node scripts/horizonte/configurar.mjs [URL]        # por defecto http://localhost:4200
//
// Variables: CRM_URL, CRM_EMAIL (por defecto SEED_OWNER_EMAIL), CRM_CONTRASENA (por defecto SEED_OWNER_PASSWORD).
//
// Nota sobre teléfonos: el CRM valida celulares colombianos (contratos/src/validar.ts, TelefonoColombia). Mientras no
// se adapte a Ecuador, cada ficha se guarda con un número ficticio del rango no asignado +57 390 000 xxxx y el celular
// ecuatoriano (también ficticio, +593 99 …) va escrito en las notas.

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

function leerEnv() {
  try {
    const salida = {};
    for (const linea of readFileSync('.env', 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(linea);
      if (m) salida[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return salida;
  } catch {
    return {};
  }
}

const env = leerEnv();
const URL_BASE = (process.argv[2] ?? process.env.CRM_URL ?? 'http://localhost:4200').replace(/\/+$/, '');
const EMAIL = process.env.CRM_EMAIL ?? env.SEED_OWNER_EMAIL ?? 'carlos@horizonte-obras.com';
const CONTRASENA = process.env.CRM_CONTRASENA ?? env.SEED_OWNER_PASSWORD;
if (!CONTRASENA) {
  console.error('Falta la contraseña: define CRM_CONTRASENA o SEED_OWNER_PASSWORD en el .env.');
  process.exit(2);
}

let token = '';
let cuentaId = '';
let fallos = 0;
const resumen = {};

async function api(metodo, ruta, cuerpo) {
  const respuesta = await fetch(`${URL_BASE}/api${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cuentaId ? { 'x-cuenta-id': cuentaId } : {}) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await respuesta.text();
  let datos = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    datos = texto;
  }
  if (!respuesta.ok) {
    const error = new Error(`${metodo} ${ruta} -> ${respuesta.status} ${typeof datos === 'string' ? datos : JSON.stringify(datos)}`.slice(0, 600));
    error.estado = respuesta.status;
    throw error;
  }
  return datos;
}

async function intentar(que, fn) {
  try {
    return await fn();
  } catch (e) {
    fallos += 1;
    console.warn(`  ! ${que}: ${e.message}`);
    return null;
  }
}

const lista = (r) => (Array.isArray(r) ? r : (r?.items ?? r?.datos ?? r?.pipelines ?? []));
const sinTildes = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const mismo = (a, b) => sinTildes(a) === sinTildes(b);

// ---------- fechas (Quito, UTC-5 todo el año) ----------
const pad = (n) => String(n).padStart(2, '0');
function diaSemanaIso(semana, diaSemana, hora, minuto = 0) {
  // semana 0 = la semana en curso (lunes a domingo), 1 = la siguiente…; diaSemana 1 = lunes … 6 = sábado.
  const ahora = new Date(Date.now() - 5 * 3600_000);
  const hoy = ahora.getUTCDay() || 7;
  const d = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - (hoy - 1) + semana * 7 + (diaSemana - 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(hora)}:${pad(minuto)}:00-05:00`;
}
const fechaCorta = (dias) => {
  const d = new Date(Date.now() - 5 * 3600_000 + dias * 86400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const mas = (iso, minutos) => new Date(new Date(iso).getTime() + minutos * 60_000).toISOString();
// Si hoy es domingo, «esta semana» (la de las visitas) es la que empieza mañana.
const SEMANA_VISITAS = (new Date(Date.now() - 5 * 3600_000).getUTCDay() || 7) === 7 ? 1 : 0;

// ---------- datos del negocio ----------
const NEGOCIO = {
  nombre: 'Constructora Horizonte',
  razonSocial: 'Constructora Horizonte S.A.C.',
  ciudad: 'Quito',
  departamento: 'Pichincha',
  direccion: 'Av. Los Constructores 450, Of. 302, Quito',
  telefono: '+593 2 600 1234',
  emailContacto: 'presupuestos@horizonte-obras.com',
};

const USUARIOS = [
  [env.SEED_OWNER_EMAIL ?? 'carlos@horizonte-obras.com', 'Carlos Mendoza'],
  [env.SEED_ADMIN_EMAIL ?? 'admin@horizonte-obras.com', 'Andrea Salas'],
  [env.SEED_ASESORA_EMAIL ?? 'ventas@horizonte-obras.com', 'Lucía Paredes'],
  [env.SEED_PROFESIONAL_EMAIL ?? 'obra@horizonte-obras.com', 'Julio Quispe'],
];

const PIPELINE = {
  nombre: 'Remodelación',
  descripcion: 'Del primer mensaje del prospecto a la obra ganada: visita técnica, presupuesto y cierre.',
  equipo: 'contact_center',
  tipoPersona: 'lead',
  etapas: [
    { nombre: 'Nuevo contacto', color: '#3B82C4' },
    { nombre: 'Visita agendada', color: '#2C4B86' },
    { nombre: 'Presupuesto enviado', color: '#B7791F' },
    { nombre: 'Negociación', color: '#8A5A1F' },
    { nombre: 'Ganado', color: '#2F855A', resultado: 'ganado' },
    { nombre: 'Perdido', color: '#6B7F99', resultado: 'perdido' },
  ],
};

// ---------- IA ----------
const IA_COMPORTAMIENTO = {
  // «formal» trata de usted y quita el emoji 🌸 que el agente añade con el tono cálido.
  tono: 'formal',
  nombreAsistente: 'Sofía',
  identidad:
    'Eres la asistente virtual de Constructora Horizonte, una empresa quiteña que remodela baños y cocinas. Hablas en español de Quito, cercano y profesional: tratas de «usted» con calidez, frases cortas, sin tecnicismos innecesarios. Respondes al instante a quien escribe por una remodelación.',
  asesorar:
    'Califica al prospecto con preguntas naturales, una o dos por mensaje: 1) qué ambiente quiere remodelar (baño, cocina u otro), 2) medidas aproximadas en m² o largo por ancho, 3) en qué sector de Quito está la obra, 4) para cuándo la necesita, 5) si tiene fotos del espacio actual (invítalo a enviarlas). Con esos datos puedes dar rangos orientativos de referencia por m² del conocimiento del negocio, aclarando siempre que son referenciales y que «el presupuesto exacto sale de la visita técnica».',
  agendar:
    'Tu objetivo principal es agendar la VISITA TÉCNICA DE MEDICIÓN GRATUITA (servicio «Visita técnica de medición», 60 minutos, la hace el maestro de obra Julio Quispe). Atendemos el norte de Quito, el centro-norte y los valles de Cumbayá y Tumbaco; si la obra está fuera de esas zonas, dilo con amabilidad y pasa el caso a una persona. Horario de visitas: lunes a viernes de 8:00 a 17:00 y sábados de 8:00 a 12:00. Pide nombre, dirección o referencia del sector y confirma día y hora.',
  nuncaHacer:
    'Nunca prometas un precio final ni un plazo cerrado antes de la visita técnica. Nunca inventes descuentos, materiales ni marcas que no estén en el conocimiento. No des datos de otros clientes. No hables de política ni de temas ajenos a la remodelación.',
  precioServicio:
    'Cuando pregunten cuánto cuesta, consulta las partidas de la lista de precios (los servicios) y cita el precio exacto publicado de las que apliquen, con el símbolo $ y su unidad (por ejemplo: «el porcelanato 60x60 gama media cuesta $24 el m² y su colocación $14 el m²»). No inventes totales ni rangos que no estén en la lista. Explica que el valor final depende de medidas, estado de la obra y materiales: «el presupuesto exacto sale de la visita técnica, que es gratuita». Ofrece agendarla con horarios concretos.',
  insistePrecio:
    'Si insiste en un precio exacto, explica con amabilidad que sin medir no podemos dar un valor final responsable y ofrece la visita técnica gratuita o que el dueño, Carlos Mendoza, lo llame.',
  motivosTraspaso: [
    'Pide hablar con el dueño (Carlos Mendoza) o con una persona',
    'Tiene un reclamo o una queja sobre una obra',
    'La obra está fuera de las zonas que atendemos',
    'Es una obra grande (casa completa, más de dos ambientes) o comercial',
  ],
  alPasarAPersona: 'Le comento su caso a nuestro equipo y en breve una persona de Constructora Horizonte le escribe por aquí. ¡Gracias por su paciencia!',
};

const IA_NEGOCIO = {
  nombre: 'Constructora Horizonte',
  direccion: 'Av. Los Constructores 450, Oficina 302, Quito',
  comoLlegar: null,
  telefono: '+593 2 600 1234',
};

const CONOCIMIENTO = [
  ['garantia', 'pregunta_frecuente', 'Garantía', 'Damos 12 meses de garantía sobre la mano de obra desde la entrega de la obra. Los materiales tienen la garantía de su fabricante.', ['garantia', 'garantía', 'falla']],
  ['forma-pago', 'pregunta_frecuente', 'Forma de pago', 'Forma de pago 50/30/20: 50 % al firmar el presupuesto (anticipo para materiales y arranque), 30 % al avance de obra (instalaciones y revestimientos) y 20 % a la entrega. Transferencia o depósito; valores en dólares (USD) más IVA 15 %.', ['pago', 'anticipo', 'cuotas', 'transferencia']],
  ['plazos', 'pregunta_frecuente', 'Plazos típicos', 'Plazos típicos en días hábiles desde el inicio: baño completo de 8 a 12 días; cocina de 12 a 20 días. El plazo exacto queda en el presupuesto tras la visita técnica.', ['plazo', 'cuánto demora', 'días', 'tiempo']],
  ['materiales', 'pregunta_frecuente', 'Materiales', 'El cliente puede aportar sus propios materiales (cerámica, sanitarios, griferías, mesones); en ese caso cotizamos solo la mano de obra e insumos. También podemos suministrarlos nosotros con proveedores de Quito.', ['materiales', 'cerámica', 'porcelanato', 'griferia']],
  ['precios-referencia', 'criterio_negocio', 'Precios de referencia por m²', 'Rangos ORIENTATIVOS, solo para dar una idea (todos los valores de esta empresa son en dólares americanos y sin IVA): remodelación integral de baño entre 180 y 320 por metro cuadrado de piso (incluye demolición, impermeabilización, revestimientos e instalación de piezas); cocina entre 250 y 420 por metro lineal de mueble (muebles, mesón e instalaciones). Un baño típico de 4 a 5 metros cuadrados suele quedar entre 1800 y 3500 en total; una cocina entre 4500 y 9500. El presupuesto exacto sale de la visita técnica gratuita.', ['precio', 'cuánto cuesta', 'costo', 'm2', 'metro']],
  ['visita-tecnica', 'reglas_servicios', 'Visita técnica de medición', 'La visita técnica de medición es GRATUITA y dura unos 60 minutos: el maestro de obra mide, revisa instalaciones y toma fotos. Con eso enviamos el presupuesto detallado en 48 horas hábiles. Horario: lunes a viernes 8:00–17:00 y sábados 8:00–12:00.', ['visita', 'medición', 'medir', 'cotización']],
  ['zonas', 'reglas_servicios', 'Zonas de atención', 'Atendemos el norte de Quito (Carcelén, El Condado, Ponceano, Quito Tenis, El Inca, Monteserrín), el centro-norte (La Carolina, Iñaquito, La Mariscal, Bellavista, González Suárez, Batán) y los valles de Cumbayá y Tumbaco. Otros sectores se consultan con el equipo.', ['zona', 'sector', 'cumbayá', 'tumbaco', 'norte']],
  ['contacto', 'datos_negocio', 'Datos de contacto', 'Constructora Horizonte S.A.C. Oficina: Av. Los Constructores 450, Of. 302, Quito. Teléfono +593 2 600 1234. Correo presupuestos@horizonte-obras.com. Gerente y dueño: Carlos Mendoza.', ['dirección', 'teléfono', 'correo', 'oficina']],
];

// ---------- datos vividos (ficticios) ----------
// [nombre, tel. Ecuador ficticio, canal, nota, etapa (0..5), servicio de interés]
const LEADS = [
  ['Gabriela Andrade', '+593 99 410 2201', 'whatsapp', 'Baño principal en Cumbayá, aprox. 5 m². Quiere ducha a ras de piso. Envió 3 fotos.', 1, 'baño'],
  ['Familia Torres Vélez', '+593 99 410 2202', 'facebook', 'Cocina en La Carolina, 3,2 m lineales de mueble + mesón de cuarzo. Plazo: antes de Carnaval.', 2, 'cocina'],
  ['Diego Salazar', '+593 99 410 2203', 'whatsapp', 'Baño social en El Condado, 3 m². Pregunta si puede poner su propia cerámica.', 0, 'baño'],
  ['María José Cevallos', '+593 99 410 2204', 'instagram', 'Cocina abierta en Tumbaco. Tiene planos del arquitecto.', 1, 'cocina'],
  ['Andrés Mora', '+593 99 410 2205', 'whatsapp', 'Dos baños en departamento de Quito Tenis, 4 y 3 m².', 2, 'baño'],
  ['Paola Jaramillo', '+593 99 410 2206', 'referido', 'Referida por un cliente de Bellavista. Cocina + lavandería.', 3, 'cocina'],
  ['Santiago Herrera', '+593 99 410 2207', 'whatsapp', 'Baño en Iñaquito, 4,5 m², cambio de tina por ducha.', 3, 'baño'],
  ['Verónica Paz', '+593 99 410 2208', 'facebook', 'Cocina en Ponceano. Compara con otra empresa; precio es clave.', 5, 'cocina'],
  ['Fernando Castillo', '+593 99 410 2209', 'whatsapp', 'Baño de visitas en Monteserrín, 2,5 m². Sin fecha definida.', 0, 'baño'],
  ['Daniela Ruiz', '+593 99 410 2210', 'instagram', 'Cocina en González Suárez, 4 m lineales en L.', 2, 'cocina'],
  ['Familia Rivera', '+593 99 410 2211', 'referido', 'Obra en curso: Casa Los Pinos, 2 pisos (baño principal, baño social y cocina). Contacto: Rosa Rivera. Avance 40 %.', 4, 'cocina'],
  ['Javier Espinosa', '+593 99 410 2212', 'whatsapp', 'Baño en Carcelén, 3,5 m². Ya aprobó el presupuesto, inicia en enero.', 4, 'baño'],
  ['Carolina Benítez', '+593 99 410 2213', 'whatsapp', 'Pregunta por remodelar cocina en Batán. Pide rango de precio.', 0, 'cocina'],
  ['Ricardo Ponce', '+593 99 410 2214', 'facebook', 'Baño en La Mariscal (oficina). Decidió postergar a mediados de 2027.', 5, 'baño'],
];

// Clientes (fichas con documento) para la agenda y las órdenes: [nombres, ap1, ap2, cédula ficticia, tel Ecuador, correo, nota]
const CLIENTES = [
  ['Gabriela', 'Andrade', 'Ortiz', '1700000101', '+593 99 410 2201', 'gabriela.andrade@ejemplo.test', 'Baño principal en Cumbayá, 5 m². Visita técnica agendada.'],
  ['María José', 'Cevallos', 'Ruiz', '1700000102', '+593 99 410 2204', 'mariajose.cevallos@ejemplo.test', 'Cocina abierta en Tumbaco. Visita técnica agendada.'],
  ['Rosa', 'Rivera', 'Mena', '1700000103', '+593 99 410 2211', 'rosa.rivera@ejemplo.test', 'Familia Rivera – Casa Los Pinos, 2 pisos. Obra en curso (ganada). Anticipo 50 % recibido.'],
  ['Javier', 'Espinosa', 'Lara', '1700000104', '+593 99 410 2212', 'javier.espinosa@ejemplo.test', 'Baño en Carcelén, presupuesto aprobado, inicio en enero.'],
  ['Andrés', 'Mora', 'Vega', '1700000105', '+593 99 410 2205', 'andres.mora@ejemplo.test', 'Dos baños en Quito Tenis. Presupuesto enviado.'],
  ['Daniela', 'Ruiz', 'Paredes', '1700000106', '+593 99 410 2210', 'daniela.ruiz@ejemplo.test', 'Cocina en L, González Suárez. Presupuesto enviado.'],
  ['Familia Torres', 'Vélez', null, '1700000107', '+593 99 410 2202', 'torres.velez@ejemplo.test', 'Cocina en La Carolina. Presupuesto enviado.'],
  ['Paola', 'Jaramillo', 'Soto', '1700000108', '+593 99 410 2206', 'paola.jaramillo@ejemplo.test', 'Cocina + lavandería, Bellavista. En negociación.'],
];

// Visitas técnicas: [semana relativa (0 = la próxima a partir de mañana), día (1 lun…6 sáb), hora, índice cliente, motivo]
const VISITAS = [
  [0, 1, 9, 0, 'Visita técnica de medición – baño principal, Cumbayá'],
  [0, 2, 11, 1, 'Visita técnica de medición – cocina, Tumbaco'],
  [0, 3, 15, 2, 'Visita de control de obra – Casa Los Pinos'],
  [0, 6, 9, 7, 'Visita técnica: re-medición cocina y lavandería, Bellavista'],
  [1, 1, 10, 4, 'Visita técnica de medición – segundo baño, Quito Tenis'],
  [1, 3, 8, 3, 'Replanteo antes de inicio de obra – baño, Carcelén'],
];

// Órdenes / cotizaciones previas: [índice cliente, [[palabra clave de partida, cantidad]], nota]
const ORDENES = [
  [2, [['cocina', 1], ['baño', 2]], 'Presupuesto aprobado Casa Los Pinos (2 pisos): cocina + 2 baños. Obra en curso.'],
  [3, [['baño', 1]], 'Presupuesto aprobado baño Carcelén 3,5 m².'],
  [4, [['baño', 2]], 'Presupuesto enviado: dos baños Quito Tenis.'],
  [5, [['cocina', 1]], 'Presupuesto enviado: cocina en L, González Suárez.'],
  [6, [['cocina', 1]], 'Presupuesto enviado: cocina La Carolina con mesón de cuarzo.'],
  [7, [['cocina', 1], ['lavander', 1]], 'Presupuesto en negociación: cocina + lavandería.'],
];

// Teléfono que acepta el CRM (rango colombiano no asignado 390, como la semilla) a partir del ecuatoriano ficticio.
const telCrm = (telEc) => `390000${telEc.replace(/\D/g, '').slice(-4)}`;

// ============================================================================
console.log(`Conectando con ${URL_BASE} como ${EMAIL}…`);
const sesion = await api('POST', '/sesion', { email: EMAIL, contrasena: CONTRASENA });
token = sesion?.accessToken;
if (!token) {
  console.error(`El login no devolvió accessToken: ${JSON.stringify(sesion).slice(0, 200)}`);
  process.exit(1);
}
cuentaId = sesion.usuario?.cuentaId ?? process.env.CRM_CUENTA_ID ?? '';
if (!cuentaId) {
  const cuentas = lista(await api('GET', '/cuentas')).filter((c) => c.estado === 'activa');
  cuentaId = cuentas[0]?.id ?? '';
}
console.log(`Negocio ${cuentaId}`);

// 1. Negocio -----------------------------------------------------------------
console.log('1. Negocio…');
await intentar('datos del negocio', async () => {
  const { razonSocial: _r, ...datos } = NEGOCIO;
  const r = await api('PATCH', `/cuentas/${cuentaId}`, { ...datos, notas: `${NEGOCIO.razonSocial}. Remodelación de baños y cocinas en Quito. Moneda USD, IVA 15 %.` });
  resumen.negocio = `${r?.nombre ?? NEGOCIO.nombre} (${cuentaId})`;
});

// Usuarios
const usuarios = lista(await intentar('usuarios', () => api('GET', '/usuarios')) ?? []);
const idUsuario = {};
for (const [email, nombreCompleto] of USUARIOS) {
  const u = usuarios.find((x) => mismo(x.email, email));
  if (!u) continue;
  idUsuario[email] = u.id;
  if (u.nombreCompleto === nombreCompleto || u.nombre === nombreCompleto) continue;
  await intentar(`nombre de ${email}`, () => api('PATCH', `/usuarios/${u.id}`, { nombreCompleto }));
}
resumen.usuarios = USUARIOS.map(([e, n]) => `${n} <${e}>${idUsuario[e] ? '' : ' (no encontrado)'}`);
// El saludo de Inicio sale del perfil de quien entra: el dueño se llama Carlos Mendoza también ahí.
await intentar('perfil del dueño', async () => {
  const perfil = await api('GET', '/perfil');
  // El nombre corto manda en el saludo: la semilla deja «Dirección» (rol), así que se pone el de pila.
  if ((perfil?.nombreCompleto ?? perfil?.nombre) !== 'Carlos Mendoza' || perfil?.nombreCorto !== 'Carlos') {
    await api('PATCH', '/perfil', { nombreCompleto: 'Carlos Mendoza', nombreCorto: 'Carlos' });
  }
});
// Datos de ejemplo de la semilla («(ejemplo)» en el nombre): se borran (o se archivan si no se pueden borrar).
for (const [tipo, ruta] of [['lead', '/leads'], ['cliente', '/clientes']]) {
  const items = lista(await intentar(`${tipo}s de ejemplo`, () => api('GET', `${ruta}?limite=50`)) ?? []);
  for (const x of items.filter((y) => /\(ejemplo\)|\bejemplo\b/i.test(`${y.nombre ?? ''} ${y.nombres ?? ''} ${y.primerApellido ?? ''} ${y.nombreCompleto ?? ''}`))) {
    const ok = await api('DELETE', `${ruta}/${x.id}`).then(() => true).catch(() => false);
    if (!ok) await intentar(`archivar ${tipo} de ejemplo`, () => api('PATCH', `${ruta}/${x.id}`, tipo === 'lead' ? { estado: 'perdido' } : { estado: 'inactivo' }));
    console.log(`  ${tipo} de ejemplo ${ok ? 'borrado' : 'archivado'}`);
  }
}
const idDueno = idUsuario[USUARIOS[0][0]] ?? sesion.usuario?.id;
const idAsesora = idUsuario[USUARIOS[2][0]];

// Servicios de ejemplo de la semilla
const servicios = lista(await intentar('servicios', () => api('GET', '/servicios')) ?? []);
for (const s of servicios.filter((x) => /servicio de ejemplo/i.test(x.nombre ?? '') || /^SRV\d$/.test(x.codigo ?? ''))) {
  if (s.activo === false) continue;
  const borrado = await api('DELETE', `/servicios/${s.id}`).then(() => true).catch(() => false);
  if (!borrado) await intentar(`desactivar ${s.nombre}`, () => api('PATCH', `/servicios/${s.id}`, { activo: false }));
  console.log(`  servicio de ejemplo «${s.nombre}» ${borrado ? 'borrado' : 'desactivado'}`);
}

// 2. Pipeline ----------------------------------------------------------------
console.log('2. Pipeline «Remodelación»…');
let pipelines = lista(await intentar('pipelines', () => api('GET', '/pipeline-asesoras/pipelines')) ?? []);
let pipeline = pipelines.find((p) => mismo(p.nombre, PIPELINE.nombre) && p.tipoPersona === 'lead');
if (!pipeline) pipeline = await intentar('crear pipeline', () => api('POST', '/pipeline-asesoras/pipelines', PIPELINE));
if (pipeline) {
  // Etapas faltantes (si alguien borró una) y orden: este pipeline primero.
  for (const e of PIPELINE.etapas) {
    if (!(pipeline.etapas ?? []).some((x) => mismo(x.nombre, e.nombre))) {
      await intentar(`etapa ${e.nombre}`, () => api('POST', `/pipeline-asesoras/pipelines/${pipeline.id}/etapas`, e));
    }
  }
  await intentar('orden del pipeline', () => api('PATCH', `/pipeline-asesoras/pipelines/${pipeline.id}`, { orden: 0, activo: true }));
  let n = 1;
  for (const p of pipelines.filter((x) => x.id !== pipeline.id && x.tipoPersona === 'lead')) {
    await intentar(`orden de ${p.nombre}`, () => api('PATCH', `/pipeline-asesoras/pipelines/${p.id}`, { orden: n++ }));
  }
  pipelines = lista(await api('GET', '/pipeline-asesoras/pipelines'));
  pipeline = pipelines.find((p) => p.id === pipeline.id) ?? pipeline;
}
const etapa = (nombre) => (pipeline?.etapas ?? []).find((e) => mismo(e.nombre, nombre));
if (pipeline && etapa('Nuevo contacto')) {
  await intentar('entrada de leads nuevos', () =>
    api('PUT', '/pipeline-asesoras/automatizaciones/entrada-leads', { pipelineId: pipeline.id, etapaId: etapa('Nuevo contacto').id }),
  );
}
resumen.pipeline = pipeline ? `${pipeline.nombre} (${pipeline.id}): ${(pipeline.etapas ?? []).map((e) => e.nombre).join(' › ')}` : 'NO CREADO';

// 3. Seguimiento de presupuestos (disparadores «Lleva un tiempo en una etapa») -----------------
console.log('3. Seguimiento de presupuestos…');
const etapaPresupuesto = etapa('Presupuesto enviado');
if (etapaPresupuesto) {
  const reglas = [
    {
      nombre: 'Presupuesto enviado: avisar al dueño',
      condicion: 'en_etapa',
      etapaCondicionId: etapaPresupuesto.id,
      horas: 1,
      acciones: [{ tipo: 'tarea', titulo: 'Presupuesto enviado: revisar montos y margen (aviso al dueño)', dias: 0, responsable: 'persona', usuarioId: idDueno }],
    },
    {
      nombre: 'Presupuesto enviado: seguimiento a los 2 días',
      condicion: 'en_etapa',
      etapaCondicionId: etapaPresupuesto.id,
      horas: 48,
      acciones: [{ tipo: 'tarea', titulo: 'Escribir al cliente: «¿Pudo revisar el presupuesto? ¿Le resolvemos alguna duda?»', dias: 0, responsable: 'asesora' }],
    },
    {
      nombre: 'Presupuesto enviado: segundo seguimiento a los 5 días',
      condicion: 'en_etapa',
      etapaCondicionId: etapaPresupuesto.id,
      horas: 120,
      acciones: [
        { tipo: 'tarea', titulo: 'Llamar al cliente: 5 días sin respuesta al presupuesto (ofrecer ajustar alcance o materiales)', dias: 0, responsable: 'asesora' },
        { tipo: 'tarea', titulo: 'Aviso al dueño: presupuesto sin respuesta hace 5 días', dias: 0, responsable: 'persona', usuarioId: idDueno },
      ],
    },
  ];
  const existentes = lista(await intentar('disparadores', () => api('GET', '/pipeline-asesoras/disparadores')) ?? []);
  resumen.disparadores = [];
  for (const r of reglas) {
    let d = existentes.find((x) => mismo(x.nombre, r.nombre));
    if (!d) {
      // El dueño (rol owner) puede no contar como «persona activa del negocio» para tareas: entonces la tarea va al
      // equipo (la ve todo el equipo en «Para hoy»), con «dueño» en el título.
      d = await api('POST', '/pipeline-asesoras/disparadores', r).catch(async (e) => {
        if (e.estado !== 422 || !/usuarioId/.test(e.message)) throw e;
        const sinPersona = { ...r, acciones: r.acciones.map((a) => (a.responsable === 'persona' ? { ...a, responsable: 'equipo', usuarioId: undefined } : a)) };
        return api('POST', '/pipeline-asesoras/disparadores', sinPersona);
      }).catch((e) => {
        fallos += 1;
        console.warn(`  ! disparador ${r.nombre}: ${e.message}`);
        return null;
      });
    }
    if (d) resumen.disparadores.push(`${d.nombre} (${d.id})`);
  }
}

// 4. Agenda de visitas técnicas ---------------------------------------------------------------
console.log('4. Agenda…');
let profesionales = lista(await intentar('profesionales', () => api('GET', '/agenda/profesionales')) ?? []);
const idObra = idUsuario[USUARIOS[3][0]];
let julio =
  profesionales.find((p) => mismo(p.nombre ?? p.nombreVisible, 'Julio Quispe')) ??
  profesionales.find((p) => idObra && p.usuarioId === idObra) ??
  profesionales.find((p) => /ejemplo/i.test(p.nombre ?? p.nombreVisible ?? ''));
if (julio) {
  await intentar('renombrar profesional', () => api('PATCH', `/agenda/profesionales/${julio.id}`, { nombre: 'Julio Quispe', color: '#B7791F', activo: true, ...(idObra ? { usuarioId: idObra } : {}) }));
} else {
  julio = await intentar('crear profesional', () => api('POST', '/agenda/profesionales', { nombre: 'Julio Quispe', color: '#B7791F', ...(idObra ? { usuarioId: idObra } : {}) }));
}
// Otros profesionales de ejemplo: inactivos.
for (const p of profesionales.filter((x) => julio && x.id !== julio.id && /ejemplo/i.test(x.nombre ?? x.nombreVisible ?? '') && x.activo !== false)) {
  await intentar(`desactivar ${p.nombre}`, () => api('PATCH', `/agenda/profesionales/${p.id}`, { activo: false }));
}
if (julio) {
  const dias = [
    ...[1, 2, 3, 4, 5].map((diaSemana) => ({ diaSemana, horaInicio: '08:00', horaFin: '17:00' })),
    { diaSemana: 6, horaInicio: '08:00', horaFin: '12:00' },
  ];
  await intentar('jornada de Julio Quispe', () => api('PUT', `/profesionales/${julio.id}/jornada`, { dias }));
}
const serviciosAhora = lista(await intentar('servicios', () => api('GET', '/servicios')) ?? []).filter((s) => s.activo !== false);
const visita = serviciosAhora.find((s) => /visita t[eé]cnica/i.test(s.nombre ?? ''));
if (visita) {
  await intentar('regla de la visita técnica', () =>
    api('PUT', `/agenda-ia/servicios/${visita.id}/regla`, { dias: [1, 2, 3, 4, 5, 6], desde: '08:00', hasta: '17:00', duracionMin: 60, segunProfesionales: false }),
  );
} else {
  console.warn('  (aún no existe el servicio «Visita técnica de medición»: lo carga scripts/horizonte/partidas.mjs; vuelve a correr este script después)');
}
resumen.agenda = `${julio ? `Julio Quispe (${julio.id})` : 'sin profesional'}; L–V 08:00–17:00, sáb 08:00–12:00; visita ${visita ? `${visita.nombre} (${visita.id}) 60 min` : 'PENDIENTE'}`;

// 5. IA ---------------------------------------------------------------------------------------
console.log('5. IA…');
async function guardarSeccion(clave, cambios) {
  const actual = await api('GET', `/ia/secciones/${clave}`);
  const base = actual?.valor ?? actual?.efectivo ?? {};
  const valor = { ...base, ...cambios };
  return api('PATCH', `/ia/secciones/${clave}`, { valor, revision: actual?.revision ?? 0 });
}
await intentar('IA comportamiento', () => guardarSeccion('comportamiento', IA_COMPORTAMIENTO));
await intentar('IA datos del negocio', () => guardarSeccion('negocio', IA_NEGOCIO));
await intentar('IA aviso de datos', () => guardarSeccion('datosPersonales', { avisoDatos: 'Al escribir por este chat acepta la política de datos de Constructora Horizonte:', enlacePolitica: 'https://horizonte-obras.com/privacidad', contactoPrivacidad: 'presupuestos@horizonte-obras.com' }));
const temas = lista(await intentar('conocimiento', () => api('GET', '/ia/conocimiento')) ?? []);
let nuevosTemas = 0;
for (const [clave, categoria, tema, valor, palabrasClave] of CONOCIMIENTO) {
  const existe = temas.find((t) => t.clave === clave || mismo(t.tema, tema));
  if (existe) {
    if (existe.valor !== valor) {
      await intentar(`tema ${tema}`, () => api('PATCH', `/ia/conocimiento/${existe.id}`, { categoria, tema, valor, palabrasClave, visibleAgente: true, estado: 'vigente', version: existe.version }));
    }
    continue;
  }
  const t = await intentar(`tema ${tema}`, () => api('POST', '/ia/conocimiento', { clave, categoria, tema, valor, palabrasClave, visibleAgente: true, estado: 'vigente', fuente: 'Constructora Horizonte' }));
  if (t) nuevosTemas += 1;
}
console.log(`  conocimiento: ${nuevosTemas} temas nuevos, ${CONOCIMIENTO.length} en total`);
// Horario de atención de las personas (lo que la IA dice como horario) y seguimiento sin emoji.
const SIN_EMOJI = (t) => (typeof t === 'string' ? t.replace(/\s*[\p{Extended_Pictographic}\u{FE0F}\u{200D}]+/gu, '').replace(/\s+([.,;:!?])/g, '$1').trim() : t);
const limpiarEmojis = (v) => (Array.isArray(v) ? v.map(limpiarEmojis) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, limpiarEmojis(x)])) : SIN_EMOJI(v));
await intentar('IA horarios', async () => {
  const actual = await api('GET', '/ia/secciones/horarios');
  const ef = actual?.efectivo ?? {};
  const dias = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, activo: dia >= 1 && dia <= 6, desde: '08:00', hasta: dia === 6 ? '12:00' : '17:00' }));
  const valor = {
    ...(actual?.valor ?? {}),
    rafagaEsperaS: ef.rafagaEsperaS ?? 8,
    atencionAgente: ef.atencionAgente ?? { modo: '24x7' },
    atencionPersonas: { ...(ef.atencionPersonas ?? {}), dias, atiendeFestivos: false },
    seguimiento: { ...(ef.seguimiento ?? {}), texto: '¿Pudo revisar la información? Si desea, le agendamos la visita técnica gratuita de medición.' },
  };
  return api('PATCH', '/ia/secciones/horarios', { valor, revision: actual?.revision ?? 0 });
});
await intentar('IA mensajes fijos sin emoji', async () => {
  const actual = await api('GET', '/ia/secciones/mensajesFijos');
  const base = actual?.valor ?? actual?.efectivo ?? {};
  const limpio = limpiarEmojis(base);
  if (JSON.stringify(limpio) === JSON.stringify(base)) return null;
  return api('PATCH', '/ia/secciones/mensajesFijos', { valor: limpio, revision: actual?.revision ?? 0 });
});
// Agenda de la IA: horario base de visitas (L–V 8–17, sáb 8–12) y encendida para proponer horas concretas.
// Solo aparta cupos en el CRM (pendientes de confirmar por el equipo); no envía nada fuera.
await intentar('agenda IA: horario base', async () => {
  for (const d of [0, 1, 2, 3, 4, 5, 6]) {
    await api('PUT', `/agenda-ia/horario/${d}`, { activo: d >= 1 && d <= 6, inicio: '08:00', fin: d === 6 ? '12:00' : '17:00' });
  }
});
await intentar('agenda IA: ajustes', () => api('PATCH', '/agenda-ia/ajustes', { activo: true, franjaMin: 60, capacidadFranja: 1 }));
await intentar('publicar IA', async () => {
  const estado = await api('GET', '/ia');
  const revision = estado?.revision ?? estado?.borrador?.revision ?? 0;
  const r = await api('POST', '/ia/publicar', { revision, nota: 'Constructora Horizonte: tono, calificación de remodelaciones, visita técnica y FAQ.' }).catch((e) => { if (/No hay cambios/.test(e.message)) return { version: 'sin cambios' }; throw e; });
  resumen.iaVersion = r?.version;
});

// 6. Datos vividos ----------------------------------------------------------------------------
console.log('6. Leads, clientes, visitas y órdenes…');
const leadsExistentes = lista(await intentar('leads', () => api('GET', '/leads?limite=50')) ?? []);
let leadsCreados = 0;
for (const [nombre, telEc, canal, nota, pos] of LEADS) {
  let lead = leadsExistentes.find((l) => mismo(l.nombre, nombre));
  if (!lead) {
    lead = await intentar(`lead ${nombre}`, () =>
      api('POST', '/leads', { nombre, telefono: telCrm(telEc), canal, notas: `${nota} Cel. ${telEc}.`, utmOrigen: canal === 'referido' ? 'referido' : canal === 'whatsapp' ? 'organico' : canal }),
    );
    if (!lead) continue;
    leadsCreados += 1;
    await intentar(`nota ${nombre}`, () => api('POST', `/leads/${lead.id}/interacciones`, { tipo: 'llamada_saliente', resultado: 'contesto', nota }));
  }
  const destino = pipeline?.etapas?.[pos];
  if (destino) {
    await api('POST', `/pipeline-asesoras/pipelines/${pipeline.id}/mover`, { persona: { tipo: 'lead', id: lead.id }, etapaId: destino.id }).catch((e) => {
      if (e.estado !== 409) console.warn(`  ! mover ${nombre}: ${e.message}`);
    });
  }
  // Seguimiento visible ya hoy para los presupuestos enviados (lo mismo que crean los disparadores).
  if (pos === 2) {
    const tareas = lista(await api('GET', `/leads/${lead.id}/tareas`).catch(() => null) ?? []);
    const tareasLista = Array.isArray(tareas) ? tareas : (tareas?.tareas ?? []);
    if (!tareasLista.some((t) => /pudo revisar el presupuesto/i.test(t.titulo ?? ''))) {
      await intentar(`tarea ${nombre}`, () =>
        api('POST', `/leads/${lead.id}/tareas`, { titulo: 'Escribir al cliente: «¿Pudo revisar el presupuesto? ¿Le resolvemos alguna duda?»', fecha: fechaCorta(2), hora: '10:00', responsableId: idAsesora ?? undefined }),
      );
      await intentar(`tarea 5 días ${nombre}`, () =>
        api('POST', `/leads/${lead.id}/tareas`, { titulo: 'Segundo seguimiento: llamar si no respondió al presupuesto', fecha: fechaCorta(5), hora: '10:00', responsableId: idAsesora ?? undefined }),
      );
    }
  }
}
console.log(`  ${leadsCreados} leads nuevos (${LEADS.length} en total)`);

const clientesExistentes = lista(await intentar('clientes', () => api('GET', '/clientes?limite=50')) ?? []);
const clientes = [];
for (const [i, [nombres, primerApellido, segundoApellido, documento, telEc, email, nota]] of CLIENTES.entries()) {
  let c = clientesExistentes.find((x) => x.documento === documento || (mismo(x.nombres, nombres) && mismo(x.primerApellido, primerApellido)));
  if (!c) {
    c = await intentar(`cliente ${nombres} ${primerApellido}`, () =>
      api('POST', '/clientes', {
        nombres,
        primerApellido,
        ...(segundoApellido ? { segundoApellido } : {}),
        tipoDocumento: 'CC',
        documento,
        telefono: `3900001${pad(i + 1)}${String(i).padStart(1, '0')}`.slice(0, 10),
        email,
        canalOrigen: ['whatsapp', 'instagram', 'referido', 'whatsapp', 'whatsapp', 'instagram', 'facebook', 'referido'][i],
        notasComerciales: `${nota} Cel. ${telEc}.`,
      }),
    );
    if (c) await intentar('nota cliente', () => api('POST', `/clientes/${c.id}/interacciones`, { tipo: 'llamada_entrante', resultado: 'contesto', nota }));
  }
  clientes[i] = c;
}
console.log(`  ${clientes.filter(Boolean).length} clientes`);

let visitas = 0;
if (julio) {
  const citas = lista(await intentar('citas', () => api('GET', `/agenda/citas?desde=${fechaCorta(-1)}&hasta=${fechaCorta(20)}`)) ?? []);
  for (const [semana, dia, hora, iCliente, motivo] of VISITAS) {
    const cliente = clientes[iCliente];
    if (!cliente) continue;
    if (citas.some((c) => c.motivo === motivo)) {
      visitas += 1;
      continue;
    }
    const inicio = diaSemanaIso(SEMANA_VISITAS + semana, dia, hora);
    const cita = await intentar(`cita ${motivo}`, () =>
      api('POST', '/agenda/citas', { clienteId: cliente.id, profesionalId: julio.id, tipo: 'asesoria', motivo, inicio: mas(inicio, 0), fin: mas(inicio, 60), ...(visita ? { servicioId: visita.id } : {}) }),
    );
    if (!cita) continue;
    visitas += 1;
    if (iCliente !== 1) await intentar('confirmar cita', () => api('POST', `/agenda/citas/${cita.id}/transicion`, { estado: 'confirmada_local' }));
  }
}
console.log(`  ${visitas} visitas técnicas en agenda`);
resumen.visitas = visitas;

// Órdenes con partidas de la lista de precios (si ya están cargadas).
const catalogo = lista(await intentar('catálogo', () => api('GET', '/servicios/catalogo')) ?? []).filter((s) => s.activo !== false);
const partidas = catalogo.filter((s) => !/visita t[eé]cnica/i.test(s.nombre ?? '') && Number(s.precioReferenciaCop ?? 0) > 0);
// Partidas típicas por ambiente (palabras del nombre o capítulo) y el monto aproximado de cada ambiente en USD.
const PARTIDAS_AMBIENTE = {
  'baño': [['demol', 0.12], ['impermeab', 0.1], ['muro', 0.25], ['piso', 0.18], ['sanitari', 0.15], ['grifer', 0.1], ['agua', 0.1]],
  cocina: [['demol', 0.08], ['mueble', 0.35], ['meson', 0.2], ['muro', 0.1], ['electr', 0.1], ['agua', 0.08], ['piso', 0.09]],
  lavander: [['agua', 0.4], ['muro', 0.3], ['piso', 0.3]],
};
const MONTO_AMBIENTE = { 'baño': 2400, cocina: 6200, lavander: 900 };
let ordenesHechas = 0;
if (partidas.length >= 3) {
  const ordenes = lista(await intentar('órdenes', () => api('GET', '/ordenes')) ?? []);
  for (const [iCliente, renglones, notas] of ORDENES) {
    const cliente = clientes[iCliente];
    if (!cliente) continue;
    const previa = ordenes.find((o) => o.notas === notas);
    if (previa) {
      // Emitir fija los precios de la lista; una orden en borrador muestra total 0.
      if (previa.estado === 'borrador') await intentar(`emitir orden ${previa.numero}`, () => api('POST', `/ordenes/${previa.id}/emitir`, {}));
      ordenesHechas += 1;
      continue;
    }
    // Para cada ambiente, las partidas que encajan con su peso del monto; la cantidad (m², ml, u) sale de ese monto.
    const porServicio = new Map();
    for (const [ambiente, veces] of renglones) {
      for (const [palabra, peso] of PARTIDAS_AMBIENTE[ambiente] ?? []) {
        const s = partidas.find((x) => sinTildes(`${x.nombre} ${x.categoria ?? ''}`).includes(palabra));
        if (!s) continue;
        const precio = Number(s.precioReferenciaCop);
        const cant = Math.max(1, Math.min(999, Math.round((MONTO_AMBIENTE[ambiente] * peso * veces) / precio)));
        porServicio.set(s.id, (porServicio.get(s.id) ?? 0) + cant);
      }
    }
    // La orden admite hasta 20 por renglón (CANTIDAD_MAXIMA_ITEM_ORDEN): una cantidad mayor va en varios renglones.
    const items = [];
    for (const [servicioId, total] of porServicio) {
      for (let resto = total; resto > 0 && items.length < 50; resto -= 20) items.push({ servicioId, cantidad: Math.min(resto, 20) });
    }
    if (items.length === 0) items.push({ servicioId: partidas[0].id, cantidad: 1 });
    const o = await intentar(`orden ${notas}`, () => api('POST', '/ordenes', { clienteId: cliente.id, profesionalId: julio?.id ?? null, notas, items }));
    if (o) {
      ordenesHechas += 1;
      await intentar(`emitir orden ${o.numero}`, () => api('POST', `/ordenes/${o.id}/emitir`, {}));
    }
  }
} else {
  console.warn('  (la lista de precios aún no está cargada: órdenes pendientes; vuelve a correr el script cuando exista)');
}
resumen.ordenes = ordenesHechas;

// 6b. «Tu día» en Inicio: visitas de hoy y mañana, tareas de hoy y mañana, leads sin responder --------------
// Inicio lee GET /agenda/citas (citas de hoy), GET /tareas-contacto/para-hoy (Mías: responsable = quien mira o sin
// responsable; Todo el equipo: alcance=todas) y GET /scoring/panel-leads (lo más urgente: leads cuyo SLA de primera
// respuesta va por vencer o vencido, es decir, que nadie ha respondido todavía).
console.log('6b. Tu día…');
const hoyQuito = fechaCorta(0);
const mananaQuito = fechaCorta(1);
const enQuito = (fecha, hora) => new Date(`${fecha}T${hora}:00-05:00`).toISOString();
const VISITAS_DIA = [
  [hoyQuito, '18:00', 5, 'Visita técnica de medición – cocina en L, González Suárez'],
  [hoyQuito, '19:00', 6, 'Visita técnica de medición – cocina La Carolina (mesón de cuarzo)'],
  [mananaQuito, '11:00', 4, 'Visita técnica – revisión de presupuesto con el cliente, Quito Tenis'],
  [mananaQuito, '15:00', 3, 'Visita técnica – replanteo de baño, Carcelén'],
];
let visitasDia = 0;
if (julio) {
  const citasDia = lista(await intentar('citas de hoy', () => api('GET', `/agenda/citas?desde=${hoyQuito}&hasta=${fechaCorta(2)}`)) ?? []);
  for (const [fecha, hora, iCliente, motivo] of VISITAS_DIA) {
    if (citasDia.some((c) => c.motivo === motivo)) {
      visitasDia += 1;
      continue;
    }
    const cliente = clientes[iCliente];
    if (!cliente) continue;
    const inicio = enQuito(fecha, hora);
    const cita = await intentar(`visita ${fecha} ${hora}`, () =>
      api('POST', '/agenda/citas', { clienteId: cliente.id, profesionalId: julio.id, tipo: 'asesoria', motivo, inicio, fin: mas(inicio, 60) }),
    );
    if (!cita) continue;
    visitasDia += 1;
    await intentar('confirmar visita', () => api('POST', `/agenda/citas/${cita.id}/transicion`, { estado: 'confirmada_local' }));
  }
}
resumen.visitasHoyManana = visitasDia;

// Tareas: de Carlos (responsableId omitido = quien la crea) y del equipo (responsableId null), hoy y mañana.
const leadsTodos = lista((await api('GET', '/leads?limite=50').catch(() => null)) ?? []);
const leadPorNombre = (n) => leadsTodos.find((l) => mismo(l.nombre, n));
const TAREAS_DIA = [
  ['Familia Torres Vélez', 'Llamar: ¿pudo revisar el presupuesto de la cocina?', hoyQuito, '17:00', 'yo'],
  ['Paola Jaramillo', 'Enviar ajuste de presupuesto (cocina + lavandería) con mesón laminado', hoyQuito, '18:30', 'equipo'],
  ['Andrés Mora', 'Confirmar visita de mañana 11:00 y enviar ubicación de Julio', mananaQuito, '08:30', 'yo'],
  ['Daniela Ruiz', 'Seguimiento: presupuesto cocina en L enviado hace 3 días', mananaQuito, '10:00', 'equipo'],
  ['Santiago Herrera', 'Negociación: ofrecer cambio de grifería para cerrar esta semana', mananaQuito, '16:00', 'yo'],
];
let tareasDia = 0;
for (const [nombre, titulo, fecha, hora, quien] of TAREAS_DIA) {
  const lead = leadPorNombre(nombre);
  if (!lead) continue;
  const r = await api('GET', `/leads/${lead.id}/tareas`).catch(() => null);
  const existentes = Array.isArray(r) ? r : (r?.tareas ?? []);
  if (existentes.some((t) => t.titulo === titulo)) {
    tareasDia += 1;
    continue;
  }
  const cuerpo = { titulo, fecha, hora, ...(quien === 'equipo' ? { responsableId: null } : {}) };
  const t = await api('POST', `/leads/${lead.id}/tareas`, cuerpo).catch(async (e) => {
    // Si el dueño (rol de plataforma) no puede ser responsable, la tarea queda para todo el equipo (también sale en «Mías»).
    if (quien === 'yo' && e.estado === 422) return api('POST', `/leads/${lead.id}/tareas`, { ...cuerpo, responsableId: null });
    throw e;
  }).catch((e) => {
    fallos += 1;
    console.warn(`  ! tarea ${titulo}: ${e.message}`);
    return null;
  });
  if (t) tareasDia += 1;
}
resumen.tareasHoyManana = tareasDia;

// Leads nuevos que nadie ha respondido todavía: el reloj del SLA corre y salen en «Lo más urgente».
const LEADS_URGENTES = [
  ['Marcela Villacís', '+593 99 410 2215', 'whatsapp', 'Escribió por WhatsApp: baño con filtración en Tumbaco, quiere visita urgente esta semana.'],
  ['Esteban Granda', '+593 99 410 2216', 'facebook', 'Anuncio de Facebook: cocina completa en El Inca, tiene fotos y medidas (3,5 m lineales).'],
  ['Lorena Chiriboga', '+593 99 410 2217', 'instagram', 'Instagram: dos baños en Cumbayá antes de Carnaval; pide precio y visita.'],
];
for (const [nombre, telEc, canal, nota] of LEADS_URGENTES) {
  if (leadPorNombre(nombre)) continue;
  await intentar(`lead urgente ${nombre}`, () => api('POST', '/leads', { nombre, telefono: telCrm(telEc), canal, notas: `${nota} Cel. ${telEc}.`, utmOrigen: canal === 'whatsapp' ? 'organico' : canal }));
}
const panel = await intentar('panel de leads', () => api('GET', '/scoring/panel-leads?limite=5'));
if (panel) resumen.urgentes = (panel.items ?? []).filter((f) => f.grupo !== 'a_tiempo').map((f) => `${f.nombre} (${f.grupo})`);

// 7. Prueba de la IA --------------------------------------------------------------------------
console.log('7. Prueba de la IA…');
const prueba = await intentar('probar IA', () =>
  api('POST', '/ia/probar', {
    sesionId: randomUUID(),
    estado: 'publicada',
    reiniciar: true,
    mensaje: 'Hola, buenas tardes. Quiero remodelar el baño de mi casa en Cumbayá, mide más o menos 2 por 2,5 metros. ¿Cuánto me costaría?',
  }),
);
if (prueba) {
  const texto = (prueba.respuestas ?? []).join('\n');
  console.log(`  IA respondió:\n    ${texto.replace(/\n/g, '\n    ')}`);
  resumen.pruebaIa = { espanol: /[áéíóúñ¿¡]|usted|visita/i.test(texto), ofreceAgendar: /visita|agend/i.test(texto) };
}

console.log('\nResumen:', JSON.stringify(resumen, null, 2));
console.log(fallos === 0 ? '\nListo.' : `\nTerminó con ${fallos} aviso(s); revisa las líneas con "!".`);
process.exit(fallos === 0 ? 0 : 1);
