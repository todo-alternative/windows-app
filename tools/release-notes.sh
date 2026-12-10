#!/bin/sh
# Prints CHANGELOG.md's section for a version, without its heading:
#
#   ./tools/release-notes.sh 1.2.3
#
# Fails if there is none, or it is empty, so that nothing is released without
# notes.
set -eu
cd "$(dirname "$0")/.."
notes=$(awk -v heading="## $1" '$0 == heading { on = 1; next } /^## / { on = 0 } on' CHANGELOG.md)
[ -n "$(printf %s "$notes" | tr -d '[:space:]')" ] || { echo "CHANGELOG.md has no notes under \"## $1\"" >&2; exit 1; }
printf '%s\n' "$notes" | sed '/./,$!d'
