FROM node:22-alpine

WORKDIR /app
COPY . .

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

# o build roda ao iniciar para usar as variáveis de ambiente do container (SUPABASE_URL, GOOGLE_MAPS_KEY etc.)
CMD ["sh", "-c", "node publish/build.mjs && node prod-server.mjs"]
