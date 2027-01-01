#!/usr/bin/env bash
set -euo pipefail

REPOSITORY="${RELEASE_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
TAG="${RELEASE_TAG:-}"
RELEASE_ID="${RELEASE_ID:-}"
MAX_ATTEMPTS="${RELEASE_GUARD_MAX_ATTEMPTS:-6}"
RETRY_SECONDS="${RELEASE_GUARD_RETRY_SECONDS:-10}"
REDRAFT_ON_FAILURE="${REDRAFT_INCOMPLETE_RELEASE:-false}"
RELEASE_PRERELEASE="${RELEASE_PRERELEASE:-false}"
fail_usage() { echo "[release-updater-guard] $*" >&2; exit 2; }
[[ "$REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail_usage 'Repository must be owner/repository'
[[ "$RELEASE_PRERELEASE" == true || "$RELEASE_PRERELEASE" == false ]] || fail_usage 'Invalid prerelease flag'
if [[ "$RELEASE_PRERELEASE" == true ]]; then
  version="${TAG#v}"
  state="$(gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}" --jq '[.draft, .prerelease, .tag_name] | @tsv')"
  IFS=$'\t' read -r is_draft is_prerelease actual_tag <<<"$state"
  [[ "$is_draft" == false && "$is_prerelease" == true && "$actual_tag" == "$TAG" ]] || fail_usage 'Prerelease publication state is invalid'
  feed_dir="$(mktemp -d)"
  trap 'rm -rf "$feed_dir"' EXIT
  for feed in latest.yml latest-linux.yml latest-mac.yml; do
    gh release download "$TAG" --repo "$REPOSITORY" --pattern "$feed" --dir "$feed_dir" --clobber
    grep -Fq "version: ${version}" "$feed_dir/$feed" || fail_usage "Prerelease feed ${feed} has a mismatched version"
  done
  echo "[release-updater-guard] ${TAG} is a public prerelease with updater feeds"
  exit 0
fi
[[ "$MAX_ATTEMPTS" =~ ^[0-9]+$ ]] && ((MAX_ATTEMPTS >= 1 && MAX_ATTEMPTS <= 20)) || fail_usage 'Invalid retry count'
[[ "$RETRY_SECONDS" =~ ^[0-9]+$ ]] && ((RETRY_SECONDS <= 60)) || fail_usage 'Invalid retry delay'
[[ "$REDRAFT_ON_FAILURE" == true || "$REDRAFT_ON_FAILURE" == false ]] || fail_usage 'Invalid redraft flag'
if [[ -z "$RELEASE_ID" ]]; then RELEASE_ID="$(gh api "repos/${REPOSITORY}/releases/tags/${TAG}" --jq .id)"; fi
[[ "$RELEASE_ID" =~ ^[0-9]+$ ]] || fail_usage 'Numeric release ID required'

if [[ "$RELEASE_PRERELEASE" == true ]]; then
  version="${TAG#v}"
  gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}" --jq \
    '.draft == false and .prerelease == true and .tag_name == env.TAG' \
    --env TAG="$TAG" >/dev/null || fail_usage 'Prerelease publication state is invalid'
  assets="$(gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}/assets?per_page=100" --paginate --slurp --jq '.[][].name')"
  for feed in latest.yml latest-linux.yml latest-mac.yml; do
    grep -Fqx "$feed" <<<"$assets" || fail_usage "Prerelease is missing updater feed ${feed}"
    gh api "repos/${REPOSITORY}/releases/assets/$(gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}/assets?per_page=100" --paginate --slurp --jq ".[][] | select(.name == \"${feed}\") | .id" | head -n 1)" \
      -H 'Accept: application/octet-stream' | grep -Fq "version: ${version}" || fail_usage "Prerelease feed ${feed} has a mismatched version"
  done
  echo "[release-updater-guard] ${TAG} is a public prerelease with updater feeds"
  exit 0
fi

for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1)); do
  status=0
  pnpm exec tsx scripts/ci/verify-updater-release.ts --state published \
    --repository "$REPOSITORY" --release-tag "$TAG" --release-id "$RELEASE_ID" || status=$?
  if ((status == 0)); then
    echo "[release-updater-guard] ${TAG} is public, latest, and updater-ready"
    exit 0
  fi
  # Only transient transport failures retry. A conflicting release never gets repaired here.
  if ((status != 75 || attempt == MAX_ATTEMPTS)); then break; fi
  sleep "$RETRY_SECONDS"
done
if [[ "$REDRAFT_ON_FAILURE" == true ]]; then
  actual_tag="$(gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}" --jq .tag_name)"
  [[ "$actual_tag" == "$TAG" ]] || fail_usage 'Refusing to redraft a different release ID'
  echo "[release-updater-guard] Returning incomplete release ${TAG} to draft" >&2
  gh api --method PATCH "repos/${REPOSITORY}/releases/${RELEASE_ID}" -F draft=true -f make_latest=false >/dev/null
fi
echo "[release-updater-guard] ${TAG} is not safe for in-app updates" >&2
exit 1
