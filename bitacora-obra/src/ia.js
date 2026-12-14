/**
 * IA: extracción del parte diario en JSON estricto y redacción del resumen semanal.
 * - Con DEEPSEEK_API_KEY: API de DeepSeek (formato OpenAI, /chat/completions,
 *   response_format json_object, modo "thinking" desactivado para respuestas rápidas).
 * - Sin clave o con MOCK=1: extractor heurístico local (reglas en español) y plantillas.
 */
import { readFileSync } from 'node:fs'
import { config } from './config.js'

// ---------------------------------------------------------------- utilidades

const sinTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
const NUMEROS = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20 }
const aNumero = (t) => (/^\d+$/.test(t) ? Number(t) : NUMEROS[t] ?? null)
const clamp = (n, a = 0, b = 100) => Math.max(a, Math.min(b, n))

// Palabras clave por etapa (claves usadas en la semilla y recomendadas para obras reales).
export const CLAVES_ETAPA = {
    preliminares: /limpieza del terreno|trazo|replanteo|excavaci|movimiento de tierra|obras preliminares/,
    cimentacion: /cimient|zapata|cimentaci|platea/,
    estructura1: /(columna|viga|losa|encofra|vaciado|techo|aligerado)[^.]{0,40}(primer|1er|1 piso|planta baja)/,
    estructura2: /(columna|viga|losa|encofra|vaciado|techo|aligerado)[^.]{0,40}(segundo|2do|2 piso|planta alta)/,
    muros: /muro|ladrillo|asentado|albanil|tabique/,
    tarrajeo: /tar+a[jh]e|revoque|enlucid|panete|tarraje/,
    instalaciones: /instalacion|electric|sanitari|tuberi|cablead|desague|agua fria|agua caliente|punto de luz/,
    pisos: /contrapiso|ceramic|porcelanat|enchap|piso laminado|zocalo/,
    carpinteria: /puerta|ventana|carpinter|marco|vidrio/,
    pintura: /pintur|empaste|acabado|imprimante/,
}
const MATERIALES = /(cemento|arena|piedra|hormigon|ladrillo|fierro|varilla|acero|alambre|clavo|tubo|tuberia|cable|yeso|pintura|ceramic|madera|agua|aditivo|mezcla|concreto|bolsa)/

function etapaDeFrase(frase, etapas) {
    const claves = new Set(etapas.map((e) => e.clave))
    // Estructura con piso explícito tiene prioridad
    for (const clave of ['estructura2', 'estructura1']) if (claves.has(clave) && CLAVES_ETAPA[clave].test(frase)) return clave
    for (const [clave, re] of Object.entries(CLAVES_ETAPA)) {
        if (clave.startsWith('estructura')) continue
        if (claves.has(clave) && re.test(frase)) return clave
    }
    return null
}

// ---------------------------------------------------------------- extractor heurístico (MOCK)

