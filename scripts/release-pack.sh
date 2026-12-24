#!/usr/bin/env bash
# What the publish workflow publishes: the package a release tag names, built and packed with the tag's version.
# The tree holds 0.0.0; the tag is the version. Fails unless the packed name and version are exactly the tag's.
# Needs the dependencies installed (bun install).
#
# usage: scripts/release-pack.sh <package>@<version> <empty directory outside the repo>
# prints the tarball's path
set -euo pipefail

tag="${1:-}"
out="${2:-}"
[[ "$tag" =~ ^(basalt-ui-mail)@([0-9]+\.[0-9]+\.[0-9]+)$ ]] || {
  echo "release-pack: '$tag' is no release tag (<package>@<x.y.z>)" >&2
  exit 1
}
name="${BASH_REMATCH[1]}"
version="${BASH_REMATCH[2]}"
[ -n "$out" ] || {
  echo "usage: $0 <package>@<version> <directory>" >&2
  exit 2
}
out=$(cd "$out" && pwd)

root=$(cd "$(dirname "$0")/.." && pwd)
case "$name" in
  basalt-ui-mail) dir="$root/packages/basalt-ui-mail" ;;
esac

# The package ships dist/, which is not in the tree.
(cd "$root" && bun run build) >&2

cd "$dir"
# The version goes into the manifest only for the pack: a run on a developer's machine leaves the tree as it was.
keep=$(mktemp)
cp package.json "$keep"
# The repo's README and LICENSE are the package's; the copies leave with the script.
trap 'cat "$keep" >package.json; rm -f "$keep" README.md LICENSE' EXIT
cp "$root/README.md" "$root/LICENSE" .
VERSION="$version" NAME="$name" node -e '
  const fs = require("node:fs")
  const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"))
  if (manifest.name !== process.env.NAME) throw new Error(`the package here is ${manifest.name}`)
  if (manifest.private) throw new Error(`${manifest.name} is private: it is not released`)
  const ranges = Object.values({ ...manifest.dependencies, ...manifest.peerDependencies })
  // npm pack leaves the range as it is, and no consumer could install it.
  if (ranges.some((range) => String(range).startsWith("workspace:"))) {
    throw new Error(`${manifest.name} asks for a workspace: range, which npm does not resolve`)
  }
  manifest.version = process.env.VERSION
  fs.writeFileSync("package.json", `${JSON.stringify(manifest, null, 2)}\n`)
'
npm pack --pack-destination "$out" >&2

tarball="$out/$name-$version.tgz"
packed=$(tar -xOf "$tarball" package/package.json |
  node -e 'const m = JSON.parse(require("node:fs").readFileSync(0, "utf8")); console.log(`${m.name}@${m.version}`)')
[ "$packed" = "$tag" ] || {
  echo "release-pack: the tarball holds $packed, the tag is $tag" >&2
  exit 1
}
echo "$tarball"
