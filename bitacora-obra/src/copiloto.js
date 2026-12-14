/**
 * COPILOTO IA del dueño: gestiona las obras en lenguaje natural con "function calling"
 * (herramientas) sobre la base de datos local. Funciona desde el panel y desde el
 * WhatsApp del dueño.
 *
 * Seguridad: las herramientas que MODIFICAN o BORRAN no se ejecutan directamente;
 * quedan como "acción pendiente" y solo se ejecutan cuando el dueño responde "sí".
 *
 * Con DEEPSEEK_API_KEY usa DeepSeek (tools). En MOCK usa un enrutador por reglas
 * con las MISMAS herramientas, para que la demo funcione sin clave.
 */
import { config } from './config.js'
import { q, ahoraISO, fechaLocal } from './db.js'
import { tablero, avanceGlobal, avanceEsperado, etapasDe, generarResumenSemanal, atenderAlerta, avisarCambio } from './motor.js'
import * as autos from './automatizaciones.js'

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// ------------------------------------------------------------------ resolución de nombres

function buscarObra(nombre) {
    const obras = q.all('SELECT * FROM obras ORDER BY id')
    if (!nombre) return obras[0]
    const n = sinTildes(nombre)
    return (
        obras.find((o) => sinTildes(o.nombre) === n) ||
        obras.find((o) => sinTildes(o.nombre).includes(n) || n.includes(sinTildes(o.nombre).split(' –')[0])) ||
        obras.find((o) => n.split(/\s+/).filter((p) => p.length > 3).some((p) => sinTildes(o.nombre).includes(p))) ||
        null
    )
}

function buscarEtapa(obraId, nombre) {
    const etapas = etapasDe(obraId)
    const n = sinTildes(nombre)
    return (
        etapas.find((e) => sinTildes(e.nombre) === n || e.clave === n) ||
        etapas.find((e) => sinTildes(e.nombre).includes(n) || n.includes(sinTildes(e.nombre))) ||
        etapas.find((e) => n.split(/\s+/).filter((p) => p.length > 3).some((p) => sinTildes(e.nombre).includes(p.slice(0, 6)))) ||
        null
    )
}

function resumenObra(o) {
    const tb = tablero(o.id)
    const atrasadas = tb.etapas.filter((e) => e.estado === 'atrasada')
    return {
        obra: o.nombre,
        cliente: o.cliente,
        avance_global: Math.round(tb.avanceGlobal),
        avance_planificado_a_hoy: tb.avanceEsperadoGlobal,
        etapas_atrasadas: atrasadas.map((e) => `${e.nombre}: ${Math.round(e.avance)} % real vs ${e.esperado} % plan`),
        alertas_abiertas: tb.alertas.filter((a) => a.estado === 'abierta').map((a) => `#${a.id} ${a.titulo}${a.detalle ? ` (${a.detalle})` : ''}`),
        ultimo_parte: tb.partes[0] ? { fecha: tb.partes[0].fecha, resumen: tb.partes[0].resumen } : null,
    }
}

// ------------------------------------------------------------------ herramientas

