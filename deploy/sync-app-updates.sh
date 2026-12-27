#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
base=/opt/love-calendar
[[ $EUID -eq 0 ]] || { echo 'Run as root'; exit 1; }
exec 8>"$base/app-update.lock"
flock -n 8 || exit 0
# Remove retired desktop releases even when private repository access is disabled.
# The old downloader cached whole files or 90 MiB chunks under their SHA-256.
updates="$base/shared/data/app-updates"
cache="$base/shared/app-download-cache"
for dir in "$base/shared" "$base/shared/data" "$updates" "$cache"; do
  [[ ! -L $dir ]] || { echo "Unexpected symlink: $dir" >&2; exit 1; }
done
remove_cache(){
  local digest=${1%% *} file
  [[ $digest =~ ^[a-f0-9]{64}$ ]] || return 1
  for file in "$cache/$digest.complete" "$cache/$digest.partial"; do
    if [[ -f $file && ! -L $file ]]; then rm -v -- "$file"; fi
  done
}
remove_desktop_files(){
  local dir=$1 file digest size offset
  [[ -d $dir && ! -L $dir ]] || return 0
  for file in "$dir"/OurDays-*.exe "$dir"/OurDays-*.exe.part???; do
    [[ -f $file && ! -L $file && ${file##*/} =~ ^OurDays-[0-9]+\.[0-9]+\.[0-9]+-[0-9]+-[a-f0-9]{12}\.exe(\.part[0-9]{3})?$ ]] || continue
    digest=$(sha256sum -- "$file")
    remove_cache "$digest"
    size=$(stat -c %s "$file")
    if (( size > 90*1024*1024 )); then
      for ((offset=0; offset*1024*1024<size; offset+=90)); do
        digest=$(dd if="$file" bs=1M skip="$offset" count=90 status=none | sha256sum)
        remove_cache "$digest"
      done
    fi
    rm -v -- "$file"
  done
  for file in "$dir/windows.json" "$dir"/windows.json.*.tmp; do
    if [[ -f $file && ! -L $file ]]; then rm -v -- "$file"; fi
  done
}
remove_desktop_files "$updates"
for stage in "$cache"/release-windows-??????; do
  [[ -d $stage && ! -L $stage ]] || continue
  remove_desktop_files "$stage"
  rmdir --ignore-fail-on-non-empty -- "$stage"
done
[[ -f "$base/app-repository" ]] || { echo 'Private installer repository is not configured; skipped.'; exit 0; }
repo=$(cat "$base/app-repository")
[[ "$repo" =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\.git$ || "$repo" =~ ^git@github\.com:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\.git$ ]] || { echo 'Use a GitHub repository URL without embedded credentials'; exit 1; }
token_file="$base/shared/app-repository-token"
[[ -s "$token_file" ]] || { echo 'Manifest-only sync needs shared/app-repository-token with Contents read permission (SSH keys alone cannot authenticate the GitHub API).'; exit 1; }
[[ $(stat -c %u "$token_file") == 0 && $(stat -c %a "$token_file") =~ ^(400|600)$ ]] || { echo 'Token file must be owned by root with mode 600 or 400'; exit 1; }
branch=main
[[ ! -f "$base/app-branch" ]] || branch=$(cat "$base/app-branch")
git check-ref-format "refs/heads/$branch" >/dev/null
install -d -m 700 -o 1000 -g 1000 "$base/shared/app-download-cache"
install -d -m 750 -o 1000 -g 1000 "$base/shared/data/app-updates"
revision=$(cat "$base/current")
# Token goes through stdin: never argv, environment, logs, or a copied credential file.
docker run --rm -i --user 1000:1000 --entrypoint node \
  --mount "type=bind,src=$base/shared/app-download-cache,dst=/cache" \
  --mount "type=bind,src=$base/shared/data/app-updates,dst=/updates" \
  "love-calendar:$revision" /app/scripts/sync-app-release.mjs "$repo" "$branch" /cache /updates < "$token_file"
echo 'Android and HarmonyOS manifests synchronized. Historical mobile packages preserved.'