export function extraerHeuristico({ texto, obra, etapas, fecha }) {
    const original = texto.trim()
    const t = sinTildes(original.toLowerCase())
    const frases = t
        .split(/(?<=[.;!?])\s+|\n+|,\s*(?=(?:manana|falto|faltaron|vinieron|vino|hubo|tuvimos|se acabo|no llego|llovio|hoy)\b)/)
        .map((f) => f.trim())
        .filter(Boolean)
    const etapaPor = Object.fromEntries(etapas.map((e) => [e.clave, e]))

    const actividades = []
    const avances = new Map()
    const proximos = []
    const faltantes = []
    const usados = []
    const incidencias = []
    const personal = { total: 0, detalle: [] }
    let retraso = { hay_retraso: false, motivo: null }
    let clima = null

    for (const f of frases) {
        // Próximos pasos
        const mProx = f.match(/\b(manana|pasado manana|la proxima semana|el lunes|vamos a|toca|nos toca)\b(.*)/)
        if (mProx) {
            // conservar tildes: se recupera la frase del texto original
            const idx = sinTildes(original.toLowerCase()).indexOf(f)
            const fraseOrig = idx >= 0 ? original.slice(idx, idx + f.length) : f
            proximos.push(limpiarPaso(fraseOrig))
            continue
        }
        // Faltantes de material
        const mFalta = f.match(/(falto|faltaron|faltan|falta|se acabo|se acabaron|no llego|no llegaron|nos quedamos sin|sin stock de)\s+(?:el |la |los |las |de |del )?([^.,;]+)/)
        if (mFalta && MATERIALES.test(mFalta[2] + ' ' + f)) {
            const mat = (mFalta[2].match(MATERIALES) || [mFalta[2]])[0]
            if (!faltantes.some((x) => x.material === mat)) {
                const iF = sinTildes(original.toLowerCase()).indexOf(f)
                faltantes.push({ material: mat, cantidad: null, urgencia: /cemento|concreto|fierro|acero/.test(mat) ? 'alta' : 'media', detalle: capitalizar((iF >= 0 ? original.slice(iF, iF + f.length) : f).replace(/[.;]+$/, '')) })
            }
            continue
        }
        if (/nos quedamos sin|sin bolsas|se acabo/.test(f) && faltantes.length) continue
        // Personal
        const reP = /(\d+|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\s+(obreros?|peones?|operarios?|ayudantes?|oficiales?|trabajadores?|personas?|albaniles?|gasfiteros?|electricistas?|sobreros?)/g
        let mp
        let huboPersonal = false
        while ((mp = reP.exec(f))) {
            const n = aNumero(mp[1])
            if (!n) continue
            let rol = mp[2].replace(/(?<=[lnr])es$|s$/, '').replace(/^sobrero$/, 'obrero')
            if (/^peo?n$/.test(rol)) rol = 'peón'
            if (/^albanil/.test(rol)) rol = 'albañil'
            if (/^oficial/.test(rol)) rol = 'oficial'
            personal.detalle.push({ rol, cantidad: n })
            personal.total += n
            huboPersonal = true
        }
        if (/(y|con) el maestro|maestro de obra (vino|estuvo)/.test(f)) {
            personal.detalle.push({ rol: 'maestro de obra', cantidad: 1 })
            personal.total += 1
            huboPersonal = true
        }
        if (huboPersonal && !etapaDeFrase(f, etapas)) continue
        // Incidencias y clima
        if (/llovi|lluvia/.test(f)) clima = 'lluvia'
        if (/accident|herid|se cayo|rotura|se rompio|robo|no vino|no vinieron|paraliz|problema|demora|corte de (luz|agua)|lluvia|llovio/.test(f)) {
            incidencias.push({ descripcion: capitalizar(f), gravedad: /accident|herid|robo|paraliz/.test(f) ? 'alta' : 'media' })
        }
        if (/atras|retras|demora|no avanzamos|paraliz|no se pudo/.test(f)) retraso = { hay_retraso: true, motivo: capitalizar(f) }
        // Materiales usados: "usamos 20 bolsas de cemento"
        const reU = /(\d+)\s+(bolsas?|m3|metros cubicos|varillas?|millares?|ladrillos?|kilos?|kg|galones?|latas?)\s+de\s+([a-z]+)/g
        let mu
        while ((mu = reU.exec(f))) usados.push({ material: mu[3], cantidad: `${mu[1]} ${mu[2]}` })
        // Actividades y avance por etapa
        const clave = etapaDeFrase(f, etapas)
        if (clave) {
            const etapa = etapaPor[clave]
            const actual = avances.get(clave) ?? etapa.avance
            let nuevo = actual
            let estado = 'en_proceso'
            const mPct = f.match(/(\d{1,3})\s*(%|por ciento)/)
            if (mPct) nuevo = clamp(Number(mPct[1]))
            else if (/terminamos|acabamos|culminamos|concluimos|finalizamos|quedo listo|quedo terminado|se termino/.test(f)) {
                if (/primer piso|1er piso|planta baja/.test(f) && /tar+a|instal|pisos|pintur|muro/.test(f)) nuevo = Math.max(actual, 50)
                else nuevo = 100
                estado = nuevo >= 100 ? 'terminado' : 'en_proceso'
            } else if (/empezamos|iniciamos|comenzamos|arrancamos/.test(f)) {
                nuevo = Math.max(actual, 5)
                estado = 'iniciado'
            } else if (/avanzamos|seguimos|continuamos|estamos con|trabajamos|hicimos/.test(f)) {
                nuevo = Math.min(95, actual + 10)
            }
            avances.set(clave, clamp(Math.round(nuevo)))
            const idx = sinTildes(original.toLowerCase()).indexOf(f)
            actividades.push({ descripcion: capitalizar((idx >= 0 ? original.slice(idx, idx + f.length) : f).replace(/^(hoy|ya)\s+/i, '').replace(/[.;]+$/, '')), etapa: etapa.nombre, estado })
        }
    }

    const fechaParte = /\bayer\b/.test(t) ? fechaRelativa(fecha, -1) : fecha
    const avance_etapas = [...avances.entries()].map(([clave, porcentaje]) => ({ etapa: etapaPor[clave].nombre, porcentaje }))
    const resumen = [
        actividades.length ? actividades.map((a) => a.descripcion.replace(/\.$/, '')).join('; ') : 'Parte sin actividades identificadas',
        personal.total ? `${personal.total} personas en obra` : null,
        faltantes.length ? `Faltó ${faltantes.map((f) => f.material).join(', ')}` : null,
    ]
        .filter(Boolean)
        .join('. ')
    return normalizarParte(
        {
            obra: obra.nombre,
            fecha: fechaParte,
            actividades,
            avance_etapas,
            personal,
            materiales_usados: usados,
            materiales_faltantes: faltantes,
            incidencias,
            clima,
            proximos_pasos: proximos,
            retraso,
            observaciones_fotos: null,
            resumen: capitalizar(resumen) + '.',
        },
        { obra, etapas, fecha }
    )
}

function limpiarPaso(f) {
    return capitalizar(f.replace(/^(y\s+)?(mañana|manana)\s+(empezamos|vamos|seguimos|toca|hacemos)?\s*(con\s+)?/i, (m, y, man, verbo) => (verbo ? `${verbo} ` : '')).replace(/[.;]+$/, '').trim())
}
const capitalizar = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)
function fechaRelativa(iso, dias) {
    const d = new Date(`${iso}T12:00:00`)
    d.setDate(d.getDate() + dias)
    return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------- normalización / validación estricta

const arr = (x) => (Array.isArray(x) ? x : x ? [x] : [])
const str = (x) => (x === null || x === undefined ? null : String(x).trim() || null)

/** Fuerza el esquema exacto, descarta campos desconocidos y mapea etapas a las existentes. */
export function normalizarParte(d, { obra, etapas, fecha }) {
    const buscarEtapa = (nombre) => {
        if (!nombre) return null
        const n = sinTildes(String(nombre).toLowerCase())
        return (
            etapas.find((e) => sinTildes(e.nombre.toLowerCase()) === n) ||
            etapas.find((e) => e.clave === n) ||
            etapas.find((e) => n.includes(sinTildes(e.nombre.toLowerCase())) || sinTildes(e.nombre.toLowerCase()).includes(n)) ||
            etapas.find((e) => etapaDeFrase(n, [e]))
        )
    }
    const sev = (x, def = 'media') => (['alta', 'media', 'baja'].includes(String(x).toLowerCase()) ? String(x).toLowerCase() : def)
    const fechaOk = /^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha)) ? d.fecha : fecha
    const avance_etapas = []
    for (const a of arr(d.avance_etapas)) {
        const e = buscarEtapa(a?.etapa)
        const p = Number(a?.porcentaje)
        if (e && Number.isFinite(p)) avance_etapas.push({ etapa: e.nombre, clave: e.clave, porcentaje: clamp(Math.round(p)) })
    }
    const detalle = arr(d.personal?.detalle)
        .map((p) => ({ rol: str(p?.rol) || 'obrero', cantidad: Math.max(0, Math.round(Number(p?.cantidad) || 0)) }))
        .filter((p) => p.cantidad > 0)
    const total = Math.max(Number(d.personal?.total) || 0, detalle.reduce((s, p) => s + p.cantidad, 0))
    return {
        obra: obra.nombre,
        fecha: fechaOk,
        actividades: arr(d.actividades)
            .map((a) => (typeof a === 'string' ? { descripcion: a } : a))
            .map((a) => ({
                descripcion: str(a?.descripcion) || '',
                etapa: buscarEtapa(a?.etapa)?.nombre || null,
                estado: ['terminado', 'en_proceso', 'iniciado'].includes(a?.estado) ? a.estado : 'en_proceso',
            }))
            .filter((a) => a.descripcion),
        avance_etapas,
        personal: { total, detalle },
        materiales_usados: arr(d.materiales_usados)
            .map((m) => (typeof m === 'string' ? { material: m } : m))
            .map((m) => ({ material: str(m?.material), cantidad: str(m?.cantidad) }))
            .filter((m) => m.material),
        materiales_faltantes: arr(d.materiales_faltantes)
            .map((m) => (typeof m === 'string' ? { material: m } : m))
            .map((m) => ({ material: str(m?.material), cantidad: str(m?.cantidad), urgencia: sev(m?.urgencia, 'alta'), detalle: str(m?.detalle) }))
            .filter((m) => m.material),
        incidencias: arr(d.incidencias)
            .map((i) => (typeof i === 'string' ? { descripcion: i } : i))
            .map((i) => ({ descripcion: str(i?.descripcion), gravedad: sev(i?.gravedad) }))
            .filter((i) => i.descripcion),
        clima: str(d.clima),
        proximos_pasos: arr(d.proximos_pasos).map(str).filter(Boolean),
        retraso: { hay_retraso: Boolean(d.retraso?.hay_retraso), motivo: str(d.retraso?.motivo) },
        observaciones_fotos: str(d.observaciones_fotos),
        resumen: str(d.resumen) || '',
    }
}