const HERRAMIENTAS = {
    listar_obras: {
        descripcion: 'Lista todas las obras con su avance global, retrasos y alertas abiertas.',
        parametros: {},
        ejecutar: () => ({ obras: q.all('SELECT * FROM obras ORDER BY id').map(resumenObra) }),
    },
    estado_obra: {
        descripcion: 'Estado detallado de una obra: avance por etapa (real vs plan), alertas, últimos partes.',
        parametros: { obra: { type: 'string', description: 'Nombre (o parte del nombre) de la obra' } },
        requeridos: ['obra'],
        ejecutar: ({ obra }) => {
            const o = buscarObra(obra)
            if (!o) return { error: `No encontré la obra "${obra}"` }
            const tb = tablero(o.id)
            return {
                ...resumenObra(o),
                etapas: tb.etapas.map((e) => ({ etapa: e.nombre, avance: Math.round(e.avance), plan_a_hoy: e.esperado, estado: e.estado })),
                ultimos_partes: tb.partes.slice(0, 3).map((p) => ({ fecha: p.fecha, resumen: p.resumen, personal: p.datos.personal.total })),
            }
        },
    },
    obras_con_retraso: {
        descripcion: 'Obras que tienen etapas atrasadas respecto al cronograma o alertas de retraso abiertas.',
        parametros: {},
        ejecutar: () => {
            const lista = q
                .all('SELECT * FROM obras ORDER BY id')
                .map(resumenObra)
                .filter((o) => o.etapas_atrasadas.length || o.alertas_abiertas.some((a) => /retraso/i.test(a)))
            return { obras_con_retraso: lista, total: lista.length }
        },
    },
    materiales_faltantes: {
        descripcion: 'Materiales que faltaron según los partes diarios en un periodo (por defecto últimos 7 días). Puede filtrar por material.',
        parametros: {
            obra: { type: 'string', description: 'Nombre de la obra (opcional; vacío = todas)' },
            dias: { type: 'integer', description: 'Días hacia atrás (por defecto 7)' },
            material: { type: 'string', description: 'Filtrar por material, ej. cemento (opcional)' },
        },
        ejecutar: ({ obra, dias = 7, material } = {}) => {
            const o = obra ? buscarObra(obra) : null
            const d = new Date()
            d.setDate(d.getDate() - (Number(dias) || 7) + 1)
            const desde = fechaLocal(d)
            const partes = q.all(`SELECT p.*, o.nombre obra FROM partes p JOIN obras o ON o.id = p.obra_id WHERE p.fecha >= ? ${o ? 'AND p.obra_id = ?' : ''} ORDER BY p.fecha`, ...(o ? [desde, o.id] : [desde]))
            const faltantes = []
            for (const p of partes) for (const m of JSON.parse(p.datos_json).materiales_faltantes) if (!material || sinTildes(m.material).includes(sinTildes(material))) faltantes.push({ fecha: p.fecha, obra: p.obra, material: m.material, cantidad: m.cantidad, detalle: m.detalle })
            return { desde, hasta: fechaLocal(), faltantes, veces: faltantes.length }
        },
    },
    consultar_partes: {
        descripcion: 'Partes diarios de una obra en un rango de fechas (resumen, personal, faltantes, incidencias).',
        parametros: { obra: { type: 'string' }, desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' } },
        requeridos: ['obra'],
        ejecutar: ({ obra, desde = '0000-00-00', hasta = '9999-99-99' }) => {
            const o = buscarObra(obra)
            if (!o) return { error: `No encontré la obra "${obra}"` }
            return {
                obra: o.nombre,
                partes: q.all('SELECT * FROM partes WHERE obra_id = ? AND fecha BETWEEN ? AND ? ORDER BY fecha DESC LIMIT 15', o.id, desde, hasta).map((p) => {
                    const d = JSON.parse(p.datos_json)
                    return { fecha: p.fecha, resumen: p.resumen, personal: d.personal.total, faltantes: d.materiales_faltantes.map((m) => m.material), incidencias: d.incidencias.map((i) => i.descripcion), proximos: d.proximos_pasos }
                }),
            }
        },
    },
    listar_automatizaciones: {
        descripcion: 'Lista las automatizaciones (recordatorios, alertas, resumen semanal) con su id, hora, días y si están activas.',
        parametros: {},
        ejecutar: () => ({ automatizaciones: autos.listar().map((a) => ({ id: a.id, tipo: a.tipo, nombre: a.nombre, activa: a.activa, hora: a.hora, dias: a.diasTexto, destinatario: a.destinatario, proxima: a.proxima_ejecucion })) }),
    },
    generar_resumen_semanal: {
        descripcion: 'Genera el BORRADOR del resumen semanal para el cliente (no lo envía; el dueño lo aprueba después con ENVIAR).',
        parametros: { obra: { type: 'string' } },
        ejecutar: async ({ obra } = {}) => {
            const o = buscarObra(obra)
            const r = await generarResumenSemanal(o.id)
            return { ok: true, resumen_id: r.id, nota: 'Borrador creado y enviado al chat del dueño para aprobación.' }
        },
    },
    // ---- herramientas que MODIFICAN (requieren confirmación)
    actualizar_avance_etapa: {
        modifica: true,
        descripcion: 'Cambia el porcentaje de avance de una etapa de una obra.',
        parametros: { obra: { type: 'string' }, etapa: { type: 'string' }, porcentaje: { type: 'number' } },
        requeridos: ['etapa', 'porcentaje'],
        validar: ({ obra, etapa, porcentaje }) => {
            const o = buscarObra(obra)
            if (!o) return { error: `No encontré la obra "${obra}"` }
            const e = buscarEtapa(o.id, etapa)
            if (!e) return { error: `La obra ${o.nombre} no tiene la etapa "${etapa}"` }
            const p = Math.max(0, Math.min(100, Math.round(Number(porcentaje))))
            return { texto: `Cambiar "${e.nombre}" de ${o.nombre} de ${Math.round(e.avance)} % a ${p} %`, args: { etapaId: e.id, p } }
        },
        ejecutar: ({ etapaId, p }) => {
            q.run('UPDATE etapas SET avance = ?, actualizado = ? WHERE id = ?', p, ahoraISO(), etapaId)
            return { ok: true }
        },
    },
    agregar_etapa: {
        modifica: true,
        descripcion: 'Agrega una nueva etapa al cronograma de una obra.',
        parametros: { obra: { type: 'string' }, nombre: { type: 'string' }, peso: { type: 'number', description: 'Peso relativo en el avance global (por defecto 5)' }, inicio: { type: 'string', description: 'AAAA-MM-DD' }, fin: { type: 'string', description: 'AAAA-MM-DD' } },
        requeridos: ['nombre'],
        validar: ({ obra, nombre, peso = 5, inicio = null, fin = null }) => {
            const o = buscarObra(obra)
            if (!o) return { error: `No encontré la obra "${obra}"` }
            const limpio = String(nombre).trim().replace(/^./, (c) => c.toUpperCase())
            return { texto: `Agregar la etapa "${limpio}" (peso ${peso}) a ${o.nombre}`, args: { obraId: o.id, nombre: limpio, peso: Number(peso) || 5, inicio, fin } }
        },
        ejecutar: ({ obraId, nombre, peso, inicio, fin }) => {
            const orden = q.get('SELECT COALESCE(MAX(orden),0)+1 n FROM etapas WHERE obra_id = ?', obraId).n
            const clave = sinTildes(nombre).replace(/[^a-z0-9]+/g, '-').slice(0, 30)
            q.run('INSERT INTO etapas (obra_id, orden, clave, nombre, peso, inicio_plan, fin_plan, avance) VALUES (?,?,?,?,?,?,?,0)', obraId, orden, clave, nombre, peso, inicio, fin)
            return { ok: true }
        },
    },
    eliminar_etapa: {
        modifica: true,
        descripcion: 'Elimina una etapa del cronograma de una obra.',
        parametros: { obra: { type: 'string' }, etapa: { type: 'string' } },
        requeridos: ['etapa'],
        validar: ({ obra, etapa }) => {
            const o = buscarObra(obra)
            if (!o) return { error: `No encontré la obra "${obra}"` }
            const e = buscarEtapa(o.id, etapa)
            if (!e) return { error: `La obra ${o.nombre} no tiene la etapa "${etapa}"` }
            return { texto: `ELIMINAR la etapa "${e.nombre}" de ${o.nombre}`, args: { etapaId: e.id } }
        },
        ejecutar: ({ etapaId }) => {
            q.run('DELETE FROM etapas WHERE id = ?', etapaId)
            return { ok: true }
        },
    },
    marcar_alerta_atendida: {
        modifica: true,
        descripcion: 'Marca una alerta como atendida (por su número #id).',
        parametros: { alerta_id: { type: 'integer' } },
        requeridos: ['alerta_id'],
        validar: ({ alerta_id }) => {
            const a = q.get('SELECT * FROM alertas WHERE id = ?', alerta_id)
            if (!a) return { error: `No existe la alerta #${alerta_id}` }
            return { texto: `Marcar como atendida la alerta #${a.id} "${a.titulo}"`, args: { id: a.id } }
        },
        ejecutar: ({ id }) => {
            atenderAlerta(id)
            return { ok: true }
        },
    },
    crear_automatizacion: {
        modifica: true,
        descripcion: 'Crea una automatización. tipo: recordatorio_parte | resumen_semanal | alerta_dueno. dias: números separados por coma (0=domingo ... 6=sábado).',
        parametros: { tipo: { type: 'string', enum: Object.keys(autos.TIPOS) }, nombre: { type: 'string' }, hora: { type: 'string', description: 'HH:MM 24 h' }, dias: { type: 'string' }, destinatario: { type: 'string', description: 'maestro | residente | dueno' } },
        requeridos: ['tipo'],
        validar: ({ tipo, nombre, hora = null, dias = '1,2,3,4,5,6', destinatario = 'maestro' }) => {
            if (!autos.TIPOS[tipo]) return { error: `Tipo desconocido: ${tipo}` }
            if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) return { error: 'La hora debe ser HH:MM' }
            const n = nombre || `${autos.TIPOS[tipo]}${destinatario ? ` (${destinatario})` : ''}`
            return { texto: `Crear la automatización "${n}"${hora ? ` a las ${hora}` : ''}, ${autos.describirDias(dias)}, destinatario: ${destinatario}`, args: { tipo, nombre: n, hora, dias, destinatario } }
        },
        ejecutar: (args) => ({ ok: true, automatizacion: autos.crear(args) }),
    },
    modificar_automatizacion: {
        modifica: true,
        descripcion: 'Modifica una automatización existente por su id: hora, días, destinatario, nombre o activarla/desactivarla.',
        parametros: { id: { type: 'integer' }, hora: { type: 'string' }, dias: { type: 'string' }, destinatario: { type: 'string' }, nombre: { type: 'string' }, activa: { type: 'boolean' } },
        requeridos: ['id'],
        validar: ({ id, ...cambios }) => {
            const a = autos.obtener(id)
            if (!a) return { error: `No existe la automatización ${id}` }
            if (cambios.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(cambios.hora)) return { error: 'La hora debe ser HH:MM' }
            const partes = []
            if (cambios.hora) partes.push(`hora ${a.hora || '—'} → ${cambios.hora}`)
            if (cambios.dias) partes.push(`días → ${autos.describirDias(cambios.dias)}`)
            if (cambios.destinatario) partes.push(`destinatario → ${cambios.destinatario}`)
            if (cambios.nombre) partes.push(`nombre → ${cambios.nombre}`)
            if (cambios.activa !== undefined) partes.push(cambios.activa ? 'activar' : 'desactivar')
            if (!partes.length) return { error: 'No indicaste qué cambiar' }
            return { texto: `Modificar "${a.nombre}": ${partes.join(', ')}`, args: { id, ...cambios } }
        },
        ejecutar: ({ id, ...cambios }) => {
            if (cambios.destinatario && cambios.nombre === undefined) {
                const a = autos.obtener(id)
                if (a.tipo === 'recordatorio_parte') cambios.nombre = `Recordatorio de parte al ${cambios.destinatario === 'residente' ? 'residente' : cambios.destinatario === 'dueno' ? 'dueño' : 'maestro de obra'}`
            }
            return { ok: true, automatizacion: autos.modificar(id, cambios) }
        },
    },
}

