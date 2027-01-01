#!/usr/bin/env bash
# export_sskm.sh -- copy the web viewer into an SSKM-Tools checkout as the
# "Frame analysis" tool (spec 8.8).
#
#   tools/export_sskm.sh <sskm-tools-dir> [<three-package-dir>]
#
# Frame3D stays the source of truth: edit here, run this, commit there.
# What it does, and nothing else:
#   1. replaces <sskm>/frame-analysis/ with viewer/index.html, viewer/src/
#      and viewer/examples/;
#   2. vendors three.js (the version pinned in viewer/index.html) into
#      <sskm>/vendor/three/ -- three.module.js, three.core.js, the two
#      addons the viewer imports, and the MIT licence -- and points the
#      page's import map at it, so the page loads nothing from other
#      sites, like the other SSKM tools (js-yaml is vendored the same way);
#   3. adds a link back to the SSKM tools page and the SSKM accent colour.
#   4. asks search engines not to list the page, like the other SSKM tools
#      until they are announced.
# The three.js files come from <three-package-dir> (an extracted
# `npm pack three@<version>`) or, if not given, from `npm pack`.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
dest="${1:?usage: tools/export_sskm.sh <sskm-tools-dir> [<three-package-dir>]}"
[ -f "$dest/index.html" ] && [ -d "$dest/vendor" ] || { echo "not an SSKM-Tools checkout: $dest" >&2; exit 2; }

ver="$(grep -o 'three@[0-9.]*/build/three.module.js' "$here/viewer/index.html" | head -1 | sed 's/three@\([0-9.]*\)\/.*/\1/')"
[ -n "$ver" ] || { echo "three.js version not found in viewer/index.html" >&2; exit 2; }
pkg="${2:-}"
if [ -z "$pkg" ]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  (cd "$tmp" && npm pack --silent "three@$ver" >/dev/null && tar xzf "three-$ver.tgz")
  pkg="$tmp/package"
fi
got="$(node -p "require('$pkg/package.json').version")"
[ "$got" = "$ver" ] || { echo "three.js package is $got, viewer pins $ver" >&2; exit 2; }

out="$dest/frame-analysis"
rm -rf "$out"; mkdir -p "$out"
cp "$here/viewer/index.html" "$out/"
cp -r "$here/viewer/src" "$here/viewer/examples" "$out/"

v3="$dest/vendor/three"
rm -rf "$v3"; mkdir -p "$v3/addons/controls" "$v3/addons/renderers"
cp "$pkg/build/three.module.js" "$pkg/build/three.core.js" "$v3/"
cp "$pkg/examples/jsm/controls/OrbitControls.js" "$v3/addons/controls/"
cp "$pkg/examples/jsm/renderers/CSS2DRenderer.js" "$v3/addons/renderers/"
cp "$pkg/LICENSE" "$v3/LICENSE"
echo "three.js $ver (MIT, see LICENSE), from the npm package: build/three.module.js, build/three.core.js, examples/jsm/controls/OrbitControls.js, examples/jsm/renderers/CSS2DRenderer.js. Used by frame-analysis/." > "$v3/README.txt"

python3 - "$out/index.html" "$ver" <<'PY'
import sys, re
path, ver = sys.argv[1], sys.argv[2]
s = open(path, encoding='utf-8').read()
cdn = f'https://cdn.jsdelivr.net/npm/three@{ver}/'
assert s.count(cdn) == 2, 'import map not as expected'
s = s.replace(cdn + 'build/three.module.js', '../vendor/three/three.module.js')
s = s.replace(cdn + 'examples/jsm/', '../vendor/three/addons/')
s = s.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="robots" content="noindex">', 1)
s = s.replace('<title>Frame3D Viewer</title>', '<title>Frame analysis · SSKM tools</title>')
s = s.replace('<header>\n', '<header>\n  <a id="sskmHome" href="../index.html" title="All SSKM tools">← SSKM tools</a>\n', 1)
s = s.replace('</style>', '  /* SSKM-Tools copy (tools/export_sskm.sh in Frame3D). */\n'
              '  :root:not([data-theme="dark"]) { --accent: #0d4b4c; }\n'
              '  #sskmHome { color: var(--accent); font-weight: 600; text-decoration: none; white-space: nowrap; }\n'
              '  body.loads-open #sskmHome { visibility: hidden; }\n</style>', 1)
open(path, 'w', encoding='utf-8').write(s)
PY
echo "export_sskm: frame-analysis/ and vendor/three/ (three.js $ver) written to $dest"
