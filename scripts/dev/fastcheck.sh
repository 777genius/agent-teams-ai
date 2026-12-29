#!/usr/bin/env bash
# Fast local check of one commit on a warm Linux checkout (minutes instead of CI).
#
#   scripts/dev/fastcheck.sh [--any] <git-ref|sha> [T0|T1|T2]
#
# Nothing is installed or built on the local machine. The commit is pushed over
# ssh into a private bare repo on the host (never to GitHub), checked out into a
# throwaway git worktree with node_modules hardlinked from the warm checkout and
# removed after the run.
#
# Env: FASTCHECK_HOST (default workers-fsn1-01), FASTCHECK_ROOT (default
# /srv/workers/fast), FASTCHECK_BASE (default integration/pr982),
# FASTCHECK_SSH (ssh command, default uses the shared ControlMaster socket).
#
# One-time host layout under $FASTCHECK_ROOT: repo.git (bare clone), repo (warm
# worktree of repo.git), store (private pnpm store), env.sh (PATH to Node/pnpm,
# pnpm_config_store_dir, CI=1, HUSKY=0). The warm checkout reinstalls itself when
# the base lockfile or patches change.
set -euo pipefail

HOST=${FASTCHECK_HOST:-workers-fsn1-01}
ROOT=${FASTCHECK_ROOT:-/srv/workers/fast}
BASE_REF=${FASTCHECK_BASE:-integration/pr982}
SSH=${FASTCHECK_SSH:-ssh -o BatchMode=yes -o ControlMaster=auto -o ControlPersist=30m -o ControlPath=/tmp/cm-fsn1-%C}

ANY=0
if [ "${1:-}" = "--any" ]; then ANY=1; shift; fi
REF=${1:?usage: fastcheck.sh [--any] <git-ref|sha> [T0|T1|T2]}
TIER=${2:-T1}
case "$TIER" in T0|T1|T2) ;; *) echo "unknown tier: $TIER" >&2; exit 2 ;; esac

SHA=$(git rev-parse --verify --quiet "$REF^{commit}") || { echo "unknown ref: $REF" >&2; exit 2; }
BASE=$(git rev-parse --verify --quiet "$BASE_REF^{commit}") || { echo "unknown base: $BASE_REF" >&2; exit 2; }
NAMES=$(git branch --format='%(refname:short)' --points-at "$SHA" | paste -sd, -)
echo "ref:    $REF -> ${SHA:0:12} (${NAMES:-detached})"
echo "base:   $BASE_REF -> ${BASE:0:12}"
if git merge-base --is-ancestor "$BASE" "$SHA"; then
  echo "ahead of $BASE_REF: $(git rev-list --count "$BASE..$SHA") commits"
else
  echo "NOT a descendant of $BASE_REF (behind by $(git rev-list --count "$SHA..$BASE"))"
  if [ "$ANY" != 1 ]; then echo "refusing; rebase on $BASE_REF or pass --any" >&2; exit 3; fi
fi
echo "tier:   $TIER on $HOST"

# Parallel runs may race on the same ref lock, so retry the push a few times.
for attempt in 1 2 3 4 5; do
  GIT_SSH_COMMAND="$SSH" git push -q --force "$HOST:$ROOT/repo.git" \
    "$BASE:refs/heads/fastcheck-base" "$SHA:refs/fastcheck/$SHA" && break
  [ "$attempt" = 5 ] && { echo "push to $HOST failed" >&2; exit 4; }
  sleep "$attempt"
done

# shellcheck disable=SC2086
exec $SSH "$HOST" bash -s -- "$ROOT" "$SHA" "$BASE" "$TIER" <<'HOST_SCRIPT'
set -uo pipefail
ROOT=$1 SHA=$2 BASE=$3 TIER=$4
. "$ROOT/env.sh"
# node_modules files are hardlinks shared with the warm checkout: never let a
# script-triggered `pnpm install` rewrite them in place.
export pnpm_config_verify_deps_before_run=false
G="git -C $ROOT/repo.git"
MAX_RUNS=3 MIN_FREE_GB=40
taskset -acp 0-9 $$ >/dev/null; renice -n 19 -p $$ >/dev/null

free_gb=$(df --output=avail -BG "$ROOT" | tail -1 | tr -dc 0-9)
[ "$free_gb" -ge "$MIN_FREE_GB" ] || { echo "only ${free_gb}G free under $ROOT (need $MIN_FREE_GB)"; exit 4; }

