#!/usr/bin/env bash
# Run the configured local web stack on this Mac. Stop everything with Ctrl+C.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p tmp/run
npm --prefix customer-service run build
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
start() {
  local name="$1" directory="$2"
  shift 2
  (cd "$directory" && exec "$@") >"$ROOT/tmp/run/$name.log" 2>&1 &
  pids+=("$!")
}
if [[ -S "$ROOT/tmp/mysql.sock" ]] && /usr/local/mysql/bin/mysqladmin --no-defaults --socket="$ROOT/tmp/mysql.sock" ping >/dev/null 2>&1; then
  echo 'Using the running project database on port 3336.'
else
  start mysql "$ROOT" /usr/local/mysql/bin/mysqld --no-defaults \
    --datadir="$ROOT/tmp/mysql" --bind-address=127.0.0.1 --port=3336 \
    --socket="$ROOT/tmp/mysql.sock" --pid-file="$ROOT/tmp/mysql.pid" --mysqlx=OFF
  ready=false
  for ((attempt=0; attempt<60; attempt++)); do
    if /usr/local/mysql/bin/mysqladmin --no-defaults --socket="$ROOT/tmp/mysql.sock" ping >/dev/null 2>&1; then ready=true; break; fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then cat tmp/run/mysql.log; exit 1; fi
fi
start sentiment "$ROOT/sentiment-service" .venv/bin/python -m uvicorn server:app --env-file .env --host 127.0.0.1 --port 8000
if [[ -x "$ROOT/ddos-service/.venv/bin/python" ]]; then
  DDOS_SERVICE_SECRET="$(node --env-file="$ROOT/admin-service/.env" -p 'process.env.DDOS_SERVICE_SECRET || process.env.INTERNAL_SERVICE_SECRET')" \
    start ddos "$ROOT/ddos-service" .venv/bin/python -m uvicorn server:app --host 127.0.0.1 --port 8002
else
  echo 'DDoS detection is disabled until ddos-service/.venv is set up.'
fi
start customer "$ROOT/customer-service" node --watch dist/src/main.js
start admin "$ROOT/admin-service" node --watch src/server.js
start billing "$ROOT/billing-service" node src/server.js
start portal "$ROOT/admin-portal" node node_modules/vite/bin/vite.js --host localhost --port 5173 --strictPort
echo 'Starting WANCOM. Open http://localhost:5173/login after the services finish loading.'
echo 'Logs: tmp/run/*.log. Stop the stack with Ctrl+C.'
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo 'A service stopped. Check tmp/run/*.log.' >&2
      exit 1
    fi
  done
  sleep 2
done
