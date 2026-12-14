/* Horizonte · Gestor de obra — panel complementario de OpenProject: copiloto, automatizaciones,
   WhatsApp (simulador) e informe semanal. El tablero principal de la obra vive en OpenProject. */
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
// Quita emoji del texto que llega del servidor (el bot los está dejando de usar)
const RE_EMOJI = /(?:[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}][\u{FE0F}\u{20E3}\u{200D}]*)+/gu
const limpiar = (s) => String(s ?? '').replace(RE_EMOJI, '').replace(/[\u{FE0F}\u{200D}]/gu, '').replace(/^[ \t\u00a0\u2000-\u200a]+/gm, '').replace(/[ \t]{2,}/g, ' ').trim()
const wa = (s) => esc(limpiar(s)).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>')
const api = async (url, body) => {
    const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || r.statusText)
    return j
}
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const dLocal = (iso) => new Date(`${iso}T12:00:00`)
const fCorta = (iso) => (iso ? `${dLocal(iso).getDate()} ${MESES[dLocal(iso).getMonth()]}` : '—')
const fLarga = (iso) => (iso ? `${DIAS[dLocal(iso).getDay()]} ${fCorta(iso)}` : '—')
const fHora = (iso) => (iso ? new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false }) : '')
const fFechaHora = (iso) => (iso ? `${fCorta(new Date(iso).toLocaleDateString('sv'))}, ${fHora(iso)}` : '—')
const pct = (n) => `${String(Math.round(n * 10) / 10).replace('.', ',')} %`
const iniciales = (n) => String(n || '?').replace(/^(Ing\.|Maestro|Arq\.)\s+/i, '').split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase()

const ICO = {
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13a.8.8 0 0 0 1.2.7l10.2-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z"/></svg>',
    pausa: '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
    doble: '<svg viewBox="0 0 16 11" class="tick"><path d="M11.07.65l-.7-.53a.35.35 0 0 0-.49.07L4.7 7.1 2.1 4.77a.35.35 0 0 0-.49.02l-.6.64a.35.35 0 0 0 .02.5l3.47 3.17c.15.13.37.11.5-.04L11.13 1.15a.35.35 0 0 0-.06-.5zm3.93 0l-.7-.53a.35.35 0 0 0-.49.07L8.63 7.1l-.6-.55-1 1.23 1.18 1.07c.15.13.37.11.5-.04l6.35-7.66a.35.35 0 0 0-.06-.5z"/></svg>',
    mic: '<svg viewBox="0 0 24 24"><path d="M12 14.5a3 3 0 0 0 3-3V5.5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5.3-3a5.3 5.3 0 0 1-10.6 0H5a7 7 0 0 0 6 6.9V21h2v-2.6a7 7 0 0 0 6-6.9z"/></svg>',
    foto: '<svg viewBox="0 0 24 24"><path d="M4 7.5h3l2-2.5h6l2 2.5h3V19H4z"/><circle cx="12" cy="12.5" r="3.5"/></svg>',
    nota: '<svg viewBox="0 0 24 24"><path d="M12 3.5a2.5 2.5 0 0 0-2.5 2.5v5.5a2.5 2.5 0 0 0 5 0V6A2.5 2.5 0 0 0 12 3.5zM6 11a6 6 0 0 0 12 0M12 17v3.5"/></svg>',
    texto: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/></svg>',
    pregunta: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
    enviar: '<svg viewBox="0 0 24 24"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg>',
}

const I = window.__INICIAL__ || null
const estado = {
    obraId: I?.obraId ?? 1,
    vista: 'copiloto',
    chat: 'maestro',
    t: I?.tablero || null,
    s: I?.estado || null,
    chats: { ...(I?.chats || {}) },
    alertasVistas: null,
    procesando: false,
    noLeidos: {},
}

function toast(titulo, texto = '', tipo = '') {
    const t = document.createElement('div')
    t.className = `toast ${tipo}`
    t.setAttribute('role', 'status')
    t.innerHTML = `<b>${esc(titulo)}</b>${texto ? `<span>${texto}</span>` : ''}`
    $('#toasts').appendChild(t)
    setTimeout(() => t.classList.add('saliendo'), 6500)
    setTimeout(() => t.remove(), 7000)
}

