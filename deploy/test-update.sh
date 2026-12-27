#!/usr/bin/env bash
# Local integration test. No daemon, privileges or network needed.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export work
mkdir -p "$work"/{bin,backups,releases,shared/data,source.git}
touch "$work/shared/.env"
echo original > "$work/shared/data/calendar.sqlite"
echo mock > "$work/repository"
echo main > "$work/branch"
export oldsha=$(printf 'a%.0s' {1..40}) newsha=$(printf 'b%.0s' {1..40}) stale=$(printf 'c%.0s' {1..40})
echo "$oldsha" > "$work/current"
# Legacy installations only record current.
mkdir "$work/releases/$oldsha.123456" "$work/releases/$stale.234567" "$work/releases/keep"
for i in 1 2 3 4; do
  tar -czf "$work/backups/before-$oldsha-2026120${i}T000000-1.tar.gz" -C "$work/shared" data
done
touch "$work/backups/before-$oldsha-20261205T000000-1.tar.gz" "$work/backups/other.tar.gz"
touch "$work/backups/before-$oldsha-20261206T000000-1.tar.gz.tmp"
mkdir "$work/archive"
cp -R . "$work/archive/deploy"
tar -cf "$work/code.tar" -C "$work/archive" deploy
sed -e 's|^base=/opt/love-calendar$|base="$work"|' -e '/^\[\[ \$EUID /d' update.sh > "$work/run"
grep -q '^base="\$work"$' "$work/run"
flock(){ :; }
git(){
  case " $* " in
    *" rev-parse "*) echo "$newsha";;
    *" archive "*) cat "$work/code.tar";;
  esac
}
df(){
  local free=8000000
  if [[ $mode == low || ( $mode == built && -e $work/built ) || ( $mode == filled && -e $work/recovery-required ) ]]; then free=10; fi
  echo header
  echo "disk 9000000 100 $free 1% /"
}
docker(){
  echo "$*" >> "$work/log"
  case "$*" in
    info*) echo "$work";;
    "image ls"*) printf '%s\n' "love-calendar:$oldsha id1" "love-calendar:$newsha id2" "love-calendar:$stale id3" "love-calendar-test:$stale id4" "other:$stale id5" "love-calendar:latest id6";;
    "ps -aq"*) echo other-container;;
    "inspect "*) echo 'id4';;
    "image inspect "*) :;;
    "image rm "*) :;;
    build*) touch "$work/built";;
    compose*" config "*) :;;
    compose*" stop"*) :;;
    compose*" up "*)
      echo "start $CALENDAR_IMAGE" >> "$work/log"
      if [[ $CALENDAR_IMAGE == "love-calendar:$newsha" && ( $mode == unhealthy || $mode == restore_failure ) ]]; then
        echo changed > "$work/shared/data/calendar.sqlite";return 1
      fi;;
    *) echo "Unexpected Docker command $*" >&2; return 1;;
  esac
}
tar(){
  if [[ $mode == backup && $1 == -czf ]]; then echo partial > "$2"; return 1; fi
  if [[ $mode == restore_failure && $1 == -xzf ]]; then return 1; fi
  command tar "$@"
}
export -f git docker df flock tar
run(){
  : > "$work/log"
  rm -f "$work/built"
  mode=$1 bash "$work/run" --retry
}
for scenario in low built; do
  if run "$scenario"; then echo "Unexpected deployment: $scenario";exit 1; fi
  ! grep -q ' stop$' "$work/log" || exit 1
  [[ -d "$work/releases/$stale.234567" && ! -e "$work/.rollback-reserve" ]]
done
[[ ! -e "$work/backups/before-$oldsha-20261201T000000-1.tar.gz" ]]
[[ -f "$work/backups/before-$oldsha-20261202T000000-1.tar.gz" ]]
[[ -f "$work/backups/other.tar.gz" ]]
if run backup; then exit 1; fi
grep -q "start love-calendar:$oldsha" "$work/log"
[[ -z $(find "$work/backups" -name '*.tmp') ]]
if run filled; then exit 1; fi
grep -q "start love-calendar:$oldsha" "$work/log"
if grep -q "start love-calendar:$newsha" "$work/log"; then exit 1; fi
if run unhealthy; then exit 1; fi
grep -q "start love-calendar:$oldsha" "$work/log"
[[ $(cat "$work/current") == "$oldsha" && $(cat "$work/shared/data/calendar.sqlite") == original ]]
[[ $(cat "$work"/shared/failed-data-*/calendar.sqlite) == changed ]]
run success
[[ $(cat "$work/current") == "$newsha" && $(cat "$work/previous") == "$oldsha" ]]
[[ -d "$work/releases/keep" && -d "$work/releases/$oldsha.123456" && ! -e "$work/releases/$stale.234567" ]]
[[ $(find "$work/backups" -name 'before-*.tar.gz' -size +0c | wc -l) -eq 3 ]]
grep -q "^image rm --no-prune love-calendar:$stale$" "$work/log"
if grep '^image rm ' "$work/log" | grep -v "^image rm --no-prune love-calendar:$stale$"; then exit 1; fi
run unchanged
if grep -Eq '^(build|compose)' "$work/log"; then exit 1; fi
echo "$oldsha" > "$work/current"
echo "$stale" > "$work/previous"
if run restore_failure; then exit 1; fi
[[ -f "$work/recovery-required" && ! -e "$work/.rollback-reserve" ]]
[[ $(cat "$work/shared/data/calendar.sqlite") == changed ]]
if run blocked; then exit 1; fi
[[ ! -s "$work/log" ]]

# Desktop cleanup must work offline and never delete mobile or unrelated files.
sed -e 's|^base=/opt/love-calendar$|base="$work"|' -e '/^\[\[ \$EUID /d' sync-app-updates.sh > "$work/sync"
grep -q '^base="\$work"$' "$work/sync"
updates="$work/shared/data/app-updates"
cache="$work/shared/app-download-cache"
stage="$cache/release-windows-ABC123"
mkdir -p "$updates" "$stage"
installer=OurDays-1.8.0-10804-dab7686d8d71.exe
dd if=/dev/zero of="$updates/$installer" bs=1M count=90 status=none
first=$(sha256sum "$updates/$installer")
printf 'last piece' >> "$updates/$installer"
last=$(printf 'last piece' | sha256sum)
touch "$updates/windows.json" "$stage/$installer.part001" "$cache/${first%% *}.complete" "$cache/${last%% *}.partial"
touch "$updates/other.exe" "$updates/latest.json" "$updates/harmony.json" "$cache/other.complete"
touch "$updates/OurDays-test.apk" "$updates/OurDays-test.hap"
bash "$work/sync"
bash "$work/sync"
[[ ! -e "$updates/$installer" && ! -e "$updates/windows.json" && ! -e $stage ]]
[[ ! -e "$cache/${first%% *}.complete" && ! -e "$cache/${last%% *}.partial" ]]
[[ -e "$updates/other.exe" && -e "$updates/latest.json" && -e "$updates/harmony.json" && -e "$cache/other.complete" ]]
[[ -e "$updates/OurDays-test.apk" && -e "$updates/OurDays-test.hap" ]]
echo 'Update protection tests passed.'
