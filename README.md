<div align="center">

# Bizzgrowth Constructora

**CRM de código abierto para constructoras y empresas de remodelación, con un agente de IA que atiende por WhatsApp y un cotizador que convierte la nota de voz del maestro en un presupuesto por partidas.**

Responde al prospecto en segundos y agenda la visita técnica, arma el presupuesto desde la obra, hace el seguimiento solo
y muestra cómo va cada obra con las fotos del parte diario.

![Node 24](https://img.shields.io/badge/Node-24-339933?logo=node.js&logoColor=white)
![Angular 22](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)
![NestJS 10](https://img.shields.io/badge/NestJS-10-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-4169E1?logo=postgresql&logoColor=white)
![Chatwoot](https://img.shields.io/badge/Chatwoot-bandeja-1F93FF)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)
![Licencia MIT](https://img.shields.io/badge/licencia-MIT-green)

[Qué resuelve](#qué-resuelve) · [Instalación rápida](#instalación-rápida) · [IA con DeepSeek](#ia-con-deepseek) · [Recorrido](docs/guion-demo.md) · [Documentación](docs/README.md)

</div>

---

## Qué es

Bizzgrowth Constructora es [Bizzgrowth CRM](https://github.com/Bizzgrowth/bizzgrowth-crm) preparado para el día a día
de una pyme de construcción y remodelación (baños, cocinas, ampliaciones):

- un **panel** con leads, pipeline de remodelación, visitas técnicas, presupuestos, partidas y precios, y obras;
- un **agente de IA** que atiende el WhatsApp de la empresa, califica al prospecto (ambiente, medidas, sector, plazo,
  fotos), da precios de la lista de partidas y aparta la visita técnica en la agenda del maestro;
- un **cotizador por nota de voz**: el maestro manda un audio y fotos desde la obra y recibe el presupuesto por
  partidas con sus precios, las preguntas por lo que falta y, al escribir «Aprobar», el PDF con logo e IVA;
- una **vista de obra** con el avance real frente al plan, el parte del día con fotos, alertas de faltantes y etapas;
- una **bandeja de equipo en Chatwoot** para lo que la IA pasa a una persona.

## Qué resuelve

| Dolor de la constructora | Cómo lo resuelve | Dónde se ve |
|---|---|---|
| El prospecto escribe y nadie responde: el dueño está en obra y el mensaje se enfría | El agente responde en segundos, califica y ofrece tres horarios libres del maestro; al elegir uno, la visita queda apartada | WhatsApp del cliente y **Visitas técnicas** |
| Los presupuestos se hacen de noche en Excel | Nota de voz y fotos del maestro → borrador por partidas con la lista de precios de la empresa, preguntas por lo que falta, «Aprobar» → orden y PDF | **Presupuesto por audio** y **Presupuestos** |
| Presupuestos enviados sin seguimiento | Al pasar a «Presupuesto enviado», el pipeline programa el aviso al dueño y los seguimientos a los 2 y 5 días | **Pipeline › Automatizaciones** e **Inicio** |
| Fotos y avances perdidos en grupos de WhatsApp | El maestro manda su parte por WhatsApp; la obra muestra avance por etapa, fotos del día y alertas como «Falta cemento» | **Obras** |
| El cliente no ve el avance | Resumen semanal para la familia con el avance y lo hecho en la semana | Bitácora de obra |

## Capturas

| Inicio | Obras |
|---|---|
| ![Inicio del dueño](docs/capturas/inicio.png) | ![Avance de obra con fotos](docs/capturas/obras.png) |
| **Presupuesto por audio** | **Pipeline de remodelación** |
| ![Presupuesto por partidas](docs/capturas/presupuesto-audio.png) | ![Pipeline](docs/capturas/pipeline.png) |
| **Entrar** | |
| ![Pantalla de entrada](docs/capturas/entrar.png) | |

<sub>Datos ficticios.</sub>

## Qué incluye

| | |
|---|---|
| **Leads y pipeline** | Pipeline «Remodelación»: Nuevo contacto › Visita agendada › Presupuesto enviado › Negociación › Ganado / Perdido, con automatizaciones por etapa. |
| **Visitas técnicas** | Agenda del maestro con sus horarios; la IA aparta la visita y el equipo la confirma. |
| **Agente de IA** | Trata de usted, entiende texto, audios y fotos, da los precios que la empresa marca como decibles y pasa a una persona cuando hace falta. |
| **Presupuesto por audio** | Transcripción local (faster-whisper), partidas con cantidades y precios de la lista, IVA, supuestos y preguntas; aprobación por WhatsApp y PDF con logo. |
| **Partidas y precios** | Lista de partidas por capítulo (pisos y revestimientos, sanitarios, instalaciones…), material más mano de obra. |
| **Obras** | Avance real frente al plan, parte del día con fotos, alertas, etapas como pasos y muro de partes; enlace al cronograma en OpenProject. |
| **Identidad propia** | Grafito, naranja y ámbar, títulos en Archivo y texto en Manrope; nombre y logo de la empresa configurables en `frontend-crm/public/config.js`. |

## Arquitectura

```mermaid
flowchart LR
  cliente["Prospecto<br/>WhatsApp"] --> chatwoot["Chatwoot<br/>bandeja del equipo"]
  maestro["Maestro de obra<br/>nota de voz y fotos"] --> chatwoot
  chatwoot -- "agent bot" --> agente["Agente de IA<br/>NestJS"]
  agente --> llm["LiteLLM"] --> deepseek["DeepSeek"]
  agente --> whisper["faster-whisper<br/>transcripción local"]
  agente -- "API interna" --> api["API del CRM<br/>NestJS"]
  equipo["Dueño y equipo"] --> panel["Panel<br/>Angular"]
  panel --> api
  panel -- "/obra-api/" --> bitacora["Bitácora de obra"]
  api --> db[("PostgreSQL")]
  api --> redis[("Redis")]
```

El CRM es la fuente de verdad: negocio, usuarios, pipeline, agenda, partidas y la configuración de la IA. La IA no toca
la base de datos: consulta y escribe en el CRM por una API interna que valida cada operación.

**Stack:** Angular 22 + Angular Material · Node 24 + NestJS 10 + BullMQ · PostgreSQL 16 + pgvector · Redis 7.2 ·
LiteLLM · Chatwoot · faster-whisper · Docker Compose.

## Instalación rápida

Requisitos: Docker con Compose v2 y `openssl`.

```bash
git clone https://github.com/Bizzgrowth/bizzgrowth-constructora.git
cd bizzgrowth-constructora
./instalar.sh --completo --simulador   # CRM + agente de IA + Chatwoot + simulador de WhatsApp
node scripts/horizonte/partidas.mjs     # lista de partidas y precios
node scripts/horizonte/configurar.mjs   # negocio, pipeline, agenda, IA y datos ficticios
```

`instalar.sh` crea el `.env` con claves al azar, busca puertos libres, construye las imágenes, levanta todo y deja
Chatwoot conectado al CRM y al agente. La primera vez tarda varios minutos. Se puede volver a correr sin perder nada.
Al terminar muestra todas las direcciones y dónde están las contraseñas (`SEED_*_PASSWORD` en `.env`).

| Servicio | Dirección por defecto |
|---|---|
| Panel del CRM | http://localhost:3000 |
| API (salud) | http://localhost:4000/api/salud |
| Chatwoot | http://localhost:3010 |
| Agente de IA | http://localhost:4100 |
| Simulador de WhatsApp (Meta) | http://localhost:4301 |
| Bitácora de obra | http://localhost:3102 |

Todo se publica solo en `127.0.0.1`. Si un puerto estaba ocupado, el instalador usa el siguiente libre y lo anota en
`.env`.

**Presupuesto por audio.** Las notas de voz las transcribe el servicio `whisper` de la pila (faster-whisper en CPU,
API compatible con OpenAI, perfil `completo`). La primera nota tarda más porque descarga el modelo
(`AGENTE_STT_MODELO`, por defecto `Systran/faster-whisper-small`, unos 500 MB) a un volumen. No hay binarios ni
modelos en el repositorio.

**Obras.** La pantalla lee la bitácora de obra, el servicio `bitacora-obra` (carpeta [`bitacora-obra/`](bitacora-obra/README.md)),
que trae la obra «Casa Los Pinos – 2 pisos» con sus partes diarios, fotos, alertas y etapas. Funciona sin
OpenProject; el cronograma en OpenProject es opcional (`npm run openproject` dentro de `bitacora-obra`).

El recorrido completo está en [docs/guion-demo.md](docs/guion-demo.md).

> **Ojo:** los datos ficticios traen teléfonos inventados. No conectes una línea real de WhatsApp sobre esa base: los
> recordatorios y avisos saldrían a esos números. Usa una base limpia.

## IA con DeepSeek

1. Crea una clave en la plataforma de DeepSeek.
2. Escríbela en `.env`, en la variable `DEEPSEEK_API_KEY`. Nunca la subas al repositorio (`.env` está en `.gitignore`).
3. Aplica el cambio: `docker compose --profile completo up -d --force-recreate llm agente`.

El agente lee la configuración publicada en **Inteligencia artificial** al arrancar y cada minuto. Sin clave, todo lo
demás funciona y el agente no responde. LiteLLM también acepta otros proveedores; ver
[docs/inteligencia-artificial.md](docs/inteligencia-artificial.md).

## Despliegue en tu servidor

Necesitas un servidor Linux con Docker y Compose v2 (recomendado: 4 vCPU y 8 GB de RAM), un dominio apuntando a la IP
del servidor y los puertos 80 y 443 libres. La guía completa, con proxy HTTPS (Caddy), respaldos y actualización, está
en [docs/produccion.md](docs/produccion.md). Para conectar WhatsApp, [docs/whatsapp.md](docs/whatsapp.md).

`ZONA_HORARIA`, `PAIS_FESTIVOS` y `FESTIVOS_NACIONALES_EXTRA` se definen en `.env`
([docs/configuracion.md](docs/configuracion.md)).

## Adáptalo a tu constructora

Desde el panel: partidas y precios, etapas del pipeline, horarios del maestro, el tono y el conocimiento de la IA. En
`frontend-crm/public/config.js`, sin recompilar: nombre y logo de la empresa, moneda, menú y nombres de las pantallas.
Para el código, [docs/personalizar.md](docs/personalizar.md).

## Estructura del repositorio

```
backend/           API del CRM (NestJS), presupuestos de obra (src/modulos/presupuestos-obra) y esquema (sql/)
frontend-crm/      Panel web (Angular), con «Presupuesto por audio» y «Obras»
agente-ia/         Agente de IA: turnos, agenda, cotizador por WhatsApp, salvaguardas
contratos/         Modelo de datos, permisos y validaciones compartidos
meta-simulador/    Simulador de la API de WhatsApp de Meta, para probar sin enviar mensajes reales
ops/               Chatwoot, LiteLLM, Postgres y ejemplo de producción
bitacora-obra/     Bitácora de obra: partes diarios, fotos, alertas y avance (servicio bitacora-obra)
scripts/horizonte/ Configuración del negocio, partidas y prueba de punta a punta
docs/              Documentación y recorrido de la solución (docs/guion-demo.md)
docker-compose.yml Toda la pila
instalar.sh        Instalador de un solo comando
```

## Basado en Bizzgrowth CRM

Este repositorio parte de [Bizzgrowth CRM](https://github.com/Bizzgrowth/bizzgrowth-crm) y conserva su arquitectura,
sus pruebas y su documentación general. Los proyectos de terceros que ejecuta (Chatwoot, LiteLLM, PostgreSQL, Redis,
Caddy y otros) tienen su propia licencia: ver [AVISOS-DE-TERCEROS.md](AVISOS-DE-TERCEROS.md).

## Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md). Para reportar una vulnerabilidad, usa los avisos de seguridad privados de
GitHub: [SECURITY.md](SECURITY.md).

## Licencia

MIT, por Bizzgrowth. Ver [LICENSE](LICENSE) y [AVISOS-DE-TERCEROS.md](AVISOS-DE-TERCEROS.md).
