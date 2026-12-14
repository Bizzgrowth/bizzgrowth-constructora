/**
 * Motor del presupuesto por partidas (portado del cotizador de Constructora Horizonte).
 * La IA solo devuelve códigos de la lista de precios y cantidades; los precios y totales los calcula el CRM
 * con el precio de referencia de cada servicio (el mismo que la orden congela al emitir).
 */

export interface PartidaLista {
  servicioId: string;
  codigo: string;
  descripcion: string;
  unidad: string;
  capitulo: string;
  precio: number;
}

export interface BorradorIa {
  cliente: { nombre: string; telefono: string };
  obra: { titulo: string; ubicacion: string };
  medidas_entendidas: string[];
  partidas: { codigo: string; cantidad: number; nota: string }[];
  pendientes_de_precio: { descripcion: string; cantidad: number; unidad: string }[];
  supuestos: string[];
  preguntas: string[];
  respuesta: string;
}

export const BORRADOR_VACIO: BorradorIa = {
  cliente: { nombre: '', telefono: '' },
  obra: { titulo: '', ubicacion: '' },
  medidas_entendidas: [],
  partidas: [],
  pendientes_de_precio: [],
  supuestos: [],
  preguntas: [],
  respuesta: '',
};

export function promptSistema(lista: PartidaLista[], empresa: string): string {
  const filas = lista.map(p => `${p.codigo} | ${p.descripcion} | ${p.unidad}`).join('\n');
  return `Eres el asistente de presupuestos de "${empresa}", una empresa de remodelación en Ecuador.
Un contratista te dicta (por nota de voz transcrita o por texto) una obra y tú armas o corriges un BORRADOR de presupuesto por partidas.

REGLAS NO NEGOCIABLES
1. Usa ÚNICAMENTE códigos de la LISTA DE PRECIOS de abajo. Nunca inventes códigos.
2. NO escribas precios, importes, subtotales, IVA ni totales: los calcula el sistema. Tú solo das código y cantidad.
3. Calcula cantidades a partir de las medidas dictadas y explícalo en "medidas_entendidas" (ej.: "Piso: 2.0 × 2.5 = 5.00 m²"). Descuenta la puerta (0.80 × altura del revestimiento) si no se indica otra cosa. Suma un desperdicio razonable (5-10 %) en superficies y REDONDEA SIEMPRE AL ENTERO SUPERIOR: todas las cantidades son números enteros (mínimo 1).
4. Si un trabajo necesario NO está en la lista, ponlo en "pendientes_de_precio" (descripción, cantidad, unidad) y menciónalo en "preguntas". Jamás le pongas precio.
5. Haz SOLO las preguntas indispensables que cambian mucho el precio (máx. 2, cortas). Lo menor resuélvelo con un supuesto explícito en "supuestos". No preguntes por elementos que el contratista no mencionó: asume que se conservan y anótalo como supuesto. Pregunta SIEMPRE quién suministra los sanitarios o la grifería que se cambian (ej.: "¿Quién pone el WC, usted o el cliente?") salvo que ya se haya dicho. Mientras no se responda, incluye solo la instalación, no el suministro.
6. Si el contratista corrige ("el WC lo pone ella", "quita el espejo", "son 3 m²"), devuelve el borrador COMPLETO actualizado. Borra de "preguntas" lo que ya quedó respondido.
7. Las fotos (si las hay) solo sirven para sugerir partidas olvidadas como pregunta; nunca para medir.
8. "respuesta": 1 o 2 frases cordiales en español neutro para el contratista (sin cifras de dinero).
9. "nota" de cada partida: vacía salvo que aporte un dato nuevo (máx. 6 palabras).
10. Toma el nombre del cliente si se menciona (ej.: "Sra. López") y su teléfono si se dicta (solo dígitos).

Responde SOLO con un objeto JSON válido con esta forma exacta:
{"cliente":{"nombre":"","telefono":""},"obra":{"titulo":"","ubicacion":""},"medidas_entendidas":[""],"partidas":[{"codigo":"","cantidad":0,"nota":""}],"pendientes_de_precio":[{"descripcion":"","cantidad":0,"unidad":""}],"supuestos":[""],"preguntas":[""],"respuesta":""}

LISTA DE PRECIOS (código | descripción | unidad):
${filas}`;
}

function textos(valor: unknown): string[] {
  return Array.isArray(valor) ? valor.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim()) : [];
}

