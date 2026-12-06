# Host + GetTok integration qualification

Status: implementation candidate; **not merge-qualified**. Updated 2026-12-06.

## Source stack

| Input                          | Exact revision                             |
| ------------------------------ | ------------------------------------------ |
| Host #982                      | `630209bd1cbd8357f4e8c2dcf48aa2e1aa6b8334` |
| Desktop GetTok #1362           | `4465d8edf9bb539cc245f6eb3816c069baf93999` |
| Composed dependencies in #1372 | `19488091bec97295ecbe3f621225b175ce198d97` |
| GetTok server fixture #13      | `50793f6350ccd7afcd177696db90f854aa218701` |

The source changes are confined to the integration branch. The two Desktop
parents remain open and owned by their original authors. The integration must
not be merged into their actively edited branch. Final delivery to main remains
subject to the plan's dependency and exact-head qualification gates.

## Reused owners and concrete integration

| Concern                                      | Existing owner                                          | Integration responsibility                                                                           |
| -------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Recipient, binding, subscription, secure key | Gateway/GetTok feature                                  | Resolve the original Host team/member and retain its context through async work                      |
| Saved roster and logical/execution identity  | Captured Host registry and saved configuration          | Read through the existing Host facade; unavailable ownership remains unknown                         |
| Native configuration artifacts               | OpenCode local provider writer                          | Write and retire the canonical and private Host copies with the same source/key and ownership checks |
| Provider policy and native execution         | Existing Host readiness, provider factory and lifecycle | Prepare the selected route before capture; preserve existing admission and source proofs             |
| Version policy                               | Existing V1 compatibility semantics                     | Share one pure parser/predicate and pass the actual measured version                                 |
| Run/source history                           | Existing gateway metadata and Token Usage ledger        | Associate exact Host bindings; preserve launch-time source and cumulative bucket replacement         |
| Usage scope                                  | Existing analytics alias callback                       | Map the verified Host selection to retained authored team identities without rewriting history       |

No independent launcher, vault, recipient service, billing implementation,
accounting ledger or background reconciliation loop is introduced. The Host
package has no Electron/GetTok feature dependency. The app shell uses feature
public entrypoints. Runtime generation/engine and artifact qualification pins
remain in force; accepting a compatible V1 patch is not a native E2E result.

## Local checks actually executed

These are component checks of the working candidate, not a claim of final-head
qualification. Counts refer to the named cohorts and must not be summed with
earlier overlapping runs.

| Check                                                                                                                            | Observed result                                              |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Original operation reads/boundary, captured artifact owner, paired artifacts, GetTok picker and existing Usage alias integration | 58 tests passed, 7 suites                                    |
| Gateway IPC/context, recipient coordinator, native IPC, saved Host ownership and draft recovery                                  | 58 tests passed, 5 suites                                    |
| Existing renderer suites after the two mechanical helper/view moves                                                              | 117 tests passed, 5 suites                                   |
| Existing native harness plus Host selection/current refusal regressions                                                          | 40 Node tests passed                                         |
| Host producer build with the pinned local TypeScript 7 compiler                                                                  | Passed after restoring the exact provider dependency closure |
| Complete root TypeScript 7 check                                                                                                 | Process exited 137 without diagnostics; no PASS claimed      |
| Source-size guard                                                                                                                | Two inherited Host-parent violations remain, listed below    |
| Real Host + GetTok joined native journey                                                                                         | Not yet qualified; use the new CI wiring below               |

The local checks ran on Node 24.22.3. The CI journey uses the repositories'
pinned application Node and separately stages the Host interpreter through the
existing `legacy-host.lock.json` tooling.

## Review findings and remaining gates

The implementation reviews found concrete lifetime issues: lost Host context
during recipient creation, missing `runtime.restore` coverage, definite
not-dispatched cleanup, fresh open/retry of an already owned generation,
ordinary-run metadata isolation, and a nullable binding on proven no-allocation
results. Their focused regressions are part of the integration candidate.
Final review must confirm their corrected source and test results before merge.

The native MCP restart/retry path is an **open critical review item** at this
checkpoint: it can bypass the Desktop operation wrapper. Its new generation
must remain associated with the original source before retirement is allowed.
Existing Host lifecycle receipts/owners are being examined for the minimal
integration; a successful UI-only restart does not close this item.

The two remaining file-size failures predate this implementation:

| File                                                        | Host #982 lines | Candidate lines | Frozen cap |
| ----------------------------------------------------------- | --------------: | --------------: | ---------: |
| `src/main/index.ts`                                         |            3689 |            3689 |       3651 |
| `src/renderer/components/team/dialogs/CreateTeamDialog.tsx` |            3171 |            3168 |       3098 |

The combined Edit dialog and model selector size violations were resolved by
moving existing snapshot helpers and loading views into their existing sibling
files. Their state, rendered markup and behavior were preserved. No size cap or
exception was raised.

## Native qualification route

The local environment refused an AF_UNIX bind with EPERM, preventing a genuine
D-Bus/keyring session. The executor then disconnected; source files survived,
but temporary toolchains and Git objects had to be restored. Native services and
agent sessions were not substituted with fake secure storage.

`.github/workflows/host-gettok-native.yml` reuses GetTok's pinned normal server
scenario, PostgreSQL 18 helper, Redis, payment SDK fixture, browser journey,
native client and final SQL financial witness against this Desktop SHA. It
runs Electron under Xvfb/D-Bus with GNOME Keyring and stages the real Host Node.
The workflow's permissions are `contents: read`; all payment/account state is
synthetic fixture state.

The sole server patch is test-only observation in the existing scenario. It
retains a bounded, credential-free witness of an actual allowlisted server 429
for a unique public turn ID. The original HTTP handler, response, billing and
native execution are unchanged. The Desktop assertion requires both that
server receipt and the exact failed Host input/generation, with zero new
upstream calls. Generic provider failure is insufficient.

Required final evidence: actual distinct managed lead/teammate credentials,
mixed-route independence, saved/start/restart and native lifecycle ownership,
safe retirement/recovery, source-partitioned Usage with cumulative replacement,
and the existing server's exhausted/invalid-subscription refusal without wallet
fallback. The source pins, actual runtime version/hash and redacted receipts
must identify the exact checked candidate.
