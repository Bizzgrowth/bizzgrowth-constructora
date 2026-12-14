/**
 * Programador interno de automatizaciones (propio, sin n8n/Zapier/Make ni librerías cron).
 * Cada 20 s revisa qué automatizaciones activas vencieron y las ejecuta.
 *
 * Tipos:
 *  - recordatorio_parte : a la hora indicada, si la obra no tiene parte de hoy, recuerda al maestro/residente.
 *  - alerta_dueno       : por evento (faltante, retraso o incidencia en un parte) -> aviso inmediato al dueño.
 *  - resumen_semanal    : el día/hora indicados genera el borrador del resumen y lo manda al dueño para aprobar.
 */
import { q, ahoraISO, fechaLocal } from './db.js'

const NOMBRES_DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
export const TIPOS = {
    recordatorio_parte: 'Recordatorio de parte diario',
    alerta_dueno: 'Alerta al dueño por faltante o retraso',
    resumen_semanal: 'Resumen semanal al cliente (con aprobación del dueño)',
}

let acciones = null // { recordarParte(auto), generarResumen(auto), avisar() } -> las registra app.js (evita dependencias circulares)
export function registrarAcciones(a) {
    acciones = a
}

export function describirDias(dias) {
    const lista = String(dias || '').split(',').filter(Boolean).map(Number)
    if (lista.length === 7) return 'todos los días'
    if (lista.join(',') === '1,2,3,4,5,6') return 'lunes a sábado'
    if (lista.join(',') === '1,2,3,4,5') return 'lunes a viernes'
    return lista.map((d) => NOMBRES_DIAS[d]).join(', ')
}

/** Próxima fecha/hora (local) que cumple hora HH:MM y días de la semana. */
export function calcularProxima(auto, desde = new Date()) {
    if (!auto.hora || auto.tipo === 'alerta_dueno') return null
    const [h, m] = auto.hora.split(':').map(Number)
    const dias = String(auto.dias || '0,1,2,3,4,5,6').split(',').filter(Boolean).map(Number)
    for (let i = 0; i < 8; i++) {
        const d = new Date(desde)
        d.setDate(d.getDate() + i)
        d.setHours(h, m, 0, 0)
        if (d > desde && dias.includes(d.getDay())) return d.toISOString()
    }
    return null
}

export function listar() {
    return q.all('SELECT * FROM automatizaciones ORDER BY id').map((a) => ({
        ...a,
        activa: Boolean(a.activa),
        tipoNombre: TIPOS[a.tipo] || a.tipo,
        diasTexto: a.tipo === 'alerta_dueno' ? 'al ocurrir' : describirDias(a.dias),
        ejecuciones: q.all('SELECT * FROM ejecuciones WHERE automatizacion_id = ? ORDER BY id DESC LIMIT 5', a.id),
    }))
}

export const obtener = (id) => q.get('SELECT * FROM automatizaciones WHERE id = ?', id)

export function crear({ tipo, nombre, descripcion = null, hora = null, dias = '1,2,3,4,5,6', destinatario = 'maestro', obraId = null, activa = true }) {
    if (!TIPOS[tipo]) throw new Error(`Tipo de automatización desconocido: ${tipo}`)
    if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new Error('La hora debe tener formato HH:MM (24 h)')
    const r = q.run(
        'INSERT INTO automatizaciones (tipo, nombre, descripcion, activa, hora, dias, destinatario, obra_id, creado_en) VALUES (?,?,?,?,?,?,?,?,?)',
        tipo,
        nombre || TIPOS[tipo],
        descripcion,
        activa ? 1 : 0,
        hora,
        dias,
        destinatario,
        obraId,
        ahoraISO()
    )
    const id = Number(r.lastInsertRowid)
    recalcular(id)
    acciones?.avisar()
    return obtener(id)
}

export function modificar(id, cambios) {
    const a = obtener(id)
    if (!a) throw new Error(`No existe la automatización ${id}`)
    const campos = {}
    if (cambios.hora !== undefined) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cambios.hora)) throw new Error('La hora debe tener formato HH:MM (24 h)')
        campos.hora = cambios.hora
    }
    if (cambios.dias !== undefined) campos.dias = cambios.dias
    if (cambios.destinatario !== undefined) campos.destinatario = cambios.destinatario
    if (cambios.nombre !== undefined) campos.nombre = cambios.nombre
    if (cambios.descripcion !== undefined) campos.descripcion = cambios.descripcion
    if (cambios.activa !== undefined) campos.activa = cambios.activa ? 1 : 0
    for (const [k, v] of Object.entries(campos)) q.run(`UPDATE automatizaciones SET ${k} = ? WHERE id = ?`, v, id)
    recalcular(id)
    acciones?.avisar()
    return obtener(id)
}

