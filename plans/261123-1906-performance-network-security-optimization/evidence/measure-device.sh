#!/usr/bin/env bash
# Phase 00 / 08 measurement for one build on one Android device. Same script, same audio, every run.
#
#   measure-device.sh start <label>   # before recording: reset counters, note the start time
#   measure-device.sh stop  <label>   # after recording: collect the numbers into evidence/runs/<label>.txt
#
# Env: ADB_SERIAL (device), PKG (default com.tobi_04.meetio), PGUSER/PGDB for the usage query (docker
# container meetio-postgres-1), MEASURE_EMAIL (account the app is signed in with).
set -euo pipefail
cmd=${1:?start|stop}; label=${2:?label}
PKG=${PKG:-com.tobi_04.meetio}
ADB="adb ${ADB_SERIAL:+-s $ADB_SERIAL}"
DIR="$(cd "$(dirname "$0")" && pwd)/runs"; mkdir -p "$DIR"
STATE="$DIR/.$label.start"
MEASURE_EMAIL=${MEASURE_EMAIL:-measure@meetio.local}

# Android 16 prints the app's uid as `appId=` (older releases: `userId=`).
uid_of() { $ADB shell dumpsys package "$PKG" | grep -oE "(appId|userId)=[0-9]+" | head -1 | cut -d= -f2; }
# Received / sent bytes of the app's uid, summed over every network and set, from netstats.
# Android 16 format: an `ident=[…] uid=N set=… tag=0x0` line, then `st=… rb=… tb=…` history buckets.
# Only untagged entries (tag=0x0) are summed — tagged traffic is a subset of them.
bytes_of() { $ADB shell dumpsys netstats detail | awk -v uid="uid=$1" '
  /ident=/ { inuid = (index($0, " " uid " ") > 0 && index($0, "tag=0x0") > 0); next }
  inuid && /rb=/ { for(i=1;i<=NF;i++){ if($i ~ /^rb=/){v=$i; sub("rb=","",v); rb+=v} if($i ~ /^tb=/){v=$i; sub("tb=","",v); tb+=v} } }
  !/ st=/ && !/NetworkStatsHistory/ && !/ident=/ { inuid=0 }
  END { printf "%d %d\n", rb, tb }'; }
gemini_seconds() { docker exec meetio-postgres-1 psql -U "${PGUSER:-meetio}" -d "${PGDB:-meetio}" -tAc \
  "SELECT coalesce(sum(r.input_tokens),0)/32.0 FROM usage_records r JOIN users u ON u.id = r.user_id
   WHERE u.email = '$MEASURE_EMAIL' AND r.operation = 'stt-live' AND r.created_at >= to_timestamp($1)"; }

case "$cmd" in
  start)
    uid=$(uid_of)
    $ADB shell dumpsys gfxinfo "$PKG" reset >/dev/null
    $ADB shell dumpsys batterystats --reset >/dev/null
    read -r rb tb < <(bytes_of "$uid")
    echo "$(date +%s) $uid $rb $tb" > "$STATE"
    echo "started $label (uid $uid) — start recording now; unplug any charging cable"
    ;;
  stop)
    read -r t0 uid rb0 tb0 < "$STATE"
    read -r rb1 tb1 < <(bytes_of "$uid")
    out="$DIR/$label.txt"
    {
      echo "label: $label"
      echo "device: $($ADB shell getprop ro.product.manufacturer) $($ADB shell getprop ro.product.model), Android $($ADB shell getprop ro.build.version.release)"
      echo "duration_s: $(( $(date +%s) - t0 ))"
      echo "net_rx_bytes: $(( rb1 - rb0 ))"
      echo "net_tx_bytes: $(( tb1 - tb0 ))"
      echo "gemini_stt_live_seconds: $(gemini_seconds "$t0")"
      echo "--- gfxinfo"
      $ADB shell dumpsys gfxinfo "$PKG" | grep -E "Total frames rendered|Janky frames|50th percentile|90th percentile|95th percentile|99th percentile|Number Slow UI thread|Number Frame deadline missed" | head -12
      echo "--- meminfo"
      $ADB shell dumpsys meminfo "$PKG" | grep -E "TOTAL PSS|TOTAL:|Java Heap|Native Heap|Graphics" | head -6
      echo "--- cpu"
      $ADB shell dumpsys cpuinfo | grep -F "$PKG" | head -3
      echo "--- battery (estimated, since reset)"
      $ADB shell dumpsys batterystats "$PKG" | grep -iE "Estimated power use|Uid u0a|$PKG|Capacity|Computed drain" | head -10
    } > "$out"
    cat "$out"
    ;;
esac
