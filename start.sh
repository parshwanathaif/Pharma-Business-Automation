#!/usr/bin/env bash
# macOS / Linux: ./start.sh   (needs Docker Desktop or Docker Engine)
set -euo pipefail
cd "$(dirname "$0")"
docker info >/dev/null 2>&1 || { echo "Docker is not running. Install/open Docker Desktop, then run ./start.sh again."; exit 1; }
echo "Building and starting (first time: 5-10 minutes)..."
docker compose up -d --build
for i in $(seq 1 120); do curl -fs http://localhost:3000/login >/dev/null 2>&1 && break; [ "$i" = 120 ] && { docker compose logs --tail 40 app; exit 1; }; sleep 3; done
echo; cat local-data/LOGIN.txt; echo
(command -v open >/dev/null && open http://localhost:3000) || (command -v xdg-open >/dev/null && xdg-open http://localhost:3000) || true
echo "Stop with: docker compose stop"
