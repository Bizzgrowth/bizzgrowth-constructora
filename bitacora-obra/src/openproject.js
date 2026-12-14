/**
 * Conexión del motor de bitácora con OpenProject (API v3).
 *
 * El motor (nota de voz -> transcripción -> extracción con DeepSeek -> alertas) sigue guardando en SQLite;
 * este módulo refleja cada cambio en OpenProject:
 *   - cada obra es un proyecto; cada etapa, un paquete de trabajo tipo «Etapa» con fechas y % de avance (Gantt);
 *   - cada parte diario es un paquete «Parte diario» creado con el usuario del maestro, con sus fotos y su audio adjuntos,
 *     y deja un comentario en las etapas que avanzaron;
 *   - cada alerta es un paquete «Alerta» (prioridad alta) y un comentario en la etapa afectada; al resolverla se cierra;
 *   - el informe semanal enviado se publica como noticia del proyecto.
 * Funciona por reconciliación: compara SQLite con lo ya publicado (data/openproject.json) y envía solo lo que falta.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { config } from './config.js'
import { q } from './db.js'

const RUTA_ESTADO = join(config.dataDir, 'openproject.json')
export const opConfig = {
    url: (process.env.OPENPROJECT_URL || 'http://localhost:8102').replace(/\/$/, ''),
    usuario: process.env.OPENPROJECT_API_USUARIO || '',
    clave: process.env.OPENPROJECT_API_CLAVE || '',
}

export const leerEstado = () => (existsSync(RUTA_ESTADO) ? JSON.parse(readFileSync(RUTA_ESTADO, 'utf8')) : null)
export const guardarEstado = (e) => writeFileSync(RUTA_ESTADO, JSON.stringify(e, null, 2))
export const activo = () => !!leerEstado()?.proyectos

// Sin token propio se usa el token del administrador (dueño); si aún no existe, el usuario técnico de la API.
const auth = (token) => {
    const t = token || leerEstado()?.usuarios?.admin?.token
    return 'Basic ' + Buffer.from(t ? `apikey:${t}` : `${opConfig.usuario}:${opConfig.clave}`).toString('base64')
}

export async function op(ruta, { method = 'GET', body, token, form } = {}) {
    const r = await fetch(`${opConfig.url}${ruta}`, {
        method,
        headers: { Authorization: auth(token), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: form ?? (body ? JSON.stringify(body) : undefined),
    })
    if (r.status === 204) return null
    const txt = await r.text()
    let j = null
    try {
        j = txt ? JSON.parse(txt) : null
    } catch {}
    if (!r.ok) throw new Error(`OpenProject ${method} ${ruta} -> ${r.status} ${j?.message || txt.slice(0, 200)}`)
    return j
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const fDia = (iso) => {
    const d = new Date(`${iso}T12:00:00`)
    return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`
}
const hora = (iso) => new Date(iso).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false })
const plural = (rol, n) => (n === 1 ? rol : rol.replace(/^(\S+)/, (w) => (/[aeiou]$/.test(w) ? `${w}s` : `${w}es`)))
export const loginDe = (nombre) =>
    String(nombre || '')
        .replace(/^(Ing\.|Maestro|Arq\.)\s+/i, '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .split(/\s+/)
        .join('.')

// ------------------------------------------------------------------ catálogos (tipos, estados, prioridades)
let catalogo = null
async function catalogos() {
    if (catalogo) return catalogo
    const [tipos, estados, prioridades] = await Promise.all([op('/api/v3/types'), op('/api/v3/statuses'), op('/api/v3/priorities')])
    const t = Object.fromEntries(tipos._embedded.elements.map((x) => [x.name, x._links.self.href]))
    const est = estados._embedded.elements.sort((a, b) => a.position - b.position)
    const pri = prioridades._embedded.elements.sort((a, b) => a.position - b.position)
    catalogo = {
        tipo: (n) => t[n],
        hito: tipos._embedded.elements.find((x) => x.isMilestone)?._links.self.href,
        nuevo: (est.find((s) => s.isDefault) || est[0])._links.self.href,
        enCurso: (est.find((s) => /progres|curso/i.test(s.name)) || est[1])._links.self.href,
        cerrado: (est.find((s) => s.isClosed && /cerr|clos/i.test(s.name)) || est.find((s) => s.isClosed))._links.self.href,
        alta: (pri.find((p) => /alta|high/i.test(p.name)) || pri[pri.length - 1])._links.self.href,
        normal: (pri.find((p) => p.isDefault) || pri[0])._links.self.href,
    }
    return catalogo
}

const usuarioHref = (e, nombre) => {
    const u = e.usuarios[loginDe(nombre)]
    return u ? `/api/v3/users/${u.id}` : null
}
const tokenDe = (e, nombre) => e.usuarios[loginDe(nombre)]?.token
const tokenBot = (e) => e.usuarios['bitacora.horizonte']?.token

async function adjuntar(wpId, ruta, descripcion, token) {
    if (!existsSync(ruta)) return
    const form = new FormData()
    form.append('metadata', JSON.stringify({ fileName: basename(ruta), description: { raw: descripcion || '' } }))
    form.append('file', new Blob([readFileSync(ruta)]), basename(ruta))
    await op(`/api/v3/work_packages/${wpId}/attachments`, { method: 'POST', form, token })
}
async function comentar(wpId, texto, token) {
    const r = await op(`/api/v3/work_packages/${wpId}/activities`, { method: 'POST', body: { comment: { raw: texto } }, token })
    return r?.id
}
async function parchear(wpId, cambios, token) {
    const wp = await op(`/api/v3/work_packages/${wpId}`)
    await op(`/api/v3/work_packages/${wpId}`, { method: 'PATCH', body: { lockVersion: wp.lockVersion, ...cambios }, token })
}

function textoParte(p, obra) {
    const d = JSON.parse(p.datos_json)
    const cambios = JSON.parse(p.cambios_json || '[]')
    const l = []
    l.push(`**Reportado por ${obra.maestro.replace(/^Maestro\s+/, '')}** por WhatsApp (${p.tipo_entrada === 'voz' ? 'nota de voz' : 'mensaje'}) a las ${hora(p.creado_en)}.`)
    l.push('')
    l.push(`### Resumen`)
    l.push(d.resumen || '')
    if (d.actividades?.length) l.push('', '### Actividades', ...d.actividades.map((a) => `- ${a.descripcion}${a.etapa ? ` (${a.etapa})` : ''}`))
    if (cambios.length) l.push('', '### Avance por etapa', '| Etapa | Antes | Hoy |', '|---|---|---|', ...cambios.map((c) => `| ${c.etapa} | ${Math.round(c.antes)} % | ${Math.round(c.despues)} % |`))
    if (d.personal?.total) l.push('', `### Personal en obra: ${d.personal.total}`, ...d.personal.detalle.map((x) => `- ${x.cantidad} ${plural(x.rol, x.cantidad)}`))
    if (d.materiales_usados?.length) l.push('', '### Materiales usados', ...d.materiales_usados.map((m) => `- ${m.material}${m.cantidad ? `: ${m.cantidad}` : ''}`))
    if (d.materiales_faltantes?.length) l.push('', '### Materiales faltantes', ...d.materiales_faltantes.map((m) => `- **${m.material}**${m.cantidad ? `: ${m.cantidad}` : ''}`))
    if (d.incidencias?.length) l.push('', '### Incidencias', ...d.incidencias.map((i) => `- ${i.descripcion}`))
    if (d.proximos_pasos?.length) l.push('', '### Próximos pasos', ...d.proximos_pasos.map((x) => `- ${x}`))
    if (d.observaciones_fotos) l.push('', '### Lo que se ve en las fotos', d.observaciones_fotos)
    if (p.transcripcion) l.push('', '### Nota de voz (transcripción)', `> ${p.transcripcion}`)
    return l.join('\n')
}

// ------------------------------------------------------------------ reconciliación
let enCurso = null
let pendiente = false
const fechasAtrasar = { wps: {}, diarios: {} }

export function sincronizar(opciones = {}) {
    if (!activo()) return Promise.resolve()
    if (enCurso) {
        pendiente = true
        return enCurso
    }
    enCurso = (async () => {
        do {
            pendiente = false
            try {
                await reconciliar(opciones)
            } catch (e) {
                console.error('[openproject]', e.message)
            }
        } while (pendiente)
    })().finally(() => (enCurso = null))
    return enCurso
}

async function reconciliar({ registrarFechas = false } = {}) {
    const e = leerEstado()
    const c = await catalogos()
    e.etapas ??= {}
    e.partes ??= {}
    e.alertas ??= {}
    e.hitos ??= {}
    e.noticias ??= {}
    const guardar = () => guardarEstado(e)
    const marcarFecha = (tipo, id, iso) => {
        if (registrarFechas && id && iso) fechasAtrasar[tipo][id] = iso
    }

    for (const obra of q.all('SELECT * FROM obras ORDER BY id')) {
        const proy = e.proyectos[String(obra.id)]
        if (!proy) continue
        const base = `/api/v3/projects/${proy.id}`
        const residente = usuarioHref(e, obra.residente)
        const maestro = usuarioHref(e, obra.maestro)

        // Etapas (Gantt)
        const etapas = q.all('SELECT * FROM etapas WHERE obra_id = ? ORDER BY orden', obra.id)
        for (const et of etapas) {
            const k = String(et.id)
            const avance = Math.round(et.avance)
            if (!e.etapas[k]) {
                const wp = await op(`${base}/work_packages`, {
                    method: 'POST',
                    body: {
                        subject: et.nombre,
                        description: { format: 'markdown', raw: `Etapa ${et.orden} de la obra. Peso en el avance general: ${et.peso} %.` },
                        startDate: et.inicio_plan,
                        dueDate: et.fin_plan,
                        percentageDone: avance,
                        _links: { type: { href: c.tipo('Etapa') }, status: { href: avance >= 100 ? c.cerrado : avance > 0 ? c.enCurso : c.nuevo }, ...(residente ? { assignee: { href: residente } } : {}) },
                    },
                    token: tokenBot(e),
                })
                e.etapas[k] = { wp: wp.id, avance, obra: obra.id }
                marcarFecha('wps', wp.id, `${obra.fecha_inicio}T14:00:00Z`)
                guardar()
            } else if (e.etapas[k].avance !== avance) {
                await parchear(e.etapas[k].wp, { percentageDone: avance, _links: { status: { href: avance >= 100 ? c.cerrado : avance > 0 ? c.enCurso : c.nuevo } } }, tokenBot(e))
                e.etapas[k].avance = avance
                guardar()
            }
        }
        for (const [k, v] of Object.entries(e.etapas)) {
            if (v.obra === obra.id && !etapas.some((x) => String(x.id) === k)) {
                await op(`/api/v3/work_packages/${v.wp}`, { method: 'DELETE' }).catch(() => {})
                delete e.etapas[k]
                guardar()
            }
        }

        // Hito de entrega
        if (!e.hitos[obra.id] && c.hito) {
            const wp = await op(`${base}/work_packages`, {
                method: 'POST',
                body: { subject: 'Entrega de obra al cliente', date: obra.fecha_fin, _links: { type: { href: c.hito }, ...(residente ? { assignee: { href: residente } } : {}) } },
                token: tokenBot(e),
            })
            e.hitos[obra.id] = wp.id
            marcarFecha('wps', wp.id, `${obra.fecha_inicio}T14:00:00Z`)
            guardar()
        }

        // Partes diarios (con fotos y audio, creados con el usuario del maestro)
        const partes = q.all('SELECT * FROM partes WHERE obra_id = ? ORDER BY fecha, id', obra.id)
        for (const p of partes) {
            const k = String(p.id)
            if (e.partes[k]) continue
            const tokenMaestro = tokenDe(e, obra.maestro) || tokenBot(e)
            const d = JSON.parse(p.datos_json)
            const wp = await op(`${base}/work_packages`, {
                method: 'POST',
                body: {
                    subject: `Parte diario del ${fDia(p.fecha)}`,
                    description: { format: 'markdown', raw: textoParte(p, obra) },
                    startDate: p.fecha,
                    dueDate: p.fecha,
                    _links: { type: { href: c.tipo('Parte diario') }, status: { href: c.cerrado }, ...(maestro ? { assignee: { href: maestro } } : {}) },
                },
                token: tokenMaestro,
            })
            e.partes[k] = { wp: wp.id, obra: obra.id }
            guardar()
            marcarFecha('wps', wp.id, p.creado_en)
            for (const f of q.all('SELECT * FROM fotos WHERE parte_id = ? ORDER BY id', p.id))
                await adjuntar(wp.id, join(config.dataDir, 'fotos', f.archivo), f.descripcion, tokenMaestro).catch((err) => console.error('[openproject] foto', err.message))
            if (p.audio) await adjuntar(wp.id, join(config.dataDir, 'audios', p.audio), 'Nota de voz original', tokenMaestro).catch(() => {})
            // Comentario en cada etapa que avanzó
            for (const ch of JSON.parse(p.cambios_json || '[]')) {
                const et = etapas.find((x) => x.nombre === ch.etapa || x.clave === ch.clave)
                const v = et && e.etapas[String(et.id)]
                if (!v) continue
                const idAct = await comentar(v.wp, `Avance según el parte del ${fDia(p.fecha)} (##${wp.id}): **${Math.round(ch.antes)} % → ${Math.round(ch.despues)} %**. ${d.resumen || ''}`, tokenMaestro).catch(() => null)
                marcarFecha('diarios', idAct, p.creado_en)
            }
        }
        for (const [k, v] of Object.entries(e.partes)) {
            if (v.obra === obra.id && !partes.some((x) => String(x.id) === k)) {
                await op(`/api/v3/work_packages/${v.wp}`, { method: 'DELETE' }).catch(() => {})
                delete e.partes[k]
                guardar()
            }
        }

        // Alertas
        const alertas = q.all('SELECT * FROM alertas WHERE obra_id = ? ORDER BY id', obra.id)
        for (const a of alertas) {
            const k = String(a.id)
            const cerrada = a.estado !== 'abierta'
            if (!e.alertas[k]) {
                const parteWp = a.parte_id ? e.partes[String(a.parte_id)]?.wp : null
                const wp = await op(`${base}/work_packages`, {
                    method: 'POST',
                    body: {
                        subject: a.titulo,
                        description: {
                            format: 'markdown',
                            raw: [a.detalle || '', '', parteWp ? `Detectada en el parte ##${parteWp}.` : 'Detectada al comparar el avance real con el plan.', 'Se avisó al dueño por WhatsApp en el momento.'].join('\n'),
                        },
                        startDate: new Date(a.creado_en).toLocaleDateString('sv'),
                        _links: { type: { href: c.tipo('Alerta') }, priority: { href: a.severidad === 'alta' ? c.alta : c.normal }, status: { href: cerrada ? c.cerrado : c.nuevo }, ...(residente ? { assignee: { href: residente } } : {}) },
                    },
                    token: tokenBot(e),
                })
                e.alertas[k] = { wp: wp.id, estado: a.estado, obra: obra.id }
                guardar()
                marcarFecha('wps', wp.id, a.creado_en)
                // Comentario en la etapa relacionada (por nombre en el título/detalle o por el parte)
                const texto = `${a.titulo} ${a.detalle || ''}`.toLowerCase()
                const p = a.parte_id ? q.get('SELECT cambios_json FROM partes WHERE id = ?', a.parte_id) : null
                const cambios = JSON.parse(p?.cambios_json || '[]')
                const et = etapas.find((x) => texto.includes(x.nombre.toLowerCase().split(' (')[0])) || etapas.find((x) => cambios.some((ch) => ch.etapa === x.nombre))
                if (et && e.etapas[String(et.id)]) {
                    const idAct = await comentar(e.etapas[String(et.id)].wp, `Alerta ##${wp.id}: **${a.titulo}**. ${a.detalle || ''}`, tokenBot(e)).catch(() => null)
                    marcarFecha('diarios', idAct, a.creado_en)
                }
            } else if (e.alertas[k].estado !== a.estado) {
                await parchear(e.alertas[k].wp, { _links: { status: { href: cerrada ? c.cerrado : c.nuevo } } }, tokenBot(e))
                if (cerrada) await comentar(e.alertas[k].wp, 'Marcada como resuelta desde el panel de Horizonte.', tokenBot(e)).catch(() => {})
                e.alertas[k].estado = a.estado
                guardar()
            }
        }
        for (const [k, v] of Object.entries(e.alertas)) {
            if (v.obra === obra.id && !alertas.some((x) => String(x.id) === k)) {
                await op(`/api/v3/work_packages/${v.wp}`, { method: 'DELETE' }).catch(() => {})
                delete e.alertas[k]
                guardar()
            }
        }

        // Estado del proyecto (en plazo / en riesgo) según alertas abiertas y avance contra el plan
        const abiertas = alertas.filter((a) => a.estado === 'abierta')
        const riesgo = abiertas.some((a) => a.severidad === 'alta') ? 'at_risk' : 'on_track'
        if (proy.estado !== riesgo) {
            await op(base, {
                method: 'PATCH',
                body: {
                    statusExplanation: { raw: riesgo === 'at_risk' ? `Atención: ${abiertas.map((a) => a.titulo.toLowerCase()).join('; ')}.` : 'Obra avanzando según los partes diarios.' },
                    _links: { status: { href: `/api/v3/project_statuses/${riesgo}` } },
                },
            }).catch((err) => console.error('[openproject] estado', err.message))
            proy.estado = riesgo
            guardar()
        }

        // Informe semanal enviado -> noticia del proyecto
        for (const r of q.all("SELECT * FROM resumenes WHERE obra_id = ? AND estado = 'enviado'", obra.id)) {
            if (e.noticias[String(r.id)]) continue
            const n = await op('/api/v3/news', {
                method: 'POST',
                body: { title: `Informe semanal al cliente (${fDia(r.hasta || r.creado_en.slice(0, 10))})`, summary: `Avance general ${Math.round(r.avance)} %`, description: { raw: r.texto }, _links: { project: { href: base } } },
            }).catch((err) => (console.error('[openproject] noticia', err.message), null))
            e.noticias[String(r.id)] = n?.id ?? 'omitida'
            guardar()
        }
    }
}

export const fechasParaAtrasar = () => fechasAtrasar

// Vistas guardadas de cada obra (cronograma con todas las etapas, partes diarios y alertas)
export async function crearVistas() {
    const e = leerEstado()
    const c = await catalogos()
    e.vistas ??= {}
    const col = (n) => ({ href: `/api/v3/queries/columns/${n}` })
    const filtroTipo = (tipos) => ({ _links: { filter: { href: '/api/v3/queries/filters/type' }, operator: { href: '/api/v3/queries/operators/=' }, values: tipos.filter(Boolean).map((href) => ({ href })) } })
    const filtroAbierto = { _links: { filter: { href: '/api/v3/queries/filters/status' }, operator: { href: '/api/v3/queries/operators/o' }, values: [] } }
    for (const [obraId, proy] of Object.entries(e.proyectos)) {
        const vistas = [
            ['cronograma', 'Cronograma de obra', [filtroTipo([c.tipo('Etapa'), c.hito])], ['id', 'type', 'subject', 'status', 'percentageDone', 'startDate', 'dueDate', 'assignee'], 'startDate-asc', true],
            ['partes', 'Partes diarios', [filtroTipo([c.tipo('Parte diario')])], ['id', 'subject', 'assignee', 'startDate', 'status'], 'startDate-desc', false],
            ['alertas', 'Alertas abiertas', [filtroTipo([c.tipo('Alerta')]), filtroAbierto], ['id', 'subject', 'priority', 'status', 'startDate', 'assignee'], 'id-desc', false],
        ]
        e.vistas[obraId] ??= {}
        for (const [clave, nombre, filtros, columnas, orden, gantt] of vistas) {
            if (e.vistas[obraId][clave]) continue
            const r = await op('/api/v3/queries', {
                method: 'POST',
                body: {
                    name: nombre,
                    public: true,
                    starred: true,
                    timelineVisible: gantt,
                    showHierarchies: false,
                    filters: filtros,
                    _links: { project: { href: `/api/v3/projects/${proy.id}` }, columns: columnas.map(col), sortBy: [{ href: `/api/v3/queries/sort_bys/${orden}` }] },
                },
            }).catch((err) => (console.error('[openproject] vista', nombre, err.message), null))
            if (r) e.vistas[obraId][clave] = r.id
        }
    }
    guardarEstado(e)
    return e.vistas
}

// Al arrancar el servidor: sincroniza y queda escuchando los cambios del motor.
export function iniciarOpenProject(eventos) {
    if (!activo()) {
        console.log('[openproject] sin configurar (ejecute npm run openproject)')
        return
    }
    let t = null
    eventos.on('cambio', (ev) => {
        if (!['parte', 'alerta', 'copiloto', 'reinicio', 'resumen', 'automatizacion'].includes(ev.tipo)) return
        clearTimeout(t)
        t = setTimeout(() => sincronizar(), 800)
    })
    sincronizar().then(() => console.log(`[openproject] sincronizado con ${opConfig.url}`))
}
