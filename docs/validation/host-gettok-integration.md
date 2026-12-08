# Host + GetTok integration qualification

Status: implementation candidate; **not merge-qualified**. Updated 2026-12-06.

## Source stack

| Input                          | Exact revision                             |
| ------------------------------ | ------------------------------------------ |
| Host #982                      | `630209bd1cbd8357f4e8c2dcf48aa2e1aa6b8334` |
| Desktop GetTok #1362           | `4465d8edf9bb539cc245f6eb3816c069baf93999` |
| Composed dependencies in #1372 | `19488091bec97295ecbe3f621225b175ce198d97` |
| First product checkpoint       | `b42030f7a98813e378af1cc4a2458c2fc4a04554` |
| Reviewed product source        | `0acb28c4d2c33f4785013745876ab65a72c8ffe9` |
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

| Check                                                                                                                            | Observed result                                                  |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Original operation reads/boundary, captured artifact owner, paired artifacts, GetTok picker and existing Usage alias integration | 58 tests passed, 7 suites                                        |
| Gateway IPC/context, recipient coordinator, native IPC, saved Host ownership and draft recovery                                  | 58 tests passed, 5 suites                                        |
| Gateway Host lifecycle, shared launch runtime and existing/Host metadata                                                         | 55 tests passed, 4 suites                                        |
| Existing renderer suites after the two mechanical helper/view moves                                                              | 117 tests passed, 5 suites                                       |
| Existing native harness, Host selection/current refusal and managed native restart witness regressions                           | 43 Node tests passed                                             |
| Existing desktop E2E TypeScript 7 project                                                                                        | Passed with the pinned compiler                                  |
| Native managed create/restart/retry admission and existing creation owner                                                        | 17 tests passed, including warm and cold paths                   |
| Scoped native admission TypeScript 7 project                                                                                     | Passed with the pinned compiler                                  |
| Host producer build with the pinned local TypeScript 7 compiler                                                                  | Passed after restoring the exact provider dependency closure     |
| Scoped integration TypeScript 7 check: 34 changed inputs and transitive imports, canonical compiler options                      | Passed after fixing nullable/mock and predicate narrowing errors |
| Recheck after those typing fixes: Host runtime/ownership and original-operation boundary                                         | 46 tests passed, 4 suites; focused fast lint passed              |
| Complete root TypeScript 7 check                                                                                                 | Process exited 137 without diagnostics; no PASS claimed          |
| Source-size guard                                                                                                                | Two inherited Host-parent violations remain, listed below        |
| Real Host + GetTok joined native journey                                                                                         | Not yet qualified; use the new CI wiring below                   |

The scoped compiler check is not the full-project typecheck; a separate full
agent-backend cohort retry was also terminated with exit 137. No compiler option
or required gate was relaxed. The captured-router callback and readonly test
payload typing errors found by the first backend pass were corrected.

Broader Host checks are not reported as green. The existing native-action cohort
had 11/12 passing cases; together with five creation-owner cases it was 16/17.
The `forbidden` failure after revoking the fixture's profile-admin grant reproduced
with the exact before-guard test, fixture and action source from tree
`305044b9b221935f2f924362fe68cbe7686d0dc5`, using unchanged built dependencies.
That proves it predates the new admission guard, not that all of #982 is qualified.
Earlier session notes also recorded two historical-restart failures. Their exact
test names, stacks and tested revision could not be recovered from retained
logs or the reviewers' context. Neither the suggested runtime-source cause nor
pre-integration baseline nor integration-regression attribution is verified.
They remain outstanding qualification; later focused PASS results do not
supersede unrecovered evidence. No fixture assertion, runtime proof or deadline
was weakened to pass a check.

The local checks ran on Node 24.22.3. The CI journey uses the repositories'
pinned application Node and separately stages the Host interpreter through the
existing `legacy-host.lock.json` tooling.

## Review findings and remaining gates

The implementation reviews found and corrected concrete lifetime issues: lost Host context
during recipient creation, missing `runtime.restore` coverage, definite
not-dispatched cleanup, fresh open/retry of an already owned generation,
ordinary-run metadata isolation, and a nullable binding on proven no-allocation
results. Their focused regressions are part of the integration candidate.
Independent source review found no remaining P1/P2 in these inspected boundaries.

The native MCP create/restart/retry path was an **open critical review item** at
the first product checkpoint: it could bypass Main managed-recipient admission.
Creation can inherit the lead's managed route; restart can allocate a generation
while Main retires the original source. Reading action lineage after allocation
does not close that admission/retirement race.

