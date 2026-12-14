/**
 * Transcripción local y gratuita con Whisper (transformers.js + ONNX Runtime).
 * No requiere Python ni compilar nada: el modelo se descarga una sola vez
 * desde Hugging Face a data/modelos y luego funciona sin internet.
 * ffmpeg convierte cualquier audio (ogg/opus de WhatsApp, webm del navegador, mp3, wav)
 * a PCM 16 kHz mono, que es lo que espera Whisper.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { config } from './config.js'

let asrPromise = null

function cargarModelo() {
    if (!asrPromise) {
        asrPromise = (async () => {
            const { pipeline, env } = await import('@huggingface/transformers')
            env.cacheDir = join(config.dataDir, 'modelos')
            env.allowLocalModels = true
            console.log(`[whisper] cargando modelo ${config.whisperModel} (la primera vez se descarga)...`)
            const t0 = Date.now()
            const asr = await pipeline('automatic-speech-recognition', config.whisperModel, { dtype: config.whisperDtype })
            console.log(`[whisper] modelo listo en ${((Date.now() - t0) / 1000).toFixed(1)} s`)
            return asr
        })().catch((err) => {
            asrPromise = null
            throw err
        })
    }
    return asrPromise
}

export function audioAPcm(ruta) {
    return new Promise((resolve, reject) => {
        const ff = spawn(config.ffmpegPath, ['-loglevel', 'error', '-i', ruta, '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'])
        const partes = []
        let error = ''
        ff.stdout.on('data', (d) => partes.push(d))
        ff.stderr.on('data', (d) => (error += d))
        ff.on('error', (e) => reject(new Error(`No se pudo ejecutar ffmpeg (${e.message}). ¿Está instalado y en el PATH?`)))
        ff.on('close', (code) => {
            if (code !== 0) return reject(new Error(`ffmpeg terminó con código ${code}: ${error.trim()}`))
            const buf = Buffer.concat(partes)
            const copia = new ArrayBuffer(buf.length - (buf.length % 4))
            new Uint8Array(copia).set(buf.subarray(0, copia.byteLength))
            resolve(new Float32Array(copia))
        })
    })
}

/** Devuelve { texto, motor } o lanza error si whisper no está disponible. */
export async function transcribir(rutaAudio) {
    const asr = await cargarModelo()
    const audio = await audioAPcm(rutaAudio)
    const t0 = Date.now()
    const salida = await asr(audio, {
        language: 'spanish',
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
    })
    const texto = (Array.isArray(salida) ? salida.map((s) => s.text).join(' ') : salida.text).trim()
    console.log(`[whisper] ${(audio.length / 16000).toFixed(1)} s de audio transcritos en ${((Date.now() - t0) / 1000).toFixed(1)} s`)
    return { texto, motor: `whisper local (${config.whisperModel})` }
}

export function precargarWhisper() {
    return cargarModelo().then(() => true)
}
