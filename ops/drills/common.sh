#!/usr/bin/env bash
set -euo pipefail

: "${ZSHIELD_RELAY_URL:=http://127.0.0.1:8080}"

fetch_json() {
  local path="$1"
  curl -fsS "${ZSHIELD_RELAY_URL}${path}"
}

json_get() {
  local expr="$1"
  bun -e "const fs = require('fs'); const input = fs.readFileSync(0, 'utf8'); const data = JSON.parse(input); const value = (function(){ return ${expr}; })(); if (value === undefined || value === null) process.exit(1); if (typeof value === 'object') console.log(JSON.stringify(value)); else console.log(String(value));"
}

json_try_get() {
  local expr="$1"
  bun -e "const fs = require('fs'); const input = fs.readFileSync(0, 'utf8'); const data = JSON.parse(input); const value = (function(){ try { return ${expr}; } catch { return undefined; } })(); if (value === undefined || value === null) process.exit(0); if (typeof value === 'object') console.log(JSON.stringify(value)); else console.log(String(value));"
}

print_header() {
  printf '\n== %s ==\n' "$1"
}