// ---------------------------------------------------------------- DeepSeek

async function deepseek(messages, { json = false, maxTokens = 1500 } = {}) {
    const res = await fetch(`${config.deepseek.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.deepseek.apiKey}` },
        body: JSON.stringify({
            model: config.deepseek.model,
            messages,
            temperature: 0.2,
            max_tokens: maxTokens,
            thinking: { type: 'disabled' },
            ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.timeout(90000),
    })
    if (!res.ok) {
        const cuerpo = (await res.text()).slice(0, 300)
        throw new Error(`DeepSeek respondió ${res.status}: ${cuerpo}`)
    }
    const data = await res.json()
    return data.choices?.[0]?.message?.content ?? ''
}

const ESQUEMA = `{
  "obra": "string",
  "fecha": "AAAA-MM-DD",
  "actividades": [{"descripcion": "string", "etapa": "nombre exacto de una etapa de la lista o null", "estado": "terminado|en_proceso|iniciado"}],
  "avance_etapas": [{"etapa": "nombre exacto de una etapa de la lista", "porcentaje": 0}],
  "personal": {"total": 0, "detalle": [{"rol": "string", "cantidad": 0}]},
  "materiales_usados": [{"material": "string", "cantidad": "string o null"}],
  "materiales_faltantes": [{"material": "string", "cantidad": "string o null", "urgencia": "alta|media|baja", "detalle": "string"}],
  "incidencias": [{"descripcion": "string", "gravedad": "alta|media|baja"}],
  "clima": "string o null",
  "proximos_pasos": ["string"],
  "retraso": {"hay_retraso": false, "motivo": "string o null"},
  "observaciones_fotos": "string o null",
  "resumen": "una oración en español"
}`

