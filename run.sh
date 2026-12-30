#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-12000}"
exec python -m uvicorn app.main:app --host 0.0.0.0 --port "$PORT"
