# Bitácora de obra: partes diarios, tablero de avance, alertas y fotos (API en :3102).
# La pila la levanta como servicio «bitacora-obra»; el panel la lee por /obra-api/ y /obra-fotos/.
FROM node:24-slim
WORKDIR /srv/bitacora
ENV NODE_ENV=production PORT_OBRA=3102 WHISPER=0 WHATSAPP=0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --no-audit --no-fund
COPY . .
# Los datos de la obra de muestra se copian a un volumen la primera vez (ver entrypoint).
RUN mkdir -p /srv/bitacora/semilla && cp -r data/. /srv/bitacora/semilla/
EXPOSE 3102
CMD ["sh", "-c", "if [ ! -f data/obra.db ]; then mkdir -p data && cp -r semilla/. data/; fi; exec node --no-warnings src/app.js"]
