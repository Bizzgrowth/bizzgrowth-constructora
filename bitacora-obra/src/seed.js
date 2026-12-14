/**
 * Datos demo: obra ficticia "Casa Los Pinos – 2 pisos", 10 etapas y 10 días de partes previos con fotos.
 * Las fechas se calculan respecto de HOY, así el tablero siempre luce actual.
 *   npm run seed      -> borra todo y vuelve a cargar la demo
 */
import { copyFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from './config.js'
import { q, fechaLocal, transaccion } from './db.js'
import { normalizarParte } from './ia.js'
import { sembrarAutomatizaciones } from './automatizaciones.js'

const sumarDias = (base, n) => {
    const d = new Date(`${base}T12:00:00`)
    d.setDate(d.getDate() + n)
    return fechaLocal(d)
}

/** Últimos n días hábiles (lunes a sábado) anteriores a hoy, del más antiguo al más reciente. */
function diasHabilesPrevios(hoy, n) {
    const out = []
    let d = sumarDias(hoy, -1)
    while (out.length < n) {
        if (new Date(`${d}T12:00:00`).getDay() !== 0) out.unshift(d)
        d = sumarDias(d, -1)
    }
    return out
}

const ETAPAS = [
    // clave, nombre, peso, inicio (días desde hoy), fin, avance inicial antes de los 10 partes
    ['preliminares', 'Obras preliminares y movimiento de tierras', 3, -125, -112, 100],
    ['cimentacion', 'Cimentación', 10, -112, -88, 100],
    ['estructura1', 'Estructura 1er piso (columnas, vigas y losa)', 15, -88, -62, 100],
    ['estructura2', 'Estructura 2do piso (columnas, vigas y losa)', 15, -62, -38, 100],
    ['muros', 'Muros de albañilería', 12, -52, -12, 92],
    ['tarrajeo', 'Tarrajeo (revoque) de muros', 10, -16, 4, 10],
    ['instalaciones', 'Instalaciones eléctricas y sanitarias', 12, -45, 20, 35],
    ['pisos', 'Contrapisos y pisos', 8, 2, 30, 0],
    ['carpinteria', 'Carpintería, puertas y ventanas', 7, 25, 55, 0],
    ['pintura', 'Pintura y acabados', 8, 45, 75, 0],
]

// Partes de los 10 días previos (texto como lo dictaría el maestro + datos estructurados)
const PARTES = [
    {
        texto: 'Buenas tardes, ingeniero. Hoy terminamos el asentado de ladrillo del segundo piso. Vinieron cinco obreros y el maestro. Usamos 1200 ladrillos y 15 bolsas de cemento. Mañana limpiamos y empezamos el tarrajeo del primer piso.',
        actividades: [['Terminamos el asentado de ladrillo del segundo piso', 'muros', 'terminado']],
        avance: { muros: 100 },
        personal: [['obrero', 5], ['maestro de obra', 1]],
        usados: [['ladrillo', '1200 unidades'], ['cemento', '15 bolsas']],
        proximos: ['Limpieza y empezar tarrajeo del primer piso'],
        fotos: [['01-muros-ladrillo', 'Muros del 2do piso terminados']],
    },
    {
        texto: 'Empezamos el tarrajeo de los muros interiores del primer piso, sala y comedor. Cuatro obreros y el maestro. Llegaron 6 metros cúbicos de arena gruesa.',
        actividades: [['Inicio del tarrajeo interior del primer piso (sala y comedor)', 'tarrajeo', 'iniciado']],
        avance: { tarrajeo: 18 },
        personal: [['obrero', 4], ['maestro de obra', 1]],
        usados: [['arena gruesa', '6 m³ recibidos']],
        proximos: ['Seguir con tarrajeo de cocina y baño del primer piso'],
        fotos: [['02-tarrajeo-muro', 'Tarrajeo sala 1er piso'], ['03-arena', 'Llegada de arena gruesa']],
    },
    {
        texto: 'Avanzamos el tarrajeo del primer piso en cocina y baño. El electricista pasó tuberías por los muros del segundo piso. Cinco personas en total.',
        actividades: [['Tarrajeo de cocina y baño del primer piso', 'tarrajeo', 'en_proceso'], ['Tubería eléctrica empotrada en muros del 2do piso', 'instalaciones', 'en_proceso']],
        avance: { tarrajeo: 26, instalaciones: 38 },
        personal: [['obrero', 3], ['electricista', 1], ['maestro de obra', 1]],
        usados: [['cemento', '10 bolsas'], ['tubo PVC eléctrico', '20 unidades']],
        proximos: ['Tarrajeo de dormitorio del primer piso'],
        fotos: [['04-cajas-electricas', 'Cajas y tubería eléctrica 2do piso']],
    },
    {
        texto: 'Hoy llovió en la mañana y empezamos tarde, como a las diez. Hicimos el tarrajeo del dormitorio del primer piso. Vinieron cuatro obreros.',
        actividades: [['Tarrajeo de dormitorio del primer piso', 'tarrajeo', 'en_proceso']],
        avance: { tarrajeo: 32 },
        personal: [['obrero', 4]],
        incidencias: [['Lluvia en la mañana: se empezó a trabajar a las 10:00', 'media']],
        clima: 'lluvia por la mañana',
        proximos: ['Terminar tarrajeo del primer piso'],
        fotos: [['05-lluvia-obra', 'Lluvia en obra']],
        alerta: { tipo: 'incidencia', severidad: 'media', titulo: 'Incidencia en obra', detalle: 'Lluvia en la mañana: se empezó a trabajar a las 10:00', estado: 'atendida' },
    },
    {
        texto: 'Terminamos el tarrajeo del primer piso. Vinieron cinco obreros y el maestro. Usamos 22 bolsas de cemento.',
        actividades: [['Tarrajeo del primer piso terminado', 'tarrajeo', 'en_proceso']],
        avance: { tarrajeo: 50 },
        personal: [['obrero', 5], ['maestro de obra', 1]],
        usados: [['cemento', '22 bolsas']],
        proximos: ['Empezar tarrajeo del segundo piso'],
        fotos: [['06-tarrajeo-terminado-1er-piso', 'Tarrajeo 1er piso terminado']],
    },
    {
        texto: 'Empezamos el tarrajeo del segundo piso por el dormitorio principal. El gasfitero instaló las tuberías de desagüe del baño del segundo piso.',
        actividades: [['Inicio del tarrajeo del segundo piso (dormitorio principal)', 'tarrajeo', 'en_proceso'], ['Tuberías de desagüe del baño del 2do piso', 'instalaciones', 'en_proceso']],
        avance: { tarrajeo: 55, instalaciones: 42 },
        personal: [['obrero', 4], ['gasfitero', 1]],
        usados: [['tubo PVC desagüe 4"', '6 unidades']],
        proximos: ['Seguir tarrajeo de dormitorios del segundo piso'],
        fotos: [['07-tarrajeo-interior', 'Tarrajeo dormitorio principal 2do piso']],
    },
    {
        texto: 'No llegó la arena fina, solo trabajamos medio día. Vinieron tres obreros.',
        actividades: [['Tarrajeo parcial en el segundo piso (medio día)', 'tarrajeo', 'en_proceso']],
        avance: { tarrajeo: 58 },
        personal: [['obrero', 3]],
        faltantes: [['arena fina', null, 'alta', 'No llegó la arena fina, se trabajó medio día']],
        retraso: 'Medio día perdido por falta de arena fina',
        proximos: ['Recibir arena fina y seguir con dormitorios 2 y 3'],
        fotos: [['08-acopio-arena', 'Zarandeo de la poca arena disponible']],
        alerta: { tipo: 'faltante', severidad: 'alta', titulo: 'Falta arena fina', detalle: 'No llegó la arena fina, se trabajó medio día', estado: 'atendida' },
    },
    {
        texto: 'Llegó la arena. Avanzamos el tarrajeo del segundo piso, dormitorios dos y tres. Cinco obreros y el maestro.',
        actividades: [['Tarrajeo de dormitorios 2 y 3 del segundo piso', 'tarrajeo', 'en_proceso']],
        avance: { tarrajeo: 64 },
        personal: [['obrero', 5], ['maestro de obra', 1]],
        usados: [['arena fina', '4 m³'], ['cemento', '18 bolsas']],
        proximos: ['Tarrajeo de escalera y pasadizo'],
        fotos: [['09-tarrajeo-detalle', 'Tarrajeo dormitorios 2 y 3']],
    },
    {
        texto: 'Hicimos el tarrajeo de la escalera y el pasadizo del segundo piso. El electricista colocó las cajas de pase. Cuatro obreros y el electricista.',
        actividades: [['Tarrajeo de escalera y pasadizo del 2do piso', 'tarrajeo', 'en_proceso'], ['Colocación de cajas de pase eléctricas', 'instalaciones', 'en_proceso']],
        avance: { tarrajeo: 68, instalaciones: 45 },
        personal: [['obrero', 4], ['electricista', 1]],
        usados: [['cemento', '12 bolsas'], ['cajas octogonales', '14 unidades']],
        proximos: ['Tarrajeo de baño y fachada posterior del segundo piso'],
        fotos: [['10-cableado', 'Cajas de pase 2do piso'], ['11-pasadizo', 'Pasadizo 2do piso']],
    },
    {
        texto: 'Avanzamos el tarrajeo del baño y de la fachada posterior del segundo piso, ya quedan pocos paños. Cuatro obreros y el maestro. Mañana terminamos el tarrajeo del segundo piso.',
        actividades: [['Tarrajeo de baño y fachada posterior del 2do piso', 'tarrajeo', 'en_proceso']],
        avance: { tarrajeo: 72 },
        personal: [['obrero', 4], ['maestro de obra', 1]],
        usados: [['cemento', '14 bolsas']],
        proximos: ['Terminar el tarrajeo del segundo piso'],
        fotos: [['12-fachada-andamio', 'Fachada posterior con andamio']],
    },
]

export async function sembrar({ forzar = false } = {}) {
    const hay = q.get('SELECT COUNT(*) n FROM obras').n
    if (hay && !forzar) return false
    const dirFotos = join(config.dataDir, 'fotos')
    transaccion(() => {
        for (const t of ['ejecuciones', 'automatizaciones', 'mensajes', 'resumenes', 'alertas', 'fotos', 'partes', 'etapas', 'obras']) q.run(`DELETE FROM ${t}`)
    })
    for (const dir of [dirFotos, join(config.dataDir, 'audios')]) for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true })

    const hoy = fechaLocal()
    const obraId = Number(
        q.run(
            'INSERT INTO obras (nombre, cliente, ubicacion, maestro, residente, constructora, fecha_inicio, fecha_fin, descripcion) VALUES (?,?,?,?,?,?,?,?,?)',
            'Casa Los Pinos – 2 pisos',
            'Familia Rivera',
            'Calle Los Pinos 245, Urb. Santa Rosa',
            'Maestro Julio Quispe',
            'Ing. Andrea Salas',
            'Constructora Horizonte S.A.C.',
            sumarDias(hoy, -125),
            sumarDias(hoy, 75),
            'Vivienda unifamiliar de 2 pisos, 180 m² construidos, sistema aporticado con albañilería.'
        ).lastInsertRowid
    )
    const avances = {}
    ETAPAS.forEach(([clave, nombre, peso, ini, fin, avance], i) => {
        avances[clave] = avance
        q.run('INSERT INTO etapas (obra_id, orden, clave, nombre, peso, inicio_plan, fin_plan, avance, actualizado) VALUES (?,?,?,?,?,?,?,?,?)', obraId, i + 1, clave, nombre, peso, sumarDias(hoy, ini), sumarDias(hoy, fin), avance, null)
    })
    const etapas = q.all('SELECT * FROM etapas WHERE obra_id = ? ORDER BY orden', obraId)
    const nombreDe = Object.fromEntries(etapas.map((e) => [e.clave, e.nombre]))
    const obra = q.get('SELECT * FROM obras WHERE id = ?', obraId)

    const dias = diasHabilesPrevios(hoy, PARTES.length)
    for (const [i, p] of PARTES.entries()) {
        const fecha = dias[i]
        const cambios = []
        for (const [clave, nuevo] of Object.entries(p.avance)) {
            cambios.push({ etapa: nombreDe[clave], clave, antes: avances[clave], despues: nuevo })
            avances[clave] = nuevo
        }
        const datos = normalizarParte(
            {
                obra: obra.nombre,
                fecha,
                actividades: p.actividades.map(([descripcion, clave, estado]) => ({ descripcion, etapa: nombreDe[clave], estado })),
                avance_etapas: Object.entries(p.avance).map(([clave, porcentaje]) => ({ etapa: nombreDe[clave], porcentaje })),
                personal: { total: p.personal.reduce((s, x) => s + x[1], 0), detalle: p.personal.map(([rol, cantidad]) => ({ rol, cantidad })) },
                materiales_usados: (p.usados || []).map(([material, cantidad]) => ({ material, cantidad })),
                materiales_faltantes: (p.faltantes || []).map(([material, cantidad, urgencia, detalle]) => ({ material, cantidad, urgencia, detalle })),
                incidencias: (p.incidencias || []).map(([descripcion, gravedad]) => ({ descripcion, gravedad })),
                clima: p.clima || null,
                proximos_pasos: p.proximos,
                retraso: { hay_retraso: Boolean(p.retraso), motivo: p.retraso || null },
                resumen: p.actividades.map((a) => a[0]).join('. ') + '.',
            },
            { obra, etapas, fecha }
        )
        const creado = new Date(`${fecha}T18:${String(10 + i * 3).padStart(2, '0')}:00`).toISOString()
        const parteId = Number(
            q.run(
                `INSERT INTO partes (obra_id, fecha, creado_en, origen, remitente, tipo_entrada, transcripcion, datos_json, cambios_json, resumen, motor_ia, motor_transcripcion)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
                obraId,
                fecha,
                creado,
                'demo',
                'maestro',
                'voz',
                p.texto,
                JSON.stringify(datos),
                JSON.stringify(cambios),
                datos.resumen,
                null,
                null
            ).lastInsertRowid
        )
        for (const [foto, pie] of p.fotos) {
            const archivo = `obra${obraId}-${fecha}-${foto}.jpg`
            copyFileSync(join(config.raiz, 'assets', 'fotos-demo', `${foto}.jpg`), join(dirFotos, archivo))
            q.run('INSERT INTO fotos (obra_id, parte_id, archivo, descripcion, remitente, creado_en) VALUES (?,?,?,?,?,?)', obraId, parteId, archivo, pie, 'maestro', creado)
        }
        if (p.alerta) {
            const a = p.alerta
            q.run('INSERT INTO alertas (obra_id, parte_id, tipo, severidad, titulo, detalle, estado, creado_en, atendida_en) VALUES (?,?,?,?,?,?,?,?,?)', obraId, parteId, a.tipo, a.severidad, a.titulo, a.detalle, a.estado, creado, creado)
        }
    }
    for (const [clave, avance] of Object.entries(avances)) q.run('UPDATE etapas SET avance = ? WHERE obra_id = ? AND clave = ?', avance, obraId, clave)

    // Conversación previa en el simulador (el parte de ayer)
    const ayer = PARTES[PARTES.length - 1]
    const ts = new Date(`${dias[dias.length - 1]}T18:40:00`).toISOString()
    const msg = (chat, direccion, texto, tipo = 'texto') => q.run('INSERT INTO mensajes (chat, direccion, tipo, texto, canal, creado_en) VALUES (?,?,?,?,?,?)', chat, direccion, tipo, texto, 'demo', ts)
    msg('maestro', 'saliente', ayer.texto)
    msg('maestro', 'entrante', `Parte del día registrado.\n• Tarrajeo (revoque) de muros: 68 % → 72 %\n• Personal: 5\nMañana: Terminar el tarrajeo del segundo piso\n¡Gracias, maestro!`)
    msg('dueno', 'entrante', 'Aquí recibirá las alertas de la obra Casa Los Pinos y los borradores del resumen semanal. Comandos: *AVANCE*, *RESUMEN*, *ENVIAR*.')
    msg('cliente', 'entrante', 'Hola, Familia Rivera. Por este medio le enviaremos cada semana el avance de su casa con fotos. Constructora Horizonte S.A.C.')

    // Segunda obra (más simple) para que el copiloto tenga con qué comparar
    const obra2 = Number(
        q.run(
            'INSERT INTO obras (nombre, cliente, ubicacion, maestro, residente, constructora, fecha_inicio, fecha_fin, descripcion) VALUES (?,?,?,?,?,?,?,?,?)',
            'Local comercial Av. Central',
            'Inversiones Central S.R.L.',
            'Av. Central 1020',
            'Maestro Pedro Huamán',
            'Ing. Andrea Salas',
            'Constructora Horizonte S.A.C.',
            sumarDias(hoy, -60),
            sumarDias(hoy, 60),
            'Local comercial de 1 piso, 120 m².'
        ).lastInsertRowid
    )
    ;[
        ['preliminares', 'Obras preliminares', 5, -60, -52, 100],
        ['cimentacion', 'Cimentación', 15, -52, -35, 100],
        ['estructura1', 'Estructura (columnas, vigas y techo)', 25, -35, -5, 60],
        ['muros', 'Muros de albañilería', 15, -15, 15, 10],
        ['instalaciones', 'Instalaciones eléctricas y sanitarias', 15, -5, 30, 0],
        ['pisos', 'Pisos', 10, 25, 45, 0],
        ['pintura', 'Pintura y acabados', 15, 40, 60, 0],
    ].forEach(([clave, nombre, peso, ini, fin, avance], i) =>
        q.run('INSERT INTO etapas (obra_id, orden, clave, nombre, peso, inicio_plan, fin_plan, avance) VALUES (?,?,?,?,?,?,?,?)', obra2, i + 1, clave, nombre, peso, sumarDias(hoy, ini), sumarDias(hoy, fin), avance)
    )
    q.run(
        'INSERT INTO alertas (obra_id, tipo, severidad, titulo, detalle, clave, estado, creado_en) VALUES (?,?,?,?,?,?,?,?)',
        obra2,
        'retraso',
        'alta',
        'Retraso en Estructura (columnas, vigas y techo)',
        'Avance real 60 % vs. 100 % planificado a hoy (falta encofrado del techo)',
        'retraso:estructura1',
        'abierta',
        new Date().toISOString()
    )
    sembrarAutomatizaciones()

    console.log(`[demo] Obra "${obra.nombre}" cargada con ${etapas.length} etapas y ${PARTES.length} partes (${dias[0]} a ${dias[dias.length - 1]}).`)
    return true
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    sembrar({ forzar: process.argv.includes('--force') }).then((r) => {
        if (!r) console.log('Ya hay datos. Use "npm run seed" (con --force) para reiniciar la demo.')
    })
}
