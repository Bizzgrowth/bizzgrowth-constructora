/**
 * npm run openproject
 * Instala (o arranca) OpenProject Community en Docker (contenedor horizonte-openproject, puerto 8102),
 * lo configura para Constructora Horizonte (idioma, tipos, equipo con foto, tema, proyectos)
 * y carga las obras con sus etapas, partes diarios con fotos y alertas desde el gestor (SQLite).
 * Se puede ejecutar varias veces: lo que ya existe se conserva.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '../../src/config.js'
import { q } from '../../src/db.js'
import { sembrar } from '../../src/seed.js'
import { opConfig, op, leerEstado, guardarEstado, sincronizar, fechasParaAtrasar, loginDe, crearVistas } from '../../src/openproject.js'

const CONTENEDOR = 'horizonte-openproject'
const IMAGEN = process.env.OPENPROJECT_IMAGEN || 'openproject/openproject:16'
const PUERTO = Number(process.env.OPENPROJECT_PUERTO || 8102)
const CLAVE_ADMIN = process.env.OPENPROJECT_ADMIN_CLAVE || ''
if (!CLAVE_ADMIN) { console.error('Defina OPENPROJECT_ADMIN_CLAVE (y OPENPROJECT_API_CLAVE) en el .env antes de cargar OpenProject.'); process.exit(1) }
const CLAVE_EQUIPO = process.env.OPENPROJECT_EQUIPO_CLAVE || CLAVE_ADMIN
const PANEL = `http://localhost:${config.port}`
const raiz = config.raiz
const tmp = join(config.dataDir, 'openproject-tmp')
mkdirSync(tmp, { recursive: true })

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const paso = (t) => console.log(`\n== ${t}`)

// 1) Contenedor
paso('Contenedor de OpenProject')
const existe = spawnSync('docker', ['inspect', CONTENEDOR], { encoding: 'utf8' }).status === 0
if (!existe) {
    docker(
        'run', '-d', '--name', CONTENEDOR, '--restart', 'unless-stopped',
        '-p', `${PUERTO}:80`,
        '-e', `OPENPROJECT_SECRET_KEY_BASE=${process.env.OPENPROJECT_SECRET || 'horizonte-' + Math.random().toString(36).slice(2) + Date.now()}`,
        '-e', `OPENPROJECT_HOST__NAME=localhost:${PUERTO}`,
        '-e', 'OPENPROJECT_HTTPS=false',
        '-e', 'OPENPROJECT_DEFAULT__LANGUAGE=es',
        '-e', 'OPENPROJECT_SEED_LOCALE=es',
        '-e', 'OPENPROJECT_SEED__LOCALE=es',
        '-e', `OPENPROJECT_SEED__ADMIN__USER__PASSWORD=${CLAVE_ADMIN}`,
        '-e', 'OPENPROJECT_SEED__ADMIN__USER__PASSWORD__RESET=false',
        '-e', 'OPENPROJECT_SEED__ADMIN__USER__NAME=Carlos Mendoza',
        '-e', 'OPENPROJECT_SEED__ADMIN__USER__MAIL=gerencia@horizonte.local',
        '-e', `OPENPROJECT_AUTHENTICATION_GLOBAL__BASIC__AUTH_USER=${opConfig.usuario}`,
        '-e', `OPENPROJECT_AUTHENTICATION_GLOBAL__BASIC__AUTH_PASSWORD=${opConfig.clave}`,
        '-v', 'horizonte-op-pgdata:/var/openproject/pgdata',
        '-v', 'horizonte-op-assets:/var/openproject/assets',
        IMAGEN
    )
    console.log(`Contenedor ${CONTENEDOR} creado (${IMAGEN}).`)
} else if (docker('inspect', '-f', '{{.State.Running}}', CONTENEDOR) !== 'true') {
    docker('start', CONTENEDOR)
    console.log('Contenedor arrancado.')
} else console.log('Contenedor ya en marcha.')

paso(`Esperando a OpenProject en ${opConfig.url} (la primera vez tarda varios minutos)`)
for (let i = 0; ; i++) {
    try {
        const r = await fetch(`${opConfig.url}/api/v3`)
        if ([200, 401].includes(r.status)) break
        if (i % 6 === 0) console.log('  … HTTP', r.status)
    } catch (e) {
        if (i % 6 === 0) console.log('  … iniciando')
    }
    if (i > 180) throw new Error('OpenProject no respondió en 30 minutos')
    await esperar(10000)
}
console.log('OpenProject responde.')

// 2) Datos de entrada para la configuración
paso('Configuración (idioma, tipos, equipo, tema, proyectos)')
await sembrar({ forzar: false })
const obras = q.all('SELECT * FROM obras ORDER BY id')
const slug = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
const FOTOS = { 'andrea.salas': 'andrea-salas.jpg', 'julio.quispe': 'julio-quispe.jpg', 'pedro.huaman': 'pedro-huaman.jpg' }
const personas = new Map()
const agregar = (nombreCompleto, cargo) => {
    const login = loginDe(nombreCompleto)
    if (personas.has(login)) return login
    const partes = nombreCompleto.replace(/^(Ing\.|Maestro|Arq\.)\s+/i, '').split(/\s+/)
    personas.set(login, { login, nombre: partes[0], apellido: partes.slice(1).join(' ') || cargo, correo: `${login}@horizonte.local`, clave: CLAVE_EQUIPO, foto: FOTOS[login] ? `/tmp/horizonte/equipo/${FOTOS[login]}` : null })
    return login
}
const entrada = {
    personas: [],
    dueno: { nombre: 'Carlos', apellido: 'Mendoza', foto: null },
    obras: obras.map((o) => {
        const res = agregar(o.residente, 'Residente')
        const mae = agregar(o.maestro, 'Maestro')
        return {
            obra_id: o.id,
            identificador: slug(o.nombre),
            nombre: o.nombre,
            descripcion: [
                `**Cliente:** ${o.cliente}  `,
                `**Dirección:** ${o.ubicacion}  `,
                `**Residente:** ${o.residente} · **Maestro de obra:** ${o.maestro}  `,
                `**Plazo:** ${o.fecha_inicio} a ${o.fecha_fin}`,
                '',
                o.descripcion || '',
                '',
                `Los partes diarios llegan por WhatsApp (nota de voz y fotos) y se registran aquí solos. Copiloto, automatizaciones y WhatsApp: [abrir el panel de Horizonte](${PANEL}).`,
            ].join('\n'),
            miembros: [[res, 'admin'], [mae, 'miembro'], ['bitacora.horizonte', 'admin']],
            wiki: [
                '# Copiloto y WhatsApp',
                '',
                `El panel de Horizonte complementa este proyecto: [abrir el panel](${PANEL}).`,
                '',
                '- **Copiloto:** pregunte en lenguaje natural («¿qué obras tienen retraso?») o pida cambios («marca pintura al 80 %»); todo cambio pide confirmación.',
                '- **Automatizaciones:** recordatorio diario del parte, alerta inmediata al dueño y resumen semanal al cliente.',
                '- **WhatsApp:** el maestro manda fotos y una nota de voz; el parte aparece aquí con sus fotos y el avance de cada etapa.',
            ].join('\n'),
        }
    }),
    colores: {
        'primary-button-color': '#F97316',
        'accent-color': '#C2410C',
        'header-bg-color': '#1C2127',
        'header-item-font-color': '#FFFFFF',
        'header-item-font-hover-color': '#FFFFFF',
        'header-item-bg-hover-color': '#2A3139',
        'header-border-bottom-color': '#1C2127',
        'main-menu-bg-color': '#1C2127',
        'main-menu-bg-selected-background': '#2A3139',
        'main-menu-bg-hover-background': '#262D35',
        'main-menu-font-color': '#D4D4D8',
        'main-menu-selected-font-color': '#FFFFFF',
        'main-menu-hover-font-color': '#FFFFFF',
        'main-menu-border-color': '#1C2127',
    },
}
personas.set('bitacora.horizonte', { login: 'bitacora.horizonte', nombre: 'Bitácora', apellido: 'Horizonte', correo: 'bitacora@horizonte.local', clave: CLAVE_EQUIPO, foto: '/tmp/horizonte/logo-cuadrado.png' })
entrada.personas = [...personas.values()]
writeFileSync(join(tmp, 'entrada.json'), JSON.stringify(entrada, null, 2))

// Logo (horizontal para la cabecera) y favicon a partir del logo compartido con el cotizador
const sharp = (await import('sharp')).default
const logoSvg = join(raiz, '..', 'cotizador', 'public', 'marca', 'horizonte-logo.svg')
const logoLocal = existsSync(logoSvg) ? logoSvg : join(raiz, 'assets', 'marca', 'horizonte-logo.svg')
await sharp(logoLocal, { density: 400 }).resize(256, 256).png().toFile(join(tmp, 'favicon.png'))
await sharp(logoLocal, { density: 400 }).resize(256, 256).png().toFile(join(tmp, 'logo-cuadrado.png'))
const icono = await sharp(logoLocal, { density: 400 }).resize(88, 88).png().toBuffer()
const texto = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="420" height="100"><text x="0" y="66" font-family="Segoe UI, Arial, sans-serif" font-size="50" font-weight="700" fill="#FFFFFF" letter-spacing="-0.5">Horizonte</text></svg>`)
await sharp({ create: { width: 460, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: icono, left: 0, top: 6 }, { input: texto, left: 106, top: 0 }])
    .png()
    .toFile(join(tmp, 'logo.png'))

docker('exec', CONTENEDOR, 'bash', '-c', 'rm -rf /tmp/horizonte && mkdir -p /tmp/horizonte/equipo')
for (const f of ['entrada.json', 'logo.png', 'favicon.png', 'logo-cuadrado.png']) docker('cp', join(tmp, f), `${CONTENEDOR}:/tmp/horizonte/${f}`)
docker('cp', join(raiz, 'scripts', 'openproject', 'configurar.rb'), `${CONTENEDOR}:/tmp/horizonte/configurar.rb`)
for (const f of Object.values(FOTOS)) docker('cp', join(raiz, 'assets', 'equipo', f), `${CONTENEDOR}:/tmp/horizonte/equipo/${f}`)
docker('exec', CONTENEDOR, 'bash', '-c', 'chmod -R a+rwX /tmp/horizonte && chown -R app:app /var/openproject/assets')

const rails = (script) => {
    const r = spawnSync('docker', ['exec', '-u', 'app', '-w', '/app', CONTENEDOR, 'bash', '-lc', `bundle exec rails runner ${script}`], { encoding: 'utf8', maxBuffer: 50e6 })
    const out = (r.stdout || '') + (r.stderr || '')
    return out
}
const salidaRb = rails('/tmp/horizonte/configurar.rb')
const m = salidaRb.match(/HZ-INICIO\s*([\s\S]*?)\s*HZ-FIN/)
if (!m) {
    console.error(salidaRb.slice(-3000))
    throw new Error('La configuración dentro de OpenProject falló')
}
const conf = JSON.parse(m[1])
if (conf.avisos.length) console.log('Avisos:', conf.avisos.join(' | '))
console.log('Tema personalizable:', conf.tema_disponible === false ? 'no (requiere token Enterprise)' : 'sí')

// 3) Estado local (se conservan los vínculos si el proyecto es el mismo)
const anterior = leerEstado()
const mismo = anterior && Object.entries(conf.proyectos).every(([k, v]) => anterior.proyectos?.[k]?.id === v.id)
const estado = mismo ? { ...anterior, usuarios: conf.usuarios, tipos: conf.tipos } : { usuarios: conf.usuarios, tipos: conf.tipos, proyectos: conf.proyectos }
guardarEstado(estado)

// 4) Carga de obras (etapas, hito, partes con fotos, alertas) y fechas reales del historial
paso('Cargando obras en OpenProject')
await sincronizar({ registrarFechas: true })
const fechas = fechasParaAtrasar()
const nWps = Object.keys(fechas.wps).length
if (nWps) {
    writeFileSync(join(tmp, 'fechas.json'), JSON.stringify(fechas))
    writeFileSync(
        join(tmp, 'fechas.rb'),
        `require 'json'
d = JSON.parse(File.read('/tmp/horizonte/fechas.json'))
d['wps'].each do |id, iso|
  t = Time.parse(iso)
  WorkPackage.where(id: id.to_i).update_all(created_at: t, updated_at: t)
  Journal.where(journable_type: 'WorkPackage', journable_id: id.to_i).where('version = 1').update_all(created_at: t, updated_at: t)
  Journal.where(journable_type: 'WorkPackage', journable_id: id.to_i).where('version > 1').update_all(created_at: t + 60, updated_at: t + 60)
  Attachment.where(container_type: 'WorkPackage', container_id: id.to_i).update_all(created_at: t)
end
d['diarios'].each do |id, iso|
  t = Time.parse(iso) + 30
  Journal.where(id: id.to_i).update_all(created_at: t, updated_at: t)
end
puts 'HZ-INICIO'
puts({ wps: d['wps'].size, diarios: d['diarios'].size }.to_json)
puts 'HZ-FIN'
`
    )
    docker('cp', join(tmp, 'fechas.json'), `${CONTENEDOR}:/tmp/horizonte/fechas.json`)
    docker('cp', join(tmp, 'fechas.rb'), `${CONTENEDOR}:/tmp/horizonte/fechas.rb`)
    docker('exec', CONTENEDOR, 'bash', '-c', 'chmod -R a+rwX /tmp/horizonte')
    const r = rails('/tmp/horizonte/fechas.rb')
    console.log('Historial con fechas reales:', r.match(/HZ-INICIO\s*([\s\S]*?)\s*HZ-FIN/)?.[1] ?? r.slice(-500))
}
const vistas = await crearVistas()
const final = leerEstado()
console.log(`\nListo. Etapas: ${Object.keys(final.etapas || {}).length}, partes: ${Object.keys(final.partes || {}).length}, alertas: ${Object.keys(final.alertas || {}).length}.`)
console.log(`OpenProject: ${opConfig.url}  (admin / ${CLAVE_ADMIN})`)
for (const [k, v] of Object.entries(final.proyectos)) console.log(`  Obra ${k}: ${opConfig.url}/projects/${v.identificador}/gantt?query_id=${vistas[k]?.cronograma ?? ''}`)
process.exit(0)