export function eliminar(id) {
    q.run('DELETE FROM automatizaciones WHERE id = ?', id)
    acciones?.avisar()
}

function recalcular(id) {
    const a = obtener(id)
    q.run('UPDATE automatizaciones SET proxima_ejecucion = ? WHERE id = ?', a.activa ? calcularProxima(a) : null, id)
}

export function registrarEjecucion(id, resultado, detalle) {
    q.run('INSERT INTO ejecuciones (automatizacion_id, inicio, resultado, detalle) VALUES (?,?,?,?)', id, ahoraISO(), resultado, detalle)
    q.run('UPDATE automatizaciones SET ultima_ejecucion = ? WHERE id = ?', ahoraISO(), id)
}

/** ¿Está activa alguna automatización de este tipo? (para las de evento) */
export const activaPorTipo = (tipo) => q.all('SELECT * FROM automatizaciones WHERE tipo = ? AND activa = 1', tipo)

export async function ejecutar(id, { manual = false } = {}) {
    const a = obtener(id)
    if (!a) throw new Error(`No existe la automatización ${id}`)
    let resultado = 'ok'
    let detalle = ''
    try {
        if (a.tipo === 'recordatorio_parte') {
            const obraId = a.obra_id || q.get('SELECT id FROM obras ORDER BY id LIMIT 1').id
            const hay = q.get("SELECT id FROM partes WHERE obra_id = ? AND fecha = ? AND origen != 'demo'", obraId, fechaLocal())
            if (hay) {
                resultado = 'omitida'
                detalle = 'Ya se recibió el parte de hoy'
            } else {
                detalle = await acciones.recordarParte(a, obraId)
            }
        } else if (a.tipo === 'resumen_semanal') {
            detalle = await acciones.generarResumen(a)
        } else if (a.tipo === 'alerta_dueno') {
            resultado = 'omitida'
            detalle = 'Se ejecuta automáticamente al registrarse un faltante o retraso'
        }
    } catch (e) {
        resultado = 'error'
        detalle = e.message
    }
    registrarEjecucion(id, resultado, `${manual ? '[manual] ' : ''}${detalle}`)
    if (!manual) recalcular(id)
    acciones?.avisar()
    return { resultado, detalle }
}

let timer = null
export function iniciarProgramador() {
    for (const a of q.all('SELECT id FROM automatizaciones')) recalcular(a.id)
    const revisar = async () => {
        const ahora = new Date().toISOString()
        const vencidas = q.all('SELECT id FROM automatizaciones WHERE activa = 1 AND proxima_ejecucion IS NOT NULL AND proxima_ejecucion <= ?', ahora)
        for (const v of vencidas) await ejecutar(v.id).catch((e) => console.warn('[automatizaciones]', e.message))
    }
    timer = setInterval(revisar, 20000)
    timer.unref?.()
    console.log('[automatizaciones] programador interno activo (revisión cada 20 s)')
}

export function sembrarAutomatizaciones() {
    if (q.get('SELECT COUNT(*) n FROM automatizaciones').n) return
    crear({ tipo: 'recordatorio_parte', nombre: 'Recordatorio de parte al maestro de obra', descripcion: 'Si a esta hora no llegó el parte del día, se le escribe al maestro por WhatsApp.', hora: '19:00', dias: '1,2,3,4,5,6', destinatario: 'maestro' })
    crear({ tipo: 'alerta_dueno', nombre: 'Alerta inmediata al dueño', descripcion: 'Cuando un parte trae faltante de material, retraso o incidencia, se avisa al dueño al instante.', destinatario: 'dueno' })
    crear({ tipo: 'resumen_semanal', nombre: 'Resumen semanal para el cliente', descripcion: 'Genera el resumen (texto amable + % + 3 fotos) y lo manda al dueño para que lo apruebe con ENVIAR.', hora: '17:00', dias: '5', destinatario: 'dueno' })
}
