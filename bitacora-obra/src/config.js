/**
 * Configuración. Lee variables de:
 *   1) gestor-obra/.env (opcional, tiene prioridad)
 *   2) el .env compartido de la carpeta Soluciones (dos niveles arriba)
 * Nunca imprime el valor de la clave.
 */
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function cargarEnv(ruta) {
    if (!existsSync(ruta)) return false
    for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
        const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
        if (!m) continue
        let valor = m[2].trim()
        if ((valor.startsWith('"') && valor.endsWith('"')) || (valor.startsWith("'") && valor.endsWith("'"))) valor = valor.slice(1, -1)
        if (process.env[m[1]] === undefined) process.env[m[1]] = valor
    }
    return true
}

const envLocal = cargarEnv(join(raiz, '.env'))
// El .env de la raíz del repositorio (en Docker las variables llegan por env_file).
const envCompartido = cargarEnv(resolve(raiz, '..', '.env'))

const e = process.env
const tieneClave = Boolean(e.DEEPSEEK_API_KEY && e.DEEPSEEK_API_KEY.trim())

export const config = {
    raiz,
    port: Number(e.PORT_OBRA || e.PORT || 3102),
    dataDir: resolve(raiz, e.DATA_DIR || 'data'),
    mock: e.MOCK === '1' || !tieneClave,
    motivoMock: e.MOCK === '1' ? 'MOCK=1' : !tieneClave ? 'no se encontró DEEPSEEK_API_KEY' : null,
    deepseek: {
        apiKey: tieneClave ? e.DEEPSEEK_API_KEY.trim() : null,
        baseUrl: (e.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
        // Documentación oficial (dic. 2026): "deepseek-flash" acepta texto e imágenes;
        // "deepseek-v4-pro" solo texto. Ambos compatibles con el formato OpenAI.
        model: e.DEEPSEEK_MODEL || 'deepseek-flash',
        vision: e.DEEPSEEK_VISION !== '0',
    },
    whisper: e.WHISPER !== '0',
    whisperModel: e.WHISPER_MODEL || 'onnx-community/whisper-small',
    whisperDtype: e.WHISPER_DTYPE || 'q8',
    ffmpegPath: e.FFMPEG_PATH || 'ffmpeg',
    whatsapp: e.WHATSAPP === '1',
    duenoWhatsapp: (e.DUENO_WHATSAPP || '').replace(/\D/g, ''),
    clienteWhatsapp: (e.CLIENTE_WHATSAPP || '').replace(/\D/g, ''),
    envLocal,
    envCompartido,
}

for (const sub of ['', 'fotos', 'audios', 'modelos']) mkdirSync(join(config.dataDir, sub), { recursive: true })
