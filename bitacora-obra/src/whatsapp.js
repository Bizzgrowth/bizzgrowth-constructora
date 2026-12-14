/**
 * WhatsApp por código QR con BuilderBot + Baileys (NO oficial).
 * Este archivo es la adaptación del src/app.js original del starter
 * "base-js-baileys-json" de BuilderBot (MIT, https://github.com/codigoencasa/builderbot):
 * se reemplazaron los flujos de ejemplo por flujos de bitácora de obra que llaman al MOTOR único.
 *
 * ADVERTENCIA: WhatsApp no autoriza clientes no oficiales; el número puede ser bloqueado.
 * Para producción use la API oficial de WhatsApp Business (Cloud API).
 */
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { config } from './config.js'
import { recibirFoto, confirmarFotos, recibirParte, recibirTexto, registrarSalidaWhatsApp } from './motor.js'

export const estadoWhatsApp = { activo: false, estado: 'desactivado', detalle: 'Active WHATSAPP=1 en .env para conectar por QR', qr: null, numero: null }

const rolDe = (numero) => {
    const n = String(numero || '').replace(/\D/g, '')
    if (config.duenoWhatsapp && n.endsWith(config.duenoWhatsapp.slice(-9))) return 'dueno'
    if (config.clienteWhatsapp && n.endsWith(config.clienteWhatsapp.slice(-9))) return 'cliente'
    return 'maestro'
}

export async function iniciarWhatsApp() {
    if (!config.whatsapp) return estadoWhatsApp
    estadoWhatsApp.activo = true
    estadoWhatsApp.estado = 'iniciando'
    estadoWhatsApp.detalle = 'Cargando BuilderBot + Baileys...'
    let bb, Database, Provider
    try {
        bb = await import('@builderbot/bot')
        ;({ JsonFileDB: Database } = await import('@builderbot/database-json'))
        ;({ BaileysProvider: Provider } = await import('@builderbot/provider-baileys'))
    } catch (e) {
        estadoWhatsApp.estado = 'error'
        estadoWhatsApp.detalle = `No se pudo cargar BuilderBot (${e.message}). Ejecute npm install.`
        console.warn('[whatsapp]', estadoWhatsApp.detalle)
        return estadoWhatsApp
    }
    const { createBot, createProvider, createFlow, addKeyword, EVENTS } = bb
    const carpetaTmp = join(config.dataDir, 'whatsapp-tmp')

    // Fotos: se guardan y quedan a la espera del parte (o se adjuntan al parte de hoy)
    let lotes = new Map()
    const fotoFlow = addKeyword(EVENTS.MEDIA).addAction(async (ctx, { provider }) => {
        const numero = ctx.from
        if (rolDe(numero) !== 'maestro') return
        const { mkdirSync } = await import('node:fs')
        mkdirSync(carpetaTmp, { recursive: true })
        const ruta = await provider.saveFile(ctx, { path: carpetaTmp })
        const caption = ctx?.message?.imageMessage?.caption || null
        const r = recibirFoto({ rutaTemporal: ruta, canal: 'whatsapp', descripcion: caption, remitente: numero })
        // Agrupa varias fotos seguidas en una sola confirmación
        const lote = lotes.get(numero) || { n: 0, timer: null, adjuntadaA: null }
        lote.n++
        lote.adjuntadaA = r.adjuntadaA
        clearTimeout(lote.timer)
        lote.timer = setTimeout(() => {
            lotes.delete(numero)
            confirmarFotos(lote.n, lote.adjuntadaA, numero).catch(() => {})
        }, 4000)
        lotes.set(numero, lote)
    })

    // Nota de voz: transcripción local + extracción con IA + tablero + alertas
    const vozFlow = addKeyword(EVENTS.VOICE_NOTE).addAction(async (ctx, { provider }) => {
        const numero = ctx.from
        if (rolDe(numero) !== 'maestro') return
        const { mkdirSync } = await import('node:fs')
        mkdirSync(carpetaTmp, { recursive: true })
        const ruta = await provider.saveFile(ctx, { path: carpetaTmp })
        await provider.sendText(`${numero}@s.whatsapp.net`, 'Recibido. Estoy armando el parte...').catch(() => {})
        try {
            await recibirParte({ rutaAudio: ruta, canal: 'whatsapp', remitente: numero, numero })
        } catch (e) {
            console.warn('[whatsapp] error procesando nota de voz:', e.message)
        }
    })

    // Texto: parte escrito (maestro) o comandos (dueño: AVANCE / RESUMEN / ENVIAR)
    const textoFlow = addKeyword(EVENTS.WELCOME).addAction(async (ctx) => {
        const numero = ctx.from
        try {
            await recibirTexto({ chat: rolDe(numero), texto: ctx.body || '', canal: 'whatsapp', numero })
        } catch (e) {
            console.warn('[whatsapp] error procesando texto:', e.message)
        }
    })

    const adapterFlow = createFlow([fotoFlow, vozFlow, textoFlow])
    const adapterProvider = createProvider(Provider, {
        name: 'bitacora',
        ...(process.env.WA_VERSION ? { version: process.env.WA_VERSION } : {}),
    })
    // El tablero ya corre en Express (puerto 3102): no abrimos el servidor HTTP propio del proveedor.
    adapterProvider.start = (_vendor, cb = () => null) => cb('')
    // JsonFileDB espera una ruta relativa a la carpeta de trabajo
    const adapterDB = new Database({ filename: relative(process.cwd(), join(config.dataDir, 'whatsapp-db.json')) })

    adapterProvider.on('require_action', () => {
        estadoWhatsApp.estado = 'qr'
        estadoWhatsApp.detalle = 'Escanee el QR desde WhatsApp > Dispositivos vinculados'
        estadoWhatsApp.qr = join(process.cwd(), 'bitacora.qr.png')
    })
    adapterProvider.on('ready', () => {
        estadoWhatsApp.estado = 'conectado'
        estadoWhatsApp.detalle = 'WhatsApp conectado'
        console.log('[whatsapp] conectado')
    })
    adapterProvider.on('host', (h) => (estadoWhatsApp.numero = h?.phone || null))
    adapterProvider.on('auth_failure', (e) => {
        estadoWhatsApp.estado = 'error'
        estadoWhatsApp.detalle = `Falló la autenticación: ${e?.message || e}`
    })

    const { httpServer } = await createBot({ flow: adapterFlow, provider: adapterProvider, database: adapterDB })
    httpServer(config.port) // solo inicia la conexión con WhatsApp (start() fue neutralizado arriba)

    registrarSalidaWhatsApp({
        conectado: () => estadoWhatsApp.estado === 'conectado',
        enviarTexto: (numero, texto) => adapterProvider.sendMessage(numero, texto, {}),
        enviarImagen: (numero, ruta, texto) => adapterProvider.sendImage(`${numero}@s.whatsapp.net`, ruta, texto),
    })
    console.log('[whatsapp] iniciando... abra el tablero y pulse el indicador de WhatsApp para ver el QR')
    return estadoWhatsApp
}

export const rutaQR = () => (estadoWhatsApp.qr && existsSync(estadoWhatsApp.qr) ? estadoWhatsApp.qr : null)
