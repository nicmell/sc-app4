#!/bin/bash
# Launches and drives the real sc-app window on macOS. Run from the repo root.
#   app.sh start                 starts sclang if it does not run, then npm run tauri dev in the background;
#                                waits for the window, the connection of the page and 3 s more
#   app.sh shot FILE             screenshot of the window, relative to $SC_APP_OUT; works while another app is in front
#   app.sh front                 brings sc-app to the front; exits 1 if macOS refuses
#   app.sh click DX DY [shift|cmd] clicks DX, DY points from the window's top-left corner; sc-app must be in front
#   app.sh move DX DY            moves the mouse there, to show a hover; sc-app must be in front
#   app.sh keys 'STATEMENTS'     runs System Events statements, only while sc-app is in front
#   app.sh close                 clicks the close button, then waits for the app to exit; sclang keeps running
#   app.sh stop                  stops sclang and the app with SIGTERM, needs no focus, and frees port 1420
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
TMP=${TMPDIR:-/tmp}
OUT=${SC_APP_OUT:-${TMP%/}/sc-app-run}
mkdir -p "$OUT"

win() { osascript -l JavaScript "$HERE/window.js" win 2>/dev/null || true; }
frontmost() { osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'; }
sclang_pid() { pgrep -f "sclang -i tauri" | head -1 || true; }
# Prints how long PID took to exit, in tenths of a second; fails after SECONDS.
wait_exit() {
  local i
  for ((i = 0; i < $2 * 10; i++)); do
    kill -0 "$1" 2>/dev/null || { echo "$i"; return 0; }
    sleep 0.1
  done
  return 1
}

case "${1:-}" in
  start)
    if [ -n "$(win)" ]; then echo "sc-app is already running"; exit 1; fi
    if [ -z "$(sclang_pid)" ]; then
      # sclang exits when its stdin closes: the sleep holds it open. script gives sclang a terminal,
      # which writes every line to the log at once.
      (sleep 2000000 | script -qF "$OUT/sclang.log" npm run sclang > /dev/null 2>&1 &)
    fi
    npm run tauri dev > "$OUT/tauri-dev.log" 2>&1 &
    for _ in $(seq 1 240); do [ -n "$(win)" ] && break; sleep 0.5; done
    [ -n "$(win)" ] || { echo "no window after 120 s, see $OUT/tauri-dev.log"; exit 1; }
    for _ in $(seq 1 60); do grep -q "^bridge: client connected" "$OUT/tauri-dev.log" && break; sleep 0.5; done
    # The webview loads Monaco after the page connects, and nothing outside it shows when that is
    # done: a click before then lands nowhere.
    sleep 3
    read -r id pid w h <<< "$(win)"
    sc=$(sclang_pid)
    page=$(grep -q "^bridge: client connected" "$OUT/tauri-dev.log" && echo connected || echo "not connected")
    echo "window $id ${w}x${h}, app pid $pid, sclang pid ${sc:-none}, page $page"
    echo "logs $OUT/tauri-dev.log and $OUT/sclang.log"
    ;;
  shot)
    file=$2
    [[ $file = /* ]] || file=$OUT/$file
    read -r id _ <<< "$(win)"
    screencapture -x -o -l "$id" "$file"
    echo "$file"
    ;;
  front)
    osascript -e 'tell application "System Events" to set frontmost of process "sc-app" to true'
    sleep 0.5
    front=$(frontmost)
    [ "$front" = "sc-app" ] || { echo "macOS kept $front in front"; exit 1; }
    ;;
  click)
    osascript -l JavaScript "$HERE/window.js" click "$2" "$3" "${4:-}" > /dev/null
    ;;
  move)
    osascript -l JavaScript "$HERE/window.js" move "$2" "$3" > /dev/null
    ;;
  keys)
    osascript -e "tell application \"System Events\"
  set frontName to name of first application process whose frontmost is true
  if frontName is not \"sc-app\" then error \"sc-app is not frontmost: \" & frontName
  $2
end tell"
    ;;
  close)
    read -r _ pid _ <<< "$(win)"
    osascript -l JavaScript "$HERE/window.js" click 16 16 > /dev/null
    echo "app exited after $(wait_exit "$pid" 5)/10 s"
    sc=$(sclang_pid)
    if [ -n "$sc" ]; then echo "sclang $sc still runs, and waits for the bridge"; else echo "sclang is gone"; fi
    ;;
  stop)
    sc=$(sclang_pid)
    if [ -n "$sc" ]; then
      kill "$sc"
      echo "sclang exited after $(wait_exit "$sc" 5)/10 s"
    fi
    pkill -f "^sleep 2000000$" || true
    read -r _ pid _ <<< "$(win)"
    if [ -n "${pid:-}" ]; then
      kill "$pid"
      echo "app exited after $(wait_exit "$pid" 5)/10 s"
    fi
    sleep 1
    lsof -ti:1420 -sTCP:LISTEN | xargs kill 2>/dev/null || true
    ;;
  *)
    sed -n '2,11p' "$0"
    exit 2
    ;;
esac
