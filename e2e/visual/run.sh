#!/usr/bin/env bash
# Runs the visual suite inside the pinned Playwright image (same Chromium, fonts and Linux rendering on a Mac
# and in CI). Needs Docker and built Storybooks (`pnpm build:storybook`). Extra arguments go to
# `playwright test`, e.g. `--update-snapshots` to rewrite the baselines (look at every changed PNG).
# The report with expected/actual/diff images lands in e2e/visual/playwright-report.
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
image="mcr.microsoft.com/playwright:v$(node -p "require('$root/e2e/node_modules/@playwright/test/package.json').version")-noble"
# The pull on its own, tried three times: a registry connection reset mid-pull made `docker run` exit 125 in CI.
for try in 1 2 3; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull --platform linux/amd64 "$image" && break
  [[ $try == 3 ]] && exit 1
  sleep $((try * 15))
done
tty=-i
[[ -t 1 ]] && tty=-it
exec docker run --rm "$tty" --platform linux/amd64 --ipc=host \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI="${CI:-}" -e HELVETLY_VISUAL_SHARD="${HELVETLY_VISUAL_SHARD:-}" \
  -v "$root:$root" -w "$root/e2e/visual" "$image" \
  node "$root/e2e/node_modules/@playwright/test/cli.js" test "$@"