// ======================================================================= navegación
const NOMBRES = { copiloto: 'Copiloto', automatizaciones: 'Automatizaciones', whatsapp: 'WhatsApp', informe: 'Informe semanal' }
function irA(vista) {
    if (!NOMBRES[vista]) vista = 'copiloto'
    estado.vista = vista
    document.body.dataset.vista = vista
    document.body.classList.remove('menu-abierto')
    for (const v of Object.keys(NOMBRES)) $(`#v-${v}`).hidden = v !== vista
    $$('.menu a').forEach((a) => (a.dataset.vista === vista ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')))
    $('#cabVista').textContent = NOMBRES[vista]
    // El celular es uno solo: en la vista WhatsApp ocupa el centro; en las demás, el riel derecho.
    const riel = $('#riel')
    if (vista === 'whatsapp') $('#waSlot').appendChild(riel)
    else if (riel.parentElement !== $('#app')) $('#app').appendChild(riel)
    if (vista === 'copiloto') cargarCopiloto()
    if (vista === 'automatizaciones') cargarAutos()
    if (vista === 'whatsapp') pintarConexion()
    if (vista === 'informe' && estado.t) pintarInforme(estado.t)
    const cuerpo = $('#waCuerpo')
    cuerpo.scrollTop = cuerpo.scrollHeight
}
window.addEventListener('hashchange', () => irA(location.hash.slice(1)))
$('#btnMenu').onclick = () => document.body.classList.toggle('menu-abierto')

// ======================================================================= estado general
function pintarEstado(s) {
    if (!s) return
    estado.s = s
    const ind = [s.asistente, s.notasDeVoz].filter(Boolean)
    $('#indicadores').innerHTML = ind.map((x) => `<li><i aria-hidden="true"></i>${esc(x)}</li>`).join('')
    const w = s.whatsapp || {}
    $('#dotWA').className = `estado-wa ${w.estado === 'conectado' ? 'ok' : w.estado === 'qr' ? 'qr' : ''}`
    $('#dotWA').title = w.estado === 'conectado' ? 'WhatsApp conectado' : 'Funcionando con el simulador'
    const sel = $('#selObra')
    const opciones = (s.obras || []).map((o) => `<option value="${o.id}">${esc(o.nombre)}</option>`).join('')
    if (sel.innerHTML !== opciones) sel.innerHTML = opciones
    sel.value = estado.obraId
    pintarEnlacesOP()
    if (estado.vista === 'whatsapp') pintarConexion()
}
function pintarEnlacesOP() {
    const url = estado.s?.openproject?.proyectos?.[estado.obraId]
    $('#lnkOP').hidden = $('#lnkGantt').hidden = !url
    if (url) {
        $('#lnkOP').href = url
        $('#lnkGantt').href = `${url.replace(/\/$/, '')}/gantt`
    }
}
async function cargarEstado() {
    try {
        pintarEstado(await api('/api/estado'))
    } catch {}
}
$('#selObra').onchange = (e) => {
    estado.obraId = Number(e.target.value)
    estado.alertasVistas = null
    pintarEnlacesOP()
    cargarTablero()
}

// ======================================================================= datos de la obra
async function cargarTablero() {
    try {
        pintarTablero(await api(`/api/obras/${estado.obraId}/tablero`))
    } catch {}
}
function pintarTablero(t) {
    if (!t) return
    estado.t = t
    const o = t.obra
    $('#cabObra').textContent = o.nombre
    document.title = `${NOMBRES[estado.vista] || 'Panel'} · ${o.nombre} · Horizonte`
    const dif = Math.round(t.avanceGlobal - t.avanceEsperadoGlobal)
    const k = t.kpis
    $('#resumenObra').innerHTML = `
      <div><dt>Avance</dt><dd>${pct(t.avanceGlobal)}<small>${dif >= 0 ? 'al día con el plan' : `${Math.abs(dif)} ${Math.abs(dif) === 1 ? 'punto' : 'puntos'} bajo el plan`}</small></dd></div>
      <div><dt>Etapas</dt><dd>${k.etapasTerminadas} de ${k.etapasTotal}<small>terminadas</small></dd></div>
      <div><dt>Último parte</dt><dd>${k.ultimoParte ? fCorta(k.ultimoParte) : 'Sin partes'}<small>${k.partes} partes en total</small></dd></div>
      <div class="${k.alertasAbiertas ? 'hay-alertas' : ''}"><dt>Alertas abiertas</dt><dd>${k.alertasAbiertas}<small>${k.alertasAbiertas ? 'el dueño ya fue avisado' : 'todo en orden'}</small></dd></div>
      <div><dt>Entrega</dt><dd>${fCorta(o.fecha_fin)}<small>${esc(o.cliente)}</small></dd></div>`
    $('#nInforme').textContent = t.resumen?.estado === 'borrador' ? 'Borrador por revisar' : ''
    $('#nInforme').title = $('#nInforme').textContent
    avisarAlertasNuevas(t)
    if (estado.vista === 'informe') pintarInforme(t)
}
function avisarAlertasNuevas(t) {
    const nuevas = estado.alertasVistas ? t.alertas.filter((a) => !estado.alertasVistas.has(a.id)) : []
    estado.alertasVistas = new Set(t.alertas.map((a) => a.id))
    for (const a of nuevas) toast('Alerta enviada al dueño por WhatsApp', esc(limpiar(a.titulo)), 'alerta')
}

// ======================================================================= informe semanal
function pintarInforme(t) {
    const r = t.resumen
    const cliente = esc(t.obra.cliente)
    const fotos = (r?.fotos || []).map((f, i) => `<button type="button" data-galeria="informe" data-i="${i}" aria-label="Ampliar foto ${i + 1}"><img src="${f}" alt=""></button>`).join('')
    if (!r) {
        $('#informe').innerHTML = `<div class="bloque vacio-informe">
            <h2>Todavía no hay informe esta semana</h2>
            <p>Se arma con el avance de ${esc(t.obra.nombre)}, lo más importante de los partes y tres fotos. Usted lo revisa antes de que salga hacia ${cliente}.</p>
            <button class="boton boton-primario" type="button" data-generar>Preparar informe semanal</button></div>`
        return
    }
    if (r.estado === 'borrador') {
        const actual = $('#resTexto')
        if (actual && actual.dataset.id === String(r.id)) return // no pisar lo que el dueño está editando
        $('#informe').innerHTML = `<div class="informe">
          <section class="bloque editor">
            <div class="editor-cab"><h2>Borrador para ${cliente}</h2><span class="estado-texto">Sin enviar</span></div>
            <label class="sr" for="resTexto">Texto del informe</label>
            <textarea id="resTexto" data-id="${r.id}" spellcheck="true">${esc(limpiar(r.texto))}</textarea>
            <p class="ayuda">El texto sale tal cual por WhatsApp. Los asteriscos marcan negrita: *así*.</p>
          </section>
          <aside class="bloque informe-lado">
            <dl class="dato-grande"><dt>Avance que verá el cliente</dt><dd>${Math.round(r.avance)}<small>%</small></dd></dl>
            <div class="informe-fotos">${fotos}</div>
            <p class="ayuda">Se envía a ${cliente} por WhatsApp. El dueño también puede aprobarlo respondiendo «ENVIAR».</p>
            <button class="boton boton-primario boton-bloque" type="button" id="btnEnviarRes" data-id="${r.id}">Enviar al cliente</button>
            <button class="boton boton-sec boton-bloque" type="button" data-generar>Volver a redactar</button>
          </aside></div>`
        return
    }
    $('#informe').innerHTML = `<div class="informe">
      <section class="bloque editor">
        <div class="editor-cab"><h2>Informe enviado a ${cliente}</h2><span class="estado-texto ok">Enviado el ${fFechaHora(r.enviado_en)}</span></div>
        <div class="informe-enviado">${wa(r.texto)}</div>
      </section>
      <aside class="bloque informe-lado">
        <dl class="dato-grande"><dt>Avance informado</dt><dd>${Math.round(r.avance)}<small>%</small></dd></dl>
        <div class="informe-fotos">${fotos}</div>
        <button class="boton boton-sec boton-bloque" type="button" data-generar>Preparar uno nuevo</button>
      </aside></div>`
}

// ======================================================================= visor de fotos
const visor = { fotos: [], i: 0, antes: null }
function abrirVisor(fotos, i) {
    visor.fotos = fotos
    visor.i = i
    visor.antes = document.activeElement
    mostrarFoto()
    $('#visor').hidden = false
    $('#visorCerrar').focus()
}
const cerrarVisor = () => {
    $('#visor').hidden = true
    visor.antes?.focus?.()
}
function mostrarFoto() {
    const f = visor.fotos[visor.i]
    $('#visorImg').src = f.url
    $('#visorImg').alt = f.pie || ''
    $('#visorPie').textContent = `${f.pie || ''}${visor.fotos.length > 1 ? ` (${visor.i + 1} de ${visor.fotos.length})` : ''}`
    $('#visorAnt').hidden = $('#visorSig').hidden = visor.fotos.length < 2
}
const moverVisor = (d) => {
    visor.i = (visor.i + d + visor.fotos.length) % visor.fotos.length
    mostrarFoto()
}
$('#visorAnt').onclick = () => moverVisor(-1)
$('#visorSig').onclick = () => moverVisor(1)
$('#visorCerrar').onclick = cerrarVisor
$('#visor').onclick = (e) => e.target.id === 'visor' && cerrarVisor()
document.addEventListener('keydown', (e) => {
    if ($('#visor').hidden) return
    if (e.key === 'Escape') cerrarVisor()
    if (e.key === 'ArrowLeft') moverVisor(-1)
    if (e.key === 'ArrowRight') moverVisor(1)
})

// ======================================================================= acciones
document.addEventListener('click', async (e) => {
    const g = e.target.closest('[data-galeria]')
    if (g) {
        const grupo = g.dataset.galeria
        if (grupo === 'informe') return abrirVisor(estado.t.resumen.fotos.map((url) => ({ url, pie: 'Foto del informe semanal' })), Number(g.dataset.i))
        const imgs = $$('#waCuerpo img[data-galeria]')
        return abrirVisor(imgs.map((im) => ({ url: im.src, pie: 'Foto enviada por WhatsApp' })), Math.max(0, imgs.indexOf(g)))
    }
    const b = e.target.closest('button')
    if (!b) return
    try {
        if (b.hasAttribute('data-generar')) {
            b.disabled = true
            b.textContent = 'Redactando el informe…'
            await api(`/api/obras/${estado.obraId}/resumen`, {})
            await cargarTablero()
            if (location.hash !== '#informe') location.hash = 'informe'
            else pintarInforme(estado.t)
        }
        if (b.id === 'btnEnviarRes') {
            b.disabled = true
            b.textContent = 'Enviando…'
            await api(`/api/resumenes/${b.dataset.id}/enviar`, { texto: $('#resTexto').value })
            toast('Informe enviado al cliente', 'Puede verlo en el chat «Cliente» del simulador.', 'ok')
            cambiarChat('cliente')
            await cargarTablero()
            pintarInforme(estado.t)
        }
    } catch (err) {
        toast('No se pudo completar', esc(err.message), 'error')
        b.disabled = false
    }
})

// ======================================================================= simulador de WhatsApp
const CHATS = {
    maestro: { nombre: 'Horizonte · Bitácora' },
    dueno: { nombre: 'Horizonte · Alertas' },
    cliente: { nombre: 'Constructora Horizonte' },
}
const ATAJOS = {
    maestro: [
        [ICO.foto, 'Mandar 2 fotos', () => enviarFotos({ demo: true })],
        [ICO.nota, 'Mandar nota de voz', () => enviarAudio({ demo: true })],
        [ICO.texto, 'Escribir parte', () => enviarTexto('Hoy terminamos el tarrajeo del segundo piso, faltó cemento, vinieron 3 obreros, mañana instalaciones.')],
    ],
    dueno: [
        [ICO.pregunta, '¿Cómo va Casa Los Pinos?', () => enviarTexto('¿Cómo va Casa Los Pinos?')],
        [ICO.pregunta, '¿Qué obras tienen retraso?', () => enviarTexto('¿Qué obras tienen retraso?')],
        [ICO.enviar, 'ENVIAR', () => enviarTexto('ENVIAR')],
    ],
    cliente: [[ICO.texto, 'Responder «Gracias»', () => enviarTexto('¡Muchas gracias! Se ve muy bien el avance.')]],
}
function cambiarChat(chat) {
    estado.chat = chat
    $$('.chats button').forEach((b) => {
        b.classList.toggle('activo', b.dataset.chat === chat)
        b.setAttribute('aria-selected', b.dataset.chat === chat)
    })
    $('#waNombre').textContent = CHATS[chat].nombre
    pintarEstadoChat()
    $('#atajos').innerHTML = ''
    for (const [ico, txt, fn] of ATAJOS[chat]) {
        const b = document.createElement('button')
        b.type = 'button'
        b.innerHTML = `${ico}<span>${esc(txt)}</span>`
        b.onclick = fn
        $('#atajos').appendChild(b)
    }
        estado.noLeidos[chat] = false
    pintarPuntos()
    if (estado.chats[chat]) pintarChat(estado.chats[chat])
    cargarChat()
}
$$('.chats button').forEach((b) => (b.onclick = () => cambiarChat(b.dataset.chat)))
const pintarPuntos = () => {
    $('#dotDueno').hidden = !estado.noLeidos.dueno
    $('#dotCliente').hidden = !estado.noLeidos.cliente
}
function pintarEstadoChat(texto) {
    const t = texto || (estado.procesando && estado.procesandoChat === estado.chat ? 'escribiendo…' : 'en línea')
    $('#waEstado').textContent = t
}
const ondas = (seed) => {
    let s = Number(seed) || 7
    return Array.from({ length: 30 }, () => {
        s = (s * 9301 + 49297) % 233280
        return `<i style="height:${4 + Math.round((s / 233280) * 18)}px"></i>`
    }).join('')
}
const diaDe = (iso) => new Date(iso).toLocaleDateString('sv')
function etiquetaDia(dia) {
    const hoy = new Date()
    const ayer = new Date(hoy.getTime() - 864e5)
    if (dia === hoy.toLocaleDateString('sv')) return 'Hoy'
    if (dia === ayer.toLocaleDateString('sv')) return 'Ayer'
    return fLarga(dia)
}

function pintarChat(msgs) {
    let diaPrevio = null
    let dirPrevia = null
    const maestro = estado.t?.obra.maestro
    const html = msgs
        .map((m) => {
            const dia = diaDe(m.creado_en)
            let sep = ''
            if (dia !== diaPrevio) {
                sep = `<div class="wa-dia"><span>${etiquetaDia(dia)}</span></div>`
                dirPrevia = null
            }
            diaPrevio = dia
            const propio = m.direccion === 'saliente'
            const cola = dirPrevia !== m.direccion ? ' cola' : ''
            dirPrevia = m.direccion
            const lado = propio ? 'propio' : 'ajeno'
            const hora = (extra = '') => `<span class="hora${extra}">${fHora(m.creado_en)}${propio ? ICO.doble : ''}</span>`
            if (m.tipo === 'audio' && m.media?.[0]) {
                const quien = propio && estado.chat === 'maestro' ? `<span class="nv-avatar ini">${esc(iniciales(maestro))}</span>` : `<span class="nv-avatar"><img src="/marca/horizonte-logo.svg" alt=""></span>`
                return `${sep}<div class="globo ${lado} nv${cola}"><div class="nota-voz" data-audio="${esc(m.media[0])}">
                    <button type="button" class="nv-play" aria-label="Reproducir nota de voz">${ICO.play}</button>
                    <div class="nv-centro"><div class="onda">${ondas(m.id)}</div><div class="nv-pie"><span class="nv-dur">0:00</span>${hora()}</div></div>
                    ${quien}</div></div>`
            }
            if (m.media?.length) {
                const n = m.media.length
                const cls = n === 2 ? 'dos' : n >= 3 ? 'varias' : ''
                const txt = m.texto ? limpiar(m.texto) : ''
                return `${sep}<div class="globo ${lado} foto${cola}"><div class="fotos ${cls}">${m.media
                    .slice(0, 4)
                    .map((u) => `<img src="${esc(u)}" alt="Foto de obra" data-galeria="chat" tabindex="0">`)
                    .join('')}${txt ? '' : hora(' sobre')}</div>${txt ? `<div class="pie">${wa(txt)}${hora()}</div>` : ''}</div>`
            }
            return `${sep}<div class="globo ${lado}${cola}"><span class="txt">${wa(m.texto)}</span>${hora()}</div>`
        })
        .join('')
    const cuerpo = $('#waCuerpo')
    cuerpo.innerHTML = html || '<div class="wa-dia"><span>Hoy</span></div>'
    const alFondo = () => (cuerpo.scrollTop = cuerpo.scrollHeight)
    alFondo()
    $$('img', cuerpo).forEach((im) => im.complete || im.addEventListener('load', alFondo, { once: true }))
    // Duración de cada nota de voz
    $$('[data-audio]', cuerpo).forEach((n) => {
        const a = new Audio()
        a.preload = 'metadata'
        a.onloadedmetadata = () => {
            if (Number.isFinite(a.duration)) $('.nv-dur', n).textContent = `${Math.floor(a.duration / 60)}:${String(Math.round(a.duration % 60)).padStart(2, '0')}`
        }
        a.src = n.dataset.audio
    })
}
async function cargarChat() {
    const chat = estado.chat
    try {
        const msgs = await api(`/api/chat/${chat}`)
        estado.chats[chat] = msgs
        if (chat === estado.chat) pintarChat(msgs)
    } catch {}
}
// Reproductor de notas de voz
let audioActual = null
$('#waCuerpo').addEventListener('click', (e) => {
    const cont = e.target.closest('[data-audio]')
    if (!cont || !e.target.closest('button')) return
    if (audioActual && audioActual.src.endsWith(cont.dataset.audio) && !audioActual.paused) return audioActual.pause()
    audioActual?.pause()
    audioActual = new Audio(cont.dataset.audio)
    const b = $('button', cont)
    const onda = $('.onda', cont)
    audioActual.onplay = () => ((b.innerHTML = ICO.pausa), b.setAttribute('aria-label', 'Pausar'), onda.classList.add('sonando'))
    audioActual.onpause = audioActual.onended = () => ((b.innerHTML = ICO.play), b.setAttribute('aria-label', 'Reproducir nota de voz'), onda.classList.remove('sonando'))
    audioActual.play()
})
$('#waCuerpo').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('img[data-galeria]')) {
        e.preventDefault()
        e.target.click()
    }
})

