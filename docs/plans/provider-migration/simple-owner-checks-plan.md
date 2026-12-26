# Simple owner checks in Host preparation

Status: accepted by the owner on 2026-12-19. Scope: new Host code in `packages/legacy-agent-host`.
Basis: the simplicity audit of PR #982 (Create and Add measurements),
`e2e-recovery-2026-12-12-continuation.md` (restore of 50d3/a6),
`management-material-observation-amendment.md`, `stage-1-contracts.md`.

## Goal

Create and Add spend most Host CPU re-checking the same originals physically from nested ports.
Measured on fsn1 (one Create, V1 source selection): the draft check ran 249 times (24.3 s),
`sourceCurrent` 218 times (21.3 s), about 98 ms per call. One Add of a V2 OpenCode member ran the
member authority check (`holdAuthority` -> profile pairs + Team owner) 600-1200 times, about 70 s of
Host CPU out of 90 s. The memoization layer meant to soften this costs more than it saves.

## Rule

1. Entry of an operation: take the lock and check the identity of the root and the owner Header
   physically.
2. Closing check, immediately before an irreversible effect: a full physical check. The effects are
   spawn or claim of a native process, publication by rename, delete or move, writing or deleting a
   credential, and the Host answer. The closing check runs inside `withPhysicalChecks`
   (`withPhysicalOriginalChecks` includes it) and never reuses the entry verdict, a display verdict
   or any earlier result.
3. Between them, nested preparation ports compare only in-process state: the sticky `lost` flag, the
   in-memory snapshot (input, profile, binding, templates) and the in-process write generation
   (`originalWriteEpoch`). If the process itself wrote an authority original since the last physical
   check, or during it, the next nested call is physical again.
4. A refusal is never remembered as success: after any failure the next call is physical, and the
   existing sticky `lost` flags still refuse forever.
5. The verdict lives in the closure of one operation. When the operation ends, its guards are ended
   (`end()`) and every later call checks physically, so a guard retained by a later operation (the
   Runtime of a prepared member, a readiness proof read by a display) never inherits the verdict.
   A native probe is one operation for its whole run: its claim, spawn and result write are closing
   checks, the provider reads between them are nested. No realpath cache.
   A live roster capture and its continuation are one operation each (`flightOperation`); their
   publication, file-key install, Runtime opening guard, worktree effects, launch journal writes and
   completion close physically and reread both the flight and the captured original. Most of them
   follow an own write, so they would check physically anyway; the publication closing check follows
   only an await and is pinned by a test.
6. Lock order stays Runtime member -> Team. Timeouts and budgets are not raised.
   The Host entry `cli.ts` stays frozen (donor 1d0f97f5).

What this gives up, stated plainly: a change by another process (legacy Main, a teammate, a user
editing files) in the middle of a preparation is seen at the closing check, not at the next nested
read, and across an await of the same preparation. The result is extra wasted work, not a wrong
effect, as long as every effect in the census below is preceded by its physical closing check. The
amendment already says the guards are "not a claim of atomicity against arbitrary changes after the
final external observation"; the closing check stays.

The 50d3/a6 restore was caused by three source findings: reads covered by an enclosing verdict, an
outer closing guard placed after the last effective inspection, and a display verdict reused at a
closing guard. The first one is accepted on purpose by this rule for nested reads between
boundaries (today `originalCheckRegion.ts` forbids a verdict across an await). The other two stay
forbidden: the closing check is physical, sits right before the effect, and
`withPhysicalOriginalChecks` hides any region and display verdict.

## Places and decisions

| #   | Place                                                                                                                                                                                                                                                                                           | Decision                                                                                    | Why                                                                                                                                                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Nested callbacks: `assertGroup`, `assertOriginal`, `sourceCurrent` (`createTeamCreationMethods.ts`; the draft `current` of `captureCreateTeamDraft.ts` is reached through them and stays physical itself); Add `assertCurrent` / `assertPreparationCurrent` (`prepareRuntimeOpenCodeMember.ts`) | Simplify                                                                                    | One small helper, `adapters/fs/ownerBoundaryCheck.ts` (`boundaryCheck`, `boundaryCurrent`, `withPhysicalChecks`): physical on first call, in a physical scope, after an own write or a refusal, after `end()`; in-memory otherwise. Effect sites wrap their closing check in `withPhysicalChecks`. |
| 2   | `withVerificationPass` / `passGuard` / `passObservation` / `verificationFence` / `verificationInterval` / `originalCheckRegion` region verdicts; branch `fix/pr982-composite-pass`                                                                                                              | Delete, only if measured not slower after #1                                                | After #1 the nested calls no longer reach physical code, so the pass memo has nothing left to share. composite-pass builds on the layer and is replaced by #1, not merged. If removal is slower on any measured line, keep the layer and record it.                                                |
| 3   | `TeamOwnerStore` namespace scan on every fence                                                                                                                                                                                                                                                  | Keep                                                                                        | After #1 it runs only at boundaries. Not touched unless a profile after #1 still shows it on top.                                                                                                                                                                                                  |
| 4   | Desktop polls full `probe.read` every 200 ms during Create                                                                                                                                                                                                                                      | Cherry-pick as is: 81bb91ef44, 70aa55322c, aeb65c48f9 (from `fix/pr982-create-currentness`) | Light `probe.status`; no safety change.                                                                                                                                                                                                                                                            |
| 5   | `opaque-check` barriers, `assertRuntimeSourcePlainData`                                                                                                                                                                                                                                         | Keep the plain-data check; barriers go with #2                                              | The barrier only exists to stop pass sharing. The plain-data check is cheap once nested calls are gone.                                                                                                                                                                                            |
| -   | `displayReadCache`                                                                                                                                                                                                                                                                              | Keep                                                                                        | One synchronous display read is one Host answer; it never serves a closing check (`withPhysicalOriginalChecks` hides it).                                                                                                                                                                          |

