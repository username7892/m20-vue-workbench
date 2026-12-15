ARG NODE_BASE=node:22-bookworm
ARG FFMPEG_BASE=mwader/static-ffmpeg:8.0.1
FROM ${FFMPEG_BASE} AS ffmpeg
FROM ${NODE_BASE}

ARG APP_UID=1000
ARG APP_GID=1000
RUN if [ "$APP_GID" != 1000 ]; then groupmod -g "$APP_GID" node; fi \
    && if [ "$APP_UID" != 1000 ]; then usermod -u "$APP_UID" node; fi \
    && command -v ssh >/dev/null

ENV NODE_ENV=production
WORKDIR /app
COPY package.json localMapsPlugin.js ./
COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg
COPY server ./server
COPY src/shared ./src/shared
COPY node_modules ./node_modules
COPY dist ./dist

USER node
CMD ["node", "server/index.js"]
