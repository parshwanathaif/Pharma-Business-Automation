# PLS Smart Commercial Control - production image (web app + email worker use the same image)
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build
ENV NODE_ENV=production PORT=3000 STORAGE_LOCAL_DIR=/data/storage
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD curl -fsS http://localhost:3000/login >/dev/null || exit 1
CMD ["sh", "-c", "npx prisma migrate deploy && npm start"]
