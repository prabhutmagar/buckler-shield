#!/bin/sh
# Builds dist/buckler-shield-<version>.zip containing a buckler-shield/ folder.
set -e
cd "$(dirname "$0")"
VERSION=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")
rm -rf dist && mkdir -p dist/buckler-shield
cp manifest.json *.js *.html *.css dist/buckler-shield/
cp -R icons rules dist/buckler-shield/
rm -f dist/buckler-shield/build.sh
(cd dist && zip -qr "buckler-shield-$VERSION.zip" buckler-shield)
echo "dist/buckler-shield-$VERSION.zip"
# Store upload (Chrome Web Store / Edge Add-ons): manifest.json must be at the top of the zip.
(cd dist/buckler-shield && zip -qr "../buckler-shield-$VERSION-store.zip" .)
echo "dist/buckler-shield-$VERSION-store.zip"
