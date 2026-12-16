#!/bin/bash
cd "$(dirname "$0")"
set -a; . ./.env; set +a
exec node dist/index.js
