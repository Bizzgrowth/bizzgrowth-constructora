# Bitácora de obra

Partes diarios del maestro (nota de voz, fotos o texto), avance por etapa frente al plan, alertas de faltantes y
resumen semanal para el cliente. Es la fuente de la pantalla **Obras** del panel.

- API en `:3102` (`/api/obras/:id/tablero`, `/fotos/...`). El panel la lee por `/obra-api/` y `/obra-fotos/`
  (`frontend-crm/nginx.conf`).
- Base SQLite en `data/obra.db`, con la obra «Casa Los Pinos – 2 pisos», sus partes y fotos (Pexels, licencia libre;
  autores en `assets/fotos-demo/CREDITOS.md`).
- Interfaz propia en http://localhost:3102 con un chat estilo WhatsApp para mandar partes que usa el mismo motor.

## Arrancar

Con la pila: el servicio `bitacora-obra` de `docker-compose.yml` se levanta con los perfiles `crm` y `completo`.

Sin Docker (Node 24):

```bash
cd bitacora-obra
npm install --omit=optional
npm start
```

## IA

Con `DEEPSEEK_API_KEY` en el `.env` (de esta carpeta o de la raíz del repositorio) la extracción de los partes y el
resumen semanal usan DeepSeek. Sin clave funciona con reglas en español. La clave nunca se imprime.

## OpenProject (opcional)

«Obras» se ve completa sin OpenProject. Si quiere el cronograma (Gantt) sincronizado:

1. Defina en `.env` `OPENPROJECT_ADMIN_CLAVE`, `OPENPROJECT_API_USUARIO` y `OPENPROJECT_API_CLAVE` (claves suyas).
2. `npm run openproject`: levanta el contenedor `openproject/openproject:16` en el puerto 8102, lo configura y carga la
   obra con sus etapas, hitos y partes.

## Licencia

MIT. Parte del starter `base-js-baileys-json` de BuilderBot (ver `LICENSE-BUILDERBOT.md`).
