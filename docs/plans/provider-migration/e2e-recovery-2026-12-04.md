# PR #982 recovery and qualification

Status: in progress. This is a continuation of the existing Stage 1 work.

## Qualification continuation — 9 December 2026

The recovered branch was `e840727ea811419e0f64fe86b10f11089b45c764`.
Stop correction `4449cfd74d3f0fbae1d851f1f2297899b081e8ce` is published to the
same PR branch. The Git Data publication was verified against the locally tested
tree `7db2a4e95afb244041012c7601a072c42664e7e7`; it changes commit metadata,
not the tested files. No force update or main merge was performed.

### Confirmed defects and preserved contracts

- Aggregate Stop previously retired the primary owner before its final launch
  publication clear. The narrow retired-run continuation requires the captured
  owner to remain current after joined Stop and rollback. The physical store
  still compares `expectedRunId`, including inside queued work. A rollback-created
  synthetic owner is retired only after its own confirmed cleanup and only if
  the captured object remains current; an intervening replacement is preserved.
- Retained source digest checks must use the same owner callback that prepared
  their nominal proof. Five original-reader callsites and their shared helper
  retain that callback. Multiple valid prepared versions remain valid through
  their respective original carriers; a legacy lookup with no owner proof does
  not select an arbitrary version. Markerless compatibility is unchanged.
- Conversation metadata and message pages describe the same retained signed
  marker. Their revision now follows that marker rather than Runtime file stat
  changes caused by Stop or other lifecycle writes. Metadata does not read the
  derived conversation body. A missing required original record, an invalid
  marker or revoked original authority still refuses the read. A legitimately
  empty conversation without retained activity remains readable.
- TEST fixtures retain one actual fingerprint Header owner for fresh and cold
  capture. Initial descriptors remain without a Launch until explicit
  `{initial: true}` capture. Retained-read negative scenarios prepare that real
  initial Launch before testing custody loss; ordinary metadata reads do not
  synthesize one. Runtime-release observations follow the actual owner boundary.
- Semantic cold-probe and Codex-accounting tests use controlled clocks for their
  original leases. The probe lease remains 10 seconds; Codex fresh Restart keeps
  its original 1-second native budget and 10-second test watchdog. Separate
  exact-cutoff assertions require refusal without additional native allocation.
  These tests do not claim wall-clock performance qualification.
- The authority observer retains exact namespace/state/control checks and the
  bounded number of full censuses. It no longer requires equal census counts
  across separate calls when an unrelated ancestor-directory change legitimately
  requires another full scan. Sticky-denial and mutation cases remain intact.

### Executed evidence and remaining qualification

The first four-suite Host baseline on the recovered source reported 142 PASS,
16 FAIL and 2 timeout cancellations out of 160 cases, with zero skips. These
failures are being repaired by cause and requalified; that baseline is not PASS.

| Cohort | Observed result and scope |
| --- | --- |
| Stop before correction | Two original aggregate Stop failures reproduced. |
| Stop after correction | 355/355 safe service E2E; 126/126 aggregate, boundary and physical-store cases. Independent review found and then verified the synthetic-owner edge. |
| OAuth and retained-account security cohort | 260/260 PASS in nine files, including original durable cleanup. |
| Conversation and authority cohort | 22/22 PASS across Host conversation, activity and cursor/authority cases. Metadata reads no derived body; revision survives Stop and cold read. |
| Desktop harness prerequisites | 804 PASS, one skipped, zero failed. This is not an actual Desktop journey. |
| Whole Desktop typecheck | Earlier native compiler attempts exited 137 without diagnostics. No PASS is inferred. A single-checker execution will preserve the complete project and strict options. |

The final retained-source/saved-probe/initial-capture cohort, full test types and
paired deadline cases are still being qualified. The strict Host source build
passes. Existing source caps and provisioning boundaries remain unchanged.

Actual Electron 44.10.1 can open a window on the isolated authenticated Linux TEST
display. The runtime package, Node, Corepack and pnpm inputs are pinned. This
environment check is not evidence that the original Team, management, lifecycle
or native provider journeys have passed. They require clean published inputs and
their existing proof receipts. Native support download was diagnosed separately;
successful download alone is not native qualification.

The published Stop head has 36 queued workflows and one pending workflow at the
last observation. They are not counted as successful checks. CodeQL #628 remains
open: the available diagnostic artifact is partial, and child #1340 has diverged
code and unresolved review work. Do not infer complete security qualification or
merge that child wholesale from its existence. Continue the original remaining
gates without loosening source pins, deadlines, cleanup or negative assertions.

