#!/bin/sh
# Makes the installer, one for both x64 and ARM64, from what build.sh built, with NSIS (makensis, from
# the package "nsis" on Debian and Ubuntu; 3.08 or later):
#
#   ./build.sh
#   ./installer.sh          # dist/TodoAlternative-Setup-<version>.exe
#
# To sign it, set SIGN to a program that is given one file's full path and signs
# it in place. It is run for the app (x64, then ARM64), the uninstaller and the
# installer, in that order, and the build stops if it fails. Without it nothing is signed.
set -eu
cd "$(dirname "$0")"

command -v makensis >/dev/null || { echo "makensis not found: install nsis" >&2; exit 1; }
for processor in x64 arm64; do
  for f in TodoAlternative.exe WebView2Loader.dll THIRD-PARTY-NOTICES.txt web/index.html; do
    [ -f "build/$processor/$f" ] || { echo "Missing build/$processor/$f: run ./build.sh first" >&2; exit 1; }
  done
done

VERSION=$(./tools/version.sh)
OUT="dist/TodoAlternative-Setup-$VERSION.exe"
mkdir -p dist
rm -f "$OUT"

# The size Installed apps shows: that of one processor's files.
size=$(du -sk build/x64 | cut -f1)
set -- -V2 -WX "-DVERSION=$VERSION" "-DBUILD=$PWD/build" "-DOUT=$PWD/$OUT" "-DSIZE_KB=$size"
programs=$PWD/build
if [ -n "${SIGN:-}" ]; then
  # Signed copies, as signing build/'s own would sign them again on each run.
  programs=$PWD/build/obj/signed
  for processor in x64 arm64; do
    mkdir -p "$programs/$processor"
    cp "build/$processor/TodoAlternative.exe" "$programs/$processor/"
    "$SIGN" "$programs/$processor/TodoAlternative.exe"
  done
  set -- "$@" "-DSIGN=$SIGN"
fi
set -- "$@" "-DPROGRAMS=$programs"
makensis "$@" installer/installer.nsi
[ -z "${SIGN:-}" ] || "$SIGN" "$PWD/$OUT"
echo "Built $OUT$([ -n "${SIGN:-}" ] || echo " (not signed)")"
