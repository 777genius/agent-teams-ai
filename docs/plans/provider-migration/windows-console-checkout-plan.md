# Windows native console checkout correction

Status: approved correction plan, published before implementation. Root read the original workflow and failing log; provider_team_parity independently reviewed the exact plan, both original job definitions and the checkout action's temporary-global-config behavior; root repeated the two-job and unchanged-gate review. Scope: one workflow and this plan; no application or native harness change.

## Observed failure

Goal PR #1315 at `7dfc005b1e5db473bda5531be9cbf90eaaebdbc3` ran workflow `Windows teammate native console smoke`, run `46179294548`, job `141084989130`. Its first checkout of merge source `941094ef55125a2c74ef3918ffc76f61d64be5a5` failed creating eight already tracked long documentation paths. Git reported `Filename too long` and exit 1 before setup-node or any native control ran. The absent receipt upload is a consequence, not a failed native assertion. The full primary job log is retained locally.

The exact workflow is byte-identical at that Goal head and current Stage 1 `4e47afb43d0fb195b881cb24491e6c092e77936a`. Both Windows jobs begin directly with checkout and use fresh runner environments. Fixing only the first job would leave the dependent Electron job exposed to the same checkout failure. Existing `windows-backfill-diagnostic.yml` already enables Git long paths before its checkout.

## Minimal implementation

In `.github/workflows/windows-teammate-console-native.yml`, insert the same two-line setup step immediately before the existing checkout in each of the two Windows jobs:

```yaml
- name: Enable Windows long paths
  run: git config --global core.longpaths true
```

This is normal per-job Git configuration on the disposable hosted Windows runner. It does not change repository permissions, credentials, protection, the selected source or the checkout action/ref. Do not add registry edits, sparse checkout, omitted files, path renames or a fallback clone. The complete original source still must be checked out.

Preserve every existing native/Electron command, runner, timeout, conditional, needs edge, concurrency policy, trigger/path filter, runtime/provider pin, secret reference, receipt assertion and upload setting exactly. In particular, `if-no-files-found: error` remains; a missing proof cannot become success. No manual dispatch/rerun/cancel is part of this correction.

## Review, publication and qualification

Root source review must be followed by an independent exact-plan review. Publish the plan on an isolated branch from current Stage 1 before adding the two setup steps, then independently review the exact two-insertion diff. Deliver through a narrow PR into Stage 1 so the unrelated Goal/Host changes are not required to adopt this checkout correction. Do not modify another agent's worktree or force any ref.

Validate the YAML with the existing parser and compare the parsed complete baseline/candidate after removing only the two new setup steps. Check both steps are immediately before the first checkout, and no other data changes. Run normal whitespace and commit hooks. This finite configuration validation does not reproduce a Windows checkout or qualify native behavior. The automatically triggered original workflow on the correction must reach and pass its original native/Electron checks before integration; observe its actual required checks normally. Stage 1 remains unmerged into main.

## Implementation and local validation

The plan was published at `cb27385e3a35da0502ac555d0489e0281f81a3a7` before the workflow edit. Independent final review approved the exact two-step implementation: four added lines, zero removed lines, original workflow blob `52e9ebbf90` to `2781f6c61c`. On Node `26.12.1`, the existing ESLint dependency's js-yaml parser loaded both full workflows; removing only the two new first steps from the candidate produced deep equality with the complete original. Both new steps were independently asserted immediately before the original checkout. Whitespace validation and normal local hooks passed. No native process or Windows checkout was executed locally; the original automatically triggered jobs remain the physical qualification.
