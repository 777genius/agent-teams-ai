# PR #982 recovery and qualification

Status: in progress. This is a continuation of the existing Stage 1 work.

## Qualification continuation — 9 December 2026

### Current checkpoint: fresh strict output, remaining failures

Latest continuation after the `fabf4257` publication:

- Fresh strict ledger → Host build on clean `fabf4257`: PASS, 216 ledger and
  1454 Host JS/declaration outputs, no missing/extra outputs, full source hashes
  unchanged. Evidence: `fresh-host-strict-fabf4257-result.json` and full manifests.
- One plain original C10 run on that same complete closure: **0 PASS / 2 CANCELLED**,
  zero failures/skips. `revoke=false` took 32182.135 ms and `revoke=true` 31010.164 ms
  under the unchanged 30000 ms watchdog. No profiler, observer, timeout change or
  automatic retry. Evidence: `c10-plain-fabf4257-n7u6kngm/result.json` and raw log.
- One Create case62 run with the reviewed test-only durable-write observer:
  **FAIL**, 325.433 s wall, zero skips/cancellations. At the original helper timeout,
  both provider events and successful matching Runtime opening-write observations
  were empty. No timely/late claim conclusion follows from absent timestamps.
  Original deadlines, all assertions and source/dist hashes were unchanged. Child
  CPU accounting was 284.106 s user + 39.387 s system; this does not identify the
  source of the delay. Session collection resumed after a user interruption;
  the original process was not restarted. Evidence:
  `host-create62-claim-observer-fabf4257-{result,observations,interruption-note}.json`.
- The Create run reached current C probe, fresh roster/capture and returned original
  start/deadline assertions. Exact `[C,C]`, Start replay, old partial-Create refusal,
  final two opens, unchanged B bytes and final registry checks were not reached.
  Cleanup removed the TEST fixture; final attempt/rejection details were not saved.
  No production correction or weaker helper assertion is justified by this run.
- Scoped strict typechecking of the whole changed Create test and its imports
  passed under a temporary config extending the unchanged original test config,
  with no compiler-option overrides. Scoped fast lint had zero errors and one
  pre-existing warning. The temporary config was removed. This does not replace
  the still-unqualified complete Host test/root type gates.
- Incoming `d74b5baa` / `4e1fc561` / `10865648` were independently reviewed:
  zero blocking findings in physical Stop cleanup acknowledgement, protected MCP
  intent replay/lifetime, and disposable opaque V1 coordination bindings. These
  source changes require a new strict build and original focused/actual E2E gates;
  earlier `fabf4257` execution is not relabelled as qualification of the new head.

These results qualify only their recorded source and fixture snapshots. The
measured `6d090fe3` runs retain an explicit working-diff hash and match the fresh
strict `8207233` Host/ledger output. They do not qualify a later combined head.

After the incoming `d8081e0c` merge of `44b75f59` main, the two corrected root
fixtures were rerun: 48/48 PASS on Node 26.12.1 with real Host Node 24.21.0.
Scoped fast lint returned zero errors and one unchanged `no-unsafe-finally`
warning. Frozen dependency installation passed the original supply-chain checks;
offline installation had first refused missing registry policy metadata. Evidence:
`test-patch-gates-d808-result.json` and `dependencies-d808-frozen-online.log`.
The merge changes ledger atomic publication; its previous compiled output must
be rebuilt before qualifying runtime/atomic behavior on this combined source.

| Gate | Current observed result |
| --- | --- |
| Fresh strict Host build on `8207233` | PASS, including ledger prebuild. Full source/output manifests cover 108 ledger and 727 Host source modules, with matching JS and declaration outputs and no missing/extra closure files. |
| Complete root types on `8207233` | UNQUALIFIED: SIGKILL (shell exit 137; runner signal -9), with no TypeScript diagnostics. A successful Host build does not replace this gate. |
| Corrected fallback/profile-seed fixtures on `6d090fe3` plus recorded fixture diff | 48/48 PASS in two root Vitest files, root Node 26.12.1 with actual supported Host Node 24.21.0. The preceding 47 PASS / 1 FAIL is preserved; this is the corrected focused run, not a full Host or Desktop result. |
| Measured interrupted Create B → fresh Launch C | FAIL, 332.765 s test body, zero skips/cancellations. First member: `createProvider` +7132 ms, fixture factory open +7518 ms, readiness +7899 ms relative to its original deadline. Second member: -742 / -368 / -362 ms respectively. The strict original deadline assertion remains intact. |
| Original C10 | Still unqualified under its unchanged 30000 ms watchdog. On fresh strict `8207233` output, the complete CPU-profiled case was CANCELLED; the separate profiled producer reached its intended crash boundary with exit 86 in 29.664 s. Neither is a plain complete-case PASS. |
| Actual Desktop | INCOMPLETE after the `8eda56c6` resource correction. A fresh combined build and the original Desktop/native receipts remain required; focused harness checks do not close this gate. |

