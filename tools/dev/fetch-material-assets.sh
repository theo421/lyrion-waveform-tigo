#!/bin/sh
# Fetches Material Skin's CSS (Vuetify, Material, the dark theme) and its icon font into tools/dev/material-assets/,
# for chain-preview.html. They are not part of this repository (.gitignore).
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
git clone -q --depth 1 --filter=blob:none --sparse https://github.com/CDrummond/lms-material "$TMP/m"
cd "$TMP/m"
git sparse-checkout set MaterialSkin/HTML/material/html/lib MaterialSkin/HTML/material/html/css MaterialSkin/HTML/material/html/font
H=MaterialSkin/HTML/material/html
mkdir -p "$DIR/material-assets"
cp $H/lib/vuetify.min.css $H/css/style.css $H/css/themes/dark.css $H/font/MaterialIcons.ttf "$DIR/material-assets/"
echo "material-assets ready: open $DIR/chain-preview.html (#active: an active warning, #material: Material's own info box)"