function marcarProcesando(on, chat = estado.chat) {
    estado.procesando = on
    estado.procesandoChat = chat
    pintarEstadoChat()
    if (!on) cargarChat()
}
async function enviarTexto(texto) {
    if (!texto.trim()) return
    const chat = estado.chat
    marcarProcesando(true, chat)
    try {
        await api('/api/sim/texto', { chat, texto })
    } catch (e) {
        toast('No se pudo enviar el mensaje', esc(e.message), 'error')
    }
    marcarProcesando(false)
}
async function enviarAudio(payload) {
    if (estado.chat !== 'maestro') cambiarChat('maestro')
    marcarProcesando(true, 'maestro')
    try {
        const r = await api('/api/sim/audio', payload)
        if (r.transcripcion) toast('Nota de voz recibida', `«${esc(limpiar(r.transcripcion))}»`, 'ok')
    } catch (e) {
        toast('No se pudo procesar la nota de voz', esc(e.message), 'error')
    }
    marcarProcesando(false)
}
async function enviarFotos(payload) {
    if (estado.chat !== 'maestro') cambiarChat('maestro')
    try {
        await api('/api/sim/fotos', payload)
    } catch (e) {
        toast('No se pudieron mandar las fotos', esc(e.message), 'error')
    }
    cargarChat()
}
$('#inTexto').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        const v = e.target.value
        e.target.value = ''
        enviarTexto(v)
    }
})
$('#inFotos').onchange = async (e) => {
    const fotos = await Promise.all([...e.target.files].map((f) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok({ nombre: f.name, base64: r.result }); r.readAsDataURL(f) })))
    e.target.value = ''
    enviarFotos({ fotos })
}
let grabador = null
$('#btnMic').onclick = async () => {
    if (grabador) return grabador.stop()
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        const trozos = []
        grabador = new MediaRecorder(stream)
        grabador.ondataavailable = (e) => trozos.push(e.data)
        grabador.onstop = async () => {
            stream.getTracks().forEach((t) => t.stop())
            $('#btnMic').classList.remove('grabando')
            const blob = new Blob(trozos, { type: grabador.mimeType })
            grabador = null
            const base64 = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob) })
            enviarAudio({ base64, mime: blob.type })
        }
        grabador.start()
        $('#btnMic').classList.add('grabando')
        pintarEstadoChat('grabando… toque el micrófono para enviar')
    } catch (e) {
        toast('No se pudo usar el micrófono', `${esc(e.message)}. Use «Mandar nota de voz».`, 'error')
    }
}
const ponerHora = () => ($('#celHora').textContent = new Date().toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit', hour12: false }))
ponerHora()
setInterval(ponerHora, 10000)

$('#btnReiniciar').onclick = async () => {
    if (!confirm('¿Volver a los datos iniciales? Se borran los partes, fotos y mensajes nuevos.')) return
    await api('/api/demo/reiniciar', {})
    location.reload()
}

// ======================================================================= conexión WhatsApp
function pintarConexion() {
    const w = estado.s?.whatsapp || {}
    const titulo = { desactivado: 'Usando el simulador', iniciando: 'Conectando con WhatsApp…', qr: 'Escanee el código para vincular', conectado: 'Conectado a WhatsApp', error: 'No se pudo conectar' }[w.estado] || 'Usando el simulador'
    const detalle = w.estado === 'desactivado' || !w.estado ? 'No hay un número real vinculado. Todo lo que pase en el celular de la izquierda funciona igual que en WhatsApp: los partes se registran y las alertas llegan al dueño.' : esc(w.detalle || '')
    $('#waConexion').innerHTML = `<div class="conexion ${w.estado === 'conectado' ? 'ok' : ''}">
        <h2><i aria-hidden="true"></i>${esc(titulo)}${w.numero ? ` <span class="numero">+${esc(w.numero)}</span>` : ''}</h2>
        <p>${detalle}</p>
        ${w.estado === 'qr' ? `<div class="qr"><img src="/api/whatsapp/qr?t=${Date.now()}" alt="Código QR para vincular WhatsApp" width="200" height="200"></div>
          <ol class="pasos"><li>En el teléfono del asistente, abra WhatsApp › Dispositivos vinculados.</li><li>Toque «Vincular un dispositivo» y escanee el código.</li></ol>` : ''}
      </div>`
}

// ======================================================================= copiloto
const SUGERENCIAS = ['¿Cómo va Casa Los Pinos?', '¿Qué obras tienen retraso?', '¿Cuánto cemento faltó esta semana?', 'Marca pintura al 80 %', 'Agrega la etapa impermeabilización', 'Recuérdale al residente a las 18:30']
$('#copSugerencias').innerHTML = SUGERENCIAS.map((s) => `<button type="button" data-sug="${esc(s)}">${esc(s)}</button>`).join('')
$('#copSugerencias').onclick = (e) => e.target.dataset.sug && preguntar(e.target.dataset.sug)
$('#copForm').onsubmit = (e) => {
    e.preventDefault()
    const v = $('#copTexto').value
    $('#copTexto').value = ''
    preguntar(v)
}
$('#copSi').onclick = () => preguntar('sí')
$('#copNo').onclick = () => preguntar('no')
const HECHO = { listar_obras: 'revisó sus obras', estado_obra: 'leyó el estado de la obra', obras_con_retraso: 'comparó el avance contra el plan', materiales_faltantes: 'revisó los faltantes de material', consultar_partes: 'leyó los partes diarios', listar_automatizaciones: 'revisó las automatizaciones' }
// Solo se describen las consultas: los cambios pasan por la confirmación y no deben parecer ya hechos.
function fuentes(m) {
    let h = null
    try {
        h = m.media ? (typeof m.media === 'string' ? JSON.parse(m.media) : m.media).herramientas : null
    } catch {}
    const lista = [...new Set(h || [])].map((x) => HECHO[x]).filter(Boolean)
    if (!lista.length) return ''
    const frase = lista.join(', ').replace(/, ([^,]*)$/, ' y $1')
    return `<div class="cop-fuentes">${esc(frase[0].toUpperCase() + frase.slice(1))}.</div>`
}
const COP_VACIO = `<div class="cop-vacio"><h2>Pregunte por sus obras como lo haría por WhatsApp</h2><p>El copiloto lee los partes, el avance de cada etapa y las alertas. Si pide un cambio, se lo muestra antes y solo lo aplica cuando usted confirma.</p></div>`
async function cargarCopiloto() {
    let msgs
    try {
        msgs = await api('/api/copiloto')
    } catch {
        msgs = []
    }
    if (!Array.isArray(msgs)) msgs = msgs.mensajes || []
    $('#copCuerpo').innerHTML = msgs.map((m) => (m.direccion === 'saliente' ? `<div class="cop-msg cop-yo">${esc(m.texto)}</div>` : `<div class="cop-msg cop-ia"><img src="/marca/horizonte-logo.svg" alt="" class="cop-av"><div>${wa(m.texto)}${fuentes(m)}</div></div>`)).join('') || COP_VACIO
    $('#copCuerpo').scrollTop = 1e9
}
async function preguntar(texto) {
    if (!String(texto || '').trim()) return
    $('.cop-vacio')?.remove()
    $('#copCuerpo').insertAdjacentHTML('beforeend', `<div class="cop-msg cop-yo">${esc(texto)}</div><div class="cop-pensando" id="copPensando"><i></i><i></i><i></i><span>Revisando los datos de la obra…</span></div>`)
    $('#copCuerpo').scrollTop = 1e9
    $('#copConfirmar').hidden = true
    try {
        const r = await api('/api/copiloto', { texto })
        await cargarCopiloto()
        if (r.pendiente) {
            $('#copPendiente').innerHTML = `<b>¿Aplico este cambio?</b><p>${esc(limpiar(r.pendiente.texto))}</p>`
            $('#copConfirmar').hidden = false
            $('#copSi').focus()
        }
        return r
    } catch (e) {
        $('#copPensando')?.remove()
        toast('El copiloto no respondió', esc(e.message), 'error')
    }
}
window.preguntar = preguntar

// ======================================================================= automatizaciones
const DESTINO = { dueno: 'Dueño', maestro: 'Maestro de obra', residente: 'Residente', cliente: 'Cliente' }
const RES = { ok: 'Hecho', omitida: 'Omitida', error: 'Error' }
async function cargarAutos() {
    let lista
    try {
        lista = await api('/api/automatizaciones')
    } catch (e) {
        $('#autos').innerHTML = `<div class="vacio">No se pudieron cargar las automatizaciones. ${esc(e.message)}</div>`
        return
    }
    const abiertos = new Set($$('#autos details[open]').map((d) => d.dataset.id))
    $('#autos').innerHTML = lista
        .map((a) => {
            const proxima = a.activa ? (a.proxima_ejecucion ? `${fLarga(new Date(a.proxima_ejecucion).toLocaleDateString('sv'))}, ${fHora(a.proxima_ejecucion)}` : 'Cuando llega un parte con problemas') : 'Apagada'
            return `<article class="auto ${a.activa ? '' : 'apagada'}">
        <div class="auto-hora">${a.hora ? `<b>${esc(a.hora)}</b>` : '<b class="al-instante">Al instante</b>'}<small>${esc(a.diasTexto || '')}</small></div>
        <div class="auto-cuerpo">
          <h3>${esc(a.nombre)}</h3>
          <p>${esc(limpiar(a.descripcion || a.tipoNombre))}</p>
          <dl class="auto-meta"><div><dt>Para</dt><dd>${esc(DESTINO[a.destinatario] || a.destinatario || '—')}</dd></div><div><dt>Próxima vez</dt><dd>${esc(proxima)}</dd></div></dl>
          ${a.ejecuciones.length
              ? `<details data-id="${a.id}" ${abiertos.has(String(a.id)) ? 'open' : ''}><summary>Últimas ejecuciones (${a.ejecuciones.length})</summary><ul class="registro">${a.ejecuciones.map((e) => `<li><span class="res ${esc(e.resultado)}">${RES[e.resultado] || esc(e.resultado)}</span><time>${fFechaHora(e.inicio)}</time><span>${esc(limpiar(e.detalle))}</span></li>`).join('')}</ul></details>`
              : '<p class="auto-nunca">Todavía no se ha ejecutado.</p>'}
        </div>
        <div class="auto-acciones">
          <label class="interruptor"><input type="checkbox" role="switch" data-auto="${a.id}" ${a.activa ? 'checked' : ''} aria-label="${a.activa ? 'Apagar' : 'Encender'}: ${esc(a.nombre)}"><span aria-hidden="true"></span></label>
          ${a.tipo !== 'alerta_dueno' ? `<button class="boton boton-sec boton-chico" type="button" data-ejecutar="${a.id}">Ejecutar ahora</button>` : ''}
        </div>
      </article>`
        })
        .join('')
}
document.addEventListener('change', async (e) => {
    if (!e.target.dataset.auto) return
    try {
        await api(`/api/automatizaciones/${e.target.dataset.auto}`, { activa: e.target.checked })
        toast(e.target.checked ? 'Automatización encendida' : 'Automatización apagada', '', 'ok')
    } catch (err) {
        toast('No se pudo cambiar', esc(err.message), 'error')
    }
    cargarAutos()
})
document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ejecutar]')
    if (!b) return
    b.disabled = true
    b.textContent = 'Ejecutando…'
    try {
        const r = await api(`/api/automatizaciones/${b.dataset.ejecutar}/ejecutar`, {})
        toast(r.resultado === 'ok' ? 'Automatización ejecutada' : r.resultado === 'omitida' ? 'No hizo falta ejecutarla' : 'La automatización falló', esc(limpiar(r.detalle)), r.resultado === 'error' ? 'error' : 'ok')
    } catch (err) {
        toast('No se pudo ejecutar', esc(err.message), 'error')
    }
    cargarAutos()
})

