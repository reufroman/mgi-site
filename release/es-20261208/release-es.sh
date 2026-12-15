#!/bin/bash
# MGI Spanish release, Dec 8 2026. Run on Reu's Mac:
#   bash release-es.sh            assemble and verify only (changes nothing live)
#   bash release-es.sh --publish  assemble, verify, then publish to Cloudflare Pages production
set -euo pipefail
HASH=bf91f432cb534027adbe1a539343faf59599d9d02f454330a75ddc68b896c171
KIT="$(cd "$(dirname "$0")" && pwd)"
MGI=/Volumes/LNserver/Dropbox/Clients/MGI-Heating-Air
LIVE="${LIVE:-$(find "$MGI" -maxdepth 5 -type d -path '*specials-tracking-20261201/artifact' 2>/dev/null | head -1)}"
[ -d "$LIVE" ] || { echo "Live baseline not found. Rerun with LIVE=/path/to/live/artifact"; exit 1; }
WORK="$(dirname "$(dirname "$LIVE")")/es-release-20261208"
[ -e "$WORK" ] && { echo "$WORK exists; move it aside first"; exit 1; }
mkdir -p "$WORK"
echo "Live baseline: $LIVE"
git clone -q --depth 1 --branch claude/project-thread-xdxaos https://github.com/reufroman/mgi-site.git "$WORK/repo"
mkdir "$WORK/repo/dist-review"
tar -xzf "$KIT/mgi-es-output-bf91f432.tgz" -C "$WORK/repo/dist-review"
cd "$WORK/repo"
node scripts/es-release.mjs hash | grep -q "$HASH" || { echo "Hash mismatch: not the authorized build"; exit 1; }
node scripts/es-release.mjs assemble "$LIVE" "$WORK/artifact"
echo "Assembled: $WORK/artifact  (verification: $WORK/es-verify.json)"
if [ "${1:-}" = "--publish" ]; then
  npx wrangler pages deploy "$WORK/artifact" --project-name mgi-heating-and-air --branch main --commit-dirty=true
else
  echo "Nothing published. To publish: bash $0 --publish"
fi
