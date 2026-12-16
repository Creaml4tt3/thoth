#!/usr/bin/env bash
# Regenerates apps/server/assets/password-blocklist.txt and its LICENSE (ADR-0067 rule 14) from a pinned SecLists commit.
# To update: bump COMMIT and both hashes, run this script, commit the two files.
set -euo pipefail

COMMIT=2d5dc7504a40962c53f932a6d9d5ece4b213dfc6
SOURCE_PATH=Passwords/Common-Credentials/10-million-password-list-top-1000000.txt
SOURCE_SHA256=1843265e3860a97f417b2236dfa332a0d93b38efef0fee1a0a291fdba5458478
SHIPPED_SHA256=ed009713c0e43fc92e7866f61c583d0bdf2ba655ed1c844fcff264a1f669d2c7

root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/apps/server/assets"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

curl -fsSL "https://raw.githubusercontent.com/danielmiessler/SecLists/$COMMIT/$SOURCE_PATH" -o "$work/source.txt"
curl -fsSL "https://raw.githubusercontent.com/danielmiessler/SecLists/$COMMIT/LICENSE" -o "$work/LICENSE"

sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
[ "$(sha "$work/source.txt")" = "$SOURCE_SHA256" ] || { echo "source SHA-256 does not match the pinned one" >&2; exit 1; }

POINTER="# SecLists $COMMIT, $SOURCE_PATH; MIT, see password-blocklist.LICENSE" \
  node -e '
    const fs = require("node:fs");
    const seen = new Set();
    for (const line of fs.readFileSync(process.argv[1], "utf8").split(/\r?\n/)) {
      const e = line.normalize("NFC").toLowerCase();
      const n = [...e].length;
      if (n >= 15 && n <= 256) seen.add(e);
    }
    fs.writeFileSync(process.argv[2], [process.env.POINTER, ...[...seen].sort()].join("\n") + "\n");
  ' "$work/source.txt" "$work/list.txt"

[ "$(sha "$work/list.txt")" = "$SHIPPED_SHA256" ] || { echo "generated list SHA-256 does not match the pinned one" >&2; exit 1; }
cp "$work/list.txt" "$out/password-blocklist.txt"
cp "$work/LICENSE" "$out/password-blocklist.LICENSE"
echo "wrote $out/password-blocklist.txt ($(wc -l < "$out/password-blocklist.txt") lines) and its LICENSE"