export async function extraerParte({ texto, obra, etapas, fecha, fotos = [] }) {
    if (config.mock) return { datos: extraerHeuristico({ texto, obra, etapas, fecha }), motor: 'reglas locales (sin DeepSeek)' }
    const listaEtapas = etapas.map((e) => `- ${e.nombre}: ${Math.round(e.avance)} % actual (plan ${e.inicio_plan} a ${e.fin_plan})`).join('\n')
    const system = `Eres el asistente de una constructora que convierte el parte diario hablado de un maestro de obra en datos estructurados.
Responde SOLO con un objeto JSON válido (json) que siga exactamente este esquema, sin texto adicional:
${ESQUEMA}
Reglas:
- "porcentaje" es el avance ACUMULADO total de la etapa (0-100) después de este día, no el avance del día. Incluye solo etapas mencionadas.
- Si una etapa abarca 2 pisos y terminan el segundo cuando el primero ya estaba listo, la etapa queda en 100.
- Si solo dicen que avanzaron, estima un incremento prudente (5-15 puntos) sobre el avance actual. Nunca bajes el avance actual.
- Usa los nombres de etapa EXACTOS de la lista. Los faltantes de material siempre van en "materiales_faltantes".
- "retraso.hay_retraso" es true si el parte indica atraso, paralización o un faltante que impide trabajar.
- No dupliques: un faltante de material va SOLO en "materiales_faltantes" (no lo repitas como incidencia). "incidencias" es para lluvia, accidentes, ausencias, daños, etc.
- "rol" en singular (obrero, maestro de obra, electricista). "obra" = nombre de la obra tal como aparece arriba.
- Corrige errores evidentes de transcripción (por ejemplo "tarajeo" = "tarrajeo", "sobreros" = "obreros").
- Si no se menciona la fecha, usa ${fecha}. Escribe en español con ortografía correcta.`
    const user = `Obra: ${obra.nombre} (${obra.ubicacion || ''})
Fecha de hoy: ${fecha}
Etapas y avance actual:
${listaEtapas}

Transcripción del parte del maestro de obra:
"""${texto}"""${fotos.length ? `\n\nSe adjuntan ${fotos.length} foto(s) del día: describe brevemente lo que se ve en "observaciones_fotos".` : ''}`
    let content = user
    if (fotos.length && config.deepseek.vision) {
        content = [{ type: 'text', text: user }]
        for (const f of fotos.slice(0, 3)) {
            try {
                const b64 = readFileSync(f.ruta).toString('base64')
                content.push({ type: 'image_url', image_url: { url: `data:${f.mime || 'image/jpeg'};base64,${b64}` } })
            } catch {
                /* foto ilegible: se omite */
            }
        }
    }
    const mensajes = [
        { role: 'system', content: system },
        { role: 'user', content },
    ]
    let ultimoError
    for (let intento = 1; intento <= 2; intento++) {
        try {
            const salida = await deepseek(mensajes, { json: true })
            const datos = JSON.parse(salida.replace(/^```(?:json)?|```$/g, '').trim())
            return { datos: normalizarParte(datos, { obra, etapas, fecha }), motor: `DeepSeek (${config.deepseek.model})` }
        } catch (e) {
            ultimoError = e
            console.warn(`[ia] intento ${intento} falló: ${e.message}`)
            // Si falló con imágenes, reintentar solo con texto
            if (Array.isArray(mensajes[1].content)) mensajes[1] = { role: 'user', content: user }
        }
    }
    console.warn('[ia] usando extractor local de respaldo:', ultimoError?.message)
    return { datos: extraerHeuristico({ texto, obra, etapas, fecha }), motor: 'reglas locales (respaldo: DeepSeek no respondió)' }
}

