/**
 * MOTOR ÚNICO de la bitácora. Lo usan por igual:
 *   - el bot de WhatsApp (BuilderBot + Baileys, src/whatsapp.js)
 *   - el simulador de chat de la web (src/app.js -> /api/sim/*)
 * Así la demo funciona igual aunque WhatsApp falle.
 *
 * Chats: "maestro" (envía partes), "dueno" (recibe alertas y aprueba resúmenes),
 *        "cliente" (recibe el resumen semanal aprobado).
 */
import { EventEmitter } from 'node:events'
import { copyFileSync, existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { config } from './config.js'
import { q, ahoraISO, fechaLocal, transaccion } from './db.js'
import { extraerParte, redactarResumen, fmt } from './ia.js'
import { activaPorTipo, registrarEjecucion } from './automatizaciones.js'

export const eventos = new EventEmitter()
eventos.setMaxListeners(100)
const avisar = (tipo, datos = {}) => eventos.emit('cambio', { tipo, ...datos })
export const avisarCambio = avisar

// Canal de salida real (WhatsApp). Lo registra src/whatsapp.js cuando está conectado.
const salida = { enviarTexto: null, enviarImagen: null, conectado: () => false }
export function registrarSalidaWhatsApp(impl) {
    Object.assign(salida, impl)
}

const TEXTO_DEMO =
    'Buenas tardes, ingeniero. Le paso el parte de hoy de la obra Los Pinos. Hoy terminamos el tarrajeo del segundo piso. Faltó cemento, nos quedamos sin bolsas a media tarde. Vinieron tres obreros y el maestro. Mañana empezamos con las instalaciones eléctricas del segundo piso.'

// ------------------------------------------------------------------ mensajes

export function guardarMensaje({ chat, direccion, tipo = 'texto', texto = null, media = null, canal = 'simulador' }) {
    const r = q.run(
        'INSERT INTO mensajes (chat, direccion, tipo, texto, media, canal, creado_en) VALUES (?,?,?,?,?,?,?)',
        chat,
        direccion,
        tipo,
        texto,
        media ? JSON.stringify(media) : null,
        canal,
        ahoraISO()
    )
    avisar('mensaje', { chat })
    return Number(r.lastInsertRowid)
}

/** El sistema responde a un chat: queda en el simulador y, si hay WhatsApp, también se envía. */
async function responder(chat, texto, { numero = null, imagenes = [] } = {}) {
    guardarMensaje({ chat, direccion: 'entrante', texto, media: imagenes.length ? imagenes.map((i) => `/fotos/${basename(i)}`) : null, canal: 'sistema' })
    const destino = numero || (chat === 'dueno' ? config.duenoWhatsapp : chat === 'cliente' ? config.clienteWhatsapp : null)
    if (destino && salida.conectado()) {
        try {
            for (const img of imagenes) await salida.enviarImagen(destino, img, '')
            await salida.enviarTexto(destino, texto)
        } catch (e) {
            console.warn(`[whatsapp] no se pudo enviar a ${chat}: ${e.message}`)
        }
    }
}

// ------------------------------------------------------------------ obra y tablero

export const obraPorDefecto = () => q.get('SELECT * FROM obras ORDER BY id LIMIT 1')
export const etapasDe = (obraId) => q.all('SELECT * FROM etapas WHERE obra_id = ? ORDER BY orden', obraId)

export function avanceGlobal(etapas) {
    const pesoTotal = etapas.reduce((s, e) => s + e.peso, 0) || 1
    return etapas.reduce((s, e) => s + e.peso * e.avance, 0) / pesoTotal
}

/** % que la etapa debería tener hoy según el cronograma (lineal entre inicio y fin). */
export function avanceEsperado(etapa, hoy = fechaLocal()) {
    if (!etapa.inicio_plan || !etapa.fin_plan) return null
    if (hoy < etapa.inicio_plan) return 0
    if (hoy >= etapa.fin_plan) return 100
    const ini = new Date(etapa.inicio_plan).getTime()
    const fin = new Date(etapa.fin_plan).getTime()
    return Math.round(((new Date(hoy).getTime() - ini) / (fin - ini)) * 100)
}

function parteConFotos(p) {
    return {
        ...p,
        datos: JSON.parse(p.datos_json),
        cambios: p.cambios_json ? JSON.parse(p.cambios_json) : [],
        fotos: q.all('SELECT id, archivo, descripcion FROM fotos WHERE parte_id = ? ORDER BY id', p.id).map((f) => ({ ...f, url: `/fotos/${f.archivo}` })),
    }
}

export function tablero(obraId) {
    const obra = q.get('SELECT * FROM obras WHERE id = ?', obraId)
    if (!obra) return null
    const hoy = fechaLocal()
    const etapas = etapasDe(obraId).map((e) => {
        const esperado = avanceEsperado(e, hoy)
        let estado = e.avance >= 100 ? 'terminada' : e.avance > 0 ? 'en_curso' : 'pendiente'
        if (e.avance < 100 && esperado !== null && esperado - e.avance >= 20) estado = 'atrasada'
        return { ...e, esperado, estado }
    })
    const partes = q.all('SELECT * FROM partes WHERE obra_id = ? ORDER BY fecha DESC, id DESC', obraId).map(parteConFotos)
    const alertas = q.all("SELECT * FROM alertas WHERE obra_id = ? ORDER BY estado = 'abierta' DESC, id DESC LIMIT 30", obraId)
    const resumen = q.get('SELECT * FROM resumenes WHERE obra_id = ? ORDER BY id DESC LIMIT 1', obraId)
    const fotosPendientes = q.get('SELECT COUNT(*) n FROM fotos WHERE obra_id = ? AND parte_id IS NULL', obraId).n
    return {
        obra,
        hoy,
        avanceGlobal: Math.round(avanceGlobal(etapas) * 10) / 10,
        avanceEsperadoGlobal: Math.round(avanceGlobal(etapas.map((e) => ({ ...e, avance: e.esperado ?? 0 })))),
        etapas,
        partes,
        alertas,
        resumen: resumen ? { ...resumen, fotos: JSON.parse(resumen.fotos_json || '[]').map((a) => `/fotos/${a}`) } : null,
        kpis: {
            partes: partes.length,
            ultimoParte: partes[0]?.fecha ?? null,
            alertasAbiertas: alertas.filter((a) => a.estado === 'abierta').length,
            etapasTerminadas: etapas.filter((e) => e.avance >= 100).length,
            etapasTotal: etapas.length,
            fotos: q.get('SELECT COUNT(*) n FROM fotos WHERE obra_id = ?', obraId).n,
            fotosPendientes,
        },
    }
}

// ------------------------------------------------------------------ fotos

/** Recibe una foto del maestro. Si ya hay un parte de hoy reciente, se adjunta; si no, queda pendiente. */
export function recibirFoto({ rutaTemporal, remitente = 'maestro', canal = 'simulador', descripcion = null, obraId = obraPorDefecto().id, silencioso = false }) {
    const ext = (extname(rutaTemporal) || '.jpg').toLowerCase()
    const archivo = `obra${obraId}-${Date.now()}-${Math.floor(Math.random() * 1e4)}${ext}`
    copyFileSync(rutaTemporal, join(config.dataDir, 'fotos', archivo))
    const hace2h = new Date(Date.now() - 2 * 3600e3).toISOString()
    const parteReciente = q.get('SELECT id FROM partes WHERE obra_id = ? AND fecha = ? AND creado_en >= ? AND origen != ? ORDER BY id DESC LIMIT 1', obraId, fechaLocal(), hace2h, 'demo')
    q.run('INSERT INTO fotos (obra_id, parte_id, archivo, descripcion, remitente, creado_en) VALUES (?,?,?,?,?,?)', obraId, parteReciente?.id ?? null, archivo, descripcion, remitente, ahoraISO())
    guardarMensaje({ chat: 'maestro', direccion: 'saliente', tipo: 'imagen', texto: descripcion, media: [`/fotos/${archivo}`], canal })
    avisar('foto', { obraId })
    return { archivo, adjuntadaA: parteReciente?.id ?? null, silencioso }
}

/** Recordatorio de parte (lo dispara el programador de automatizaciones). */
export async function recordarParte(auto, obraId) {
    const obra = q.get('SELECT * FROM obras WHERE id = ?', obraId)
    const quien = auto.destinatario === 'residente' ? `Ing. ${obra.residente?.replace(/^Ing\.\s*/, '') || 'residente'}` : obra.maestro || 'maestro'
    await responder('maestro', `⏰ ${quien}, aún no recibo el parte de hoy de *${obra.nombre}*. Mándeme una nota de voz con lo que hicieron, el personal, los materiales que faltaron y lo que toca mañana, más 2 o 3 fotos. ¡Gracias!`)
    return `Recordatorio enviado a ${quien}`
}

export async function confirmarFotos(n, adjuntadaA, numero) {
    const pendientes = q.get('SELECT COUNT(*) n FROM fotos WHERE parte_id IS NULL').n
    const texto = adjuntadaA
        ? `${n === 1 ? 'Foto agregada' : `${n} fotos agregadas`} al parte de hoy.`
        : `${n === 1 ? 'Foto recibida' : `${n} fotos recibidas`} (${pendientes} en espera). Ahora mándeme la nota de voz con el parte del día.`
    await responder('maestro', texto, { numero })
}

// ------------------------------------------------------------------ parte diario

/**
 * Procesa un parte del maestro (texto o nota de voz).
 * @returns {Promise<{parteId:number, datos:object, alertas:object[], respuesta:string}>}
 */
export async function recibirParte({ texto = null, rutaAudio = null, remitente = 'maestro', canal = 'simulador', numero = null, obraId = obraPorDefecto().id, mensajeYaGuardado = false }) {
    const obra = q.get('SELECT * FROM obras WHERE id = ?', obraId)
    let audioGuardado = null
    if (rutaAudio) {
        audioGuardado = `audio-${Date.now()}${extname(rutaAudio) || '.ogg'}`
        copyFileSync(rutaAudio, join(config.dataDir, 'audios', audioGuardado))
        if (!mensajeYaGuardado) guardarMensaje({ chat: 'maestro', direccion: 'saliente', tipo: 'audio', media: [`/audios/${audioGuardado}`], canal })
    } else if (!mensajeYaGuardado) {
        guardarMensaje({ chat: 'maestro', direccion: 'saliente', texto, canal })
    }
    avisar('procesando', { etapa: rutaAudio ? 'transcribiendo' : 'analizando' })

    // 1) Transcripción
    let motorTranscripcion = null
    if (rutaAudio) {
        try {
            if (!config.whisper) throw new Error('WHISPER=0')
            const { transcribir } = await import('./transcribir.js')
            const r = await transcribir(rutaAudio)
            texto = r.texto
            motorTranscripcion = r.motor
        } catch (e) {
            console.warn('[transcripción] no disponible:', e.message)
            if (!config.mock && config.whisper) {
                await responder('maestro', 'No pude transcribir la nota de voz. ¿Me lo puede escribir en un mensaje de texto?', { numero })
                throw e
            }
            texto = TEXTO_DEMO
            motorTranscripcion = 'transcripción de respaldo (Whisper no disponible)'
        }
        avisar('transcripcion', { texto })
    }
    if (!texto || !texto.trim()) throw new Error('Parte vacío')

    // 2) Extracción con IA
    avisar('procesando', { etapa: 'analizando' })
    const etapas = etapasDe(obraId)
    const fecha = fechaLocal()
    const fotosPend = q.all('SELECT * FROM fotos WHERE obra_id = ? AND parte_id IS NULL ORDER BY id', obraId)
    const { datos, motor } = await extraerParte({
        texto,
        obra,
        etapas,
        fecha,
        fotos: fotosPend.map((f) => ({ ruta: join(config.dataDir, 'fotos', f.archivo), mime: /\.png$/i.test(f.archivo) ? 'image/png' : 'image/jpeg' })),
    })

    // 3) Guardar parte, actualizar avance por etapa y generar alertas (transacción)
    const { parteId, cambios, alertas } = transaccion(() => {
        const cambios = []
        for (const a of datos.avance_etapas) {
            const e = etapas.find((x) => x.clave === a.clave)
            if (!e) continue
            const nuevo = Math.max(e.avance, a.porcentaje) // un parte nunca reduce el avance
            if (nuevo !== e.avance) {
                cambios.push({ etapa: e.nombre, clave: e.clave, antes: e.avance, despues: nuevo })
                q.run('UPDATE etapas SET avance = ?, actualizado = ? WHERE id = ?', nuevo, ahoraISO(), e.id)
                e.avance = nuevo
            }
        }
        const r = q.run(
            `INSERT INTO partes (obra_id, fecha, creado_en, origen, remitente, tipo_entrada, transcripcion, datos_json, cambios_json, resumen, motor_ia, motor_transcripcion, audio)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            obraId,
            datos.fecha,
            ahoraISO(),
            canal,
            remitente,
            rutaAudio ? 'voz' : 'texto',
            texto,
            JSON.stringify(datos),
            JSON.stringify(cambios),
            datos.resumen,
            motor,
            motorTranscripcion,
            audioGuardado
        )
        const parteId = Number(r.lastInsertRowid)
        q.run('UPDATE fotos SET parte_id = ? WHERE obra_id = ? AND parte_id IS NULL', parteId, obraId)
        const alertas = generarAlertas({ obraId, parteId, datos, etapas })
        return { parteId, cambios, alertas }
    })
    avisar('parte', { obraId, parteId, cambios })

    // 4) Respuesta al maestro
    const nFotos = fotosPend.length
    const lineas = [`Parte del ${fmt(datos.fecha)} registrado.`]
    for (const c of cambios) lineas.push(`• ${c.etapa}: ${Math.round(c.antes)} % → ${Math.round(c.despues)} %`)
    if (!cambios.length && datos.actividades.length) lineas.push(`• ${datos.actividades.length} actividad(es) registradas`)
    if (datos.personal.total) lineas.push(`• Personal: ${datos.personal.total}`)
    if (nFotos) lineas.push(`• ${nFotos} foto(s) adjuntas`)
    if (datos.materiales_faltantes.length) lineas.push(`Faltante de ${datos.materiales_faltantes.map((m) => m.material).join(', ')}: ya avisé al dueño.`)
    if (datos.proximos_pasos.length) lineas.push(`Mañana: ${datos.proximos_pasos[0]}`)
    lineas.push('¡Gracias, maestro!')
    const respuesta = lineas.join('\n')
    await responder('maestro', respuesta, { numero })

    // 5) Alerta inmediata al dueño (automatización "alerta_dueno", se puede apagar en el panel)
    const autoAlerta = activaPorTipo('alerta_dueno')[0]
    if (alertas.length && autoAlerta) {
        const txt = [`*Alerta de obra – ${obra.nombre}*`, ...alertas.map((a) => `• ${a.titulo}${a.detalle ? `: ${a.detalle}` : ''}`), '', 'Detalle en el tablero de la obra.'].join('\n')
        await responder('dueno', txt)
        registrarEjecucion(autoAlerta.id, 'ok', `Aviso al dueño: ${alertas.map((a) => a.titulo).join(', ')}`)
        avisar('automatizacion')
    }
    return { parteId, datos, cambios, alertas, respuesta, motor, motorTranscripcion, texto }
}

function generarAlertas({ obraId, parteId, datos, etapas }) {
    const creadas = []
    const crear = (tipo, severidad, titulo, detalle, clave) => {
        if (clave && q.get("SELECT id FROM alertas WHERE obra_id = ? AND clave = ? AND estado = 'abierta'", obraId, clave)) return
        const r = q.run('INSERT INTO alertas (obra_id, parte_id, tipo, severidad, titulo, detalle, clave, creado_en) VALUES (?,?,?,?,?,?,?,?)', obraId, parteId, tipo, severidad, titulo, detalle, clave, ahoraISO())
        creadas.push({ id: Number(r.lastInsertRowid), tipo, severidad, titulo, detalle })
    }
    for (const m of datos.materiales_faltantes) {
        crear('faltante', m.urgencia || 'alta', `Falta ${m.material}`, [m.cantidad, m.detalle].filter(Boolean).join(' – ') || 'Reportado en el parte de hoy', `faltante:${m.material.toLowerCase()}:${datos.fecha}`)
    }
    // Evita alertas duplicadas: una incidencia o un retraso causados por el mismo faltante no generan otra alerta
    const mats = datos.materiales_faltantes.map((m) => m.material.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
    const porFaltante = (txt) => {
        const t = String(txt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        return mats.some((m) => t.includes(m.split(' ')[0])) || (mats.length && /falta(nte)? de material|sin material/.test(t))
    }
    for (const i of datos.incidencias) if (!porFaltante(i.descripcion)) crear('incidencia', i.gravedad, 'Incidencia en obra', i.descripcion, null)
    if (datos.retraso.hay_retraso && !porFaltante(datos.retraso.motivo)) crear('retraso', 'media', 'Posible retraso', datos.retraso.motivo || 'Indicado en el parte', `retraso-parte:${datos.fecha}`)
    // Comparación contra el cronograma
    const hoy = fechaLocal()
    for (const e of etapas) {
        const esp = avanceEsperado(e, hoy)
        if (esp !== null && e.avance < 100 && esp - e.avance >= 25) {
            crear('retraso', esp - e.avance >= 40 ? 'alta' : 'media', `Retraso en ${e.nombre}`, `Avance real ${Math.round(e.avance)} % vs. ${esp} % planificado a hoy`, `retraso:${e.clave}`)
        }
    }
    return creadas
}

export function atenderAlerta(id) {
    q.run("UPDATE alertas SET estado = 'atendida', atendida_en = ? WHERE id = ?", ahoraISO(), id)
    avisar('alerta')
}

// ------------------------------------------------------------------ resumen semanal

export async function generarResumenSemanal(obraId = obraPorDefecto().id) {
    const obra = q.get('SELECT * FROM obras WHERE id = ?', obraId)
    const hasta = fechaLocal()
    const d = new Date(`${hasta}T12:00:00`)
    d.setDate(d.getDate() - 6)
    const desde = fechaLocal(d)
    const etapas = etapasDe(obraId)
    const partes = q.all('SELECT * FROM partes WHERE obra_id = ? AND fecha BETWEEN ? AND ? ORDER BY fecha, id', obraId, desde, hasta).map(parteConFotos)
    // Avance al inicio de la semana: se descuentan los cambios registrados en los partes de la semana
    const inicio = etapas.map((e) => ({ ...e }))
    for (const p of [...partes].reverse()) for (const c of p.cambios) {
        const e = inicio.find((x) => x.clave === c.clave)
        if (e) e.avance = Math.min(e.avance, c.antes)
    }
    const global = avanceGlobal(etapas)
    const globalInicio = avanceGlobal(inicio)
    // 3 fotos: las más recientes de partes distintos
    const fotos = []
    for (const p of [...partes].reverse()) {
        if (p.fotos[0]) fotos.push(p.fotos[0].archivo)
        if (fotos.length === 3) break
    }
    if (fotos.length < 3) for (const f of q.all('SELECT archivo FROM fotos WHERE obra_id = ? ORDER BY id DESC LIMIT 6', obraId)) if (fotos.length < 3 && !fotos.includes(f.archivo)) fotos.push(f.archivo)

    const { texto, motor } = await redactarResumen({ obra, partes, avanceGlobal: global, avanceInicioSemana: globalInicio, etapas, desde, hasta })
    const r = q.run(
        "INSERT INTO resumenes (obra_id, desde, hasta, texto, avance, fotos_json, estado, motor_ia, creado_en) VALUES (?,?,?,?,?,?, 'borrador', ?, ?)",
        obraId,
        desde,
        hasta,
        texto,
        Math.round(global * 10) / 10,
        JSON.stringify(fotos),
        motor,
        ahoraISO()
    )
    const id = Number(r.lastInsertRowid)
    avisar('resumen', { id })
    await responder('dueno', `Borrador del resumen semanal para ${obra.cliente} listo (${Math.round(global)} % de avance, 3 fotos).\n\n${texto}\n\nResponda *ENVIAR* para mandarlo al cliente, o edítelo en el tablero.`)
    return q.get('SELECT * FROM resumenes WHERE id = ?', id)
}

export async function enviarResumen(id, textoEditado = null) {
    const res = id ? q.get('SELECT * FROM resumenes WHERE id = ?', id) : q.get("SELECT * FROM resumenes WHERE estado = 'borrador' ORDER BY id DESC LIMIT 1")
    if (!res) throw new Error('No hay un resumen en borrador para enviar')
    if (res.estado === 'enviado') throw new Error('Ese resumen ya fue enviado')
    const texto = (textoEditado ?? res.texto).trim()
    q.run("UPDATE resumenes SET texto = ?, estado = 'enviado', enviado_en = ? WHERE id = ?", texto, ahoraISO(), res.id)
    const imagenes = JSON.parse(res.fotos_json || '[]').map((a) => join(config.dataDir, 'fotos', a)).filter(existsSync)
    await responder('cliente', texto, { imagenes })
    await responder('dueno', `Resumen semanal enviado al cliente${config.clienteWhatsapp && salida.conectado() ? ' por WhatsApp' : ' (simulador)'}.`)
    avisar('resumen', { id: res.id })
    return q.get('SELECT * FROM resumenes WHERE id = ?', res.id)
}

// ------------------------------------------------------------------ entrada de texto genérica

/** Punto de entrada para cualquier texto (WhatsApp o simulador). */
export async function recibirTexto({ chat, texto, canal = 'simulador', numero = null }) {
    const t = texto.trim()
    if (chat === 'dueno') {
        guardarMensaje({ chat, direccion: 'saliente', texto: t, canal })
        if (/^(enviar|env[ií]a|env[ií]alo|ok,? enviar|s[ií],? enviar)(?=$|[\s,.!])/i.test(t)) {
            try {
                await enviarResumen(null)
            } catch (e) {
                await responder('dueno', `${e.message}. Escriba *RESUMEN* para generar uno nuevo.`, { numero })
            }
        } else if (/^resumen( semanal)?$/i.test(t)) {
            await generarResumenSemanal()
        } else {
            // Cualquier otra cosa: COPILOTO IA (consultas y cambios en lenguaje natural)
            avisar('procesando', { chat: 'dueno' })
            const { preguntarCopiloto } = await import('./copiloto.js')
            const r = await preguntarCopiloto(canal === 'whatsapp' ? 'whatsapp-dueno' : 'simulador-dueno', t)
            await responder('dueno', r.respuesta, { numero })
        }
        return null
    }
    if (chat === 'cliente') {
        guardarMensaje({ chat, direccion: 'saliente', texto: t, canal })
        await responder('dueno', `El cliente respondió: "${t}"`)
        return null
    }
    // maestro: un saludo corto recibe ayuda; un texto con contenido es un parte
    if (t.split(/\s+/).length < 5 && !/termin|avanz|falt|obrer/i.test(t)) {
        guardarMensaje({ chat: 'maestro', direccion: 'saliente', texto: t, canal })
        await responder('maestro', 'Hola, maestro. Al final del día mándeme las fotos y una nota de voz contando qué hicieron, cuánta gente vino, qué material faltó y qué toca mañana. Yo armo el parte.', { numero })
        return null
    }
    return recibirParte({ texto: t, canal, numero })
}

export { TEXTO_DEMO }
