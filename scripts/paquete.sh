#!/bin/sh
# Ejecutar en la raíz del proyecto con GNU tar.
set -eu
umask 077
npm run build
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/wav32/src" "$stage/wav32/public" "$stage/wav32/dist"
cp dist/demo.html "$stage/wav32/dist/"
cp scripts/wav32.js "$stage/"
cp index.js vote-rules.mjs package.json package-lock.json LICENSE "$stage/wav32/"
for module in auth demo demo-page dns-acme engine poll public-tls server store web whatsapp; do
  cp "src/$module.js" "$stage/wav32/src/"
done
for asset in activity.js app.js panel.js icons.svg index.html mark.svg style.css; do
  cp "public/$asset" "$stage/wav32/public/"
done
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=' \
  -czf dist/whatsapp-auto-vote-3.2.0-enzonic.tar.gz -C "$stage" wav32.js wav32
