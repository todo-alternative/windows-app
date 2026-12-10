#!/bin/sh
# Prints the app's version, which is kept in package.json and nowhere else.
# It must be three numbers (1.2.3), which is what Windows can hold.
set -eu
cd "$(dirname "$0")/.."
version=$(sed -n 's/^  "version": "\([^"]*\)",*$/\1/p' package.json)
echo "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+' || { echo "package.json: version must be like 1.2.3, not '$version'" >&2; exit 1; }
echo "$version"