## Recovered input

- PR head: `8e9703408243f1c25542636f5a22416431e64ecb`.
- Recovered worktree: `pr982-fresh-profile-identity`, on the same head.
- The recovered delta includes the existing Family C reconciliation and eight
  staged integration files from main. Neither group is discarded.
- The last original full Host build was build15. Changes after it require fresh
  qualification; previous test results do not qualify this source.
- The previous 50 review passes used baseline `59c8aeb0`. They are useful review
  coverage, not acceptance of the recovered implementation.

## Scope and completion plan

Preserve existing Desktop behavior for Claude Code, Codex, OpenCode V1 and V2,
including launch, messaging, tasks, review, settings, recovery and scoped Stop.
Use the current owners and contracts. Stage 2, release and default activation
remain outside the task, as recorded in the controlling migration README.

| Work                                                          | Estimated additional delta                               | Complexity / reliability / confidence (1–10) |
| ------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| Repair initial launch, Skip and sequential member preparation | 50–200 production lines, focused regression additions    | 7 / 8 / 8                                    |
| Repair confirmed Desktop and PR Monitor regressions           | 20–150 production/harness lines                          | 5 / 8 / 7                                    |
| Review current source and preserve negative cases             | No speculative production changes                        | 7 / 8 / 7                                    |
| Qualify the combined source locally and in existing CI        | Existing builds, types, guards and original E2E journeys | 8 / 8 / 7                                    |
| Publish reviewed fixes to the existing PR branch              | One PR, normal non-force update                          | 3 / 9 / 9                                    |

Estimates cover this continuation, not the much larger recovered delta. A concrete
remaining defect can change them; a review count alone cannot establish safety.

## Evidence rules

Each meaningful failure is diagnosed on its actual source and artifact. Preserve
the original assertions, operation deadlines, source identities and cleanup debt.
Use only TEST projects and fixture credentials. An emission-only build allows
runtime diagnosis but does not satisfy type checking or the production build gate.

Parallel review covers runtime lifecycle, source/management settlement, frontend
parity and delivery evidence. Record concrete findings and verification; do not
count repeated status polls or stale successful runs as new review passes.

Final acceptance requires current successful checks for the published source.
Queued, cancelled, skipped and incomplete checks remain distinct from PASS.

## Initial launch and selected preparation correction

The current full Host run exposed two separate failures. A stable launch guard
hashed `observedAtMs`, so the next observation could reject an unchanged launch.
Exclude only that observation clock; retain every launch, roster, admission and
member/attempt field in the comparison.

Family C intentionally leaves a cold unselected initial descriptor without a
Launch. The original aggregate-start controls still need a real scope before
their first native open. Use a strict `{initial: true}` variant of the existing
`team.launch.capture` operation, alongside the unchanged `rosterCommandId` path.
The existing selected inventory owner prepares the original Team members and
publishes the same initial launch scope. Capture and recheck the actual owner,
grant epoch and roster around the await; retain original Runtime custody checks.
There is no additional RPC, owner, store, native allocation or deadline renewal.
The original capture command ID is included in the first durable definition and
its fingerprint, using that same Launch record. Repeat preparation with the exact
original command and payload reads the actual existing initial launch and never
selects a saved replacement capture. Both directions of changed-variant command
reuse conflict. Ordinary read remains metadata-only and ordinary Start retains
its exact launch ID/revision contract.

The corresponding existing initial-launch tests explicitly prepare that source;
all original Start, negative-source, replay and allocation assertions remain.
Current-control tests prepare first, then revoke the real TEST owner's grant.
Protected profile assertions observe the actual preparation result and compare
both its digest and companion before the provider factory.

Aggregate Start must also retain failed unconfigured and skipped roster members
without invoking a provider/profile callback for a missing selection. The existing
member-opening owner checks current control authority and its original Start
guards before returning that no-allocation result. Real selected openings keep
their existing preparation, authority, admission and deadline checks. Tests wait
for the original owner's actual preparation completion before checking allocation
and custody; accepted pending Start remains asynchronous, with no new timeout or
clock reset. Fresh builds, scoped tests and independent review remain required
before this correction is qualified.

## Continuation checkpoint: qualification remains incomplete

