#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="$ROOT/.devrun"
LOG_DIR="$ROOT/.devlogs"

mkdir -p "$RUN_DIR" "$LOG_DIR"
"$ROOT/scripts/stop-dev.sh" >/dev/null 2>&1 || true

nohup "$ROOT/scripts/dev-backend.sh" >"$LOG_DIR/backend.log" 2>&1 &
echo $! >"$RUN_DIR/backend.pid"

env -u PMS_ADMIN_PASSWORD nohup "$ROOT/scripts/dev-frontend.sh" >"$LOG_DIR/frontend.log" 2>&1 &
echo $! >"$RUN_DIR/frontend.pid"

echo "PMS dev services are starting"
echo "Note: first backend startup may take longer while Python packages install"
echo "Backend log:  $LOG_DIR/backend.log"
echo "Frontend log: $LOG_DIR/frontend.log"
echo "Backend:      http://localhost:8000"
echo "Frontend:     check the frontend log for the active URL"
