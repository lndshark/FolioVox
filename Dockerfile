FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3051
ENV DATA_DIR=/app/data
ENV CONFIG_DIR=/app/config

RUN apk add --no-cache su-exec ffmpeg

# Copy production dependencies and built artifacts
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/Dockerfile /app/docker-compose.yml /app/.dockerignore /app/.env.example ./

RUN mkdir -p /app/data/epubs /app/data/audio /app/data/covers /app/data/voices /app/data/voice-models /app/config \
  && chown -R node:node /app \
  && printf '%s\n' \
    '#!/bin/sh' \
    'set -e' \
    'DATA_DIR="${DATA_DIR:-/app/data}"' \
    'CONFIG_DIR="${CONFIG_DIR:-/app/config}"' \
    'if [ "$(id -u)" = "0" ]; then' \
    '  for d in "$DATA_DIR" "$DATA_DIR/epubs" "$DATA_DIR/audio" "$DATA_DIR/covers" "$DATA_DIR/voices" "$DATA_DIR/voice-models" "$CONFIG_DIR"; do' \
    '    mkdir -p "$d"' \
    '    if [ "$(stat -c %u "$d")" != "$(id -u node)" ]; then' \
    '      chown -R node:node "$d" 2>/dev/null || true' \
    '    fi' \
    '  done' \
    '  exec su-exec node "$@"' \
    'fi' \
    'mkdir -p "$DATA_DIR/epubs" "$DATA_DIR/audio" "$DATA_DIR/covers" "$DATA_DIR/voices" "$DATA_DIR/voice-models" "$CONFIG_DIR" 2>/dev/null || true' \
    'exec "$@"' \
    > /usr/local/bin/docker-entrypoint.sh \
  && chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3051
VOLUME ["/app/data", "/app/config"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3051}/api/health" || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "dist/server.js"]
