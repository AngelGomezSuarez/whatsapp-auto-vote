#!/bin/sh
# Ejecutar en la raíz del proyecto con GNU tar.
set -eu
umask 077
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/wav31/src" "$stage/wav31/public" dist
cp scripts/wav31.js "$stage/"
cp index.js vote-rules.mjs package.json package-lock.json LICENSE "$stage/wav31/"
for module in auth demo dns-acme engine poll public-tls server store web whatsapp; do
  cp "src/$module.js" "$stage/wav31/src/"
done
for asset in activity.js app.js icons.svg index.html mark.svg style.css; do
  cp "public/$asset" "$stage/wav31/public/"
done
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=' \
  -czf dist/whatsapp-auto-vote-3.1.0-enzonic.tar.gz -C "$stage" wav31.js wav31
