#!/bin/bash
set -euo pipefail
root=$PWD
id=$1
dir="plugins/$id"
cli="$root/node_modules/.bin/alpscity-plugin"
npm ci --ignore-scripts --no-audit --no-fund
(
  cd "$dir"
  npm ci --ignore-scripts --no-audit --no-fund
  npm test
  node_modules/.bin/tsc --noEmit
  "$cli" build
  "$cli" check
  "$cli" pack --out "$root/$id.alpscityplugin"
)