# At most MAX_RUNS concurrent runs: one flock slot each, wait up to 10 min.
for _ in $(seq 120); do
  for i in $(seq "$MAX_RUNS"); do
    exec 8>"$ROOT/slot$i.lock"
    flock -n 8 && break 2
    exec 8>&-
  done
  [ "${waited:-}" ] || { echo "all $MAX_RUNS slots busy, waiting"; waited=1; }
  sleep 5
done
{ true >&8; } 2>/dev/null || { echo "no free slot after 10 min"; exit 5; }

key() { $G rev-parse "$1:pnpm-lock.yaml" "$1:patches" | paste -sd- -; }
warm_install() { # $1 = dir
  (cd "$1" && pnpm install --frozen-lockfile --prefer-offline > "$1/.fast-install.log" 2>&1) \
    || { tail -20 "$1/.fast-install.log"; return 1; }
}

# Warm checkout follows the base; exclusive lock only while it is rebuilt. It is a cache that
# runs never write to (checks run in per-run worktrees below). When the base lockfile changed or
# someone edited tracked files in it, it is never reset: a fresh checkout is installed beside it
# and swapped in; the old directory stays as repo.old-<time> for manual removal.
exec 9>"$ROOT/warm.lock"
flock -x 9
warm_dirty() { [ -n "$(git -C "$ROOT/repo" status --porcelain --untracked-files=no)" ]; }
if [ "$(cat "$ROOT/repo/.fast-key" 2>/dev/null)" != "$(key "$BASE")" ] || warm_dirty; then
  echo "warm checkout is stale or dirty: rebuilding it beside the old one"
  NEW="$ROOT/repo.new-$$" OLD="$ROOT/repo.old-$(date +%Y%m%d-%H%M%S)"
  { $G worktree add -q --detach "$NEW" "$BASE" && warm_install "$NEW" && key "$BASE" > "$NEW/.fast-key" \
    && $G worktree move "$ROOT/repo" "$OLD" && $G worktree move "$NEW" "$ROOT/repo"; } || exit 6
  echo "warm checkout rebuilt; previous one kept as $OLD"
fi
flock -s 9