The measured Create fixture does not observe the durable Runtime claim timestamp;
its factory does not invoke `context.canAllocate`, and no native process allocation
was observed. Business assertions after the strict allocation helper were not
reached. The callback timestamps do not establish the claim/native-allocation
boundary or prove its cause. C10 profiles likewise contain multi-second sampling
gaps; they do not establish a removable pure-computation bottleneck. No deadline,
physical-authority check or KDF was weakened, and no performance fix is claimed.

Local evidence: `fresh-host-strict-8207233-result.json` and its full before/after
manifests; `full-root-types-8207233-result.json`;
`host-selection-fixture-gates-6d090fe3-result.json` and its Vitest log;
`host-create62-measured-6d090fe3-{result,timings}.json`
and its TAP log; `c10-cpu-82072331-G2VtXt` and
`c10-producer-cpu-82072331-83a4p51n`. Earlier cohorts below retain their own original
scope and are not summed or relabelled as current combined-source qualification.

### Earlier scoped continuation

The recovered branch was `e840727ea811419e0f64fe86b10f11089b45c764`.
Stop correction `4449cfd74d3f0fbae1d851f1f2297899b081e8ce` is published to the
same PR branch. The Git Data publication was verified against the locally tested
tree `7db2a4e95afb244041012c7601a072c42664e7e7`; it changes commit metadata,
not the tested files. No force update or main merge was performed.

The retained-source/conversation continuation is published as
`114fc3f94434f3efab3c12147ddd32cebaf0ebd7`, exact tree
`affcfca7009ebc13063bdb3fa8abdb5a634c2871`. Readiness/staging and the causal
Create waits are published as `6f03b83f66caaa2383e05741333ca1693dc0010f`, exact
tree `938f5dc4628b9fac845d8a164954d64a31899115`.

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
- Desktop already emits the supported `opendesign-go` preset. Host's closed
  readiness-policy enum now admits that same exact value. Unknown presets still
  fail; source, URL, key, owner and private-network checks are unchanged. The
  ordinary remote probe remains separate from local coordination and metadata.
- The staging test's escaped slash is corrected. Its successful native SDK
  fixture now declares the actual installed dependency rather than simultaneously
  listing that dependency as missing. The contradictory combination remains a
  separate negative case; production staging is unchanged.
- Create/Start tests wait for the actual two original allocations instead of
  one event-loop tick after admission. The existing helper verifies each actual
  readiness timestamp against its own unchanged 30-second deadline. Start's
  direct JSON summary is checked before projecting those member IDs/deadlines;
  exact executable, replay, registry and prior-publication assertions remain.
