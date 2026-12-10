#!/bin/sh
# Makes the installer from what build.sh built, with NSIS (makensis, from
# the package "nsis" on Debian and Ubuntu; 3.08 or later):
#
#   ./build.sh
#   ./installer.sh          # dist/TodoAlternative-Setup-<version>.exe
#
# To sign it, set SIGN to a program that is given one file's full path and signs
# it in place. It is run for the app, the uninstaller and the installer, in that
# order, and the build stops if it fails. Without it nothing is signed.
set -eu
cd "$(dirname "$0")"

command -v makensis >/dev/null || { echo "makensis not found: install nsis" >&2; exit 1; }
for f in TodoAlternative.exe WebView2Loader.dll THIRD-PARTY-NOTICES.txt web/index.html; do
  [ -f "build/$f" ] || { echo "Missing build/$f: run ./build.sh first" >&2; exit 1; }
done

VERSION=$(./tools/version.sh)
OUT="dist/TodoAlternative-Setup-$VERSION.exe"
mkdir -p dist
rm -f "$OUT"

set -- -V2 -WX "-DVERSION=$VERSION" "-DBUILD=$PWD/build" "-DOUT=$PWD/$OUT" "-DSIZE_KB=$(du -skc build/TodoAlternative.exe build/WebView2Loader.dll build/THIRD-PARTY-NOTICES.txt build/web | tail -1 | cut -f1)"
if [ -n "${SIGN:-}" ]; then
  # A signed copy, as signing build/'s own would sign it again on each run.
  mkdir -p build/obj/signed
  cp build/TodoAlternative.exe build/obj/signed/
  "$SIGN" "$PWD/build/obj/signed/TodoAlternative.exe"
  set -- "$@" "-DEXE=$PWD/build/obj/signed/TodoAlternative.exe" "-DSIGN=$SIGN"
else
  set -- "$@" "-DEXE=$PWD/build/TodoAlternative.exe"
fi
makensis "$@" installer/installer.nsi
[ -z "${SIGN:-}" ] || "$SIGN" "$PWD/$OUT"
echo "Built $OUT$([ -n "${SIGN:-}" ] || echo " (not signed)")"