const definicionesTools = () =>
    Object.entries(HERRAMIENTAS).map(([name, h]) => ({
        type: 'function',
        function: {
            name,
            description: h.descripcion + (h.modifica ? ' (Requiere confirmación del usuario: el sistema la pide automáticamente.)' : ''),
            parameters: { type: 'object', properties: h.parametros, required: h.requeridos || [] },
        },
    }))

// ------------------------------------------------------------------ estado de conversación

const AFIRMATIVO = /^(s[ií]|confirmo|confirmar|ok|okay|dale|h[aá]zlo|adelante|de acuerdo|correcto|confirmado)(?=$|[\s,.!¡])/i
const pendientes = new Map() // canal -> { herramienta, args, texto }
const historial = new Map() // canal -> mensajes [{role, content}]

function guardarHist(canal, role, content) {
    const h = historial.get(canal) || []
    h.push({ role, content })
    historial.set(canal, h.slice(-12))
}

async function ejecutarPendiente(canal) {
    const p = pendientes.get(canal)
    pendientes.delete(canal)
    try {
        HERRAMIENTAS[p.herramienta].ejecutar(p.args)
        avisarCambio('copiloto')
        return `Listo: ${p.texto}.`
    } catch (e) {
        return `No se pudo: ${e.message}`
    }
}

