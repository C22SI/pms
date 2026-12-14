#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT/backend"
DEFAULT_VENV_DIR="$BACKEND_DIR/.venv"
VENV_DIR="${PMS_WSL_VENV_DIR:-$DEFAULT_VENV_DIR}"
PYTHON_BIN="${PYTHON_BIN:-python3}"
VENV_PYTHON="$VENV_DIR/bin/python"

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Python 3 is required" >&2
  exit 1
fi

if [ ! -x "$VENV_PYTHON" ]; then
  "$PYTHON_BIN" -m venv "$VENV_DIR"
fi

if ! "$VENV_PYTHON" -m pip --version >/dev/null 2>&1; then
  echo "pip is required in the backend virtualenv" >&2
  exit 1
fi

"$VENV_PYTHON" -m pip install -r "$BACKEND_DIR/requirements.txt"

cd "$BACKEND_DIR"
exec "$VENV_PYTHON" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
