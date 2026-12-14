# Recorrido de la solución

Cómo mostrar, en unos 6 minutos, los cuatro dolores que resuelve: respuesta al prospecto con visita agendada, presupuesto por nota de voz, seguimiento automático y avance de obra. Todo funciona con el simulador de WhatsApp (perfil `simulador`), sin líneas reales. Las contraseñas de los usuarios están en `.env` (`SEED_*_PASSWORD`).

## Contactos del simulador

Números reservados, que no se asignan a nadie:

| Teléfono | Quién |
|---|---|
| 573909990102 | Gabriela López, prospecta; su lead recibe el PDF del presupuesto) |
| 573909990101 | Diego Fernández, prospecto |
| 573909990103 | Paola Cevallos, prospecta (para ensayar) |
| 573909990104 | Julio Quispe, maestro: su número está en `HORIZONTE_CONTRATISTAS`, así que sus mensajes van al cotizador y no a la atención de clientes |


## Paso a paso
## Secuencia  (unos 6 minutos)

Preparación: comprueba que los servicios `whisper` y `bitacora-obra` estén arriba (`docker compose ps`) y manda una nota de voz de prueba antes, para que se descargue el modelo de transcripción. El agente ya carga solo la configuración de Horizonte al arrancar y cada minuto (`/salud` → `origen: crm`). Después abre tres pestañas a 1280×800 o más. (1) el simulador de WhatsApp (http://localhost:4301), (2) el panel (http://localhost:3000) con la sesión de Carlos, (3) Chatwoot (http://localhost:3010).

| # | Pantalla | Acción | Qué se ve |
|---|---|---|---|
| 1 | Panel › Inicio | Mostrar el tablero. | «Hola, Carlos», marca de Horizonte en la barra, visitas técnicas de hoy, tareas de seguimiento y leads urgentes. |
| 2 | Panel › Pipeline | Abrir el pipeline «Remodelación». | Nuevo contacto › Visita agendada › Presupuesto enviado › Negociación › Ganado / Perdido, con leads reales de Quito en cada etapa. |
| 3 | Simulador | Elegir a **Gabriela López** y escribir: «Hola, buenas tardes. Quiero remodelar el baño de mi departamento en Cumbayá, mide más o menos 2 por 2.5. ¿Cuánto me costaría?» | La IA responde en segundos con un rango orientativo y ofrece la visita técnica gratuita. Dolor 1: el prospecto ya no espera a que el dueño salga de la obra. |
| 4 | Simulador | «Quiero cambiar piso, azulejos, el inodoro y la ducha. Me llamo Gabriela López. ¿Pueden venir el martes en la mañana?» y después «El martes a las 10 está perfecto. Calle Francisco de Orellana 120, Cumbayá.» | La IA ofrece tres horarios libres de Julio Quispe y, al elegir uno, aparta la visita técnica en la agenda (queda «propuesta», pendiente de que el equipo la confirme en Chatwoot). |
| 5 | Chatwoot | Abrir la conversación de Gabriela. | La conversación completa en la bandeja del equipo, con las pestañas del CRM a la derecha. |
| 6 | Panel › Visitas técnicas | Abrir el martes. | La visita que apartó la IA, junto a las de la semana de Julio. Confirmarla y mover el lead a «Visita agendada». |
| 7 | Simulador | Cambiar a **Julio Quispe, maestro** y mandar el adjunto «Nota de voz: baño de la Sra. López». | Unos 30–60 s después llega el borrador por partidas con el total y las preguntas por lo que falta (como quién pone el WC). Dolores 2 y 3. |
| 8 | Simulador | Responder: «El WC y la regadera los pone Horizonte, gama media. El plafón es de 5 metros cuadrados.» | El borrador se actualiza y ya no quedan preguntas. |
| 9 | Simulador | Escribir «Aprobar». | «Listo, presupuesto P-0xxx por $… creado», con el PDF adjunto y el enlace al panel. |
| 10 | Panel › Presupuesto por audio | Abrir el enlace o el presupuesto de la lista. | La hoja por capítulos: subtotal, IVA 15 %, total, supuestos y la transcripción. «Ver PDF» abre el PDF con el logo. |
| 11 | Panel › Presupuestos | Abrir la orden nueva. | La orden emitida con una línea por partida y «Presupuesto P-0xxx · Ver PDF». |
| 12 | Panel › Pipeline | Ver a Gabriela López. | Pasó sola a «Presupuesto enviado». En Pipeline › Automatizaciones están el aviso al dueño y los seguimientos a los 2 y 5 días. Dolor 4. |
| 13 | Panel › Obras | Abrir «Obras». | Portada con la foto de la obra: «70 % · va 1 punto atrasada» (Instalaciones va en 45 % y debía ir en 69 %). «Hoy en obra» con lo que contó el maestro, las fotos del día (clic para ampliar), personal y materiales; la alerta «Falta cemento» con su foto y quién la reportó; las etapas como pasos (Instalaciones atrasada, con su motivo) y el muro de partes con fotos. Dolor 5. |
| 14 | Bitácora de obra (http://localhost:3102) | «Mandar 2 fotos» y «Mandar nota de voz» en el chat del maestro. | El parte del día actualiza el avance por etapa, avisa del faltante de cemento y prepara el resumen semanal para la Familia Rivera. |
