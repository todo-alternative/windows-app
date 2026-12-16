#!/bin/sh
# Downloads what building the shell needs into .deps/ (not committed):
#   .deps/webview2/       the WebView2 SDK (Microsoft.Web.WebView2 from NuGet)
#   .deps/llvm-mingw/     a clang toolchain for Windows, for building from
#                         Linux or WSL (skipped with --sdk-only)
#   .deps/jsign.jar       what tools/sign.sh signs with, which needs Java (only
#                         with --jsign, which downloads nothing else)
# Versions are pinned, and each download is checked against its SHA-256.
set -eu
cd "$(dirname "$0")/.."

WEBVIEW2_VERSION=1.0.4370.26
WEBVIEW2_SHA256=1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4
LLVM_MINGW_VERSION=20261202
LLVM_MINGW_SHA256=a6e2251b0e80035795726afe6b8f5be7c095826ff28434188ce18c4b82f0802b
JSIGN_VERSION=7.7
JSIGN_SHA256=61045bff112a523422fc0a8aa90b45c3606666608ad07b180809adc25dea4db1

fetch() { # url file sha256
  if [ ! -f "$2" ]; then
    echo "Downloading $1"
    curl -fL --retry 3 -o "$2.part" "$1"
    mv "$2.part" "$2"
  fi
  echo "$3  $2" | sha256sum -c --quiet - || { echo "Checksum mismatch: $2" >&2; rm -f "$2"; exit 1; }
}

mkdir -p .deps
if [ "${1:-}" = "--jsign" ]; then
  fetch "https://github.com/ebourg/jsign/releases/download/$JSIGN_VERSION/jsign-$JSIGN_VERSION.jar" .deps/jsign.jar "$JSIGN_SHA256"
  exit 0
fi
if [ ! -f .deps/webview2/.version ] || [ "$(cat .deps/webview2/.version)" != "$WEBVIEW2_VERSION" ]; then
  fetch "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WEBVIEW2_VERSION/microsoft.web.webview2.$WEBVIEW2_VERSION.nupkg" \
    .deps/webview2.nupkg "$WEBVIEW2_SHA256"
  rm -rf .deps/webview2 && mkdir -p .deps/webview2
  (cd .deps/webview2 && unzip -q ../webview2.nupkg 'build/native/*' 'LICENSE.txt' 2>/dev/null || unzip -q ../webview2.nupkg 'build/native/*')
  echo "$WEBVIEW2_VERSION" > .deps/webview2/.version
  rm .deps/webview2.nupkg
fi

[ "${1:-}" = "--sdk-only" ] && exit 0
if [ ! -f .deps/llvm-mingw/.version ] || [ "$(cat .deps/llvm-mingw/.version)" != "$LLVM_MINGW_VERSION" ]; then
  name="llvm-mingw-$LLVM_MINGW_VERSION-ucrt-ubuntu-22.04-x86_64"
  fetch "https://github.com/mstorsjo/llvm-mingw/releases/download/$LLVM_MINGW_VERSION/$name.tar.xz" \
    .deps/llvm-mingw.tar.xz "$LLVM_MINGW_SHA256"
  rm -rf .deps/llvm-mingw && tar -C .deps -xJf .deps/llvm-mingw.tar.xz && mv ".deps/$name" .deps/llvm-mingw
  echo "$LLVM_MINGW_VERSION" > .deps/llvm-mingw/.version
  rm .deps/llvm-mingw.tar.xz
fi