// ------------------------------------------------------------------ punto de entrada

/**
 * @param {string} canal  'panel' o 'whatsapp-dueno'
 * @returns {Promise<{respuesta:string, pendiente:object|null, herramientas:string[]}>}
 */
export async function preguntarCopiloto(canal, mensaje) {
    const texto = String(mensaje || '').trim()
    if (!texto) return { respuesta: 'Escríbeme una pregunta o una instrucción.', pendiente: null, herramientas: [] }

    // Confirmación / cancelación de una acción pendiente (determinista, sin IA)
    if (pendientes.has(canal)) {
        if (AFIRMATIVO.test(texto)) {
            const respuesta = await ejecutarPendiente(canal)
            guardarHist(canal, 'user', texto)
            guardarHist(canal, 'assistant', respuesta)
            return { respuesta, pendiente: null, herramientas: [] }
        }
        if (/^(no|cancela|cancelar|mejor no|olv[ií]dalo)(?=$|[\s,.!])/i.test(texto)) {
            pendientes.delete(canal)
            return { respuesta: 'Entendido, no hice ningún cambio.', pendiente: null, herramientas: [] }
        }
        pendientes.delete(canal) // otra pregunta: se descarta la acción pendiente
    }

    let r = config.mock ? await copilotoReglas(canal, texto) : await copilotoDeepSeek(canal, texto).catch(async (e) => {
        console.warn('[copiloto] DeepSeek falló, uso reglas locales:', e.message)
        return copilotoReglas(canal, texto)
    })
    // Si el usuario ya respondió "sí" a una propuesta del copiloto y en este turno se generó esa acción,
    // no se pide una segunda confirmación.
    if (AFIRMATIVO.test(texto) && pendientes.has(canal)) r = { ...r, respuesta: await ejecutarPendiente(canal) }
    guardarHist(canal, 'user', texto)
    guardarHist(canal, 'assistant', r.respuesta)
    return { ...r, pendiente: pendientes.get(canal) || null }
}