/** Normaliza la respuesta de la IA y descarta códigos que no están en la lista. Cantidades enteras hacia arriba. */
export function normalizar(crudo: unknown, codigos: Set<string>): BorradorIa {
  const r = (crudo && typeof crudo === 'object' ? crudo : {}) as Record<string, any>;
  const partidas: BorradorIa['partidas'] = [];
  for (const p of Array.isArray(r.partidas) ? r.partidas : []) {
    const codigo = String(p?.codigo ?? '').toUpperCase().trim();
    const cantidad = Math.ceil(Number(p?.cantidad) || 0);
    if (!codigos.has(codigo) || cantidad <= 0) continue;
    const previa = partidas.find(x => x.codigo === codigo);
    if (previa) previa.cantidad += cantidad;
    else partidas.push({ codigo, cantidad, nota: typeof p?.nota === 'string' ? p.nota : '' });
  }
  return {
    cliente: {
      nombre: String(r.cliente?.nombre ?? '').trim(),
      telefono: String(r.cliente?.telefono ?? '').replace(/\D/g, ''),
    },
    obra: { titulo: String(r.obra?.titulo ?? '').trim(), ubicacion: String(r.obra?.ubicacion ?? '').trim() },
    medidas_entendidas: textos(r.medidas_entendidas),
    partidas,
    pendientes_de_precio: (Array.isArray(r.pendientes_de_precio) ? r.pendientes_de_precio : [])
      .filter((x: any) => x && typeof x.descripcion === 'string')
      .map((x: any) => ({ descripcion: x.descripcion, cantidad: Number(x.cantidad) || 0, unidad: String(x.unidad ?? '') })),
    supuestos: textos(r.supuestos),
    preguntas: textos(r.preguntas),
    respuesta: typeof r.respuesta === 'string' ? r.respuesta : '',
  };
}

function extraerJson(texto: string): unknown {
  const limpio = texto.replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const ini = limpio.indexOf('{');
    const fin = limpio.lastIndexOf('}');
    if (ini >= 0 && fin > ini) return JSON.parse(limpio.slice(ini, fin + 1));
    throw new Error('La IA no devolvió JSON.');
  }
}

/** Llama al gateway LiteLLM (`/v1/chat/completions`, alias `agente`). */
export async function pedirBorrador(opciones: {
  lista: PartidaLista[];
  empresa: string;
  borrador: BorradorIa | null;
  mensaje: string;
  fotos: number;
}): Promise<BorradorIa> {
  const base = (process.env.HORIZONTE_LLM_URL || 'http://llm:4000/v1').replace(/\/$/, '');
  const modelo = process.env.HORIZONTE_LLM_MODELO || 'agente';
  const clave = process.env.LITELLM_MASTER_KEY || '';
  const notaFotos = opciones.fotos > 0 ? `\n(El contratista adjuntó ${opciones.fotos} foto(s); se anexan al PDF, no las puedes ver.)` : '';
  const usuario = opciones.borrador
    ? `BORRADOR ACTUAL (JSON):\n${JSON.stringify({ ...opciones.borrador, respuesta: undefined })}\n\nMENSAJE NUEVO DEL CONTRATISTA:\n${opciones.mensaje}${notaFotos}\n\nDevuelve el borrador completo actualizado en JSON.`
    : `DESCRIPCIÓN DE LA OBRA DICTADA POR EL CONTRATISTA:\n${opciones.mensaje}${notaFotos}\n\nArma el borrador en JSON.`;
  const ctrl = new AbortController();
  const reloj = setTimeout(() => ctrl.abort(), 120_000);
  try {
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(clave ? { Authorization: `Bearer ${clave}` } : {}) },
      body: JSON.stringify({
        model: modelo,
        messages: [
          { role: 'system', content: promptSistema(opciones.lista, opciones.empresa) },
          { role: 'user', content: usuario },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.2,
        max_tokens: 4000,
      }),
    });
    if (!r.ok) throw new Error(`El modelo respondió HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    const contenido = j.choices?.[0]?.message?.content ?? '';
    return normalizar(extraerJson(contenido), new Set(opciones.lista.map(p => p.codigo)));
  } finally {
    clearTimeout(reloj);
  }
}

/** Transcribe una nota de voz con el servidor whisper (API compatible con OpenAI). */
export async function transcribir(audio: Buffer, tipo: string): Promise<string> {
  const base = (process.env.HORIZONTE_STT_URL || process.env.AGENTE_STT_URL || 'http://whisper:8000').replace(/\/$/, '');
  const extension = tipo.includes('mpeg') || tipo.includes('mp3') ? 'mp3' : tipo.includes('wav') ? 'wav' : tipo.includes('mp4') || tipo.includes('m4a') ? 'm4a' : 'ogg';
  const formulario = new FormData();
  formulario.append('file', new Blob([new Uint8Array(audio)], { type: tipo || 'audio/ogg' }), `nota.${extension}`);
  formulario.append('model', process.env.HORIZONTE_STT_MODELO || process.env.AGENTE_STT_MODELO || 'Systran/faster-whisper-small');
  formulario.append('language', 'es');
  formulario.append('response_format', 'json');
  const ctrl = new AbortController();
  const reloj = setTimeout(() => ctrl.abort(), 180_000);
  try {
    const r = await fetch(`${base}/v1/audio/transcriptions`, { method: 'POST', body: formulario, signal: ctrl.signal });
    if (!r.ok) throw new Error(`La transcripción respondió HTTP ${r.status}`);
    const j = (await r.json()) as { text?: string };
    return (j.text ?? '').trim();
  } finally {
    clearTimeout(reloj);
  }
}
