#!/bin/sh
# Makes res/app.ico, the program's icon (window, taskbar, notification area),
# from the web app's own icon, with ImageMagick. Run after the web app's icon
# changes (and after tools/vendor.mjs has copied it), then commit res/app.ico.
set -eu
cd "$(dirname "$0")/.."
convert web/icons/icon-512.png -define icon:auto-resize=256,64,48,40,32,24,20,16 res/app.ico