// ======================================================================= eventos en vivo
let recarga = null
const programarRecarga = () => {
    clearTimeout(recarga)
    recarga = setTimeout(() => {
        cargarTablero()
        cargarEstado()
        if (estado.vista === 'automatizaciones') cargarAutos()
    }, 250)
}
function conectarEventos() {
    const ev = new EventSource('/api/eventos')
    ev.onmessage = (m) => {
        let d
        try {
            d = JSON.parse(m.data)
        } catch {
            return
        }
        if (d.tipo === 'mensaje') {
            if (d.chat === estado.chat) cargarChat()
            else if (d.chat === 'dueno' || d.chat === 'cliente') {
                estado.noLeidos[d.chat] = true
                estado.chats[d.chat] = null
                pintarPuntos()
            }
            if (d.chat === 'copiloto' && estado.vista === 'copiloto' && !$('#copPensando')) cargarCopiloto()
        }
        if (d.tipo === 'procesando' && estado.procesando) pintarEstadoChat()
        if (d.tipo === 'reinicio') {
            estado.chats = {}
            cargarChat()
        }
        if (['parte', 'foto', 'alerta', 'resumen', 'automatizacion', 'copiloto', 'reinicio'].includes(d.tipo)) programarRecarga()
    }
}

// ======================================================================= inicio
// 1) Pintado síncrono con los datos que el servidor incrustó en la página (no depende de la red).
pintarEstado(estado.s)
pintarTablero(estado.t)
irA(location.hash.slice(1) || 'copiloto')
cambiarChat('maestro')
// 2) Luego se refresca todo con la API y se escuchan los eventos en vivo.
Promise.all([cargarEstado(), cargarTablero()]).catch(() => {})
conectarEventos()
setInterval(cargarEstado, 15000)
