/**
 * Prueba de punta a punta contra el servidor en marcha (npm start en otra terminal).
 *   npm run test:flujo
 * Reinicia la demo, envía fotos + nota de voz demo, verifica parte, % de avance, alerta,
 * resumen semanal, copiloto (con confirmación) y automatizaciones.
 */
const BASE = process.env.BASE_URL || 'http://localhost:3102'
const api = async (ruta, body) => {
    const r = await fetch(BASE + ruta, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json()
    if (!r.ok) throw new Error(`${ruta}: ${j.error}`)
    return j
}
let fallos = 0
const ok = (cond, msg) => {
    console.log(`${cond ? 'OK   ' : 'FALLA'} ${msg}`)
    if (!cond) fallos++
}
const etapa = (t, clave) => t.etapas.find((e) => e.clave === clave)

const estado = await api('/api/estado')
console.log(`IA: ${estado.ia.modo} (${estado.ia.detalle}) | Voz: ${estado.transcripcion}\n`)
await api('/api/demo/reiniciar', {})
let t = await api('/api/obras/1/tablero')
ok(t.partes.length === 10 && t.etapas.length === 10, `Demo cargada: ${t.partes.length} partes, ${t.etapas.length} etapas, avance global ${t.avanceGlobal} %`)
const antes = { global: t.avanceGlobal, tarrajeo: etapa(t, 'tarrajeo').avance, alertas: t.kpis.alertasAbiertas }

await api('/api/sim/fotos', { demo: true })
const t0 = Date.now()
const r = await api('/api/sim/audio', { demo: true })
console.log(`\nTranscripción (${r.motorTranscripcion}, ${((Date.now() - t0) / 1000).toFixed(1)} s en total con IA):\n  "${r.transcripcion}"`)
console.log(`Extracción (${r.motor}):\n${JSON.stringify(r.datos, null, 1).split('\n').map((l) => '  ' + l).join('\n')}\n`)
t = await api('/api/obras/1/tablero')
const nuevo = t.partes[0]
ok(t.partes.length === 11 && nuevo.id === r.parteId, `Parte guardado (#${r.parteId}, ${nuevo.fecha}, origen ${nuevo.origen})`)
ok(nuevo.fotos.length === 2, `Fotos adjuntas al parte: ${nuevo.fotos.length}`)
ok(etapa(t, 'tarrajeo').avance > antes.tarrajeo, `Tarrajeo: ${antes.tarrajeo} % -> ${etapa(t, 'tarrajeo').avance} %`)
ok(t.avanceGlobal > antes.global, `Avance global: ${antes.global} % -> ${t.avanceGlobal} %`)
ok(r.datos.materiales_faltantes.some((m) => /cemento/i.test(m.material)), `Faltante detectado: ${r.datos.materiales_faltantes.map((m) => m.material).join(', ')}`)
ok(r.datos.personal.total >= 3, `Personal: ${r.datos.personal.total} (${r.datos.personal.detalle.map((p) => p.cantidad + ' ' + p.rol).join(', ')})`)
ok(r.datos.proximos_pasos.length > 0, `Próximos pasos: ${r.datos.proximos_pasos.join('; ')}`)
ok(t.kpis.alertasAbiertas > antes.alertas && t.alertas.some((a) => /cemento/i.test(a.titulo) && a.estado === 'abierta'), `Alerta creada: ${t.alertas.filter((a) => a.estado === 'abierta').map((a) => a.titulo).join(' | ')}`)
const dueno = await api('/api/chat/dueno')
ok(dueno.some((m) => /Alerta de obra/.test(m.texto || '')), 'Alerta inmediata enviada al chat del dueño')
const maestro = await api('/api/chat/maestro')
console.log(`  Respuesta al maestro:\n    ${maestro[maestro.length - 1].texto.replace(/\n/g, '\n    ')}`)

const res = await api('/api/obras/1/resumen', {})
ok(res.estado === 'borrador' && JSON.parse(res.fotos_json).length === 3, `Resumen semanal en borrador (${res.motor_ia}), 3 fotos`)
console.log('  ' + res.texto.replace(/\n/g, '\n  '))
await api('/api/sim/texto', { chat: 'dueno', texto: 'ENVIAR' })
const cliente = await api('/api/chat/cliente')
ok(cliente.some((m) => m.media?.length === 3), 'El dueño respondió ENVIAR y el cliente recibió el resumen con 3 fotos')

console.log('\nCopiloto:')
for (const p of ['¿Cómo va Casa Los Pinos?', '¿Qué obras tienen retraso?', '¿Cuánto cemento faltó esta semana?']) {
    const c = await api('/api/copiloto', { texto: p })
    console.log(`  > ${p}\n    [${(c.herramientas || []).join(', ')}] ${c.respuesta.replace(/\n/g, '\n    ')}`)
    ok(c.respuesta && c.herramientas?.length, `Copiloto respondió usando herramientas`)
}
const c1 = await api('/api/copiloto', { texto: 'Marca pintura al 80 %' })
console.log(`  > Marca pintura al 80 %\n    ${c1.respuesta.replace(/\n/g, '\n    ')}`)
t = await api('/api/obras/1/tablero')
ok(c1.pendiente && etapa(t, 'pintura').avance === 0, 'Acción de cambio quedó PENDIENTE de confirmación (no se ejecutó)')
const c2 = await api('/api/copiloto', { texto: 'sí' })
t = await api('/api/obras/1/tablero')
ok(etapa(t, 'pintura').avance === 80, `Tras confirmar: pintura = ${etapa(t, 'pintura').avance} % (${c2.respuesta})`)
const c3 = await api('/api/copiloto', { texto: 'Recuérdale al residente a las 18:30 en vez de 19:00' })
console.log(`  > Recuérdale al residente a las 18:30 en vez de 19:00\n    [${(c3.herramientas || []).join(', ')}] ${c3.respuesta.replace(/\n/g, '\n    ')}`)
const c3b = await api('/api/copiloto', { texto: 'sí' })
console.log(`  > sí\n    [${(c3b.herramientas || []).join(', ')}] ${c3b.respuesta.replace(/\n/g, '\n    ')}`)
let autos = await api('/api/automatizaciones')
const rec = autos.find((a) => a.tipo === 'recordatorio_parte')
ok(rec.hora === '18:30' && rec.destinatario === 'residente', `Automatización modificada por el copiloto: ${rec.nombre} ${rec.hora}, próxima ${rec.proxima_ejecucion}`)
const c4 = await api('/api/copiloto', { texto: 'Agrega la etapa impermeabilización' })
console.log(`  > Agrega la etapa impermeabilización\n    [${(c4.herramientas || []).join(', ')}] ${c4.respuesta.replace(/\n/g, '\n    ')}`)
await api('/api/copiloto', { texto: 'no' })
t = await api('/api/obras/1/tablero')
ok(c4.pendiente && t.etapas.length === 10, 'Agregar etapa + "no" -> cancelado, sin cambios')

console.log('\nAutomatizaciones:')
const ej = await api(`/api/automatizaciones/${rec.id}/ejecutar`, {})
ok(ej.resultado === 'omitida', `Recordatorio con parte ya recibido hoy -> ${ej.resultado}: ${ej.detalle}`)
autos = await api('/api/automatizaciones')
const al = autos.find((a) => a.tipo === 'alerta_dueno')
ok(al.ejecuciones.some((e) => e.resultado === 'ok'), `Alerta al dueño registrada en el log: ${al.ejecuciones[0]?.detalle}`)

console.log(`\n${fallos ? `${fallos} verificación(es) fallaron` : 'Todas las verificaciones pasaron'}.`)
process.exit(fallos ? 1 : 0)
