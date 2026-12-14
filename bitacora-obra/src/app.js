/**
 * GESTOR DE AVANCES DE OBRA (bitácora de obra por WhatsApp)
 *
 * Basado en el starter "base-js-baileys-json" de BuilderBot
 * (https://github.com/codigoencasa/builderbot, licencia MIT, ver LICENSE-BUILDERBOT.md).
 * El src/app.js original creaba el bot con flujos de ejemplo y exponía endpoints HTTP;
 * aquí se conservó esa arquitectura (bot BuilderBot + Baileys + base JSON, ahora en src/whatsapp.js)
 * y se agregó: tablero web, simulador de chat, motor de partes con IA, copiloto y automatizaciones.
 *
 * Arranque: npm start  ->  http://localhost:3102
 */
import express from 'express'
import { existsSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from './config.js'
import { q } from './db.js'
import { sembrar } from './seed.js'
import * as motor from './motor.js'
import * as autos from './automatizaciones.js'
import { preguntarCopiloto, reiniciarCopiloto } from './copiloto.js'
import { iniciarWhatsApp, estadoWhatsApp, rutaQR } from './whatsapp.js'
import { iniciarOpenProject, opConfig, leerEstado as estadoOP } from './openproject.js'

const app = express()
app.use(express.json({ limit: '60mb' }))
// Panel complementario (copiloto, automatizaciones, WhatsApp). La página se entrega con los datos
// iniciales incrustados para que se vea completa desde el primer pintado (carga en frío).
const distWeb = join(config.raiz, 'public')
const chatDe = (chat) => q.all('SELECT * FROM (SELECT * FROM mensajes WHERE chat = ? ORDER BY id DESC LIMIT 80) ORDER BY id', chat).map((m) => ({ ...m, media: m.media ? JSON.parse(m.media) : null }))
const estadoGeneral = () => ({
    ia: config.mock ? { modo: 'MOCK', detalle: `Sin DeepSeek: reglas locales (${config.motivoMock})` } : { modo: 'DeepSeek', detalle: `${config.deepseek.model}${config.deepseek.vision ? ' (texto + imágenes)' : ''}` },
    asistente: config.mock ? 'Asistente en modo básico' : 'Asistente activo',
    transcripcion: config.whisper ? `Whisper local (${config.whisperModel.split('/').pop()})` : 'desactivada',
    notasDeVoz: config.whisper ? 'Notas de voz activas' : 'Notas de voz desactivadas',
    whatsapp: { estado: estadoWhatsApp.estado, detalle: estadoWhatsApp.detalle, numero: estadoWhatsApp.numero },
    obras: q.all('SELECT id, nombre FROM obras ORDER BY id'),
    openproject: { url: opConfig.url, proyectos: Object.fromEntries(Object.entries(estadoOP()?.proyectos || {}).map(([k, v]) => [k, `${opConfig.url}/projects/${v.identificador}`])) },
})
const paginaInicial = (req, res, next) => {
    const archivo = join(distWeb, 'index.html')
    if (!existsSync(archivo)) return next()
    let datos = null
    try {
        const estado = estadoGeneral()
        const obraId = estado.obras[0]?.id ?? null
        datos = { estado, obraId, tablero: obraId ? motor.tablero(obraId) : null, chats: { maestro: chatDe('maestro'), dueno: chatDe('dueno'), cliente: chatDe('cliente') } }
    } catch (e) {
        console.error('[inicio]', e.message)
    }
    const json = JSON.stringify(datos).replace(/</g, '\\u003c')
    res.set('Cache-Control', 'no-store')
    res.type('html').send(readFileSync(archivo, 'utf8').replace('<!--DATOS_INICIALES-->', `<script>window.__INICIAL__=${json}</script>`))
}
app.get(['/', '/index.html'], paginaInicial)
app.use(express.static(distWeb, { index: false }))
app.use('/vendor/tabler', express.static(join(config.raiz, 'node_modules', '@tabler', 'core', 'dist')))
app.use('/fotos', express.static(join(config.dataDir, 'fotos')))
app.use('/audios', express.static(join(config.dataDir, 'audios')))
app.use('/demo', express.static(join(config.raiz, 'demo')))

const tmpDir = join(config.dataDir, 'tmp')
mkdirSync(tmpDir, { recursive: true })
const guardarTmp = (base64, ext) => {
    const ruta = join(tmpDir, `sim-${Date.now()}-${Math.floor(Math.random() * 1e5)}.${ext}`)
    writeFileSync(ruta, Buffer.from(String(base64).replace(/^data:[^,]+,/, ''), 'base64'))
    return ruta
}
const envolver = (fn) => async (req, res) => {
    try {
        res.json(await fn(req, res))
    } catch (e) {
        console.error('[api]', e)
        res.status(500).json({ error: e.message })
    }
}

// ------------------------------------------------------------------ estado general

app.get(
    '/api/estado',
    envolver(estadoGeneral)
)
app.get('/api/whatsapp/qr', (req, res) => {
    const r = rutaQR()
    if (!r) return res.status(404).send('QR no disponible')
    res.sendFile(r)
})

// ------------------------------------------------------------------ tablero

app.get(
    '/api/obras/:id/tablero',
    envolver((req) => {
        const t = motor.tablero(Number(req.params.id))
        if (!t) throw new Error('Obra no encontrada')
        return t
    })
)
app.post('/api/alertas/:id/atender', envolver((req) => (motor.atenderAlerta(Number(req.params.id)), { ok: true })))
app.post('/api/obras/:id/resumen', envolver((req) => motor.generarResumenSemanal(Number(req.params.id))))
app.post('/api/resumenes/:id/enviar', envolver((req) => motor.enviarResumen(Number(req.params.id), req.body?.texto ?? null)))

// ------------------------------------------------------------------ simulador de chat (mismo motor que WhatsApp)

app.get('/api/chat/:chat', envolver((req) => chatDe(req.params.chat)))

app.post(
    '/api/sim/texto',
    envolver(async (req) => {
        const { chat = 'maestro', texto } = req.body || {}
        const r = await motor.recibirTexto({ chat, texto: String(texto || '') })
        return { ok: true, parteId: r?.parteId ?? null, alertas: r?.alertas ?? [], cambios: r?.cambios ?? [] }
    })
)
app.post(
    '/api/sim/audio',
    envolver(async (req) => {
        const { base64, mime = 'audio/webm', demo = false } = req.body || {}
        const ruta = demo ? join(config.raiz, 'demo', 'nota-de-voz-demo.ogg') : guardarTmp(base64, /ogg/.test(mime) ? 'ogg' : /mp4|m4a|aac/.test(mime) ? 'm4a' : /wav/.test(mime) ? 'wav' : /mpeg|mp3/.test(mime) ? 'mp3' : 'webm')
        const r = await motor.recibirParte({ rutaAudio: ruta })
        return { ok: true, parteId: r.parteId, transcripcion: r.texto, motorTranscripcion: r.motorTranscripcion, motor: r.motor, cambios: r.cambios, alertas: r.alertas, datos: r.datos }
    })
)
app.post(
    '/api/sim/fotos',
    envolver(async (req) => {
        const { fotos = [], demo = false } = req.body || {}
        const rutas = demo
            ? readdirSync(join(config.raiz, 'demo', 'fotos')).filter((f) => /\.(jpe?g|png|webp|svg)$/i.test(f)).map((f) => join(config.raiz, 'demo', 'fotos', f))
            : fotos.map((f) => guardarTmp(f.base64, (f.nombre?.split('.').pop() || 'jpg').toLowerCase()))
        let adjuntadaA = null
        for (const ruta of rutas) adjuntadaA = motor.recibirFoto({ rutaTemporal: ruta }).adjuntadaA
        await motor.confirmarFotos(rutas.length, adjuntadaA)
        return { ok: true, n: rutas.length }
    })
)
app.post('/api/demo/reiniciar', envolver(async () => (await sembrar({ forzar: true }), reiniciarCopiloto(), motor.avisarCambio('reinicio'), { ok: true })))

// ------------------------------------------------------------------ copiloto

app.get('/api/copiloto', envolver(() => q.all("SELECT * FROM mensajes WHERE chat = 'copiloto' ORDER BY id DESC LIMIT 40").reverse()))
app.post(
    '/api/copiloto',
    envolver(async (req) => {
        const texto = String(req.body?.texto || '')
        motor.guardarMensaje({ chat: 'copiloto', direccion: 'saliente', texto, canal: 'panel' })
        const r = await preguntarCopiloto('panel', texto)
        motor.guardarMensaje({ chat: 'copiloto', direccion: 'entrante', texto: r.respuesta, canal: 'panel', media: r.herramientas?.length ? { herramientas: r.herramientas } : null })
        return r
    })
)

// ------------------------------------------------------------------ automatizaciones

app.get('/api/automatizaciones', envolver(() => autos.listar()))
app.post('/api/automatizaciones/:id', envolver((req) => autos.modificar(Number(req.params.id), req.body || {})))
app.post('/api/automatizaciones/:id/ejecutar', envolver((req) => autos.ejecutar(Number(req.params.id), { manual: true })))

// ------------------------------------------------------------------ eventos en vivo (SSE)

app.get('/api/eventos', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    res.write('retry: 2000\n\n')
    const enviar = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`)
    motor.eventos.on('cambio', enviar)
    const ping = setInterval(() => res.write(': ping\n\n'), 25000)
    req.on('close', () => {
        clearInterval(ping)
        motor.eventos.off('cambio', enviar)
    })
})

// ------------------------------------------------------------------ arranque

const main = async () => {
    await sembrar()
    autos.sembrarAutomatizaciones()
    autos.registrarAcciones({
        recordarParte: (a, obraId) => motor.recordarParte(a, obraId),
        generarResumen: async () => {
            const r = await motor.generarResumenSemanal()
            return `Borrador #${r.id} enviado al dueño para aprobación`
        },
        avisar: () => motor.avisarCambio('automatizacion'),
    })
    autos.iniciarProgramador()
    iniciarOpenProject(motor.eventos)
    const server = app.listen(config.port, () => {
        console.log('')
        console.log(`  Gestor de avances de obra listo en http://localhost:${config.port}`)
        console.log(`  IA: ${config.mock ? `MOCK (${config.motivoMock})` : `DeepSeek ${config.deepseek.model}`} | Transcripción: ${config.whisper ? 'Whisper local' : 'desactivada'} | WhatsApp: ${config.whatsapp ? 'activando (QR en el tablero)' : 'desactivado (WHATSAPP=1 para activar)'}`)
        console.log('')
    })
    server.on('error', (e) => {
        console.error(e.code === 'EADDRINUSE' ? `El puerto ${config.port} está ocupado. Cierre la otra instancia o cambie PORT_OBRA en .env.` : e)
        process.exit(1)
    })
    if (config.whatsapp) iniciarWhatsApp().catch((e) => console.warn('[whatsapp]', e.message))
    if (config.whisper && process.env.WHISPER_PRECARGA !== '0') {
        import('./transcribir.js')
            .then((m) => m.precargarWhisper())
            .catch((e) => console.warn('[whisper] no disponible:', e.message))
    }
}

main()
