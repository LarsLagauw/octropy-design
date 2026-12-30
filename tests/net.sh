#!/bin/bash
# Together: three Octropys of our own and three hubs (blood/app/net_tests.blood) that ask, answer, send and lose each other, then two
# windows of the app, each with its own Octropy. Those Octropys run in a box that lets nothing past this computer, with their own
# folders, so nobody's real Octropy or people are touched. On Linux the box is a network of its own with nothing in it, and it
# needs `ss`, and a screen (or `xvfb-run`). Needs `blood` on the PATH. APP=<program> tests another build.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "$(uname)" = Linux ] && [ -z "${BOXED:-}" ]; then
  # -r: without being root. Root makes the network alone.
  [ "$(id -u)" = 0 ] && alone=-n || alone=-rn
  exec unshare $alone env BOXED=1 bash -c 'ip link set lo up && exec bash "$0" "$@"' tests/net.sh "$@"
fi
if [ "$(uname)" = Darwin ]; then from=${OCTROPY:-$HOME/Library/Application Support/Octropy/node/Octropy.app}
else from=${OCTROPY:-${XDG_DATA_HOME:-$HOME/.local/share}/octropy/node/octropy-node}; fi
[ -e "$from" ] || { echo "No Octropy to test with. OCTROPY=<Octropy.app or octropy-node> names one."; exit 1; }
dir=$(mktemp -d /tmp/design-net.XXXXXX)
trap 'rm -r "$dir"' EXIT
cp -R "$from" "$dir/node" # Never the one that is in use.
export DESIGN_NET_DIR=$dir OCTROPY_NODE=$dir/node DESIGN_TESTS=$PWD/tests
[ -d "$OCTROPY_NODE" ] && OCTROPY_NODE+=/Contents/MacOS/octropy-node
if [ -n "${APP:-}" ]; then
  APP=$(cd "$(dirname "$APP")" && pwd)/$(basename "$APP")
else
  APP=$dir/design
  (cd blood && MACOSX_DEPLOYMENT_TARGET=14.5 blood build app --release -o "$dir/design")
fi
export APP
# The tests talk to programs and the clock, so an earlier result says nothing.
cd blood && BLOOD_NO_VERDICT_CACHE=1 MACOSX_DEPLOYMENT_TARGET=14.5 blood test app -k "${1:-Octropy}" --release --show-output --timeout 600
