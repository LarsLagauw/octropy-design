#!/bin/bash
# Size, start time, memory and processor use on the test frames, in about 40 seconds. Needs a release build. Mac only.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d); trap 'rm -r "$dir"' EXIT
target/release/design --from spikes/frames "$dir/all.design"
mkdir "$dir/still"; cp spikes/frames/*.html "$dir/still"
python3 -c "import json;print(json.dumps([f for f in json.load(open('spikes/frames/frames.json')) if f['id']!='10-motion']))" >"$dir/still/frames.json"
target/release/design --from "$dir/still" "$dir/still.design"
run() { sed "s/MOVE/$2/g; s/SECONDS/$3/g" tests/bench.js >"$dir/bench.js"; DESIGN_HOME="$dir" DESIGN_OCTROPY="$dir/none" DESIGN_TRY="$dir/bench.js" target/release/design "$dir/$1.design" >"$dir/said" & }
one() { # name, canvas, move, seconds
  run "$2" "$3" $(($4 + 3)); local pid=$!
  until grep -q GO "$dir/said"; do sleep 0.1; done; sleep 1.5
  local used; used=$(spikes/measure.sh $pid "$4"); wait $pid
  echo "$1: $(tail -1 <<<"$used") $(grep pictures "$dir/said" || true)"
  [ -z "${EACH:-}" ] || sed '$d' <<<"$used"
}
echo "program: $(stat -f %z target/release/design) bytes"
echo "starts, until all ten frames are drawn: $(for _ in 1 2 3 4; do run all false 0.1; wait $!; sed -n 's/READY \([0-9]*\).*/\1/p' "$dir/said"; done | tr '\n' ' ') ms"
one "still" still false 5
one "one frame always moving" all false 5
one "moving and zooming" all true 9
uptime
