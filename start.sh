#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077

if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
fi
(
  cd backend
  uv sync --locked --python 3.12
  .venv/bin/python embeddings.py
)
(
  cd frontend
  if [ ! -x node_modules/.bin/vite ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    npm ci --no-audit --no-fund
  fi
  npm run build
)
cd backend
exec .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
