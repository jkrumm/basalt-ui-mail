#!/usr/bin/env bash
# Checks the live demo (make verify). A served commit older than origin/master is fine while no demo path changed since.
set -euo pipefail

site="${1:?usage: verify-web.sh <site url>}"
curl_ok() { curl -fsS --max-time 20 "$@"; }

curl_ok "$site/" | grep 'id="root"' >/dev/null || { echo "verify: $site/ has no id=\"root\"" >&2; exit 1; }
echo "ok  /"

curl_ok "$site/deep/link" | grep 'id="root"' >/dev/null || { echo "verify: $site/deep/link does not serve the app" >&2; exit 1; }
echo "ok  /deep/link"

served="$(curl_ok "$site/commit.txt" | tr -d '[:space:]')"
if ! [[ "$served" =~ ^[0-9a-f]{40}$ ]]; then
  echo "verify: $site/commit.txt is not 40 hex characters: $served" >&2
  exit 1
fi
git fetch --quiet origin master
git merge-base --is-ancestor "$served" origin/master || { echo "verify: served commit $served is not on origin/master" >&2; exit 1; }
git diff --quiet "$served" origin/master -- apps/demo packages infra bun.lock .github/workflows/deploy-web.yml || {
  echo "verify: demo paths changed between served $served and origin/master" >&2
  exit 1
}
echo "ok  commit $served"