- The original Linux `team-ui` startup on clean `6f03b83f` failed in Vite with a
  V8 heap-limit error around 2037 MB, before Electron or the captured Host opened.
  The closed fixture intentionally does not inherit ambient `NODE_OPTIONS`.
  The reviewed resource correction admits only `team-ui` into the existing
  explicit 4096 MiB emulated TEST profile. Linux x64, both admission flags,
  exactly one selector and the exact Node option remain mandatory. Source maps,
  the ordinary dev path and the original 180-second startup deadline stay intact.
  Similar mode strings, extra Node flags and native modes remain refused. This
  resource correction does not by itself qualify the original Desktop journey.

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
| Retained source and legacy readers | Final scoped source cohort 11/11 PASS; five additional legacy/cold-original cases PASS, including the two later lookup/snapshot corrections. |
| Protected Create and initial saved reads | Protected Create 19/19 PASS. The five corrected initial-capture/saved-read cases pass 5/5 with the original retained-read refusal assertions. |
| Long causal Create waits on `6f03b83f` | Published-source/preflight/launch case PASS in 174.32 s. Interrupted B to explicit fresh C FAIL in 271.25 s: an observed allocation readiness timestamp exceeded its original 30-second deadline. Two cases, one PASS/one FAIL, zero skips or cancellations. |
| Runtime remainder | Five PASS: authority census, unselected templates, cold probe replay/expiry, Codex accounting and the paired exact 1000 ms Host cutoff. C10 was cancelled by its unchanged 30000 ms watchdog. |
| Readiness and staging correction | 42/42 PASS: one new actual-source preset case, 16 currentness cases, three staging cases and 22 Desktop preset/domain cases. The previous schema refusal was reproduced first. |
| Types after readiness/staging correction | Strict Host build, complete Host test types and both formerly failing Desktop-E2E/Host-script configurations PASS. The other seven auxiliary configurations and MCP source/test types also completed successfully in their recorded earlier pass. |
| Desktop harness prerequisites | 804 PASS, one skipped, zero failed. This is not an actual Desktop journey. |
| Explicit Team UI 4096 MiB profile | Five original admission/fixture/normalizer/ordinary-dev cases PASS, zero skips. Original strict Host-script types, scoped lint and source-size guard PASS. Independent diff review found no blocking issue. Actual Desktop retry is still required. |
| Whole Desktop typecheck | The full unchanged root project remains unqualified. One-checker/single-thread runs also received SIGKILL: 45.311 s with a 3 GiB Go soft budget; 341.964 s with 1 GiB and GC diagnostics. The latter retained about 2926 MB of live objects and reached 3.081 GiB RSS. Neither run produced TypeScript diagnostics. The external kill cause is not established. |

These are separate runs, not a summed count of unique tests or one clean full
Host run. The later broad three-file run reported 65 PASS / 7 FAIL / zero
cancellations out of 72 cases. Five initial-setup failures were then closed by
their focused 5/5 run. The two causal Create waits have types and independent
review; their dedicated execution now exposes the remaining fresh-C deadline
failure above. The earlier one-tick race is corrected, but this does not close
the actual readiness/deadline requirement. No deadline was extended. The isolated original-receipt
case subsequently passed all three Claude/OpenCode/OpenCode-worktree variants
within their original allocation deadlines (146.20 s total). Its earlier
deadline failure remains recorded, not reclassified as a product defect.

C10 received one additional passive diagnostic run, also cancelled rather than
qualified. The cold retained preparation took 11.815 s versus 4.523 s in its
producer, with the same six KDF calls in each phase. Repeated original validation
accounted for substantially more calls in the cold path. A duplicate preparation
flight or missing nominal cache was not found. Actual native opening completed;
Stop and dispose took 12 ms and 25 ms. The overall watchdog was exhausted during
preparation, not cleanup. No deadline, KDF, owner boundary or guard was weakened;
an unmeasured micro-optimization is not claimed as its repair.

Source-size, scoped lint and provisioning/runtime-artifact guards pass in their
recorded scopes. Existing caps, required checks and negative assertions remain.

Actual Electron 44.10.1 can open a window on the isolated authenticated Linux TEST
display. The runtime package, Node, Corepack and pnpm inputs are pinned. This
environment check is not evidence that the original Team, management, lifecycle
or native provider journeys have passed. They require clean published inputs and
their existing proof receipts. Standard V2 preparation on `114fc3f9` completed
with READY, exact archive/manifest hashes and Node 24.21.0 after the earlier
download failure. Its receipt explicitly keeps productQualified false. Desktop
pins were also captured on that head. The later source/build changes require new
captures; old READY inputs are not relabelled as proof of a newer commit.

The first actual `team-ui` receipt on clean `6f03b83f` remains INCOMPLETE: all
2641 captured source hashes match before/after, the separately pinned Host CLI
also matches, and captured process-group cleanup reports no remaining members.
The source list does not pin the complete compiled Host/ledger trees. Its local
driver also omitted the workflow's original `TMPDIR=$RUNNER_TEMP`; correcting
that environment is required before the next run, independently of the V8 heap
failure. The failed receipt is not moved or relabelled as valid acceptance.

At the last observation, `6f03b83f` has 24 pending and 13 queued workflows.
The preceding `114fc3f9` had two successful workflows (native tar compatibility
and a Windows backfill diagnostic). Pending/queued workflows and that diagnostic
are not evidence of full
Windows/native/Desktop acceptance. CodeQL #628 remains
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
| Admit the measured Team UI heap need in the existing TEST profile | Four changed lines across the helper and its original tests; no new profile or timeout | 2 / 9 / 9 |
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
