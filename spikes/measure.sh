#!/bin/bash
# Memory and processor use of a program with everything it causes: its children, and WebKit's helper processes.
# usage: measure.sh <pid>[,<pid>...] <seconds>       prints one line per process and the total
# WebKit's helpers are started by launchd, not by the program, but launchd keeps them in the program's own list.
set -euo pipefail
roots=${1//,/ } seconds=${2:-10}

family() { # the processes and all their descendants, then the WebKit helpers launchd holds for each
  local all="$roots" next="$roots" p
  while next=$(for p in $next; do pgrep -P "$p" || true; done); [ -n "$next" ]; do all="$all $next"; done
  for p in $all; do
    echo "$p"
    launchctl print "pid/$p" 2>/dev/null | awk '/^\tservices = {/{on=1} /^\t}/{on=0} on && $1>0 && /com\.apple\.WebKit\./{print $1}'
  done | sort -un
}
used() { # processor time so far, in hundredths of a second: "pid time"
  ps -o pid=,time= -p "$(family | paste -sd, -)" | awk '{n=split($2,t,":"); s=0; for(i=1;i<=n;i++) s=s*60+t[i]; print $1, s*100}'
}

before=$(used); from=$(perl -MTime::HiRes=time -e 'print time')
sleep "$seconds"
after=$(used); to=$(perl -MTime::HiRes=time -e 'print time')
memory=$(footprint -f bytes $(awk '{print "-p", $1}' <<<"$after") 2>/dev/null |
  sed -nE 's/^.* \[([0-9]+)\]: .*Footprint: ([0-9]+) B.*/\1 \2/p')
{ sed 's/^/B /' <<<"$before"; sed 's/^/M /' <<<"$memory"; sed 's/^/A /' <<<"$after"; } | while read -r kind pid value; do
  echo "$kind $pid $value $(ps -o comm= -p "$pid" 2>/dev/null | sed 's|.*/||' | tr ' ' '_')"
done | awk -v s="$(echo "$to - $from" | bc)" '
  $1=="B"{b[$2]=$3} $1=="M"{m[$2]=$3}
  $1=="A"{cpu=($3-b[$2])/s; mb=m[$2]/1048576; printf "%8d %8.1f MB %7.1f %%  %s\n",$2,mb,cpu,$4; M+=mb; C+=cpu; n++}
  END{printf "TOTAL %d processes %.1f MB %.1f %%\n",n,M,C}'
