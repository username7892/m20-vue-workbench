#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
revision=${1:-HEAD}
output=$(realpath -m "${2:-m20-workbench-release.tar.gz}")
source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT

git -C "$root" archive "$revision" | tar -x -C "$source_dir"
cd "$source_dir"
npm ci --no-audit --no-fund
npm run build
npm prune --omit=dev --no-audit --no-fund
tar -czf "$output" .dockerignore Dockerfile compose.yaml package.json localMapsPlugin.js server src/shared node_modules dist
printf '%s\n' "$output"
