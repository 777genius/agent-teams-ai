#!/usr/bin/env bash
set -euo pipefail

REPOSITORY="${RELEASE_REPOSITORY:-${GITHUB_REPOSITORY:-}}"
TAG="${RELEASE_TAG:-}"
RELEASE_ID="${RELEASE_ID:-}"
MAX_ATTEMPTS="${RELEASE_GUARD_MAX_ATTEMPTS:-6}"
RETRY_SECONDS="${RELEASE_GUARD_RETRY_SECONDS:-10}"
REDRAFT_ON_FAILURE="${REDRAFT_INCOMPLETE_RELEASE:-false}"
RELEASE_PUBLISH_MODE="${RELEASE_PUBLISH_MODE:-latest}"
fail_usage() { echo "[release-updater-guard] $*" >&2; exit 2; }
[[ "$REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail_usage 'Repository must be owner/repository'
[[ "$RELEASE_PUBLISH_MODE" == latest || "$RELEASE_PUBLISH_MODE" == prerelease ]] || fail_usage 'Invalid publish mode'
tag_kind=stable
if [[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z.-]+$ ]]; then
  tag_kind=beta
elif [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  fail_usage 'Semantic release tag required'
fi
[[ "$MAX_ATTEMPTS" =~ ^[0-9]+$ ]] && ((MAX_ATTEMPTS >= 1 && MAX_ATTEMPTS <= 20)) || fail_usage 'Invalid retry count'
[[ "$RETRY_SECONDS" =~ ^[0-9]+$ ]] && ((RETRY_SECONDS <= 60)) || fail_usage 'Invalid retry delay'
[[ "$REDRAFT_ON_FAILURE" == true || "$REDRAFT_ON_FAILURE" == false ]] || fail_usage 'Invalid redraft flag'
if [[ -z "$RELEASE_ID" ]]; then RELEASE_ID="$(gh api "repos/${REPOSITORY}/releases/tags/${TAG}" --jq .id)"; fi
[[ "$RELEASE_ID" =~ ^[0-9]+$ ]] || fail_usage 'Numeric release ID required'

if [[ "$tag_kind" == stable && "$RELEASE_PUBLISH_MODE" == prerelease ]]; then
  fail_usage 'Stable tag cannot use prerelease publish mode'
fi

redraft_incomplete_release() {
  local actual_tag
  actual_tag="$(gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}" --jq .tag_name)"
  [[ "$actual_tag" == "$TAG" ]] || {
    echo "[release-updater-guard] Refusing to redraft a different release ID" >&2
    return 1
  }
  gh api --method PATCH "repos/${REPOSITORY}/releases/${RELEASE_ID}" -F draft=true -f make_latest=false >/dev/null
}

fail_prerelease() {
  echo "[release-updater-guard] $*" >&2
  if [[ "$REDRAFT_ON_FAILURE" == true ]]; then
    redraft_incomplete_release || true
  fi
  exit 1
}

if [[ "$tag_kind" == beta && "$RELEASE_PUBLISH_MODE" == prerelease ]]; then
  version="${TAG#v}"
  state="$(gh api "repos/${REPOSITORY}/releases/${RELEASE_ID}" --jq '[.draft, .prerelease, .tag_name] | @tsv')"
  IFS=$'\t' read -r is_draft is_prerelease actual_tag <<<"$state"
  if [[ "$is_draft" != false || "$is_prerelease" != true || "$actual_tag" != "$TAG" ]]; then
    fail_prerelease 'Prerelease publication state is invalid'
  fi
  feed_dir="$(mktemp -d)"
  for feed in latest.yml latest-linux.yml latest-mac.yml; do
    if ! gh release download "$TAG" --repo "$REPOSITORY" --pattern "$feed" --dir "$feed_dir" --clobber; then
      rm -rf "$feed_dir"
      fail_prerelease "Prerelease feed ${feed} could not be downloaded"
    fi
    if ! grep -Fqx "version: ${version}" "$feed_dir/$feed"; then
      rm -rf "$feed_dir"
      fail_prerelease "Prerelease feed ${feed} has a mismatched version"
    fi
  done
  rm -rf "$feed_dir"
  echo "[release-updater-guard] ${TAG} is a public prerelease with matching updater feeds"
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
  echo "[release-updater-guard] Returning incomplete release ${TAG} to draft" >&2
  redraft_incomplete_release || fail_usage 'Refusing to redraft a different release ID'
fi
echo "[release-updater-guard] ${TAG} is not safe for in-app updates" >&2
exit 1
