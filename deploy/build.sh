#!/bin/bash
# Assemble deploy/public from web/ (run ../build.sh first). Stamps the service-worker version.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WEB="$HERE/../web"
mkdir -p "$HERE/public"
rsync -a --delete "$WEB/" "$HERE/public/"
VER=$(find "$WEB" -type f ! -name '.*' | sort | xargs cat | shasum | cut -c1-12)
sed -i '' "s/build: '__BUILD__'/build: '$VER'/" "$HERE/public/sw.js"
grep -q "build: '$VER'" "$HERE/public/sw.js" || { echo "version stamp failed"; exit 1; }
echo "public assembled, version $VER"