// ---------------------------------------------------------------- Resumen semanal

export async function redactarResumen({ obra, partes, avanceGlobal, avanceInicioSemana, etapas, desde, hasta }) {
    const terminadas = etapas.filter((e) => e.avance >= 100).map((e) => e.nombre)
    const enCurso = etapas.filter((e) => e.avance > 0 && e.avance < 100).map((e) => `${e.nombre} (${Math.round(e.avance)} %)`)
    const actividades = partes.flatMap((p) => p.datos.actividades.map((a) => a.descripcion))
    const proximos = partes.length ? partes[partes.length - 1].datos.proximos_pasos : []
    if (config.mock) {
        const delta = Math.round(avanceGlobal - avanceInicioSemana)
        const destacados = [...new Set(actividades)].slice(-4)
        const texto = [
            `Hola, ${obra.cliente}. Le compartimos el avance de su obra *${obra.nombre}* de la semana del ${fmt(desde)} al ${fmt(hasta)}.`,
            ``,
            `*Avance general: ${Math.round(avanceGlobal)} %*${delta > 0 ? ` (+${delta} puntos esta semana)` : ''}.`,
            ``,
            `Lo más destacado de la semana:`,
            ...destacados.map((a) => `• ${a.replace(/\.$/, '')}.`),
            enCurso.length ? `` : null,
            enCurso.length ? `Etapas en curso: ${enCurso.join(', ')}.` : null,
            proximos.length ? `Próximos pasos: ${proximos.join('; ').replace(/\.$/, '')}.` : null,
            ``,
            `Le adjuntamos 3 fotos de los trabajos. Cualquier consulta, estamos a su disposición.`,
            `Saludos cordiales,`,
            `${obra.constructora}`,
        ]
            .filter((x) => x !== null)
            .join('\n')
        return { texto, motor: 'plantilla local (sin DeepSeek)' }
    }
    const system = `Eres el coordinador de una constructora y escribes por WhatsApp al cliente dueño de la vivienda.
Redacta un resumen semanal amable, claro y profesional en español (máximo 170 palabras), sin tecnicismos innecesarios y sin emoji.
Incluye: saludo con el nombre del cliente, avance general en %, 3 a 4 logros de la semana en viñetas (•), etapas en curso y próximos pasos.
No menciones problemas internos de personal ni culpes a nadie; si hubo faltantes de material, menciónalo solo si afecta al plazo y de forma tranquilizadora.
No inventes datos que no estén en la información. Usa *negritas* de WhatsApp solo para el avance general. Termina indicando que se adjuntan 3 fotos y firma como ${obra.constructora}.`
    const user = JSON.stringify(
        {
            obra: obra.nombre,
            cliente: obra.cliente,
            semana: { desde, hasta },
            avance_general_actual: Math.round(avanceGlobal),
            avance_general_inicio_semana: Math.round(avanceInicioSemana),
            etapas_terminadas: terminadas,
            etapas_en_curso: enCurso,
            partes_de_la_semana: partes.map((p) => ({ fecha: `${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][new Date(`${p.fecha}T12:00:00`).getDay()]} ${p.fecha}`, resumen: p.datos.resumen, actividades: p.datos.actividades.map((a) => a.descripcion), faltantes: p.datos.materiales_faltantes.map((m) => m.material), incidencias: p.datos.incidencias.map((i) => i.descripcion) })),
            proximos_pasos: proximos,
        },
        null,
        1
    )
    try {
        const texto = await deepseek(
            [
                { role: 'system', content: system },
                { role: 'user', content: user },
            ],
            { maxTokens: 700 }
        )
        return { texto: texto.trim(), motor: `DeepSeek (${config.deepseek.model})` }
    } catch (e) {
        console.warn('[ia] resumen con DeepSeek falló, uso plantilla:', e.message)
        const prev = config.mock
        config.mock = true
        try {
            const r = await redactarResumen({ obra, partes, avanceGlobal, avanceInicioSemana, etapas, desde, hasta })
            return { ...r, motor: 'plantilla local (respaldo)' }
        } finally {
            config.mock = prev
        }
    }
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export function fmt(iso) {
    const [a, m, d] = iso.split('-').map(Number)
    return `${d} ${MESES[m - 1]}`
}
