#!/bin/sh
# Writes the file it is given, a THIRD-PARTY-NOTICES.txt: the notices of the
# code from others that the built app contains (overview decision 28), which
# is the same for every processor. Run by build.sh.
#
#   WebView2Loader.dll        Microsoft's BSD-style license, from the SDK
#   TodoAlternative.exe       LLVM's C++ runtime (libc++, libc++abi, libunwind,
#                             compiler-rt), and parts of the mingw-w64 C
#                             runtime, linked in statically
#
# The LLVM and WebView2 texts come from what tools/get-deps.sh downloaded, so
# they follow its versions. llvm-mingw does not include mingw-w64's notices,
# so notices/mingw-w64-runtime.txt is a copy of the mingw-w64 project's own
# (COPYING.MinGW-w64-runtime/COPYING.MinGW-w64-runtime.txt in its source),
# which is meant to go with programs linked against its runtime.
#
# What is linked in can be seen by linking with -Wl,-Map=app.map. Something
# new from outside the project (a library, or a DLL beside the program) needs
# its notice here too.
set -eu
cd "$(dirname "$0")/.."
OUT=${1:?which file to write}

WEBVIEW2=.deps/webview2/LICENSE.txt
LLVM=.deps/llvm-mingw/LICENSE.TXT
for f in "$WEBVIEW2" "$LLVM"; do
  [ -f "$f" ] || { echo "Missing $f: run ./tools/get-deps.sh again" >&2; exit 1; }
done

section() { # title file
  printf '\n\n%s\n%s\n\n' "$1" "$(printf '%s' "$1" | sed 's/./=/g')"
  cat "$2"
}

{
  echo "Third-party notices for todo-alternative for Windows"
  echo
  echo "The app is built with code from the projects below, under their licenses."
  section "WebView2Loader.dll: Microsoft WebView2 SDK $(cat .deps/webview2/.version)" "$WEBVIEW2"
  section "TodoAlternative.exe: LLVM's C++ runtime (llvm-mingw $(cat .deps/llvm-mingw/.version))" "$LLVM"
  section "TodoAlternative.exe: the MinGW-w64 runtime" notices/mingw-w64-runtime.txt
} > "$OUT"
