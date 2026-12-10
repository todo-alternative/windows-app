#!/bin/sh
# Builds the Windows app with the clang toolchain that tools/get-deps.sh
# downloads (llvm-mingw), from Linux or WSL:
#
#   ./tools/get-deps.sh     # once
#   ./build.sh              # build/TodoAlternative.exe, with build/web/ beside it
#
# build/ is then the whole app: the program, WebView2's loader, the web app's
# files and THIRD-PARTY-NOTICES.txt. Copy it
# anywhere on a Windows machine and run TodoAlternative.exe.
set -eu
cd "$(dirname "$0")"

TOOLS=.deps/llvm-mingw/bin
SDK=.deps/webview2/build/native
[ -x "$TOOLS/x86_64-w64-mingw32-clang++" ] && [ -f "$SDK/include/WebView2.h" ] || { echo "Run ./tools/get-deps.sh first" >&2; exit 1; }
CXX="$TOOLS/x86_64-w64-mingw32-clang++"

mkdir -p build/obj
# The version is package.json's: 1.2.3, for Windows 1,2,3,0.
VERSION=$(./tools/version.sh)
cat > build/obj/version.h <<EOF
#define APP_VERSION "$VERSION"
#define APP_VERSION_NUMBERS $(echo "$VERSION" | tr . ,),0
EOF
"$TOOLS/x86_64-w64-mingw32-windres" -I res -I build/obj res/app.rc -O coff -o build/obj/app.res.o

for f in src/*.cpp; do
  "$CXX" -std=c++20 -O2 -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers -Wno-unknown-pragmas -municode -DUNICODE -D_UNICODE -DWIN32_LEAN_AND_MEAN -DNOMINMAX -D_WIN32_WINNT=0x0A00 -DWINVER=0x0A00 -DNTDDI_VERSION=0x0A000006 \
    -I "$SDK/include" -I src/compat -c "$f" -o "build/obj/$(basename "$f" .cpp).o" &
done
wait

# Linked statically, except for WebView2's small loader, which goes beside the
# program as WebView2Loader.dll (Microsoft provides it to be redistributed).
# Its static form is built for Microsoft's compiler and does not link here.
"$CXX" -municode -mwindows -static -s -o build/TodoAlternative.exe build/obj/*.o \
  "$SDK/x64/WebView2Loader.dll.lib" \
  -lole32 -loleaut32 -luuid -lshell32 -lshlwapi -luser32 -lgdi32 -ldwmapi -lcomctl32 -ladvapi32 -lruntimeobject -lversion

cp "$SDK/x64/WebView2Loader.dll" build/
rm -rf build/web
cp -r web build/web
./tools/notices.sh
echo "Built build/TodoAlternative.exe $VERSION"
