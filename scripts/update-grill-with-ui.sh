#!/usr/bin/env bash
# Vendor grill-with-ui at a pinned commit as plain files (plugin installs from git do not fetch
# submodules). Clones into a temporary folder, runs upstream's server tests there, then copies
# only the files the skill needs at run time into vendor/grill-with-ui and records the commit.
#
#   scripts/update-grill-with-ui.sh <commit-or-tag>
set -euo pipefail
ref="${1:?usage: update-grill-with-ui.sh <commit-or-tag>}"
repo=https://github.com/jasonku09/grill-with-ui.git
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/vendor/grill-with-ui"
files=(SKILL.md server.mjs page.html visual-brief.md README.md LICENSE)

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git clone --quiet "$repo" "$tmp/src"
git -C "$tmp/src" checkout --quiet "$ref"
commit="$(git -C "$tmp/src" rev-parse HEAD)"

echo "running grill-with-ui's server tests at ${commit:0:7}..."
(cd "$tmp/src" && node --test test/server.test.mjs > "$tmp/test.log" 2>&1) || { tail -20 "$tmp/test.log"; echo "upstream tests failed; vendor not updated" >&2; exit 1; }
grep -E "^ℹ (pass|fail)" "$tmp/test.log"

rm -rf "$dest"
mkdir -p "$dest"
for f in "${files[@]}"; do cp "$tmp/src/$f" "$dest/$f"; done
printf '%s\n%s\n' "$repo" "$commit" > "$dest/VERSION"
echo "vendored grill-with-ui ${commit:0:7} into vendor/grill-with-ui (${#files[@]} files)"
