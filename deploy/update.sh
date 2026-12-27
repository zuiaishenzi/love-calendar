#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export LC_ALL=C
base=/opt/love-calendar
[[ $EUID -eq 0 ]] || { echo 'Run this updater as root.'; exit 1; }
cd "$base"
exec 9>"$base/update.lock"
flock -n 9 || exit 0
for cmd in docker git tar gzip df du dd stat awk sort; do
  command -v "$cmd" >/dev/null || { echo "Missing: $cmd"; exit 1; }
done
export GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND='ssh -o BatchMode=yes'
sha='^[0-9a-f]{40}$'
for dir in backups releases shared shared/data; do
  [[ -d $dir && ! -L $dir ]] || { echo "Missing or unsafe directory: $dir"; exit 1; }
done
reserve="$base/.rollback-reserve"
rm -f -- "$reserve"
if [[ -e recovery-required ]]; then
  echo 'Interrupted deployment. Inspect recovery-required, current, data and containers before retrying.'
  exit 1
fi
old=''
previous=''
if [[ -e current ]]; then old=$(cat current); fi
if [[ -e previous ]]; then previous=$(cat previous); fi
[[ ! -e current || $old =~ $sha ]] && [[ ! -e previous || $previous =~ $sha ]] || exit 1

# Only updater-generated names qualify. Never count an unreadable archive.
valid_backup(){
  gzip -t -- "$1" && tar -tzf "$1" data/ >/dev/null
}
clean_backups(){
  local file name sorted stamp pid count=0
  local -a archives=()
  for file in backups/before-*.tar.gz*; do
    [[ -f $file && ! -L $file ]] || continue
    name=${file##*/}
    [[ $name =~ ^before-[0-9a-f]{40}-([0-9]{8}T[0-9]{6})-([0-9]+)\.tar\.gz(\.tmp)?$ ]] || continue
    if [[ $name == *.tmp ]]; then
      rm -f -- "$file"
    else
      archives+=("${BASH_REMATCH[1]} ${BASH_REMATCH[2]} $file")
    fi
  done
  if (( ${#archives[@]} <= 3 )); then return 0; fi
  sorted=$(printf '%s\n' "${archives[@]}" | sort -k1,1r -k2,2nr)
  while read -r stamp pid file; do
    if (( count >= 3 )); then
      rm -f -- "$file"
    elif valid_backup "$file"; then
      count=$((count+1))
    else
      echo "Invalid archive, not counted: $file" >&2
    fi
  done <<< "$sorted"
}

# Retain only proven deployments. On migration wait for the first successful
# switch: old installations have no reliable record of the preceding revision.
clean_versions(){
  local current=$1 prior=$2 dir rev images containers used='' tag id
  local keep_history=0
  if [[ ! $current =~ $sha || ! $prior =~ $sha || $current == "$prior" ]]; then keep_history=1; fi
  for dir in releases/*; do
    if (( keep_history )); then break; fi
    [[ -d $dir && ! -L $dir && $dir =~ ^releases/([0-9a-f]{40})\.[A-Za-z0-9]{6}$ ]] || continue
    rev=${BASH_REMATCH[1]}
    [[ $rev == "$current" || $rev == "$prior" ]] || rm -rf --one-file-system -- "$dir"
  done
  images=$(docker image ls --no-trunc --format '{{.Repository}}:{{.Tag}} {{.ID}}') || return 1
  containers=$(docker ps -aq) || return 1
  if [[ -n $containers ]]; then
    # Include stopped containers and other tags pointing to the same image.
    used=$(docker inspect --format '{{.Image}}' $containers) || return 1
  fi
  while read -r tag id; do
    [[ $tag =~ ^love-calendar(-test)?:([0-9a-f]{40})$ && -n $id ]] || continue
    rev=${BASH_REMATCH[2]}
    [[ $tag == love-calendar:* && ( $keep_history == 1 || $rev == "$current" || $rev == "$prior" || $rev == "$revision" ) ]] && continue
    [[ $'\n'$used$'\n' == *$'\n'"$id"$'\n'* ]] && continue
    docker image rm --no-prune "$tag" || echo "Skipped busy image $tag" >&2
  done <<< "$images"
}

# All budgets in KiB. Reserve both a full archive and a staged restore when
# they share storage. Check the Docker daemon's filesystem when locally visible.
space(){
  local path=$1 needed=$2 nodes=$3 free inodes
  free=$(df -Pk "$path" | awk 'END {print $4}')
  inodes=$(df -Pi "$path" | awk 'END {print $4}')
  if [[ ! $free =~ ^[0-9]+$ || $free -lt $needed ||
        ( $inodes != '-' && ( ! $inodes =~ ^[0-9]+$ || $inodes -lt $nodes ) ) ]]; then
    echo "Insufficient space on $path: available $free KiB / $inodes inodes, need $needed KiB / $nodes inodes." >&2
    return 1
  fi
}
check_space(){
  local extra=$1 data files restore archive
  data=$(du -sk --apparent-size shared/data | awk '{print $1}')
  files=$(du --inodes -s shared/data | awk '{print $1}')
  [[ $data =~ ^[0-9]+$ && $files =~ ^[0-9]+$ ]] || return 1
  restore=$((data + files*4 + 65536))
  archive=$((restore + restore/10))
  if [[ $2 == switch ]]; then archive=0; fi
  if [[ $(stat -c %d backups) == "$(stat -c %d shared)" ]]; then
    space shared $((restore + archive + extra)) $((files+1024))
  else
    space backups $((archive + extra)) 1024
    space shared $((restore + extra)) $((files+1024))
  fi
  space "$base" "$extra" 1024
  space / "$extra" 1024
  if [[ -n $docker_root && -d $docker_root ]]; then space "$docker_root" "$extra" 1024; fi
}

clean_backups
repo=$(cat "$base/repository")
branch=$(cat "$base/branch")
git check-ref-format "refs/heads/$branch" >/dev/null
[[ -f "$base/shared/.env" ]] || { echo 'Missing shared/.env'; exit 1; }
if [[ ! -d "$base/source.git" ]]; then git init --bare "$base/source.git"; fi
git -c http.version=HTTP/1.1 --git-dir="$base/source.git" fetch --depth=1 --no-tags "$repo" "+refs/heads/$branch:refs/heads/deploy"
revision=$(git --git-dir="$base/source.git" rev-parse refs/heads/deploy)
[[ $revision =~ $sha ]] || exit 1
clean_versions "$old" "$previous" || echo 'Some project images could not be checked; skipping image cleanup.' >&2
refresh_scripts(){
  local name incoming
  for name in update.sh sync-app-updates.sh; do
    incoming=$(mktemp "$base/bin/.$name.XXXXXX")
    git --git-dir="$base/source.git" show "$revision:deploy/$name" > "$incoming"
    bash -n "$incoming"
    chmod 700 "$incoming"
    mv -f -- "$incoming" "$base/bin/$name"
  done
}
sync_apps(){ refresh_scripts; if [[ -f "$base/app-repository" && -f "$base/bin/sync-app-updates.sh" ]]; then if ! bash "$base/bin/sync-app-updates.sh"; then echo "APK sync failed; website and previously published APK remain available."; fi; fi; }
if [[ "$revision" == "$old" ]]; then sync_apps; exit 0; fi
if [[ "${1:-}" != '--retry' && -f "$base/failed" && "$(cat "$base/failed")" == "$revision" ]]; then
  echo "Revision $revision failed previously. Fix GitHub or run update.sh --retry."
  exit 1
fi
docker_root=$(docker info --format '{{.DockerRootDir}}')
check_space 1048576 build
space releases 524288 4096
if [[ -n $old ]]; then docker image inspect "love-calendar:$old" >/dev/null; fi

new_image="love-calendar:$revision"
compose() { docker compose -p love-calendar -f "$base/compose.yaml" "$@"; }
export CALENDAR_IMAGE="$new_image"
stopped=0
switched=0
backup=''
release=''
rollback(){
  local code=$? failed_data stage
  trap - EXIT
  trap '' INT TERM
  set +e
  rm -f -- "$reserve" "$base/current.tmp" "$base/previous.tmp"
  if [[ -n $backup ]]; then rm -f -- "$backup.tmp"; fi
  # A signal may arrive just after the atomic commit.
  if [[ $(cat current 2>/dev/null) == "$revision" ]]; then
    rm -f recovery-required
    exit "$code"
  fi
  printf '%s\n' "$revision" > "$base/failed"
  echo "Update failed for $revision (exit $code)."
  if (( stopped )); then
    if (( switched )); then
      compose stop || { echo 'Cannot stop failed container. Manual recovery required.'; exit 1; }
      # Never move live data aside until the entire archive is extracted.
      stage=$(mktemp -d "$base/shared/.restore.XXXXXX") || exit 1
      if ! tar -xzf "$backup" -C "$stage" || [[ ! -d $stage/data ]]; then
        echo "Restore failed in $stage; live data left in place. Manual recovery required."
        exit 1
      fi
      failed_data="$base/shared/failed-data-$(date -u +%Y%m%dT%H%M%S)-$$"
      [[ ! -e $failed_data ]] && mv -T -- "$base/shared/data" "$failed_data" || exit 1
      if ! mv -T -- "$stage/data" "$base/shared/data"; then
        mv -T -- "$failed_data" "$base/shared/data"
        echo 'Restore swap failed. Manual recovery required.'
        exit 1
      fi
      rmdir "$stage"
    fi
    if [[ -n $old ]]; then
      export CALENDAR_IMAGE="love-calendar:$old"
      if compose up -d --force-recreate --wait --wait-timeout 120; then echo "Restored $old"; else echo 'Rollback failed; inspect containers and backups.'; exit 1; fi
    fi
  fi
  rm -f recovery-required
  if [[ -n $release ]]; then rm -rf --one-file-system -- "$release"; fi
  if [[ -n $backup && -f $backup ]]; then clean_backups; fi
  exit 1
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Physical blocks, not a sparse file. Released first even on a partial write.
dd if=/dev/zero of="$reserve" bs=1M count=128 conv=fsync status=none
release=$(mktemp -d "$base/releases/${revision}.XXXXXX")
git --git-dir="$base/source.git" archive "$revision" | tar -x -C "$release"
docker build --target test -t "love-calendar-test:$revision" "$release"
docker build --target production -t "$new_image" "$release"
compose config --quiet
check_space 262144 stop
backup="$base/backups/before-${revision}-$(date -u +%Y%m%dT%H%M%S)-$$.tar.gz"
[[ ! -e $backup && ! -e $backup.tmp ]] || exit 1
printf 'old=%s\nnew=%s\nbackup=%s\n' "$old" "$revision" "$backup" > recovery-required
stopped=1
compose stop
tar -czf "$backup.tmp" -C "$base/shared" data
valid_backup "$backup.tmp"
mv -- "$backup.tmp" "$backup"
check_space 262144 switch
switched=1
compose up -d --force-recreate --wait --wait-timeout 120
if [[ -n $old ]]; then
  printf '%s\n' "$old" > "$base/previous.tmp"
  mv -f -- "$base/previous.tmp" "$base/previous"
fi
printf '%s\n' "$revision" > "$base/current.tmp"
mv -f -- "$base/current.tmp" "$base/current"
trap - EXIT INT TERM
rm -f -- "$reserve" recovery-required failed
echo "Deployed $revision; backup: $backup"
clean_backups
clean_versions "$revision" "$old" || echo 'Image cleanup deferred.' >&2
sync_apps
