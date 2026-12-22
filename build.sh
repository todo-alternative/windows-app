#!/bin/sh
# Builds the Windows app with the clang toolchain that tools/get-deps.sh
# downloads (llvm-mingw), from Linux or WSL:
#
#   ./tools/get-deps.sh     # once
#   ./build.sh              # build/x64/ and build/arm64/
#   ./build.sh arm64        # only that one
#   ./build.sh screenshots  # for tools/make-screenshots.sh only: x64, with an
#                           # identity of its own (src/identity.h)
#
# Each of the two folders is then the whole app for that kind of processor:
# the program, WebView2's loader, the web app's files and
# THIRD-PARTY-NOTICES.txt. Copy it anywhere on a Windows machine and run
# TodoAlternative.exe. installer.sh makes one installer from both.
set -eu
cd "$(dirname "$0")"

TOOLS=.deps/llvm-mingw/bin
SDK=.deps/webview2/build/native
[ -x "$TOOLS/x86_64-w64-mingw32-clang++" ] && [ -f "$SDK/include/WebView2.h" ] || { echo "Run ./tools/get-deps.sh first" >&2; exit 1; }

mkdir -p build/obj
# The version is package.json's: 1.2.3, for Windows 1,2,3,0.
VERSION=$(./tools/version.sh)
cat > build/obj/version.h <<EOF
#define APP_VERSION "$VERSION"
#define APP_VERSION_NUMBERS $(echo "$VERSION" | tr . ,),0
EOF

build() {
  arch=$1  # as the WebView2 SDK calls them
  defines=
  case $1 in
    x64) target=x86_64-w64-mingw32 ;;
    arm64) target=aarch64-w64-mingw32 ;;
    screenshots) target=x86_64-w64-mingw32 arch=x64 defines=-DSCREENSHOTS ;;
    *) echo "Unknown build: $1 (x64, arm64 or screenshots)" >&2; exit 1 ;;
  esac
  CXX="$TOOLS/$target-clang++"
  obj=build/obj/$1
  out=build/$1
  rm -rf "$obj"
  mkdir -p "$obj" "$out"
  "$TOOLS/$target-windres" -I res -I build/obj res/app.rc -O coff -o "$obj/app.res.o"

  pids=
  for f in src/*.cpp; do
    "$CXX" -std=c++20 -O2 -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers -Wno-unknown-pragmas -municode -DUNICODE -D_UNICODE -DWIN32_LEAN_AND_MEAN -DNOMINMAX -D_WIN32_WINNT=0x0A00 -DWINVER=0x0A00 -DNTDDI_VERSION=0x0A000006 $defines \
      -I "$SDK/include" -I src/compat -c "$f" -o "$obj/$(basename "$f" .cpp).o" &
    pids="$pids $!"
  done
  for pid in $pids; do wait "$pid"; done

  # Linked statically, except for WebView2's small loader, which goes beside
  # the program as WebView2Loader.dll (Microsoft provides it to be
  # redistributed). Its static form is built for Microsoft's compiler and does
  # not link here.
  "$CXX" -municode -mwindows -static -s -o "$out/TodoAlternative.exe" "$obj"/*.o \
    "$SDK/$arch/WebView2Loader.dll.lib" \
    -lole32 -loleaut32 -luuid -lshell32 -lshlwapi -luser32 -lgdi32 -ldwmapi -lcomctl32 -ladvapi32 -lruntimeobject -lversion

  cp "$SDK/$arch/WebView2Loader.dll" "$out/"
  rm -rf "$out/web"
  cp -r web "$out/web"
  ./tools/notices.sh "$out/THIRD-PARTY-NOTICES.txt"
  echo "Built $out/TodoAlternative.exe $VERSION"
}

[ $# -gt 0 ] || set -- x64 arm64
for processor in "$@"; do build "$processor"; done
