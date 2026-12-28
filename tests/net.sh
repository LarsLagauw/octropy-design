#!/bin/bash
# Together: three Octropys of our own and three copies of src/net.rs that ask, answer, send and lose each other. On the Mac those Octropys
# run in a box that lets nothing past this computer, with their own folders, so nobody's real Octropy or people are touched.
set -euo pipefail
cd "$(dirname "$0")/.."
from=${OCTROPY:-$HOME/Library/Application Support/Octropy/node/Octropy.app}
[ -e "$from" ] || { echo "No Octropy to test with. OCTROPY=<Octropy.app or octropy-node> names one."; exit 1; }
dir=$(mktemp -d /tmp/design-net.XXXXXX)
trap 'rm -r "$dir"' EXIT
cp -R "$from" "$dir/node" # Never the one that is in use.
export DESIGN_NET_DIR=$dir OCTROPY_NODE=$dir/node
[ -d "$OCTROPY_NODE" ] && OCTROPY_NODE+=/Contents/MacOS/octropy-node
cargo build --release --quiet
cargo test --release --quiet "${1:-net::}" -- --include-ignored --nocapture