function proponer(canal, herramienta, args) {
    const v = HERRAMIENTAS[herramienta].validar(args)
    if (v.error) return { error: v.error }
    pendientes.set(canal, { herramienta, args: v.args, texto: v.texto })
    return { requiere_confirmacion: true, accion: v.texto }
}

async function llamarHerramienta(canal, nombre, args) {
    const h = HERRAMIENTAS[nombre]
    if (!h) return { error: `Herramienta desconocida ${nombre}` }
    if (h.modifica) return proponer(canal, nombre, args)
    return await h.ejecutar(args || {})
}

// ---- DeepSeek con function calling
async function copilotoDeepSeek(canal, texto) {
    const obras = q.all('SELECT nombre FROM obras ORDER BY id').map((o) => o.nombre)
    const system = `Eres el copiloto de gestión de obras de una constructora. Hablas con el DUEÑO de la empresa en español, de forma breve y clara (estilo WhatsApp, máximo 120 palabras, viñetas con •).
Hoy es ${fechaLocal()}. Obras registradas: ${obras.join('; ')}. Si no se indica la obra, asume "${obras[0]}".
Usa SIEMPRE las herramientas para consultar datos; no inventes cifras.
Para modificar o borrar (avances, etapas, alertas, automatizaciones) llama DIRECTAMENTE a la herramienta correspondiente en este mismo turno, sin preguntar antes: el sistema NO ejecuta el cambio, lo deja pendiente y pide la confirmación. Solo cuando la herramienta responda "requiere_confirmacion", describe la acción y pregunta "¿Confirmas? (sí/no)".
No pidas datos opcionales (fechas, peso, etc.): si faltan, llama igual a la herramienta y se usan valores por defecto.
NUNCA afirmes que un cambio quedó hecho: solo el sistema lo confirma. Si el usuario responde "sí" a algo que propusiste sin herramienta, llama ahora a la herramienta.
Para cambiar la hora de un recordatorio, primero usa listar_automatizaciones para obtener el id. "residente" y "maestro" son destinatarios válidos.
Si piden recordarle a alguien "a otra hora" o "en vez de" la hora actual, MODIFICA la automatización de recordatorio existente (hora y destinatario) con modificar_automatizacion; no hagas preguntas previas, el sistema pedirá confirmación.
Formato WhatsApp: negritas con UN asterisco (*texto*), nunca ** ni encabezados #. No uses emoji.`
    const mensajes = [{ role: 'system', content: system }, ...(historial.get(canal) || []), { role: 'user', content: texto }]
    const usadas = []
    let reintentado = false
    for (let vuelta = 0; vuelta < 6; vuelta++) {
        const res = await fetch(`${config.deepseek.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.deepseek.apiKey}` },
            body: JSON.stringify({ model: config.deepseek.model, messages: mensajes, tools: definicionesTools(), thinking: { type: 'disabled' }, temperature: 0.2, max_tokens: 800 }),
            signal: AbortSignal.timeout(60000),
        })
        if (!res.ok) throw new Error(`DeepSeek ${res.status}: ${(await res.text()).slice(0, 200)}`)
        const msg = (await res.json()).choices?.[0]?.message
        if (!msg) throw new Error('Respuesta vacía de DeepSeek')
        if (!msg.tool_calls?.length && !reintentado && !pendientes.has(canal) && /confirm/i.test(msg.content || '')) {
            // Guarda: pidió confirmación sin haber llamado a la herramienta -> se le exige llamarla
            reintentado = true
            mensajes.push({ role: 'assistant', content: msg.content || '' })
            mensajes.push({ role: 'system', content: 'No se creó ninguna acción pendiente porque no llamaste a la herramienta de modificación. Llámala ahora con los parámetros; el sistema pedirá la confirmación.' })
            continue
        }
        if (!msg.tool_calls?.length) return { respuesta: (msg.content || '').trim().replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/^#+\s*/gm, ''), herramientas: usadas, motor: 'DeepSeek' }
        mensajes.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls })
        for (const tc of msg.tool_calls) {
            let args = {}
            try {
                args = JSON.parse(tc.function.arguments || '{}')
            } catch {
                /* argumentos inválidos */
            }
            usadas.push(tc.function.name)
            let resultado
            try {
                resultado = await llamarHerramienta(canal, tc.function.name, args)
            } catch (e) {
                resultado = { error: e.message }
            }
            mensajes.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(resultado).slice(0, 6000) })
        }
    }
    return { respuesta: 'No logré completar la consulta. ¿Puedes reformularla?', herramientas: usadas, motor: 'DeepSeek' }
}

