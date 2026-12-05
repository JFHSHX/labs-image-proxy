#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
set -a
if [[ -f .env ]]; then
  # shellcheck disable=SC1091
  . ./.env
fi
set +a
exec node src/index.js
