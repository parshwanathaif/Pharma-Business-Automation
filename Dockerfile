# PLS Smart Commercial Control - one image for the web app (and the optional email worker)
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build && sed -i 's/\r$//' docker/entrypoint.sh && chmod +x docker/entrypoint.sh
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD curl -fsS http://localhost:3000/login >/dev/null || exit 1
ENTRYPOINT ["/app/docker/entrypoint.sh"]
