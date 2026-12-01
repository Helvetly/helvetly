#!/usr/bin/env bash
set -euo pipefail

guard="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/check-migrations.sh"
tmp_root="${TMPDIR:-/tmp}/helvetly"
mkdir -p "$tmp_root"
tmp=$(mktemp -d "$tmp_root/check-migrations.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=Test GIT_COMMITTER_EMAIL=test@example.com
export GIT_CONFIG_COUNT=2
export GIT_CONFIG_KEY_0=commit.gpgsign GIT_CONFIG_VALUE_0=false
export GIT_CONFIG_KEY_1=core.hooksPath GIT_CONFIG_VALUE_1=/dev/null

dir=apps/api/internal/store/migrations
baseline=20261201143301_init.sql
git init -q -b main "$tmp/origin"
cd "$tmp/origin"
mkdir -p "$dir"
touch "$dir/00129_numbered.sql" "$dir/00130_numbered.sql"
git add .
git commit -qm 'Numbered migrations'
numbered_sha=$(git rev-parse HEAD)
git clone -q "file://$tmp/origin" "$tmp/squash"
git rm -q "$dir/00129_numbered.sql" "$dir/00130_numbered.sql"
mkdir -p "$dir"
touch "$dir/$baseline"
git add .
git commit -qm 'Squash into the baseline'
base_sha=$(git rev-parse HEAD)
git switch -qc feature
touch "$dir/20261201143310_new.sql"
git add .
git commit -qm 'Add migration'
git clone -q --depth=1 -b feature "file://$tmp/origin" "$tmp/feature"
git switch -q main
touch "$dir/20261201143320_new_on_main.sql"
git add .
git commit -qm 'Advance main after the PR checkout'

expect_failure() {
  local expected=$1 output
  shift
  if output=$(bash "$guard" "$@" 2>&1) || [[ $output != *"$expected"* ]]; then
    printf 'Expected failure containing %s\nReceived: %s\n' "$expected" "$output" >&2
    exit 1
  fi
}

# The squash: numbered migrations may go only while the baseline is there.
cd "$tmp/squash"
git rm -q "$dir/00129_numbered.sql" "$dir/00130_numbered.sql"
expect_failure 'Migration 00129_numbered.sql is already merged.' main "$numbered_sha"
mkdir -p "$dir"
touch "$dir/$baseline"
bash "$guard" main "$numbered_sha"

cd "$tmp/feature"
bash "$guard" refs/heads/main "$base_sha"
touch "$dir/20261201143310_duplicate.sql"
expect_failure 'Migration version 20261201143310 is used by 20261201143310_duplicate.sql and 20261201143310_new.sql.' main "$base_sha"
rm "$dir/20261201143310_duplicate.sql"
touch "$dir/00131_numbered.sql"
expect_failure 'Invalid migration filename: 00131_numbered.sql.' main "$base_sha"
rm "$dir/00131_numbered.sql"
touch "$dir/20261201143310-Dash.sql"
expect_failure 'Invalid migration filename: 20261201143310-Dash.sql.' main "$base_sha"
rm "$dir/20261201143310-Dash.sql"
touch "$dir/20261130090000_before_baseline.sql"
expect_failure 'Migration 20261130090000_before_baseline.sql must be dated after the baseline' main "$base_sha"
rm "$dir/20261130090000_before_baseline.sql"
touch "$dir/29991231235959_future.sql"
expect_failure 'Migration 29991231235959_future.sql is dated in the future' main "$base_sha"
rm "$dir/29991231235959_future.sql"

# Out of order is fine: dated before a migration main gained since.
touch "$dir/20261201143305_earlier.sql"
bash "$guard"
rm "$dir/20261201143305_earlier.sql"

printf 'edited\n' > "$dir/$baseline"
expect_failure "Migration $baseline is already merged. Restore the original file and add a new migration instead." main "$base_sha"
rm "$dir/$baseline"
expect_failure "Migration $baseline is already merged." main "$base_sha"
git restore -- "$dir/$baseline"
git mv "$dir/20261201143310_new.sql" "$dir/20261201143311_new.sql"
bash "$guard" main "$base_sha" # not merged yet: renaming it is fine
git mv "$dir/20261201143311_new.sql" "$dir/20261201143310_new.sql"

printf 'ok - migration guard checks timestamped names, unique versions and immutable merged migrations\n'