The recovered source and main `ece8522d7768e25fcc68de63dbb96ccba68c28f6`
are being published together on the existing PR. Keep the PR open and unmerged.
This checkpoint preserves the recovered implementation; it is not an acceptance
record or a claim that the remaining native/Desktop gates passed.

- The complete strict Host build passed through local build27, with Host source
  SHA-256 `5470c6c17f81080cd4bc519b388b194e571dab5f47f792586de7c1a72a8dfffa`
  and output `11000cf4461caa1eb42a7af9ef6de76b08e4f26f30cd0736f1c7411a19e307ba`.
  Later source includes the atomic capture marker, no-allocation Start correction,
  private comparison corrections and bounded MCP artifact revalidation.
- Several subsequent strict build and full Host test-type attempts were initially
  terminated by SIGKILL/exit137 without TypeScript diagnostics. Compiler memory
  settings and invocation overhead were reduced without changing the checked-in
  project or its strictness; those interrupted attempts remain failures to complete.
- The earlier full Host composition run recorded 51 passing and 42 failing cases
  out of 93. Subsequent focused fixes and tests do not rewrite that result or
  establish a new full-suite pass.
- Focused tests on official build26 passed input overflow (ordinary/cross-Team),
  current read-grant revocation, pending-open disposal and failed-start stderr.
  Its two live Add cases and missing-profile cold recovery were still failing.
- The supported Node24 recovery cohort on official build27 passed seven of eight:
  all three historical markerless readiness cases, selected-source settlement,
  original interaction preview, Runtime projection and moved source extraction.
  Selected-template capture still refused and needs its actual cause resolved.
- Profile identity negative cases passed on official build27. The later nominal
  proof replacement tests and additional fresh-profile hash corrections require
  current-source execution.
- A complete 722-module Node24 TypeScript transform is available solely for local
  runtime diagnosis after compiler termination. It does not qualify TypeScript,
  declaration output or the production build. The first marker cohort on that output
  and selected-template diagnostic were themselves killed before case-level
  results; neither is a passing test cohort or an assertion failure verdict.
- Actual Electron PR Monitor checks passed 16 keyboard/hover layout interactions
  on installed patched dependencies, plus visible-pointer and full-occlusion
  cases. The frozen offline Node CI dependency installation also completed.
  These scoped results do not qualify the complete Desktop/native lifecycle.

Live Add and selected-file Restore still require successful execution within
their original deadlines. The changes remove repeated reconstruction and raw
material serialization while retaining original physical artifact, Header,
source, scope and grant checks; no deadline was extended or renewed. Current
published-source CI, native platform checks and CodeQL remain required. The
existing security finding has not been suppressed or dismissed.

### After execution-environment recovery

The ordinary complete strict Host build29 passed, including its task-change-ledger
prebuild, on pinned Node24.21.0 and TypeScript7.0.2. Host source SHA-256 is
`0441716c2da84649cf016b32e84b663a83d6422887e866c29b07b3335eda231d`;
official output is
`81d52acf6ba38c39583dfc9b384f5010e88cd4027cfb94dc576e204be037dfaa`.
The complete original Host test-type project also passed as testtypes29b after
correcting fixture roles/optional-field projection and assertion annotations.
No production type, checked-in compiler setting, test scope or deadline was relaxed.

The current initial-capture/selected-template cohort passed four of seven cases:
atomic first publication and cold replay, actual grant-epoch loss, allocated or
unmarked capture refusal, and genuine selected-template preparation/Open/Stop.
Aggregate Start and its original replay now pass their earlier failure points.
Two cases still refuse Retry for a member without a Runtime binding, and the
saved-capture case still refuses historical activity stats after cold restart.
Those three failures are open, with their original assertions retained.

The current profile-identity cohort passed all twelve cases, including both real
alternate-Header proof replacement/restoration negatives. The fresh profile SHA
regression and the two original V1/V2 selected-file Restore cases also passed.
The restore tests retained their original 30000ms timeout declarations; the runner
reported 32.228s and 31.629s without cancellation. This is functional test evidence,
not a stronger wall-clock latency guarantee. These focused results on the ordinary
strict output do not establish a new complete Host or Desktop acceptance run.

Exact-snapshot source-size, Team Provisioning architecture and runtime-artifact
guards passed. The 800-line cap and 139 frozen exceptions are unchanged. Formatting
also passed for all forty changed root src files using the pinned formatter after
the environment recovered. Current native platform and published-source CI results
are still required before this continuation can be called complete.
