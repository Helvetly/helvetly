#!/usr/bin/env bash
# Migration guard. A migration is named by its UTC creation time:
#   touch apps/api/internal/store/migrations/$(date -u +%Y%m%d%H%M%S)_<name>.sql
# The API applies migrations out of order, so one merged after a later one was released still runs; their order is not
# checked. Each version is used once, lies after the baseline and not in the future, and a merged migration never
# changes: no edit, rename or delete. The one exception is the squash that replaced the numbered migrations (00001 to
# 00130) with the baseline: deleting a numbered migration is allowed while the baseline is present.
set -euo pipefail

base=${1:-main}
base=${base#refs/heads/}
comparison=${2:-}
dir=apps/api/internal/store/migrations
baseline=20261201143301_init.sql
sql=":(glob)$dir/*.sql"
cd "$(git rev-parse --show-toplevel)"

fail() { printf '%s\n' "$*" >&2; exit 1; }

now=$(date -u +%Y%m%d%H%M%S)
seen=()
for path in "$dir"/*.sql; do
  [[ -e $path || -L $path ]] || continue
  file=${path##*/}
  [[ $file =~ ^([0-9]{14})_[a-z0-9_]+\.sql$ ]] ||
    fail "Invalid migration filename: $file. Name it \$(date -u +%Y%m%d%H%M%S)_<name>.sql (lower-case name)."
  version=${BASH_REMATCH[1]}
  [[ $file == "$baseline" || $version > ${baseline%%_*} ]] || fail "Migration $file must be dated after the baseline $baseline."
  [[ ! $version > $now ]] || fail "Migration $file is dated in the future (now is $now UTC)."
  for other in ${seen[@]+"${seen[@]}"}; do
    [[ ${other%%_*} != "$version" ]] || fail "Migration version $version is used by $other and $file."
  done
  seen+=("$file")
done

# CI knows the base of its checked-out merge tree; locally git needs the branch history.
if [[ -n $comparison ]]; then
  if ! git cat-file -e "$comparison^{commit}" 2>/dev/null; then
    git fetch --no-tags --depth=1 origin "$comparison"
  fi
else
  if [[ $(git rev-parse --is-shallow-repository) == true ]]; then
    git fetch --no-tags --unshallow origin
  fi
  git fetch --no-tags origin "refs/heads/$base"
  comparison=$(git merge-base HEAD FETCH_HEAD) || fail "No common ancestor with $base. Rebase your branch onto $base."
fi

git diff --no-renames --diff-filter=DMT --name-only -z "$comparison" -- "$sql" |
  while IFS= read -r -d '' path; do
    file=${path##*/}
    if [[ $file =~ ^[0-9]{5}_ && ! -e $path && -f $dir/$baseline ]]; then
      continue
    fi
    fail "Migration $file is already merged. Restore the original file and add a new migration instead."
  done
