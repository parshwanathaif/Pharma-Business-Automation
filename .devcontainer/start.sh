#!/usr/bin/env bash
# One command that gets everything running (safe to run any number of times):
#   installs packages, creates settings, prepares the database with SAMPLE data,
#   starts the app, waits until it answers, and writes the sign-in details to LOGIN.txt.
set -uo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-3000}"

# only one copy at a time (a second run waits for the first instead of colliding with it)
exec 9>/tmp/pls-start.lock
flock -w 900 9 || { echo "Another setup is still running"; exit 1; }

step() { echo; echo "==> $*"; }

[ -d node_modules ] && [ -x node_modules/.bin/next ] || { step "Installing packages (a few minutes the first time)"; npm ci || exit 1; }

if [ ! -f .env ]; then
  step "Creating settings"
  PW="Pls-$(node -e "console.log(require('crypto').randomBytes(6).toString('hex'))")-9A"
  cat > .env <<ENV
DATABASE_URL="${DATABASE_URL:-postgresql://pls:pls@db:5432/pls?schema=public}"
APP_ENCRYPTION_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")"
APP_BASE_URL="http://localhost:$PORT"
CRON_SECRET="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
SEED_ADMIN_EMAIL="admin@pls.local"
SEED_ADMIN_PASSWORD="$PW"
SEED_SAMPLE_DATA="true"
STORAGE_DRIVER="local"
STORAGE_LOCAL_DIR="./storage"
ENV
fi

set -a; . ./.env; set +a

step "Waiting for the database"
for i in $(seq 1 60); do
  npx prisma migrate deploy >/tmp/pls-migrate.log 2>&1 && break
  [ "$i" = 60 ] && { cat /tmp/pls-migrate.log; echo "Database not reachable"; exit 1; }
  sleep 2
done

step "Loading sample data (only if the database is empty)"
npm run db:seed >/tmp/pls-seed.log 2>&1 || { cat /tmp/pls-seed.log; exit 1; }

if curl -fsS "http://localhost:$PORT/login" >/dev/null 2>&1; then
  step "App is already running"
else
  step "Starting the app"
  nohup npm run dev -- -p "$PORT" >/tmp/pls-dev.log 2>&1 9>&- &
  for i in $(seq 1 90); do
    curl -fsS "http://localhost:$PORT/login" >/dev/null 2>&1 && break
    [ "$i" = 90 ] && { tail -30 /tmp/pls-dev.log; echo "App did not start"; exit 1; }
    sleep 2
  done
fi

cat > LOGIN.txt <<TXT
PLS Smart Commercial Control (test copy with SAMPLE data)

Open the app: PORTS tab -> click the globe next to port $PORT

Sign in:  admin@pls.local
Password: $SEED_ADMIN_PASSWORD

Other sample users (same password):
  employee@pls.local   verifier1@pls.local   verifier2@pls.local   verifier3@pls.local   viewer@pls.local
TXT
echo
echo "=============================================================="
echo " READY.  Open the PORTS tab and click the globe next to port $PORT"
echo " Sign in:  admin@pls.local    Password: $SEED_ADMIN_PASSWORD"
echo " (also saved in the file LOGIN.txt)"
echo "=============================================================="
