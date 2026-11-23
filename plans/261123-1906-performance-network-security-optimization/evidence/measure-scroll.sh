#!/usr/bin/env bash
# Phase 02 scroll measurement: the same flings on the transcript of the seeded 2-hour meeting, for every build.
# The transcript screen must be open (Thư viện → "Họp 2 giờ (dữ liệu đo cuộn)" → Transcript).
#
#   measure-scroll.sh <label>
#
# Env: ADB_SERIAL; TOP_X/TOP_Y = the "Đầu" (scroll to top) button, default for a 1220×2712 screen.
set -euo pipefail
label=${1:?label}
PKG=${PKG:-com.tobi_04.meetio}
ADB="adb ${ADB_SERIAL:+-s $ADB_SERIAL}"
DIR="$(cd "$(dirname "$0")" && pwd)/runs"; mkdir -p "$DIR"
FLINGS=${FLINGS:-40}
X=610 FROM=2100 TO=700 MS=60   # a fast thumb fling, two thirds of the screen

$ADB shell input tap "${TOP_X:-902}" "${TOP_Y:-198}"; sleep 2
$ADB shell dumpsys gfxinfo "$PKG" reset >/dev/null
t0=$(date +%s)
for ((i = 0; i < FLINGS; i++)); do $ADB shell input swipe $X $FROM $X $TO $MS; sleep 0.4; done   # down the transcript (loads pages)
for ((i = 0; i < FLINGS; i++)); do $ADB shell input swipe $X $TO $X $FROM $MS; sleep 0.4; done   # and back up
out="$DIR/$label.txt"
{
  echo "label: $label"
  echo "flings: $FLINGS down + $FLINGS up, ${MS} ms each, 0.4 s apart; duration_s: $(( $(date +%s) - t0 ))"
  echo "--- gfxinfo"
  $ADB shell dumpsys gfxinfo "$PKG" | grep -E "Total frames rendered|Janky frames|50th percentile|90th percentile|95th percentile|99th percentile|Number Slow UI thread|Number Slow bitmap|Number Frame deadline missed" | head -12
  echo "--- meminfo"
  $ADB shell dumpsys meminfo "$PKG" | grep -E "TOTAL PSS|Java Heap|Native Heap|Graphics" | head -5
} > "$out"
cat "$out"