// ---- Modo MOCK: enrutador por reglas con las mismas herramientas
async function copilotoReglas(canal, texto) {
    const t = sinTildes(texto)
    const obraMencionada = q.all('SELECT nombre FROM obras').map((o) => o.nombre).find((n) => t.includes(sinTildes(n).split(' –')[0].split(' ').slice(-2).join(' '))) || null
    const usadas = []
    const usar = async (n, a) => (usadas.push(n), llamarHerramienta(canal, n, a))
    const fin = (respuesta) => ({ respuesta, herramientas: usadas, motor: 'reglas locales' })
    const pedirConfirmacion = (r) => fin(r.error ? `${r.error}` : `Voy a: *${r.accion}*.\n¿Confirmas? (sí/no)`)

    let m
    if ((m = t.match(/(?:recuerda(?:le)?|recordatorio).*?(?:al?\s+(residente|maestro|dueno))?.*?(\d{1,2})[:.h](\d{2})/))) {
        const destinatario = (t.match(/\b(residente|maestro|dueno)\b/) || [])[1]
        const hora = `${m[2].padStart(2, '0')}:${m[3]}`
        const lista = (await usar('listar_automatizaciones')).automatizaciones
        const a = lista.find((x) => x.tipo === 'recordatorio_parte')
        if (!a) return pedirConfirmacion(await usar('crear_automatizacion', { tipo: 'recordatorio_parte', hora, destinatario: destinatario || 'maestro' }))
        return pedirConfirmacion(await usar('modificar_automatizacion', { id: a.id, hora, ...(destinatario ? { destinatario } : {}) }))
    }
    if ((m = t.match(/(?:marca|pon|actualiza|cambia)\s+(?:la etapa\s+(?:de\s+)?)?(.+?)\s+(?:al|a|en)\s+(\d{1,3})\s*(?:%|por ciento)/))) {
        return pedirConfirmacion(await usar('actualizar_avance_etapa', { obra: obraMencionada, etapa: m[1].replace(/^(el|la|los|las)\s+/, ''), porcentaje: Number(m[2]) }))
    }
    if ((m = t.match(/(?:agrega|anade|crea)\s+(?:la\s+|una\s+)?etapa\s+(?:de\s+)?(.+?)(?:\s+(?:a|en)\s+.+)?$/))) {
        const original = texto.match(/etapa\s+(?:de\s+)?(.+?)(?:\s+(?:a|en)\s+(?:la obra|casa|local).*)?$/i)
        return pedirConfirmacion(await usar('agregar_etapa', { obra: obraMencionada, nombre: (original?.[1] || m[1]).trim() }))
    }
    if ((m = t.match(/(?:elimina|borra|quita)\s+(?:la\s+)?etapa\s+(?:de\s+)?(.+)/))) {
        return pedirConfirmacion(await usar('eliminar_etapa', { obra: obraMencionada, etapa: m[1] }))
    }
    if ((m = t.match(/(?:desactiva|apaga|pausa|activa|enciende)\s+(?:el |la )?(recordatorio|resumen|alerta)/))) {
        const tipo = { recordatorio: 'recordatorio_parte', resumen: 'resumen_semanal', alerta: 'alerta_dueno' }[m[1]]
        const a = (await usar('listar_automatizaciones')).automatizaciones.find((x) => x.tipo === tipo)
        return pedirConfirmacion(await usar('modificar_automatizacion', { id: a?.id, activa: /activa|enciende/.test(t) && !/desactiva/.test(t) }))
    }
    if (/falt/.test(t) && /(cemento|arena|material|fierro|ladrillo)/.test(t)) {
        const mat = (t.match(/cemento|arena|fierro|ladrillo/) || [])[0]
        const r = await usar('materiales_faltantes', { obra: obraMencionada, dias: /mes/.test(t) ? 30 : 7, material: mat })
        if (!r.faltantes.length) return fin(`Del ${r.desde} a hoy no se reportaron faltantes${mat ? ` de ${mat}` : ''}. `)
        return fin(`Faltantes${mat ? ` de ${mat}` : ''} del ${r.desde} a hoy (${r.veces}):\n${r.faltantes.map((f) => `• ${f.fecha} – ${f.obra}: ${f.material}${f.cantidad ? ` (${f.cantidad})` : ''}${f.detalle ? ` – ${f.detalle}` : ''}`).join('\n')}`)
    }
    if (/retras|atrasad/.test(t)) {
        const r = await usar('obras_con_retraso')
        if (!r.total) return fin('Ninguna obra tiene retraso respecto al cronograma. ')
        return fin(`Obras con retraso (${r.total}):\n${r.obras_con_retraso.map((o) => `• *${o.obra}* (${o.avance_global} % real vs ${o.avance_planificado_a_hoy} % plan)\n   ${[...o.etapas_atrasadas, ...o.alertas_abiertas.filter((a) => /retraso/i.test(a))].slice(0, 3).join('\n   ')}`).join('\n')}`)
    }
    if (/automatizaci|recordatorio/.test(t)) {
        const r = await usar('listar_automatizaciones')
        return fin(`Automatizaciones:\n${r.automatizaciones.map((a) => `• #${a.id} ${a.nombre} – ${a.activa ? 'activa' : 'apagada'}${a.hora ? `, ${a.hora}` : ''} (${a.dias})`).join('\n')}`)
    }
    if (/resumen/.test(t) && /(genera|prepara|haz|arma)/.test(t)) {
        await usar('generar_resumen_semanal', { obra: obraMencionada })
        return fin('Listo: preparé el borrador del resumen semanal. Lo tienes en el tablero y en tu WhatsApp; responde ENVIAR para mandarlo al cliente.')
    }
    if (/obras|todas/.test(t) && !obraMencionada) {
        const r = await usar('listar_obras')
        return fin(r.obras.map((o) => `• *${o.obra}*: ${o.avance_global} % (plan ${o.avance_planificado_a_hoy} %), ${o.alertas_abiertas.length} alerta(s)`).join('\n'))
    }
    if (/como va|estado|avance|como esta|resumen de/.test(t) || obraMencionada) {
        const r = await usar('estado_obra', { obra: obraMencionada || '' })
        if (r.error) return fin(`${r.error}`)
        const enCurso = r.etapas.filter((e) => e.avance > 0 && e.avance < 100)
        return fin(
            [
                `*${r.obra}*: ${r.avance_global} % de avance (plan a hoy: ${r.avance_planificado_a_hoy} %).`,
                enCurso.length ? `En curso: ${enCurso.map((e) => `${e.etapa} ${e.avance} %`).join('; ')}.` : null,
                r.etapas_atrasadas.length ? `Atrasadas: ${r.etapas_atrasadas.join('; ')}.` : 'Sin etapas atrasadas.',
                r.alertas_abiertas.length ? `Alertas abiertas: ${r.alertas_abiertas.join('; ')}.` : 'Sin alertas abiertas.',
                r.ultimo_parte ? `Último parte (${r.ultimo_parte.fecha}): ${r.ultimo_parte.resumen}` : null,
            ]
                .filter(Boolean)
                .join('\n')
        )
    }
    return fin('Puedo ayudarte con: "¿cómo va Casa Los Pinos?", "¿qué obras tienen retraso?", "marca pintura al 80 %", "agrega la etapa impermeabilización", "¿cuánto cemento faltó esta semana?", "recuérdale al residente a las 18:30". (Sin clave de DeepSeek solo entiendo estas frases.)')
}

export function reiniciarCopiloto() {
    pendientes.clear()
    historial.clear()
}

export const _test = { HERRAMIENTAS, pendientes }
