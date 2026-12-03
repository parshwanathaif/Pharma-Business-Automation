#!/bin/sh
# Container start: create missing secrets once, prepare the database, start the app.
# Values already provided through the environment (.env / hosting settings) always win.
set -eu
DATA_DIR="${DATA_DIR:-/data}"
mkdir -p "$DATA_DIR/storage"
SECRETS="$DATA_DIR/secrets.env"
rand() { node -e "console.log(require('crypto').randomBytes($1).toString('$2'))"; }

if [ ! -f "$SECRETS" ]; then
  echo "First start: creating secret keys and the administrator password"
  umask 077
  {
    echo "APP_ENCRYPTION_KEY=$(rand 32 base64)"
    echo "CRON_SECRET=$(rand 16 hex)"
    echo "SEED_ADMIN_PASSWORD=Pls-$(rand 6 hex)-9A"
  } > "$SECRETS"
fi
# load generated values only where the environment did not set them
while IFS='=' read -r k v; do
  [ -z "$k" ] && continue
  eval "cur=\${$k:-}"
  [ -z "$cur" ] && export "$k=$v"
done < "$SECRETS"

export STORAGE_LOCAL_DIR="${STORAGE_LOCAL_DIR:-$DATA_DIR/storage}"
export SEED_ADMIN_EMAIL="${SEED_ADMIN_EMAIL:-admin@pls.local}"
export APP_BASE_URL="${APP_BASE_URL:-http://localhost:3000}"

if [ "${1:-}" = "worker" ]; then
  echo "Starting the mailbox checker"
  exec npm run worker:email
fi

echo "Preparing the database"
i=0
until npx prisma migrate deploy; do
  i=$((i + 1)); [ "$i" -ge 30 ] && { echo "Database not reachable"; exit 1; }
  sleep 2
done
npm run db:seed

cat > "$DATA_DIR/LOGIN.txt" <<TXT
PLS Smart Commercial Control

Open:     $APP_BASE_URL
Email:    $SEED_ADMIN_EMAIL
Password: $SEED_ADMIN_PASSWORD
(If you already changed it after signing in, use your new password.)
TXT
[ "${SEED_SAMPLE_DATA:-false}" = "true" ] && cat >> "$DATA_DIR/LOGIN.txt" <<TXT

Sample users (same first password): employee@pls.local, verifier1@pls.local,
verifier2@pls.local, verifier3@pls.local, viewer@pls.local
TXT
echo "Ready - sign-in details are in $DATA_DIR/LOGIN.txt"
exec npm start
