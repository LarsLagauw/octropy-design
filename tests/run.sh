#!/bin/bash
# All tests: the Rust ones, then the app itself (tests/*.js run inside it), behind every other window. Needs a release build.
# `run.sh app` leaves out the Rust ones; `run.sh frames text` runs only those. APP=target/debug/design tests another build.
set -uo pipefail
cd "$(dirname "$0")/.."
app=${APP:-target/release/design}
dir=$(mktemp -d)
trap 'rm -r "$dir"' EXIT
try() { # script, folder with frames
  "$app" --from "$2" "$dir/$1.design"
  { echo "(async () => { localStorage.clear();"; cat tests/kit.js; echo "try {"; cat "tests/$1.js"; echo "} catch (e) { bad++; await say('BAD  it stopped: ' + e + ' ' + e.stack?.split('\n')[0]) } await over() })()"; } >"$dir/$1.js"
  DESIGN_HOME=$dir/home-$1 DESIGN_OCTROPY=$dir/none DESIGN_TRY="$dir/$1.js" "$app" "$dir/$1.design" >"$dir/$1.txt" & local pid=$!
  # A test that hangs is a test that failed; one that has not begun after ten seconds never will.
  for i in $(seq 450); do kill -0 $pid 2>/dev/null || break; [ $i != 100 ] || grep -q READY "$dir/$1.txt" || break; sleep 0.1; done
  kill $pid 2>/dev/null && echo "$1: BAD it did not end"; wait $pid 2>/dev/null || true
  grep -v "^READY\|^ok " "$dir/$1.txt" | sed "s/^/$1: /"; echo "$1: $(grep -c '^ok ' "$dir/$1.txt") ok"
  tail -1 "$dir/$1.txt" | grep -q 'ALL GOOD'
}
apps="view files more mended frames layers text draw parts play hostile"
all=${*:-rust $apps}
[ "$all" != app ] || all=$apps
one() {
  case $1 in
    rust) cargo test --release --quiet 2>&1 | grep -E "^error|panicked|FAILED|test result" ;;
    hostile) # A frame that tries to get out, and somebody who would hear it.
      python3 -c '
import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s): print(s.path, flush=True); s.send_response(200); s.end_headers()
    do_POST = do_GET
    def log_message(s, *a): pass
http.server.HTTPServer(("127.0.0.1", 47811), H).serve_forever()' >"$dir/heard" 2>/dev/null &
      local listener=$! good=0
      until curl -s "http://127.0.0.1:47811/this-is-the-test-itself"; do sleep 0.1; done
      try hostile tests/hostile || good=1
      { kill $listener; wait $listener; } 2>/dev/null || true
      [ "$(cat "$dir/heard")" = /this-is-the-test-itself ] && echo "hostile: nothing reached the listener" || { echo "hostile: BAD it reached:"; cat "$dir/heard"; good=1; }
      return $good ;;
    *) try "$1" spikes/frames ;;
  esac
}
busy="" failed=0
join() { wait "$1" || failed=1; cat "$dir/$1.out" 2>/dev/null || true; }
for t in $all; do
  # Three at a time: more would make each of them slow, and slow looks like wrong. The lines of each stay together.
  { one "$t" >"$dir/$t.said" 2>&1; good=$?; cat "$dir/$t.said"; [ $good = 0 ] || echo "$t FAILED"; exit $good; } &
  busy="$busy $!"
  set -- $busy
  if [ $# -ge 3 ]; then join "$1"; shift; busy="$*"; fi
done
for p in $busy; do join "$p"; done
[ $failed = 0 ] && echo "EVERYTHING PASSES"
exit $failed