The selected scope is Desktop → Main → Host managed create/add/restart/relaunch.
A narrow synchronous native-owner guard now refuses new managed allocations before readiness inference,
prepared-member publication, roster/runtime mutation or generation allocation.
Reading and qualifying a retained profile to determine its exact route remains
the existing Host owner's responsibility; it is not new paid dispatch authority.
It preserves ordinary routes in mixed teams, read/lookup/skip, and the running
member when refusing restart. The cold path uses the existing `onPrepared` callback
before installation/publication; create uses its existing Team fence before the
single roster publication. Both use the original profile compiler and exact binding.
No new Host → Main provisioning RPC, credential
owner or unused lineage importer is added. Automatic native GetTok orchestration
is explicitly unsupported in this iteration. The 17-test admission cohort and
independent review close the code finding in this bounded capability scope.
The real native witness remains unexecuted until CI runs; UI-only restart cannot
substitute for it or for final-head qualification.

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

The existing `.github/workflows/ci.yml` selects the complete Stage 1 Host matrix
for a same-repository PR against the Host branch only when the PR is not draft.
The integration is moved to Ready for review after the scoped reviews to enable
that qualification. Readiness for review does not satisfy any pending merge gate.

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

The first published product checkpoint created
[native run 47670998177](https://github.com/777genius/agent-teams-ai/actions/runs/47670998177).
It was queued when recorded here; workflow creation is not a passing execution.

The sole server patch is test-only observation in the existing scenario. It
retains a bounded, credential-free witness of the actual terminal HTTP 402
`USAGE_LIMIT_EXCEEDED` refusal for a unique public turn ID. The original HTTP
handler, response, billing and native execution are unchanged. The Desktop
assertion requires both that server receipt and the exact failed Host
input/generation, with zero new upstream calls. Generic provider failure is
insufficient.

Required final evidence: actual distinct managed lead/teammate credentials,
mixed-route independence, saved/start/restart and native lifecycle ownership,
safe retirement/recovery, source-partitioned Usage with cumulative replacement,
and the existing server's exhausted/invalid-subscription refusal without wallet
fallback. The source pins, actual runtime version/hash and redacted receipts
must identify the exact checked candidate.

## Later exact-source qualification checkpoint (2026-12-06)

On integration source `df69dfefbf91b786726c4ae443c29af77f565c48` (prior to this journal commit), a new
independent P2 was addressed: GetTok-managed participants can inspect Claude
and Codex tabs without unfunding their account. An explicit **Use Claude** or
**Use Codex** action now delegates to the existing `getTok.navigate` verified
detach path, which requires a fresh accepted Main binding read before changing
provider. Existing OpenCode activation is unchanged. A tiny read-only provider
label module keeps the original selector LOC cap; no new credential/payment
owner or duplicate backend state was added.

Focused regression tests were authored for tab inspection, explicit confirmed
detach, disabled CTA, and real mounted selector dispatch. They are **not
qualified as PASS** merely because their files are committed. The full
Host/GetTok native workflow and canonical CI require an actual completed run
on the final merge tree, including the OS-keychain, real Host/OpenCode and
original financial SQL evidence. The earlier GetTok #13
[native run](https://github.com/get-tok/get-tok/actions/runs/47663841990)
failed at saved-team-first-launch with OpenCode session-status timeouts;
its preparation and synthetic billing preflight successes are not the joined
journey. Do not assume a different Host integration fixes that failure without
new runtime evidence.

The base #982 and sibling #1362 remain independent owners and were still
open at this checkpoint. Nothing here authorizes bypassing their required
checks, claiming an E2E PASS, or merging #1372 while validation is incomplete.

### Roster continuation (2026-12-06)

The roster write ledger holds a per-handle fence during Main → Host preparation.
Commit `60fa6d73d5838b4728c9e881da276186d79c0435` introduces a read-only, Main-owned observation of the same authorized Host roster, preserving the repeated roster/lifecycle reads and keeping normal product reads on the command ledger. It prevents the gateway preparation from recursively awaiting its own roster fence. The focused regression exercises an already-held fence. It has been authored and reviewed at source level; execution is still required.

The parent `630209bd1cbd8357f4e8c2dcf48aa2e1aa6b8334` explicitly refuses live roster changes under an active OpenCode lead in `executeLiveRosterMembership.ts` (`selectedLiveLead`). In the joined GetTok-lead journey, the previous live add/remove sequence would therefore exercise an unsupported parent operation. The fixture now exercises cancel and add through the saved-team UI, requires real inference from the added recipient, then proves release of that exact generation and removal through the existing editor after Stop. It preserves the original paid sources and financial oracle. This is **not** a live Add/Remove qualification, nor proof for the direct member-detail Remove route. The supported live mixed-team E5 criterion and its logical/execution owner correlation remain open; the original acceptance matrix is unchanged. Do not relax the parent's admission guard or claim complete E5 on this basis.

## 2026-12-07 — native witness source recheck

The integration-only witness correction is published at `5abc019d959bb43f9daa16a594e061e8b83839c7` (six changed harness/test files relative to `acf371bafbf3aa2726ee5f6fa268ebb4aad87b5b`). The mock now matches the entire validated issued restart intent, including launch/member/revision/generation, before recording its exact refusal. The hold also checks all upstream arrivals, including rejected requests. The retained Usage bucket and matching OpenCode run must independently match the originally selected participant, logical team and gateway source. The daily aggregate is not represented as an individual runtime generation receipt.

Negative regressions were added for changed restart intent and mismatched paid participant/team. They are authored and source-reviewed, **not executed** in this connector-only session; the checkout remains unavailable. The prior ReviewRouter attempt reported incomplete coverage (0/256). No independent approval, actual native/financial E2E, or full exact-head CI is claimed. The Windows V1 custody compatibility and unresolved roster/recipient lifecycle findings still require verification. All four dependency PRs were open at the 2026-12-07 check; keep the current review base and preserve all acceptance gates.

## 2026-12-07 — active-turn and conflicting-run witness qualification

Source `e150f7a39ede172dc0caa28e4da476a77e77fb96` incorporates two additional test-only corrections. The denial observer now selects the last user message and examines only its text (plain text or text parts), rather than searching the whole serialized conversation. The paid Usage proof requires an actual OpenCode run and rejects *any* run for the same source with conflicting team, participant or funding ownership. Repository regressions cover historical-only denial tags, unrelated metadata, text parts, and conflicting run ownership; these remain unexecuted in the canonical suite.

All six denial patch hunks were matched against the exact original server file at `8c872e9d719d0db1d1eeb7661f52630317045266`, including old context, new counts and cumulative offsets. This structural verification is not the workflow's actual git apply check. Separate local harnesses of manually copied correlation logic (Go 1.23.2, 10/10) and ownership assertion logic (Node 22.16.0, 5/5) passed. Neither is the actual joined HTTP/financial journey or the repository's compiled tests. The pre-body refusal capture under real net/http, source partition exclusion before detachment, and externally staged runtime binary diagnostic remain open review items, as do other outstanding lifecycle findings.

Fresh parent #982 `7e610ea9d8465900c4bc643009f237762ba7689a`: CodeQL, Real Runtime Provider Count and PR Monitor workflows succeeded, but several other workflows failed; #1362, server #13 and platform #78 are still open. Keep their ownership and do not retarget or merge this PR before the dependency and full exact-head proof gates.

## 2026-12-08 — exact-head failed journey and preparation fencing

[Native run 48043704063](https://github.com/777genius/agent-teams-ai/actions/runs/48043704063)
qualified Desktop source `02ef1c572eada4bd86d0ae6d0f44545713d14430` against
GetTok server merge `c1bead001e314169544e94de979b36b9536d0e2f`. The deterministic
native fixture checks progressed to the real Desktop journey. The retained
[artifact 16161867251](https://github.com/777genius/agent-teams-ai/actions/runs/48043704063/artifacts/16161867251)
shows the real browser authorization/shared status and GNOME libsecret custody;
only `actual-browser-pkce-and-shared-status` completed. No actual inference
arrived. The independent synthetic-direct runtime diagnostic observed
OpenCode 1.19.5 alive, with health/config/session endpoints timing out and
`native_request_timeout`. That diagnostic does not prove the cause of the
joined journey failure. Fixed-label substeps now identify the exact saved-team
UI operation on subsequent failures without exposing raw errors or credentials.
No deadline, admission assertion, or financial oracle has been weakened.

The source-only changes in `3fcc4d6a` and `19749f82` preserve typed purge results,
use a valid UUID in the timeout fixture and reuse the existing strict file-lock
owner for one original managed preparation across Desktop processes. Recovery
cannot acquire an active preparation's lock; dispatch cannot revive an ended
undispatched receipt without re-preparation. Focused regressions exercise a
second store and a second runtime; new-head qualification is outstanding.
The previous Linux package tooling log also reports bridge type errors in the
pending Host predicate and roster-lookup mock; those are corrected in this
checkpoint. Remaining provisioning errors must be reconciled with the parent
owner rather than weakening or removing checks in this integration branch.