WT="$ROOT/wt-${SHA:0:12}-$$"
LOG="$ROOT/logs/${SHA:0:12}-$(date +%H%M%S)-$$"
mkdir -p "$LOG"
find "$ROOT/logs" -mindepth 1 -maxdepth 1 -mtime +3 -exec rm -rf {} + 2>/dev/null
cleanup() {
  trap '' INT TERM HUP; kill -TERM -- -$$ 2>/dev/null
  $G worktree remove --force "$WT" 2>/dev/null; rm -rf "$WT"; $G worktree prune
  $G update-ref -d "refs/fastcheck/$SHA" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
$G worktree add -q --detach "$WT" "$SHA" || exit 7

T_START=$SECONDS
if [ "$(key "$SHA")" = "$(cat "$ROOT/repo/.fast-key")" ]; then
  (cd "$ROOT/repo" && find . -maxdepth 3 -name node_modules -type d -not -path '*/node_modules/*') |
    while read -r d; do mkdir -p "$WT/$(dirname "$d")"; cp -al "$ROOT/repo/$d" "$WT/$d"; done
  rm -rf "$WT/node_modules/.vite" "$WT/node_modules/.cache"
  echo "node_modules: hardlinked from warm ($((SECONDS - T_START))s)"
else
  echo "node_modules: lockfile differs from base, installing"
  warm_install "$WT" || exit 8
  echo "node_modules: installed ($((SECONDS - T_START))s)"
fi
flock -u 9
cd "$WT" || exit 7

$G diff --name-only --diff-filter=d "$BASE...$SHA" > "$LOG/changed.txt"
echo "changed files vs base: $(wc -l < "$LOG/changed.txt")"

# step <name> <cmd...>: run in background, one summary line per step.
step() {
  local n=$1; shift
  ( s=$SECONDS; "$@" > "$LOG/$n.log" 2>&1; rc=$?
    printf '%-28s rc=%s %4ss\n' "$n" "$rc" "$((SECONDS - s))" | tee -a "$LOG/summary"
    [ "$rc" = 0 ] || tail -25 "$LOG/$n.log" | sed "s/^/  [$n] /" ) &
}
changed() { grep -E "$1" "$LOG/changed.txt"; }

step typecheck pnpm typecheck
step guard-file-size pnpm guard:source-file-size
# CI runs prettier --check over src; mirror it on the changed files only.
FMT=$(changed '^src/.*\.(ts|tsx|js|jsx|json|css)$' || true)
[ -z "$FMT" ] || step format-check pnpm exec prettier --check $FMT
step guard-provisioning pnpm guard:team-provisioning-architecture
# Host scripts and root tests import the built MCP and Host packages.
s=$SECONDS
{ pnpm --filter agent-teams-mcp build && pnpm --filter @agent-teams/legacy-agent-host build; } > "$LOG/build.log" 2>&1 \
  || { tail -25 "$LOG/build.log"; echo "build rc=1" >> "$LOG/summary"; }
echo "MCP + Host build: $((SECONDS - s))s"
step typecheck-host-scripts pnpm typecheck:legacy-host-scripts

if [ "$TIER" != T0 ]; then
  code='\.(ts|tsx|mts|cts|js|mjs|cjs)$'
  related_root() {
    mapfile -t files < <(changed "$code" | grep -vE '^(agent-teams-controller|mcp-server|landing)/')
    [ "${#files[@]}" -gt 0 ] || { echo "no root code changes"; return 0; }
    npx vitest related --run --passWithNoTests --maxWorkers=6 "${files[@]}"
  }
  step vitest-related related_root
  pkg_related() { # $1 = package dir, rest = vitest args
    local p=$1; shift
    mapfile -t files < <(changed "^$p/.*$code" | sed "s#^$p/##")
    [ "${#files[@]}" -gt 0 ] || return 0
    (cd "$p" && npx vitest related --run --passWithNoTests "$@" "${files[@]}")
  }
  changed '^agent-teams-controller/' >/dev/null && step controller-related pkg_related agent-teams-controller --config vitest.config.js
  changed '^mcp-server/' >/dev/null && step mcp-related pkg_related mcp-server
  host_tests() {
    local p=packages/legacy-agent-host
    (cd $p && pnpm typecheck:test) || return 1
    mapfile -t tests < <( { changed "^$p/tests/.*\.test\.ts$" | sed "s#^$p/##"
      changed "^$p/src/.*\.ts$" | xargs -r -n1 basename | sed 's/\.ts$//' | while read -r m; do
        (cd $p && grep -lE "/$m(\.js)?['\"]" tests/*.test.ts tests/team/*.test.ts 2>/dev/null); done; } | sort -u)
    [ "${#tests[@]}" -gt 0 ] || { echo "no Host tests selected"; return 0; }
    echo "Host tests: ${tests[*]}"
    (cd $p && node --test --test-concurrency=4 --test-timeout=600000 "${tests[@]}")
  }
  changed '^packages/legacy-agent-host/' >/dev/null && step host-node-test host_tests
  # Same Desktop script unit tests the host-emulated lanes run first; a break here reddens every lane at once.
  desktop_script_tests() {
    mapfile -t t < <(grep -o 'scripts/legacy-agent-host/[a-z0-9-]*\.test\.ts' .github/workflows/host-emulated-acceptance.yml | sort -u)
    [ "${#t[@]}" -gt 0 ] && node --test "${t[@]}"
  }
  changed '^scripts/legacy-agent-host/' >/dev/null && step desktop-script-tests desktop_script_tests
  changed '^packages/task-change-ledger/' >/dev/null &&
    step ledger-node-test bash -c 'cd packages/task-change-ledger && pnpm typecheck:test && node --test tests/*.test.ts'
fi

if [ "$TIER" = T2 ]; then
  step vitest-workflows-scripts npx vitest run --maxWorkers=4 test/workflows test/scripts
  step node-test-scripts bash -c 'node --test test/scripts/*.test.mts test/scripts/*.test.mjs test/scripts/*.test.cjs'
  mapfile -t wf < <(changed '^\.github/workflows/.*\.ya?ml$')
  [ "${#wf[@]}" -gt 0 ] && step actionlint actionlint "${wf[@]}"
fi

wait
fails=$(grep -vc ' rc=0 ' "$LOG/summary")
echo "total $((SECONDS - T_START))s; logs: $LOG"
if [ "$fails" = 0 ]; then echo "PASS $TIER ${SHA:0:12}"; else echo "FAIL $TIER ${SHA:0:12} ($fails steps)"; exit 1; fi
HOST_SCRIPT
