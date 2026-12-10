#!/bin/sh
# Makes res/app.ico, the program's icon (window, taskbar, notification area),
# and installer/side.bmp, the installer's picture, from the web app's own icon,
# with ImageMagick. Run after the web app's icon
# changes (and after tools/vendor.mjs has copied it), then commit both.
set -eu
cd "$(dirname "$0")/.."
convert web/icons/icon-512.png -define icon:auto-resize=256,64,48,40,32,24,20,16 res/app.ico

# The picture beside the installer's first and last pages: the size and the
# kind of BMP that NSIS takes.
convert -size 164x314 xc:'#e9edf4' \( web/icons/icon-192.png -resize 96x96 \) -gravity center -composite \
  -alpha off -type TrueColor BMP3:installer/side.bmp
