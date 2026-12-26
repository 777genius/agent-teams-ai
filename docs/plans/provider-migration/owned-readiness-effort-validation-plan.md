# Owned readiness effort validation

## Evidence and scope

28 November 2026. Reviewed base: `b49eb4bf00bc7f6d3b06b26d60843dafee37dd7c`.
The correction was planned before implementation; subsequent execution evidence
is recorded separately below.

The exact-source [registered Linux ABI job](https://github.com/777genius/agent-teams-ai/actions/runs/46192831809/job/141127315084)
failed its existing Host build at 21:44:15 UTC. The compiler reported TS2345 at
`prepareOwnedTeamModelReadiness.ts:76:75`: the inferred `effort?: string` cannot
cross `prepareTeamProbeAdmission`'s `ModelProbeInput` boundary. The ledger build
completed; native ABI execution was skipped. Artifact `15282631313` is not ABI
qualification. Earlier optional Electron native rebuild errors were not this
step's terminal failure.

`profile.variant` is a string in the captured OpenCode profile, while the existing
`modelProbeInputSchema` accepts the eight established effort values. The same
strict schema already validates this input inside `ModelProbeOwner.startPrepared`.
The new asynchronous admission call now requires that validated type earlier.

## Agreed correction

Change only the existing `prepareOwnedTeamModelReadiness.ts` composition and
`team-readiness-preparation.test.ts`, plus this plan.

Parse the unchanged constructed input with the existing `modelProbeInputSchema`
before `prepareTeamProbeAdmission`. Keep the later owner validation in place.
Preserve provider/model/context identities and optional effort absence. An
unsupported variant must reject before account admission, journal publication or
native factory use. Do not cast the string, widen the schema, silently drop the
variant, add a default or change any cancellation/currentness boundary.

## Regression scope

Use the existing real `ModelProbeOwner` and preparation barrier fixture. Record
the actual input delivered to its existing account-admission observation seam.

- The existing absent-variant case must preserve an omitted `effort` property.
- A supported `high` variant must reach admission unchanged.
- An unsupported TEST variant must fail the original schema before admission,
  native construction and durable writes.

Existing process-origin mutation, cutoff mutation and cancellation cases retain
their original barriers and assertions. No provider or Electron process is needed.

## Runtime follow-up after the canonical build

The canonical ledger/Host build passed with the effort correction. The complete
six-case readiness file then failed before its first preparation barrier with
`TypeError: Unsupported management value`. The currentness predicate passes the
valid absent `prepared` field directly to `managementValuesEqual`; an absent
`processOrigin` has the same defect. That helper intentionally accepts serializable
management values and must not be changed globally.

Compare these optional fields inside one named object envelope. Preserve strict
present-value equality and the distinction between absent and explicit `null`;
do not normalize either value. Add a successful absent-process-origin case and
barrier cases proving optional-field addition, removal and explicit-null mutation
are held before admission or durable effects. Existing cases remain unchanged.

Independent source review found the same defect on replay when a valid retained
preparation has an anchor but no origin. Compare the original anchor and optional
origin together in one envelope. Qualify a successful replay through the real
owner and a strict retained record, plus changed-anchor and absent-to-null-origin
refusals. Preserve the original retained row and prove no fresh admission or native
factory use. This remains inside the same composition and regression file.

## Qualification gates

The exact-source CI compiler error above is the baseline RED. After implementation,
run the canonical ledger/Host build, complete strict Host test types and the full
readiness-preparation file on pinned Node 24.21.0 / native TypeScript 7.0.2.
Root owns those execution gates and independent review; this implementation lane
does not start competing builds. Preserve all failures and source attribution.
No CI dispatch, retry, deadline change or native qualification is authorized here.

## Size, confidence and current evidence

Measured scope against `b49`: production 7 additions / 7 removals, retaining an
87-line file; regression file 148 additions / 3 removals, now 285 lines and 14
cases. Complexity 3/10; source-diagnosis confidence 9/10; reliability target 9/10
after the complete execution gates. These scores are design assessments, not
substitutes for test results.

The combined canonical ledger/Host build passed in 25.359 seconds. The expanded
readiness file then passed 13 cases; its new retained-positive case used an
invalid historical V1 nested-model identity. The fixture now uses the established
`V1_NATIVE_MODEL_PROBE_PREFIX + runtimeDigest(originalProfile)` identity for both
profile and revision, matching the existing V1 identity regression. The original
nested model and every production check remain unchanged. Final full-file replay
then passed all 14 cases on pinned Node 24.21.0 / native TypeScript 7.0.2:
14 PASS, zero failures, skips or cancellations; exit 0, 8.305 seconds wall time.
The production and test inputs stayed unchanged throughout the run, and the
observed OOM counter remained 240. Evidence: `owned-readiness-final-green.log`
and `owned-readiness-final-green.json` in the local qualification evidence folder.
This qualifies the original preparation barriers, optional-field comparisons,
effort validation and retained-row replay; it is not native-provider or Desktop
E2E qualification.

The frozen production blob is `bc75218da29005d6da3dcdf251f7c6168606580a` and the
final test blob is `360acf06fe82bf51bbe10dd114bbdd896c90fb49`. Both received
independent source review; the fixture-only historical identity correction was
reviewed separately before the final run.

Complete Host test typing subsequently exited 137 after 30.842 seconds, with no
TypeScript diagnostics and an OOM-counter increase from 240 to 242. The latest
canonical batch build also exited 137 after 14.745 seconds, with no TypeScript
diagnostics and an OOM-counter increase from 245 to 246. Neither is a PASS; their
logs remain `host-b49-complete-test-types` and `host-b49-final-batch-build`.
The installed compiler advertises `--singleThreaded`; root owns the separate
lower-concurrency build attempt with the original graph and strict options.

## Final focused test typing

Native TypeScript 7.0.2 checked both changed Host test entrypoints and their full transitive imports with the original `tsconfig.test.json` strict options, no emit, and single-threaded scheduling: PASS, exit 0, 2.513 seconds, peak child RSS 159584 KiB, unchanged captured source/test hashes. Evidence: `host-b49-changed-test-types.json` and `.log`; exact inherited temporary configuration is retained as `tsconfig.pr982-current-host-tests.json`. This is a focused check, not the complete Host test-type gate.

## Final build boundary

A separately scheduled ledger build with native TypeScript single-threaded mode passed in 2.096 seconds (exit 0, peak child RSS 143308 KiB, unchanged inputs). The subsequent complete Host compile was not started: available memory was 1847880 KiB, below the finite 1945600 KiB headroom floor after repeated OOM kills. Evidence: `final-ledger-single-thread.json` and `final-host-single-thread-preflight.json`. This does not replace the incomplete final canonical Host build or the complete Host test-type gate. The corrected extension module and both changed Host test entrypoints have their separately recorded strict focused PASS results.

## Complete Host fixture contracts — 29 November 2026

After memory recovered, the canonical Host and ledger build passed on `1c34c79f` in 35.161 seconds. The complete unchanged Host test type graph then reached 19 diagnostics in 13 existing fixtures, rather than failing from resource exhaustion. The two bounded fixture plans received root R2 before edits: preserve optional-field presence semantics through explicit omission or deliberate malformed-input mutation, narrow captured identities before callbacks, use the actual seal/stop cleanup, retain synchronous refusal traps for overloaded APIs, provide required TEST owner pins and await real source-summary reads. Production contracts, compiler options, test cases, assertions and deadlines remain unchanged. No provider capability is added.

Scope: the 13 compiler-identified existing test files only, plus this verification note; existing native/finite execution boundaries remain. Estimated test change under 50 net lines; complexity 2/10, target reliability 9/10 after the complete original suites, source confidence 9/10. Independent cross-review and actual full typing/runtime results are recorded below when completed. Source-size and scope constraints in the Stage 1 plan remain binding.

## Original Cross-Team fixture integration — 29 November 2026

The existing M05 positive Desktop flow currently omits the exact target Runtime input policy required by actual TeamHost preflight. Independent R1 and R2 approved the narrow fixture correction already published in `3e6d0ecf59fdfebfe1144b4519018decab79a47a` and specified in that commit's `taskboard-cross-team-input-policy-fixture-plan.md`: ten existing harness/workflow files, plus three type imports and four actual-Host policy cases in `runtime-team-host.test.ts`. Preserve the current exact-RPC-ID response helper and the fixture typing repairs; omit the superseded `awaitResponseFrames` helper. No other #1318 files or production changes are included.

Exactly two original Alpha/Beta lead policies are configured but never opened. The base board remains unbound; installed pinned executable metadata is read and hashed without invocation. Original Send/Reply, receipts, reload, F08, three owner epochs, no-provider checks and final source/Runtime reread remain required. The workflow receipt describes configured metadata, not a provider session. This is existing migration acceptance work within the owner scope; source review is not execution PASS.

## Original runtime fixture regression follow-up

The original 13-file runtime baseline is 181 PASS / 53 FAIL; 14 cold-restoration failures share the captured-profile/HostedTeam definition alias. Expected: retained delivery and launch-policy projection restores while the captured profile remains unchanged; actual: `createMemberEntry` mutates the aliased definition before `RuntimeTeamInitialization.assertOriginal`.
The first qualified production correction cloned the HostedTeam definition at TeamHost attachment; all original source, profile, authority and readiness guards remain. Existing cold-restart, restore and history cases verify this regression without a new API or widened scope. The compatible common-initializer placement below supersedes that local placement before publication.
Two fixture corrections retain an actual historical legacy file witness through `AcceptedOpenCodeV2FileKey.retained` and expect the exact existing file-source error when a checkpoint's identity version is changed. Both negative version cases and readonly checks remain.
R1 reviewed and root R2 approved on 29 November 2026. Original-suite execution is still required; these changes are not an execution PASS.

## Current qualification and default allocation provenance

The canonical ledger/Host build with the definition clone passed (33.722 seconds), and the complete strict Host test graph passed (46.429 seconds). The 238-case original fixture cohort reached 226 PASS / 12 FAIL; subsequent complete Create/Saved suites passed 26/26. The complete Runtime file then reached 71 PASS / 4 FAIL, with no skips or cancellations and unchanged inputs. The five original Cross-Team renderer files passed 24/24; the physical-selector/fixture proof passed 30/30. These are separate recorded runs, not a complete Desktop or native qualification. Final typing remains required after the later fixture changes.

The remaining default-fresh Runtime failure is a confirmed integration regression: protected open preparation wraps the nominal allocation callback twice, so the existing provider/allocation continuation loses its private function identity. The actual observer records two physical Team publications while retaining eight namespace observations and seven fresh state reads; the accepted contract requires one publication with the same observations.

R1 and root R2 approve a bounded correction in `RuntimeOpenPreparation.ts` and `runtimeControlAuthority.ts`. Privately associate only a single-waiter aggregate with its exact original callback after the existing claim checks. The continuation must execute the actual aggregate and sticky waiter guard, forwarding only the existing opaque private token. Ordinary calls remain zero-argument calls; multiple waiters retain their original any-valid-caller behavior and receive no shared-fence alias. Recheck the exact association and all owner, binding, source and restore/live/checkpoint exclusions. Do not introduce function properties, casts, a public SPI change, cached authority or a dependency from Runtime into composition.

Preserve the existing 1/8/7 observer and reconcile it with the newer post-claim sticky-loss contract. Use a separate actual Host/context for each of the four original authority mutations and the non-Windows namespace mutation. Every case first proves both unchanged successful observations and fresh tokens, then its own original refusal. Restoring the source must not revive that lost context. The unchanged positive case still opens exactly once. Negative observers stop their controlled fixture after proving the refusal; constructor failure after an opening claim truthfully retains held/unknown custody and failed cleanup, with zero provider Opens, rather than inventing released custody.

Extend only the existing Runtime preparation, authority observer and Runtime Host test files. Verify exact callback provenance, refusal of forged wrappers, zero-argument ordinary calls, private-token forwarding, sticky loss, multiwaiter survival and unbound restore. Run the full preparation, control-authority, provider-authority and Runtime suites, canonical build, strict Host types and relevant frontend/script gates. Keep semantic deadlines and native restrictions. The supported mixed positive fixture now selects its own 15-second member budget before capture and asserts that exact clock; the common one-second fixture and all expiry negatives remain unchanged.

Estimated correction: at most roughly 50 production and 120 test net lines in five existing files, plus this note; complexity 4/10, source-diagnosis confidence 9/10 and reliability target 9/10 after execution. No broader identity reconciliation or unrelated provider work is included. Independent R2 reviewed the applied provenance bridge and its exact five source/test postimages; execution remains required.

## Reconciled initialization and historical fixture input

The published `5c08d764` supplies the same thirteen strict-fixture repairs and the required awaited admission in the Windows TEST profile. Reconcile those existing hunks with the additional local runtime corrections; preserve the actual awaited result before profile serialization. No duplicate fixture-only correction or new PR is needed.

The reviewed `53433f200e42b7abe7dd068663f0a70ac2bc0eac` supplies a compatible one-line definition copy in `RuntimeTeamInitialization.prepare`, after its original guard and before restoration. Move the already-qualified local copy there and remove only our attachment-level copy. Existing dynamic registry/import copies remain. Import only that line and the existing template-composition test for irreversible owner-revision loss after asynchronous restoration, preserving local TEST pins. No Goal/DO implementation or other coordinator changes are included. The new empty-team test verifies initialization guards, not definition aliasing; the existing Runtime/TeamHost regression cohort remains the aliasing evidence. Scope: one net production line across the placement adjustment and about 63 added test lines; complexity 2/10, source confidence 9/10, reliability target 9/10 after the original suites.

The three historical markerless failures have a separate fixture cause. Current graceful cleanup correctly creates a never-opened closed/released/sealed Runtime receipt. Restoring only historical pending launch bytes leaves that modern stopped receipt, so the original absent-record preparation correctly does not run. Both independent reviews and root approve restoring the explicitly authored historical snapshot: before dispose, prove session/activity/conversation absence together under the member fence; after completed dispose, prove the sole exact binding/profile receipt is sealed, released, never opened, has null configuration/fingerprint and no session, input or interaction, with state-only activity and no conversation. Restore only the three exact TEST paths' original absence under that fence, then the unchanged historical launch bytes under the existing Team fence. Preserve current consumer retirement, zero provider/session counts, original cutoff, public cold-read barrier and final Runtime absence. Remove the temporary diagnostic wrapper. This changes only the existing fixture, not production Stop or readiness guards; estimated under 40 net test lines, complexity 2/10, source confidence 9/10 and reliability target 9/10 after all three original cases and their complete suite.

The last local bridge build exited 137 without TypeScript diagnostics while the global OOM counter moved from 315 to 316; it did not qualify emitted output. After recovery, require a successful canonical build before the whole affected Runtime/preparation/authority suites and complete strict test types. Also retain the existing WorkSync real HTTP 3/6 and Owner 200/201 cases, historical scalar refusal, Group Send no-effect/uncertain replay suites, and the three previously failed MCP/model/Restart files in the final bounded qualification. Older-source results and source reviews do not qualify the reconciled tree.

The reconciled canonical build passed in 26.459 seconds; the five complete Runtime/preparation/authority/template suites then reached 124 PASS / 3 FAIL out of 127 in 100.605 seconds with unchanged inputs. The historical fixture now reaches production preparation: its three failures expose a nested authority-lock acquisition because `captureTeamAccountRead` holds the actual Team owner's store while the cold original-consumer check enters the distinct launch store for the same path. R1 and root R2 approve only a synchronous captured reader in `TeamLaunchComposition.ts` and its cold call in `executeCapturedRuntimeControl.ts`: exact launch/owner provenance selects the existing owner-authorized fence for that read, then restores the previous mode in `finally`. Preserve the initial original read, fresh namespace/grant checks, original load/validation/consumer comparison, source/stop barriers, cutoff and all other launch/cleanup store calls. No authority result is cached, no global lock or timeout changes, and the reserved TeamLaunchOwner file remains untouched. Estimated about 30 production lines, complexity 3/10, source confidence 9/10 and reliability target 9/10 after the three existing cold cases, their whole five-file cohort, canonical build and strict types pass; source approval is not execution qualification.

## Current MCP and native Create regression qualification

The original three-file MCP/model/native-member run on the reconciled tree passed 19 of 21 cases in 14.450 seconds with unchanged inputs. The MCP pagination fixture creates its large comment through an actor whose command did not complete, then treats a reserved comment ID as an existing comment. The native cross-provider Create reaches `bindContext` with a prefixed private identity token, although the unchanged model-probe context contract requires a 64-hex fingerprint.

R1 and independent R2 approve only the two exact existing-file corrections published in `53433f200e42b7abe7dd068663f0a70ac2bc0eac`: in `preflightNativeMemberModel.ts`, explicitly call the same proof currentness guard and use its protected fingerprint for both fresh context binding and replay comparison; in `mcp-endpoint.test.ts`, create the existing pagination comment through the captured Alice actor and require its completed receipt before reading the comment ID. Preserve KDF purpose/material/owner identity, all freshness/cancellation checks, strict context schema, 90,000-character content, full page reassembly, captured readers and no-side-effect assertions. No schema widening or other Goal/DO change is included. Exact scope: production +4/-2 and fixture +4/-2 lines, complexity 2/10, source confidence 9/10 and reliability target 9/10 after the canonical build, whole original files and strict types. A later Restart failure must be reproduced and reviewed independently before importing any further donor slice.

The current full strict Host graph also found three callback parameter errors after published `satisfies` literals narrowed optional fixture fields. Three explicit existing TeamHostProfile element annotations preserve the original copies and omission of undefined fields in two existing tests; independent review confirms no runtime change. The complete strict graph remains the gate. The current whole Group Send and WorkSync Host files passed all 47 cases in 69.856 seconds, without skips, cancellations or input changes; this is separate from the remaining real HTTP/Owner frontend and native qualification.

## Current Windows fixture contracts and native refusal observation

The exact-source Windows ARM64 Host process job `141181478893` ran 232 original Node cases: 208 PASS, 21 FAIL and three existing platform skips. Eight failures map to the common initializer copy and already-applied finite-selection await. R1 and root R2 approve only the remaining three existing fixture corrections from `53433f2`: full management-command-store and saved-team-model-probe hunks, plus only the scheduled-run-host cold-logWarning hunk. Total +19/-9 test lines; no production change or unrelated SDK diagnostic. Fresh credential progress carries marker 2 and its descriptor while historical upgrade negatives remain. Synthetic saved-source tests mock setTimeout alongside their already-mocked Date, preserving the original 1000ms and exact expiry assertions. Keep roster's exact saved-model-source refusal, precise recipe first/sticky refusal reasons, wrong-identity conflicts and cleanup/no-allocation checks. The physical Claude fixture gets only its own TEST root as PATH. Scheduled replay preserves the full original result plus the existing canonical missing-log warning and unchanged durable bytes. Complexity 2/10, source confidence 9/10, target reliability 9/10 after the four whole affected files and complete strict types; Windows qualification remains separate.

The exact-source embedded OpenCode V2 native job `141181476194` failed the original first-input observation ceiling after successful open/context and read-only HTTP, with zero model requests. Its receipt does not identify the first snapshot refusal or initiating owner-stop branch. R1, independent R2 and root approve a bounded passive observation addition in the three existing OpenCodeV2ObserverCleanup, OpenCodeV2ReadOnlySnapshot and OpenCodeV2MemberProvider modules, the existing native-opencode-team passive diagnostics sink, and the three existing read-snapshot, host-spi and passive-driver-close diagnostic test files. Use a separate narrow V2 lifetime channel so existing closed first-refusal validators are unaffected. Capture only the first snapshot checkpoint and first initiating stop call family, fixed enums/booleans and Host wall-clock scalars before final abort; opaque guards remain opaque. Do not record raw exceptions, paths, identifiers or secrets, change authority decisions or add native work. Preserve every guard, exception identity, cleanup body and Promise, 16 GET budget and original 30-second/captured deadline. Reserve two events within the existing 257-row/64-KiB/512-byte limits, retaining every previous reservation; do not expand limits. Existing production files stay at most 800 lines. Estimated about 65 production lines plus bounded sink and meaningful regression cases in existing files; complexity 3/10, source confidence 9/10, target reliability 9/10 after original diagnostic/SPI suites and unchanged strict/build gates. This is necessary evidence for the reproduced native failure, not a claimed native fix or PASS.
## Native Restart historical-source retirement regression

The current eight-file cold/authority/MCP/model/native cohort reached 147 PASS / 1 FAIL out of 148 in 102.749 seconds with unchanged inputs; all 127 cold/Runtime/authority/template cases passed. The remaining original native cross-provider Create/Restart scenario fails after physical closure: action admission retires its prior consumer, then original-session cleanup retires the completed probe. The captured source still demands exact pre-retirement equality. Separately, the next action context uses a prefixed private token where the existing model-probe contract requires its 64-hex protected fingerprint.

R1 and root R2 approve only the exact four production hunks from `53433f200e42b7abe7dd068663f0a70ac2bc0eac` in `prepareTeamModelReadiness.ts`, `captureActionModelReadiness.ts`, `OpenCodeV2CredentialScope.ts` and `openCodeProbeAccount.ts`. Retain the original source equality before handoff, then permit only monotonic retirement of the same captured consumer/probe facts through a nominal readonly capability. Preserve all owner, authority, source, account, profile, KDF, binding, selection and cutoff checks; any changed fact or observed rollback remains a sticky refusal. A protected historical proof cannot enter markerless key/account paths, and successor allocation still requires its separate fresh probe after original closure. The action context uses the same protected fingerprint after the explicit currentness guard; no schema, deadline, vendor or reserved Mac-file change is included.

Test scope is exactly two existing files: seven additional assertions in the original native Restart scenario, plus the historical capability import and 14 bounded cases in `opencode-retained-account.test.ts` for retirement, rollback, authority/source/record/profile/account loss, modern-to-legacy refusal and readonly file-witness preservation. Preserve all local retained-witness and own-undefined negatives; omit unrelated donor fixture rewrites. Complexity 4/10, source confidence 9/10 and reliability target 9/10 after the canonical build, whole native/retained and associated original suites, and strict typing. Source approval is not execution qualification.

## CodeQL source-path reconciliation

Read-only inspection of alert 628 exposed four selectable paths on analysis commit `6e3256b103e5162e0c262052fd3afe96df7c919b`, despite eight repeated message instances: two from OpenCodeLocalModelReadiness, one from OpenCodeV2CredentialScope and one from openCodeProbeAccount into management/identity.ts. Independent reviews traced all four against the current source. The old fresh-write sinks were replaced by direct raw-material scrypt preparation in the already-published KDF work; no new production change is needed for those exact sinks. Executable SHA-256 comparisons remain for exact historical records, so the alert is not dismissed as unreachable. Current nominal gates separate readonly retained accounts from fresh preparation and reject protected-to-markerless downgrade, including the Restart continuation above. Qualify the existing prepared-credential, prepared-account, bounded-environment, retained-account and secret-fingerprint suites on the fresh build, then retain current CodeQL analysis and independent security review as separate gates. Source review and the age of an alert are not a security PASS.

## Integration of the concurrent cold-restoration correction

Remote `b02d076fc34b29a82a89fcfe62e94ee0475e7e3d` is a direct child of `5c08d764`. Before integration, preserve the complete local dirty tree, patches and ordinary stash, then fast-forward and reconcile only overlapping files. R1 and root R2 approve retaining its saved-probe and scheduled-run fixtures verbatim, including the stronger exact roster conflict assertion. Keep all published management markerless parse/readonly/upgrade cases and add only the two distinct existing local negatives: legacy-without-KDF cannot acquire version 2, and a modern version 2 descriptor cannot disappear. Preserve the Windows preparation no-allocation assertion while retaining the local test cancellation guard. Published TeamHost profile isolation and the new active/trashed bootstrap regression remain intact. The common initializer copy also preserves direct RuntimeTeamCoordinator inputs; its empty-team regression proves the independent owner guard, not clone behavior. No reserved Mac file or requirement changes. Existing local results qualify the earlier frozen source only; the reconciled source requires a fresh build and affected suites.

R1, independent R2 and root approve keeping the published snapshot module and its tests byte-for-byte, replacing the overlapping local snapshot publisher with that settlement observation. It preserves first failed stage, pre-cleanup flags, success/request counts and observer-failure isolation; the earlier local finer checkpoint labels are no longer claimed. Retain only the complementary first initiating stop branch in two existing production files, the existing passive sink and two test files. Deliver the `owner-stop-initiated` process event through isolated raw listeners after the original stop synchronously seals readiness, returning its exact Promise. Its explicitly monotonic Host timestamp shares the snapshot observation clock and is never subtracted from wall-clock deadlines. Preserve every published reservation and test; reserve one additional stop slot by lowering ordinary row allowances within the same 257-row/64-KiB/512-byte caps. Positive stop assertions run outside callbacks; cover throwing, rejecting and thenable observers and original once/receiver semantics. Expected production net addition is about 31 lines, existing files remain below 800 lines, complexity 3/10 and reliability target 9/10 after the complete diagnostic cohort and strict/build gates. No new files, public SPI, authority behavior, deadline or request-limit change.

The reconciled diagnostic cohort now passes: 185 cases, three existing Windows-only skips, no failures, 13.454 seconds. The two changed diagnostic modules and all their imports passed the original strict Host compiler options in 2.162 seconds; the temporary verification config was archived and removed. This is scoped qualification. The last complete Host/ledger build passed before b02 in 17.724 seconds with the documented native TypeScript `--singleThreaded` scheduling flag. That earlier execution also passed the full native Create/Restart/replay case and all 14 historical continuation cases, while the broader Runtime file terminated before completion. All 49 existing credential/account/KDF contract cases passed on unchanged source. The reconciled full Host build and full test typing remain unqualified after process kills without TypeScript diagnostics; saved/scheduled fixture children explicitly reported SIGKILL. No failed or interrupted suite is counted as a full pass, and current Desktop/native/HTTP/Owner acceptance remains separate. Current source-size and applied independent reviews pass.

## 29 November: current CI fixture typing completion

Current-source CI at `578d0a03` identified seven Host test diagnostics in three existing files and root test fixtures using superseded Skills/Extension and OpenCode credential signatures. Jobs `141211006889` and `141211006891` fail at type checking, before their runtime suites. Expected behavior is that the original fixtures compile against the current public contracts and keep exercising their original positive and refusal cases. The bounded correction covers those three Host and four root test files: use the existing custom-event inspection API, preserve the row index signature through assertion narrowing, explicitly describe the existing bootstrap result, and prepare the actual required identity/credential values in root fixtures. Preserve runtime assertions, cleanup, original deadlines and nominal/KDF guards; do not use casts, suppressions or substitute contracts. Review both patches independently, then run the full original Host/root type projects and affected original suites with the pinned Node 24 toolchain. Native/vendor helpers remain CI-only. Publish one coherent correction after the currently running OpenCode Windows ARM64 gate supplies its evidence. The current owned-native ARM64 cold-rebind scenario already passed on `578d0a03`; it requires no further production correction.

The same source also passed Notification Channels Electron and standalone scenarios, then failed its final Prettier check (job `141211007019`). Apply only the emitted line-wrapping diff to `CapturedRuntimeSources.ts` and `CapturedWindowsRuntimeSources.ts`, retaining all tokens and guards; verify the formatter output matches the CI patch and the source-size ratchet. This is a required migration-file formatting correction, with no runtime behavior change.

Concurrent commit `3b6e5aaf` publishes the nine fixture/formatting corrections. Preserve its genuine prepared-management targets and original-session client, reviewing the complete fixtures against the independently prepared local versions. The full bootstrap fixture exposed two runtime assertion failures: public `lifecycle.read` returns `deletedAt: string | null`, whereas the fixture tested the internal-only `deleted` field. R1 and independent R2 approve replacing only that assertion: active must return exact null and trashed a nonempty string. Preserve the subsequent exact cold-read equality, revision, cleanup, profile, member/grant and zero-provider-call assertions and the original 10-second deadline. Re-run the complete bootstrap fixture on the integrated source; this correction does not change production behavior.

The integrated bootstrap fixture now passes all five original cases. The published Skills and NativeExtension fixtures pass all 31 original cases, while the V2 diagnostics suite cannot load: its new bare provider-package import is unavailable from the root package. R1 and independent R2 approve changing only that import to the exact installed Host dependency path already used by adjacent original V2 fixtures; the package export maps to the same `dist/opencode.js` and declaration file. Keep the real owner client, prepared proof, controlled transport spies, complete restore envelope, all assertions and deadlines. No dependency, configuration or production change is required; re-run the whole V2 diagnostics file after this one-line repair.

The repaired V2 diagnostics file passes all 12 original cases in 11.169 seconds, including each case's three observer variants. The integrated full Host test type project terminated with SIGKILL after 26.574 seconds without compiler diagnostics; the shared system OOM counter increased from 358 to 360. This attempt is not a typecheck PASS. The same full project passed on the earlier equivalent local fixture types, and the complete canonical Host/ledger build and actual HTTP/Owner WorkSync, group-chat and cross-team cohort passed before this test-only integration. Keep full current-source typing and native/Desktop/security/review as outstanding gates. The Windows x64 native V2 read-cut deadline failure remains under source/receipt investigation; these fixture corrections do not claim to fix that runtime failure.

## 29 November: bounded saved-probe observer history

The full current Host/ledger build now passes. On the same production source, all 29 original MCP E2E cases, 28 existing Group Send/WorkSync UI and IPC companions, and all 11 scheduled-run cases pass. The whole saved-model-probe file instead completes two cases and aborts at the 256 MiB JavaScript heap limit. Its third case retains six recording spies through 72 real capture recoveries. The original Node mock implementation records arguments, results and stacks even while the fixture's observation flag is false; the fixture never asserts that internal history.

R1, independent R2 and root approve a trial confined to the two existing saved-probe fence tests: clear unused mock call history after each unchanged lock assertion in measure(), after the unchanged durable-byte assertion in recover(), and before restoring the six mocks in each existing teardown. Preserve every custom trace, token, count, failure boundary, fresh capture, KDF call, original deadline and the same 256 MiB heap. Do not change the reserved savedTeamModelProbe production module or infer that the product leaks memory. Scope: five history-reset sites, at most ten changed test lines, plus this existing-plan note; complexity 2/10, source confidence 8/10, reliability target 9/10 after execution.

The first critique confirmed that no once/times behavior or mock-history assertion depends on accumulated records. Independent critique confirmed that resetting bookkeeping cannot renew proofs, skip recovery or change observer restoration. Run the complete original saved file with the same heap to test the retention hypothesis, then the complete strict Host test project and remaining original Runtime suite when resources permit. A pass is required before publishing this correction; no timer, assertion, scope or gate may be weakened. Desktop/native/security and independent GitHub approval remain separate requirements.

The bounded-history trial completes all 37 saved-probe cases without exhausting the same 256 MiB heap: 35 PASS and two assertion failures, with the original 72-recovery case passing. The two failures reproduce when run alone without either observer test. R1, independent R2 and root identify obsolete fixture expectations against already-existing sticky refusal contracts. Preserve the first injected-error identity in both inspector checks, require exact held on each second call, and assert that the original inspector remains held after its callback is restored. Physical configuration-directory replacement invalidates the retained prepared target before the journal comparison; require exact held there, as the existing protected-management-target contract already does. Preserve contextual cleanup while the directory is still replaced, runs/no-allocation checks, all nine subsequent modes, all timing counts and every other source-specific conflict assertion. This adds only three existing assertion corrections, one no-revival assertion and an explanatory comment in the same test file; no production or reserved-file edit. Re-run those two complete original cases, then the whole saved file and strict Host test project. No partial result is a whole-suite PASS.

## 29 November: missing manual-file witness at readiness capture

After those fixture corrections, the original roster/inspector case passes. The physical-directory guard and cleanup also pass, then its fifth original mode reproduces a distinct defect: capturePreparedModelReference resolves for a selected V2 manual file with no native file-key witness, where the unchanged negative assertion requires held. Historical reference-byte inspection remains permitted. Independently, the complete original Runtime file passes all 80 cases, and the complete MCP unit suite passes all 93 cases; these results precede the following production correction.

R1, independent R2 and root approve a narrow correction in prepareTeamModelReadiness.ts, inside the existing common account-inspection bracket. When the original has no readiness/account/witness facts, inspect an already-captured V2 configuration with the existing full canonical selector. A selected manual file requires its original witness; refuse held before returning either a protected or markerless prepared reference. Preserve the managed-file classifier, valid inline/absent-key behavior, V1 metadata-only route, final source/owner checks, and all existing account/witness paths. Do not read the selected secret or auth file, derive a credential, access a Header, publish a journal, widen a deadline or edit a reserved production file. The first critique identified the missing refusal before the leaf account early return; the second identified markerless metadata bypassing that leaf entirely, so the correction belongs at the common readiness boundary.

Keep the original saved-file negative unchanged. Add one bounded manual/absent pair of genuine markerless V2 originals to the existing prepared-model-reference-snapshot fixture at initial construction, never by stripping a protected record's marker. The manual-file case requires exact held; the absent-key case must still issue the original reference without a file capability. This positive is necessary because the existing absent-credential tests contain an account digest and do not exercise the new branch. Both cases require unchanged journal filenames and bytes and a released Team lock; the original fixture still rejects Header access, target preparation and native allocation. The seven original V1 scenarios remain unchanged. Scope: one existing production file, this one focused regression file, the already-reviewed saved fixture corrections and this existing plan; about 15 production and 60 regression lines, complexity 3/10, source confidence 9/10 and reliability target 9/10 after execution.

Run the new metadata regression against the current build before applying the production correction, then build the full canonical ledger/Host graph. Qualify the complete saved and Runtime files, retained-account, metadata-snapshot and source-lifetime companions, and complete strict Host test types. Preserve source-size limits and normal commit hooks. Current root typing was terminated by SIGKILL; a separate temporary factory-current diagnostic also terminated by SIGKILL before producing measurements and its Runtime source was restored byte-for-byte. Neither attempt is a PASS; Desktop/native/security and independent GitHub approval remain separate gates.

## PR #1315 integration acceptance boundary — 29 November 2026

The current PR #1315 union retains the original 1000 ms mixed-member budget and
its exact deadline assertion. Each selected authority/source fault is exercised
on its own original controlled Runtime fixture. After restoration, that same
allocation callback still refuses. The original pending Open promise is awaited;
the controlled provider opens once, its original session closes once, and the
actual record is sealed, closed and custody-released. The measured post-restoration
refusal retains one Runtime currentness read and no provider observation pair.
The inherited 15-second positive and sentinel/zero-Open unknown-custody results
above describe their historical source and scope; they do not qualify this
union's original one-second and actual-session cleanup acceptance conditions.

The historical absent-key fixture retains its existing structural seeder through
real `ModelProbeOwner` and `FileManagementCommandStore` instances. Its controlled
TEST mechanism produces the actual completed, successful, resource-released
record before the nominal readonly retained reference is captured. The original
seed-run count, historical field absence, journal identity, authority checks and
cutoffs remain required. This is preparation of the authored historical fixture;
it is not evidence of a native provider/model execution or a new allocation grant.

All qualification of the newly reconciled union remains pending. Static reviews,
exact postimage comparisons and the production-size census do not replace its
canonical build, complete strict types, original complete test suites or required
native/Desktop acceptance. Earlier failed and incomplete runs retain their exact
source attribution and results; no new execution PASS is recorded by this addendum.

`opencode-retained-account.test.ts` also seeds only the authored historical
`{ encoded, scopeDigest }` record data and retains the fresh accepted file's
required `accepted.encoded` refusal. The nominal retained proof is obtained only
by `original.prepare()` after the actual successful, completed, resource-released
original record exists; the structural seeder is neither a retained capability
nor an allocation grant.


## 12 December 2026 — narrow private-proof compatibility supersession

The owner's delegated security decision and Stage 1 §0 amendment supersede this
plan's historical acceptance of private markerless secret-bearing proofs as
material/Resume authority. See [J117](private-secret-proof-retirement-2026-12-12.md)
and PRE J117 in the continuation ledger for exact consumers and qualification.
Preserve original bytes/keys/history and Stop/cleanup, current fully protected
KDF Resume, protected witness-v1-over-prehash, and new explicit current operations
with unchanged keys. No converter or in-place upgrade is introduced. Historical
execution evidence above remains historical; this amendment is not a new PASS.