Effect sites whose closing check runs in a physical scope (census for Create and Add):

- `ModelProbeOwner`: the entry check, the check before the durable claim write, the check before the
  native run starts and the check before the `completed` result write.
- `CapturedProcess`: `canAllocate` before `spawn` and `canCaptureRegisteredProcess` before a
  registered-process capture (covers V1 management, V2 embedded server and member allocations).
- `OpenCodeManagementHost`: its allocation gate and the authority check before `custody.launch`.
- `CreateTeamLaunchCoordinator.submitNew`: `preparedModels.assertOriginal()` before `registry.create`.
- Create answer: the final `assertPreparation` + `captured.assertCurrent` before the snapshot.
- `prepareRuntimeOpenCodeMember`: returned `assertCurrent` and `open` (claim and allocation start),
  as before. The preparation ends its guards when it settles, so the allocation after its first
  await and the running member check physically, as on the base.
- Runtime control-entry preparation (`prepareRuntimeSelectedMembers`, restore and open of a
  selected member): entry check, the check after a settled source preparation and the closing check
  before install are physical; the member profile checks of the initial preparation between them
  share the operation verdict. Both guards end when the operation settles, so the claim and
  `assertRestorePublication` that follow check physically. One V2 restore on fsn1: Team locks
  765 -> 550.

Not on the Create/Add paths: `OpenCodeV2CredentialScope.publish` (Settings connect only), which
keeps its own fenced closing check. Other effects in these preparations check their own file
(management target, command record) and stay as they are.

## What we do not touch

- File locks and atomic writes (as on main: `fileLock.js`, `atomicFile.js`), lock order.
- KDF/HMAC migration of old secret formats.
- Timeouts, budgets, test deadlines, source-size caps and frozen exceptions.
- Host entry `cli.ts` and its pinned SHA.
- Desktop `capturedOriginalRegionCheck.ts` (it is already this model).
- Checks of a target file itself before writing it (lstat / no-follow open).

## Keeping it from coming back

- One rule in this document, linked from `docs/plans/provider-migration/stage-1-contracts.md`.
- Count pins: `runtime-team-host.test.ts` pins that an Add V2 preparation runs exactly one physical
  step before its closing checks and that a nested step or member call opens no fence or lock;
  `owner-boundary-check.test.ts` pins entry + closing reads around a probe's nested preparation.
  A new nested physical check raises these counts and fails the tests.
- If the layer is removed (#2): `guard:team-provisioning-architecture` also rejects imports of the
  removed APIs, so the pass layer cannot return.

## Steps

1. Cherry-pick #4 as is.
2. Baseline counts and timings on the base commit (fixture tests with the counter; fsn1 lines).
3. #1 with the effect-site scopes; Host tests, typecheck, guards.
4. Measure again. If faster, try #2 on top; measure; keep only if not slower.
5. fsn1 lines: Create V1 source selection, Add V2 member (live membership), captured management.
   Windows is not available locally and stays for CI.

## Metrics and acceptance

- Physical owner checks per Create admission and per Add member preparation (counter), before/after.
- Host CPU of the operation (`--cpu-prof`, summed with `sumprof.cjs`, as in `scratchpad/prof`).
- Wall time of the fsn1 lines under `taskset -c 0-9 nice -n 19`, Node 24.21.0.
- "Faster" means: fewer physical checks at the same boundaries, lower Host CPU, and no fsn1 line
  slower or newly red. Removal of the layer is accepted only if it is not slower than #1 alone.

Measured on fsn1 (one run each, Host CPU from `/proc` of the Host process):

- Create V1 source selection: Host CPU 64.8 s -> 37.9 s; draft checks 308 (29.7 s) -> 50 (4.7 s).
  The line ends red at the same later step (release rows) before and after.
- Add V2 live membership: Host CPU 161.5 s -> 157-163 s, Team holds 1405 -> ~1015, Team fences
  ~61k -> ~60k. Red before and after ("original add completes"). The fences come from the
  live-roster flight checks and the running member's `observe`, which this step does not change.
- Captured management: Host busy CPU (`--cpu-prof`) 10.7 s -> 11.0 s, green both times (path not affected).
- Add with the live roster operation (two runs each, base 88de3edf5b): model step 17.6 s -> 10.9 s,
  its Team fences 8.2k -> 2.9k; opening 39.6 s -> 47.6 s; whole continuation 59.5 s -> 59.2 s,
  Host CPU ~155 s both. The opening waits on native start and readiness, not on owner checks.
- A V2 probe polling round as one operation was measured slower (opening +8 s) and is not kept.
- #2 is not done: Add is not faster end to end, so removal cannot be shown to be not slower.

## Tests that change

- Tests that pin the number of physical reads inside nested ports drop to the boundary count
  (listed in the delivery commit). Boundary counts stay as they are.
- New: the closing check stays physical and catches a replacement made after an await
  (Create and Add), and a refusal is not remembered.
- Tests of removed APIs go with them if #2 lands.
