#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "Первый запуск — устанавливаю зависимости..."
  npm install
fi

if [ ! -f "dist/index.js" ]; then
  npm run build
fi

exec node dist/index.js
