#!/usr/bin/env bash
# run_checks.sh -- the gate every task card must pass before it is DONE.
#
# Checks, in order of how cheaply they fail:
#   1. layer linter  -- Python layers; static, catches a boundary breach
#   2. viewer linter -- JavaScript modules in viewer/src; static
#   3. Python tests  -- the numbers
#   4. viewer tests  -- the pure viewer modules under `node --test`
#
# Not in the gate: tools/smoke_viewer.mjs (headless-browser start-up of the
# viewer). It needs Chromium and a route to three.js, and the gate must not
# go red because a container is offline. Run it by hand; V13 records it.
#
# A green run here is necessary but NOT sufficient: a card is complete only
# when its own VERIFY clause has produced recorded numbers in
# docs/VALIDATION.md (spec section 9). "The checks passed" is not evidence.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

echo "== layer linter =="
python3 tools/check_layers.py

echo
echo "== viewer linter =="
python3 tools/check_viewer.py

echo
echo "== Python tests =="
python3 -m pytest frame3d -q

echo
echo "== viewer tests =="
node --test 'viewer/tests/*.test.mjs'

echo
echo "all checks passed"
