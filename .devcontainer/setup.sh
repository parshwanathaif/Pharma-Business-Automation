#!/usr/bin/env bash
# Runs once when the Codespace is created: installs, creates the database and loads SAMPLE data.
set -euo pipefail
npm ci
if [ ! -f .env ]; then
  PW="Pls-$(node -e "console.log(require('crypto').randomBytes(6).toString('hex'))")-9A"
  cat > .env <<ENV
DATABASE_URL="postgresql://pls:pls@db:5432/pls?schema=public"
APP_ENCRYPTION_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")"
APP_BASE_URL="http://localhost:3000"
CRON_SECRET="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
SEED_ADMIN_EMAIL="admin@pls.local"
SEED_ADMIN_PASSWORD="$PW"
SEED_SAMPLE_DATA="true"
STORAGE_DRIVER="local"
STORAGE_LOCAL_DIR="./storage"
ENV
fi
npx prisma migrate deploy
set -a; . ./.env; set +a
npm run db:seed
echo "=============================================================="
echo " Sign in:  admin@pls.local   password: $SEED_ADMIN_PASSWORD"
echo " Sample users (same password): employee@pls.local, verifier1@pls.local,"
echo " verifier2@pls.local, verifier3@pls.local, viewer@pls.local"
echo "=============================================================="
