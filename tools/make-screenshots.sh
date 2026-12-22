#!/bin/sh
# Takes the pictures in screenshots/, for the README and the web site. Run it
# from WSL, signed in to Windows with the screen unlocked:
#
#   ./tools/get-deps.sh            # once, as for any build
#   ./tools/make-screenshots.sh
#
# The window is the real one, with Windows' own title bar, showing the made-up
# tasks of store-js (demo/), of which test/demo-backup.json is a copy. The
# program is a build with names of its own (src/identity.h), so an installed
# Todo Alternative is not touched, running or not. It opens behind the other
# windows for some seconds. tools/screenshots.ps1 does the work on Windows.
set -eu
cd "$(dirname "$0")/.."

command -v powershell.exe >/dev/null || { echo "This needs Windows: run it from WSL" >&2; exit 1; }
./build.sh screenshots

temp=$(wslpath "$(cd /mnt/c && powershell.exe -NoProfile -Command '[IO.Path]::GetTempPath()' | tr -d '\r')")
work=$(mktemp -d "$temp/todo-alternative-screenshots-XXXXXX")
trap 'rm -rf "$work"' EXIT
cp -r build/screenshots "$work/app"
cp test/demo-backup.json tools/screenshots.ps1 "$work/"

(cd "$work" && powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w "$work/screenshots.ps1")")

mkdir -p screenshots
cp "$work"/out/*.png screenshots/
chmod 644 screenshots/*.png
ls screenshots/*.png
