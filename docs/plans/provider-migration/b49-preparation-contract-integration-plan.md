# Preserve b49 preparation contracts while integrating reviewed parity corrections

Status: proposed narrow integration plan. The incoming commit is `b49eb4bf00bc7f6d3b06b26d60843dafee37dd7c`, tree `e9b64e2f78ae946fc1dc934d7d70052a4d77d6bf`, parent `155706c8b49cdf286aeefd8b0d0df6f78269fdfe`. Review and publish this plan before repository implementation. It does not declare the broader Family C requirements complete.

## Evidence and integration boundary

Stage 1 independently received 195 protected-identity/preparation paths while our correction branch added reviewed original-retention, Cross-Team, Taskboard and viewport fixes. Preserve the incoming single physical fingerprint header, protected raw-material derivation, actual nominal account/template/checkpoint proofs and their late-currentness/preclaim checks. Do not overlay the old C foundation draft or introduce a second identity owner. The broader protocol reconciliation remains draft #1322 work.

The normal merge preview of the already published Runtime-observation correction and b49 has one textual conflict, in `runtime-team-host.test.ts`. The automatic ModelProbeOwner join preserves our retained-debt guard but produces 801 physical LF. No merge result is qualified merely because Git can combine it. Retain the current cost-viewport correction and all existing tests/docs. Review every overlapping join and the exact current parent before publishing the combined source.

Actual CI job `141127315084` / run `46192831809` fails during the ordinary Host production build at `prepareOwnedTeamModelReadiness.ts:76`: `input.effort?: string` does not satisfy the existing model-probe effort union. No native ABI operation ran after that failure. Separate exact-source reviews found the action-context and Windows-template consumer defects below, and an invalid template fixture. Their source findings are not test receipts.

## 1. Use the real existing model-probe input contract

In `prepareOwnedTeamModelReadiness.ts`, import the already exported `modelProbeInputSchema` and parse the exact constructed input through that schema before passing it to `prepareTeamProbeAdmission`. Preserve all existing command/profile/config/context/provider/model/optional effort values. The existing owner already applies this same schema in startPrepared. Do not cast `string` to the effort union, map an unrecognized variant to undefined, broaden the schema or change accepted effort values. The earlier typed call must consume the actual parsed input and retain the same original cancellation/currentness guards.

## 2. Pass the protected action context in its existing wire shape

In `captureActionModelReadiness.ts`, use the prepared identity's existing 64-hex fingerprint for the context passed to the owner. Preserve the currentness check performed by the old token() call with an explicit assertion at this handoff. `token('action-model-')` is a tagged label containing a prefix, protocol version, salt and fingerprint; it cannot pass the owner's unchanged exact-64-hex context decoder. The derivation already uses the `team-model-context-v2` domain and the original full profile/action selection. Do not change that material, its domain, selected scope, action attachment, deadlines or existing selectionDigest. Keep token() for callers that need a versioned profile label.

Extend the existing model-file-handoff.test.ts fixture, which already owns the actual action capture, Launch, Runtime and journal setup. Exercise captureActionModelReadiness.prepare into the real team-readiness owner boundary, rather than supplying an already valid context directly. Cover the selected original reaching its existing account-admission boundary and refusal after original loss/change at the completed-identity handoff. These finite tests need not launch a real provider or claim a successful native model probe. Preserve all existing missing-input, native-allocation, cancellation and stored-context assertions. Also retain the strict permitted-effort/unknown-variant behavior at the new parsed input boundary.

## 3. Keep Main BASE association separate from positive Runtime preparation

Incoming `resolveRuntimeRecipe` correctly requires a real PreparedRuntimeRecipeTemplates or RetainedRuntimeRecipeOriginal for a provider template. Main's unchanged `capturedWindowsSourceAssociation.ts` calls it without either nominal, although this consumer only needs an exact original BASE recipe comparison. That makes valid template associations refuse; exact-member selection is a separate branch.

Add one small pure projection to the existing `runtimeRecipe.ts`, backed by its existing selectRecipe logic, that returns only `{kind:'member'|'template', recipeIdentity}` using the existing shared runtimeSourceRecipeIdentity. Re-export it through the existing owned-process/index.ts entry and use it in capturedWindowsSourceAssociation.ts. It must not derive/return Runtime profile, principal/session/config IDs, a native capability or a nominal preparation object. Keep duplicate and original-selection checks, and compare projected kind/identity with both the captured original association and supplied origin. Preserve full scope/account/environment membership, physical source/executable pins, preclaim/deadline/foreground guards and the ordinary refusal catch. The real Runtime resolver's nominal gate remains unchanged.

First run the existing Windows SourceHistory positive cases against the uncorrected consumer after the necessary production compile fix; a compile/import failure is not their behavioral RED. Run the complete existing file after the repair, preserving foreign Team/account/scope/source/environment negatives and exact-member/management positives. A pure projected BASE comparison still uses the historical identity recipe; completing residual fast-secret witness coverage requires the separate coordinated producer/consumer plan. This fix makes no broader security-coverage claim.

## 4. Reconcile actual response waiting and source-size boundaries

Use the incoming exact-ID pendingAnswers implementation as the single runtime-team-host test answer path. It first finds an existing exact-ID frame; otherwise it registers that exact-ID waiter and cleans its timeout, abort listener and map entry on response or failure. Preserve all incoming tests and all four of our missing-policy/unopened-reply/replay/full-input controls. Their explicit 10-second bounds and original t.signal remain; the incoming 30-second transport-only watchdog cannot extend them. Remove the now unused awaitResponseFrames option, its three property call sites and node:events once import if unused. Do not keep a dead opt-in branch, resend a request or change product/native/UI deadlines.

Move the complete unchanged ModelReadinessPreparationRequired error class from ModelProbeOwner.ts to existing commandRecords.ts, next to its ManagementCommandError base and existing stored-command contracts. Import it where the owner uses it and re-export it from the existing ModelProbeOwner surface so callers keep one class identity and instanceof behavior. This is a cohesive contract placement, not line compression. Preserve the entire retained-debt guard and current cleanup checks; no source-size exception, limit increase, new module or broad formatting is permitted. Check actual formatted changed-region line counts and the unchanged production guard.

## 5. Repair the actual invalid TEST profile

The new runtime-template-identity fixture supplies OpenCode only HOME and TEST_KEY. The actual unchanged OpenCode schema also requires XDG_CONFIG_HOME, XDG_DATA_HOME and XDG_CACHE_HOME. Populate these from the fixture's actual owned temporary directory, or actual dedicated subdirectories if a test needs them. Preserve the real schema and all algorithm, original-loss and historical-adoption assertions. A setup parse failure is not a behavioral regression of the protection algorithm.

## Finite path manifest and gates

Production edits (seven):

1. packages/legacy-agent-host/src/composition/prepareOwnedTeamModelReadiness.ts
2. packages/legacy-agent-host/src/composition/captureActionModelReadiness.ts
3. packages/legacy-agent-host/src/management/ModelProbeOwner.ts
4. packages/legacy-agent-host/src/management/commandRecords.ts
5. packages/legacy-agent-host/src/composition/runtimeRecipe.ts
6. packages/legacy-agent-host/src/owned-process/index.ts
7. src/features/agent-backend/main/infrastructure/capturedWindowsSourceAssociation.ts

Existing test edits (three): packages/legacy-agent-host/tests/runtime-team-host.test.ts; packages/legacy-agent-host/tests/runtime-template-identity.test.ts; packages/legacy-agent-host/tests/model-file-handoff.test.ts. Existing Windows SourceHistory tests are verification inputs, not automatically new edits. The normal incoming merge also preserves all 195 incoming paths; this manifest counts only deliberate corrections beyond that reviewed parent and retained existing correction branch.

Independent review must check complete candidate bytes, source provenance and original contracts; root reviews the combined diff twice, including the three-way merge and final post-hook bytes. Run the normal pinned Host production build and complete test type graph, affected Host files, actual Windows source/history/currentness cohort, original retained-probe debt controls, canonical script/Main typing and lint, format/whitespace, source-size and Team Provisioning guards as applicable. Preserve unsuccessful/resource-limited outcomes as unqualified; no stale compiled-output GREEN, compiler substitution, relaxed schema/assertion/timeout or new native budget. Do not mistake finite Windows port tests for physical Windows/Desktop qualification.

Use normal local commits and hooks, expected-head nonforced publication, then ordinary current-source CI. No manual workflow dispatch, rerun or cancellation. Merge only applicable correction/Goal PRs into Stage 1 after real required checks; keep #982 open, ready, unmerged and auto-merge disabled. No main merge, release, default-runtime activation or genuine provider invocation is introduced by this plan.


## 29 November 2026 amendment: align existing fixtures with actual preparation contracts

Status: proposed test-only follow-up; publish this reviewed amendment before changing the five test files below. The observed Creation-page job is 141191460420 at Goal ba6918c6375aadfe146a22190856106c445bd950. Its Main test typecheck failed before the UI fixture ran: 18 TypeScript diagnostics belong to exactly FOUR Main test files, not five. The saved original log is 64,530 bytes, SHA256 3e99815d599e57ab3082bd35d11196316ece96052f8cdff63b50704c80be04a7. The fifth file addresses separate observed Host test expectations; it is not another diagnostic from that Main typecheck.

The four Main originals were byte-identical between integration 38fb64bc21d8dc16389afb157b92ca94ae40897e and root 165814b81de7324b28f0b74d7e30d8923bd73113 when read. Preserve the incoming Goal and b02 changes when applying this amendment to the subsequently merged tree. Do not replace whole files from an older snapshot. This is source/design analysis, not an executed result for the current tree.

### Exact finite manifest

1. test/capturedSkills.test.ts
2. test/features/agent-backend/capturedWindowsSourceProofLifetime.test.ts
3. test/features/agent-backend/hostOpenCodeV2SessionCredentialDiagnostics.test.ts
4. test/features/agent-backend/nativeExtensionsNativeExtensionProcess.test.ts
5. packages/legacy-agent-host/tests/saved-team-model-probe.test.ts

Only these five existing tests and this existing plan are deliberate edits. There is no production, dependency, compiler, workflow, native budget or timeout change. Preserve the reviewed b49 production contracts, protected identity algorithms, original lifetime checks, guarded action-context handoff, current unavailable-target behavior and final Goal initialization/clone boundary.

### 1. Skills uses an actual prepared management target

captureSkillRoots now requires the existing fourth ExtensionManagementIdentity argument. Its real captureExtensionRoots consumer accepts a fresh protected ManagementTarget or an actual historical original; a fresh unmarked DTO is not valid authority. The fixture's current hard-coded selectionDigest/resourceId does not become valid by adding an argument.

Make the existing fixture asynchronous and prepare its actual Claude profile through the existing ProviderManagementCoordinator.prepareProfileTarget using the fixture's real temporary storage and original-currentness guard. Consume that real prepared target, including its selectionFingerprintKdf, through the existing SkillCoordinator managementTarget port; retain the actual selected-target/currentness checks and existing original argument when applicable. Do not fabricate a descriptor, nominal, legacy command, digest, root identity or native process. Retain the wrapped durable store, fence and exact beforeEffect/afterRoute seams used by the existing tests.

Await this setup at its existing callers, mark synchronous test callbacks async where necessary, and use Awaited<ReturnType<typeof fixture>> for the fixture-dependent helper type. Register each actual coordinator for cleanup before its first preparation await. Make the existing teardown asynchronous: await actual coordinator.close on setup or assertion failure and remove TEST roots in finally. Some Skills controls deliberately retain held durable rows; only the actual held-row-associated OpenCodeManagementError('held') is an expected close refusal. Unexpected cleanup errors still fail, and cleanup never changes a held record or claims a clean result. Preserve all existing filesystem, original receipt, no-replay, held outcome, import-byte, watcher and IPC assertions. Preparation may create the normal identity metadata in the TEST storage root; it must not create the absent Skills target directory or run a provider.

In the four-rootKinds case, pass the actual prepared Claude target into the deliberately incompatible Codex-root negative. Separately prepare the actual Codex profile with its TEST CODEX_HOME through the existing coordinator API and pass its actual target into the Codex positive. Do not make the negative pass because of an invalid placeholder target, or reuse Claude authority for the Codex positive.

### 2. Recursive filenames have an explicit UTF-8 overload

In capturedWindowsSourceProofLifetime.test.ts, add encoding: 'utf8' to the existing recursive readdirSync options. Keep the same sorted physical file census, stat/read operations and exact before/after comparison. Do not cast a string-or-Buffer union, drop entries or change the original physical replacement/header/retained-proof assertions.

### 3. Credential diagnostics retain real captured and prepared material

The observer is now the seventh argument to captureOpenCodeV2SessionCredential, so infer Phase from parameter index 6. A raw CapturedOpenCodeV2Key no longer has a digest. For each existing TEST auth-file scenario, retain the real OpenCodeV2CredentialScope capture and await PreparedOpenCodeV2Credential.fresh with its actual original-currentness guard. Take scopeDigest from that real prepared value.

Inject the real PreparedOpenCodeV2Credential class into the existing VM context, because the extracted production function performs its nominal check. Pass the prepared value as argument four, leave selectedKey and selectedFile undefined for this ordinary auth-file scenario, and pass the optional observer as argument seven. The helper may make its own real raw capture and must verify material binding normally. Do not pass the ordinary auth capture as a configured selected-key nominal or replace the preparation check with a mock.

Keep all 12 scenarios and all three observer modes. Preserve identical prepare-Promise reuse, original operation/disposal error identity and precedence, restored-object identity, exact phase order, currentness-observation equivalence across observer modes, one actual injected-client disposal and unchanged auth-file bytes. Include the new awaited preparation within the fixture's existing temporary-root cleanup boundary. Keep the real cryptographic preparation and the existing native-client substitution; no native transport runs.

### 4. Native Extension Process receives the real target before its existing process seam

The current constructor takes ManagementTarget as argument four and the existing CapturedProcess factory as argument five. Make this fixture asynchronous, prepare the exact captured Claude profile through the real ProviderManagementCoordinator against a dedicated TEST storage root and its original-currentness guard, and pass the resulting target in that position. Preserve the existing process-port injection as argument five.

Retain every current executable/cwd/scope/target assertion, the owner and physical-directory replacement negatives, once-only dispatch, release/unknown distinction, late-revocation behavior and bounded diagnostic-output control. Register the preparation coordinator and the actual NativeExtensionProcess for cleanup as soon as they exist; await both owned cleanup paths even on setup or assertion failure, then remove the TEST roots in finally. Preserve the deliberately unconfirmed process-close result; teardown does not turn it into a physical release. The real target preparation performs no provider launch. Do not suppress target validation, add a cast, manufacture an old command or replace the native process wrapper under test.

### 5. Host expectations distinguish first failure from retained identity loss

The independent source analysis is recorded in checkpoints/provider/20261129-restored/saved-team-windows-expectations-r1/REVIEW-R1.md, SHA256 edf4634b8ff4f6b3b5905e8fc987a93b13b9812eb3069ef4745a61f30ce6e1b5. Two observed failing Host cases contain three exact expectation sites:

- Physical configuration-directory replacement: expect ManagementCommandError code held. PreparedManagementTargets compares the actual captured physical coordinates; replacement is loss of that original. Keep the preceding positive read, the exact completed cancelContextual result, runs === 1 and all following controls.
- In each of the two repeated-inspector blocks in assertRetainedProductRosterTransfer, preserve identity equality with the injected Error on the FIRST assertCurrent call. Change only the SECOND call on that same inspector to expect code held. inspectMemberModelReadiness retains refusalObserved after the first failure and refuses before another timing observation. Keep the existing timing/observation counts and all surrounding error and no-effect assertions.

Do not alter production error classification, reset the retained inspector, repeat preparation or introduce retries. Keep every adjacent b02/Goal journal, template, PATH and initialization correction.

### Qualification and publication

First independently review the exact candidate against the actual merged originals and this amendment. Apply only the five test changes after normal publication of the reviewed plan. The historical Main compiler failure and the separate actual Host failures are the baseline evidence; an import, setup or stale-build failure must not be reported as a behavioral regression.

Root then runs the canonical pinned Host build when required by these imports, the unchanged complete Main test typecheck, the four affected Main Vitest files and the existing saved-team-model-probe cohort with their normal deadlines. Use the current supported Node/runtime and the normal Host test path, not a substituted compiler or stale dist. Confirm that setup reaches the original assertions; clearing TypeScript diagnostics alone does not qualify the real prepared-target fixtures. Do not add casts, ignore diagnostics, weaken schema checks or change test/native timeouts to make the gate green.

Run the normal scoped formatting/lint/type and applicable source-size/provisioning gates, preserving unrelated source formatting and existing production caps. Commit through normal hooks and publish with expected-head nonforced verification, then rely on ordinary current-source CI. No manual workflow rerun/dispatch/cancellation, new provider invocation or claim of Desktop/native qualification is introduced here.

## Current-code CI compatibility implementation appendix R1

# Finite current-code CI compatibility amendment — R1

This is a plan before implementation, against actual combined code 50ac6378eac8c82f3ef98b6879e9cd6b62642e7f and published C plan 9037da947c663b637464e61eb20b40cac68046c9. It supplements the already published five-test fixture plan 895a1d9f3a73bb0bd0f171b378b889eb9d7985fb. No production policy, compiler configuration, assertion outcome, timeout, dependency, new module or native invocation is authorized by this amendment.

## Evidence and exact edits

The root canonical Host test typecheck, Node24.21.0 / pinned TypeScript7.0.2, reports eleven diagnostics in five existing test files. Full receipt: root-20261129-restored/five-fixture-qualification-r1/host-test-types.log, SHA256 de88351df715b56b77ca9e077797376d0ecf51522cf647de0e16cd5aea0a1950. Main complete typecheck exited137 without a result; it is not a passing gate and is not evidence for changing compiler limits.

1. packages/legacy-agent-host/tests/opencode-v2-host-spi.test.ts: replace the single process.listeners(custom diagnostic event) call with the already imported official getEventListeners(process, same event). Keep the actual onceListener absence assertion and all hostile observer controls. The Node process overload accepts Signals here, whereas getEventListeners has the correct EventEmitter event interface. No listener is changed or simulated.
2. packages/legacy-agent-host/tests/passive-driver-close-diagnostics.test.ts: give the expected array at the existing deepEqual assertion its actual Entry[] type. The generic assert currently narrows the actual entries to {epoch:number}[] through an inferred spread, making four subsequent real fields inaccessible. Keep deep equality and every outcome/stage/deadline assertion; add no cast of the actual capture or fabricated field.
3. packages/legacy-agent-host/tests/runtime-team-bootstrap-profile.test.ts: give the owned cleanup list an explicit structural type of its four actually consumed resources (Host, input, output, readline), removing its ReturnType<open> inference cycle. Keep actual returned raw/call methods and both lifecycle cases; retain registration before teardown and original cleanup.
4. packages/legacy-agent-host/tests/runtime-team-host.test.ts: retain one actual runtimeMemberProfileSchema import and the existing OpenCodeMemberProfile type import; remove only duplicate schema binding and the unused attachLaunchReadiness import. Keep the used modelReadinessMechanismDigest import and all Goal/578 test bodies.
5. packages/legacy-agent-host/tests/saved-team-model-probe.test.ts: remove only the second identical PATH:f.root entry from the same physical-directory test environment. The effective runtime value remains exactly f.root. This supplements, and does not replace, the three reviewed held expectations. The separate missing native-file-witness failure found in execution remains unresolved; this amendment does not authorize weakening it.

Root's scoped fast lint found two import-order violations and the predeclared RuntimeSourceIndex cleanup slot in capturedWindowsSourceProofLifetime.test.ts. Apply only ordinary import sorting in that file and nativeExtensionsNativeExtensionProcess.test.ts. Give the former cleanup slot its explicit initial undefined value so its intentionally registered-before-preparation lifetime is preserved; do not move cleanup registration below an await or silence the rule. These two files already belong to the five-test plan.

Two existing finite scenario helpers have a stale strict pattern. Actual teamLaunchModelProbe delegates to PreparedTeamModelIdentity.token, whose new preparation token is team-probe-v2-<32 lower-hex salt>-<64 lower-hex fingerprint>. Current scripts/legacy-agent-host/desktop-emulated-import-ui.ts:19 and tools/owned-process-broker/nativeEmulatedSourceReadiness.ts:127 still require only team-probe-<64 hex>. Change these TWO assertions to the exact new v2 pattern, not an optional v1/v2 union or broad string predicate. Preserve configRevision equality, the actual receipt/group joins, completed/ok/released checks, exact one native input per probe and all effect assertions. These helpers assert newly prepared probes, not historical replay. Full source/log evidence is frontend/20261129-restored/ci-ba691-three-jobs-r1/REVIEW-R1.md, SHA256 769bb2150da8f9bb6d8b07e2ee980b1dfe7e228595ba47d6bf0eea141571e994.

The distinct capturedOpenCodeLaunchTransfer positive ready=false is not diagnosed by these pattern changes. The native Linux credential namespace mismatch and Windows post-ACK timeout remain separate current investigations, with no outcome or budget change here.

## Qualification and publication

Root and one independent agent review the exact finite changes. Publish this plan through normal hooks and exact-tree expected-head CAS before applying its new code hunks. Format only touched files with the canonical formatter, run strict scoped lint where configured, current Host build and entire Host test typecheck, then the affected existing finite tests under their original runtime and timeout. Reuse the completed 52-pass Main cohort only for unchanged bytes; changed files require their relevant checks. Run current full Main typecheck when the actual environment can complete it; retain an interrupted attempt as inconclusive. No compiler fallback or uncaptured dist result qualifies the source.

The seven newly enumerated existing paths are five Host tests and two script/tool helpers; no test module is created. The two import/lifetime cleanup edits are already among the five-test plan paths. This finite CI repair is tracked separately from the C implementation union; original C component literals and historical matrices are preserved verbatim. Full native, whole-C and final PR gates remain pending.

## Current finite CI, witness and integration follow-up R2

These literal source-reviewed corrections preserve the original qualification gates. Publication is not a build or behavior PASS.

<!-- BEGIN EXACT C-FOLLOWUP-01 sha256=7e59e529524b6ff0d8b22659a4e7898e6a197b949f6f41d756bfce5b2f56e3a1 -->
# Finite follow-up implementation amendment R2

This is a new reviewable additive amendment before implementation. The current local parent is e76294ed17d11fe3b9f2fdf306fbd74b0da77a9b, published as bc5a279661b5a14cdef499c29393853eb504a615. Root is the sole repository applier, runner and publisher. The original 18 source matrices and 17 design/qualification literal embeddings remain unchanged. No result below qualifies an unapplied candidate.

## Existing native observation helper: cohesive cap repair

Root's ordinary formatting of the already approved CI compatibility correction exposed tools/owned-process-broker/nativeEmulatedSourceReadiness.ts at 960 physical LF. Move its complete final readEmulatedCodexReadinessObservation function, including its TEST-only completed-exit observation comment, byte-for-byte into the EXISTING tools/owned-process-broker/nativeEmulatedSourceCold.ts. The destination already owns the finite cold source lifecycle scenario. Add only its actual lstatSync/readFileSync imports there, remove the now-unused lstatSync from Readiness, and re-export the function from Readiness so all scenario call sites preserve their current API. The function body, unknown fallback, complete field checks, evidence interpretation and bounds are unchanged. Both files already participate in the source fixture fingerprint. There is no new module or observer owner and no dependency cycle: Cold imports the scenario Job only as a type.

The existing runtime-team-host.test.ts actual-source VM regression reads this function from a URL and executes that real export. Change ONLY that reader URL to nativeEmulatedSourceCold.ts. The separate poll-budget source reader remains pointed at Readiness. Preserve every positive/negative assertion and source execution, without copying the function into the test. Apply normal formatting and the unchanged 800-physical-LF/139-frozen-exception source guard. No whitespace compression, new exception or formatter rollback is permitted. A remaining over-cap result remains a failure.

The separate readEmulatedSourceActionProbe legacy unkeyed selectionDigest expectation remains a known unqualified mismatch with the current PreparedTeamModelIdentity producer. This move does not relax or remove that assertion. Its eventual correction requires a separately concrete exact producer/consumer join and real positive/negative verification. The prospective OpenCode preflight failure likewise remains open; incoming Goal5316529 adds diagnostics but is not evidence of a repair.

## Host-only source issuer placement

Independent DAG inspection found that runtimeSourceGrantAuthority.ts is reachable from Main through the shared owned-process exports. Keep pure authority/family/selection/legacy/lineage calculations there. Move only the actual installed issuer, factory, private brand and genuine-capture assertion implementations into the EXISTING Host-only composition/readProfile.ts, which already owns the G2 strict raw-profile parser and under-lease physical installation. TeamHost and Host RuntimeSourceIndex use the actual runtime exports from readProfile. Type-only aliases/re-exports may remain where erased. Main must not gain the full Host parser or a RuntimeSourceIndex owner through this shared leaf.

The factory still enforces the real writer lease, true physical-capture nominals and roles, full strict parsed raw-profile equality (including Codex transforms), copied original profile, currentness and sticky source loss. A structural DTO, arbitrary callback or type assertion cannot replace those proofs. The SDK-free shared profile reader and pure grant helper remain the Main boundary. This is an internal factoring within already counted C edit paths, not a new authority, capability, registry, header, wire field or fallback. The provider's r3 candidate supersedes only its unapplied r2 full-parser-import draft. Root composes the precise readProfile overlay with G2, then checks the real dependency graph, build/types and existing authority regressions.

## Exact additional source accounting

The TeamHost catalog factoring candidate adds the existing createHostTeamLifecycleComposition.ts to core C: the prior amended 269 unique /236 planned edit paths become 270/237. Frozen historical counts and matrices remain verbatim.

The missing-witness candidate's statement that all three production files were already in core C is incorrect. Only prepareTeamModelReadiness.ts was listed there. openCodeProbeAccount.ts and PreparedModelReadinessSource.ts are two additional EXISTING production files, and opencode-retained-account.test.ts is one additional EXISTING test. This explicit source-verified override governs accounting; the actual original R1 candidate text is retained as evidence, not silently rewritten.

For an exact combined implementation inventory, record the finite CI compatibility and follow-up paths separately from core C. Their deduplicated union includes the existing five fixture corrections, Host typing/import corrections, native helper regex and this cohesive helper move, the two cold fixture producer repairs, and the three missing-witness seams plus existing retained-account tests. Do not relabel historical matrices or pretend new source modules were created. Calculate the additive combined counts from actual path membership rather than assuming that a component mention is already an edit.

## Integration and qualification

Incoming Goal5316529 has ba6918 and578d0a0 parents; our branch already includes both plus independently reviewed parity corrections. Perform a normal three-way merge after preserving current owned edits. Resolve exact conflicts in the two equivalent readonly Runtime recipe association helpers and related tests without discarding either branch's accepted witness, cold readiness or actual-source controls. Keep the stronger real accepted-file setup and direct missing-target negative from Goal, the legacy-upgrade negative from root, and the relevant protected-template fixture preparation joins. Preserve root R5, Stop, Cross-Team, OAuth/import/order corrections and all published plans. External Goal worktrees remain read-only.

First run canonical current-source Host build, complete Host test typing, scoped lint/format and real source cap. Then run existing saved-team-model-probe and opencode-retained-account cohorts and the finite actual bootstrap/cold fixture regressions. Execute Main OpenCode positive diagnostics and relevant Windows/source tests on the actual integrated output. Existing deadlines, compiler, native budgets and credential authority remain unchanged. Main full typecheck was killed137 and is inconclusive, not a semantic result; do not repeat unchanged resource-killed work without a concrete changed condition. CI proceeds ordinarily without manual reruns, cancellation or new native authorization. Report every remaining failure separately and continue independent implementation.

<!-- END EXACT C-FOLLOWUP-01 -->

<!-- BEGIN EXACT C-FOLLOWUP-02 sha256=fbb1b57c5894467e8906eb798157368add1a46f36ae189e20a20577478ced26f -->
# Missing native file witness: bounded retained-account correction R1

Status: new off-repository source/test candidate, requiring independent review and normal publication of this amendment before repository application. No compiler, test, formatter, native call or execution result is claimed here. Code baseline is 50ac6378eac8c82f3ef98b6879e9cd6b62642e7f; the four current source files matched that baseline when captured.

## Actual defect and unchanged historical branch

Root's fresh saved-team-model-probe run executed 37 tests: 36 passed and one existing missing-native-file-witness assertion failed because capturePreparedModelReference resolved. The separate four Main files passed 52 tests. Source evidence is REVIEW-R1.md in the adjacent missing-native-file-witness-r1 checkpoint (SHA256 183b1e001018ab8880adf6da0d96878158ccea7460cce9e8f34cb78b0bb85ea8). The failure is an operational admission hole, not a reason to relax that assertion.

The actual protected completed probe may have selectionFingerprintKdf but no readiness evidence, no readinessScope.accountDigest and no nativeFileKeyWitness. Those omissions currently make prepareRetainedOpenCodeProbeAccount return no account before inspecting the actual selected configuration. Both prepared-reference readers also skip source/account inspection using the same optional receipt fields. An actual selectedFile therefore bypasses the existing missing-witness refusal. An actual unmarked historical metadata-only row remains its separate zero-preparation branch.

## Exact finite edits

1. packages/legacy-agent-host/src/composition/openCodeProbeAccount.ts: restrict the no-account early return to actual unmarked historical originals. A protected original always consumes the existing real prepared target and captures/prepares its actual source. If that real account remains deferred, enter the existing synchronous account inspection bracket with that same original and prepared value, reaching the existing selected-file/witness validator; then refuse any still-incomplete result. This extra inspection is only on the incomplete branch. Existing accepted-file and ordinary no-file preparation algorithms, KDF descriptors, provenance/retirement and full-original checks stay unchanged.
2. packages/legacy-agent-host/src/composition/PreparedModelReadinessSource.ts: refuse issuing/caching a protected source if its retained-account preparation returned no account. Keep metadataOnly/captureMetadata exact for actual unmarked historical rows.
3. packages/legacy-agent-host/src/composition/prepareTeamModelReadiness.ts: both ordinary prepared-reference inspection and historical native-Restart inspection use an actually prepared account whenever present, even when no account fields were persisted. Preserve the existing withAccountRead bracket, timing observation placement, currentness/provenance and monotonic retirement rules. The actual ModelProbeOwner reference projection still hashes only the same saved fields, so this private source guard adds no receipt field and changes no historical metadata/reference bytes.
4. packages/legacy-agent-host/tests/opencode-retained-account.test.ts: add controls in this existing cohort for the exact unmarked metadata branch with zero KDF/header writes; a real protected no-file positive with omitted evidence, then actual auth-source or full-original loss; and a real deferred selected-file original missing both optional account evidence and witness. Retain every old test body. The existing saved-team-model-probe missing-witness negative is unchanged and remains the real higher-level regression oracle.

There is no new module, nominal class, owner, schema, native operation, deadline, timeout, field algorithm or fallback. The three production files are already inside the published C component scope; this finite correction is separately reviewed before applying it. The fourth path is an existing retained-account test, not a new native fixture.

## Required root qualification

First inspect the exact candidate and patch against the actual integrated originals; preserve concurrent Goal/b02/578 and S1/G3 changes by exact hunks. Publish this finite amendment before applying production. Root then performs the canonical changed-source Host build and the existing saved-team-model-probe and opencode-retained-account cohorts. Preserve the accepted native/local/initial file-witness positives, historical metadata bytes, no-file positives and actual Restart retirement controls. New assertions must reach real prepared targets/accounts rather than fail during setup. A stale dist, import error or resource-killed build is not a behavioral result. Normal scoped formatting/lint/source-size and existing hooks remain required; no native rerun is requested.

<!-- END EXACT C-FOLLOWUP-02 -->

<!-- BEGIN EXACT C-FOLLOWUP-03 sha256=0d492b1147c0ab3e276bbe5fca2edc06669f17d76f327f454095499948ff484c -->
# Finite 578 cold-fixture producer repair — R1

Status: source-reviewed candidate before repository implementation. Root must append and publish this finite amendment before applying the two test hunks. The candidate is based on actual current canonically formatted test bytes after the import/type fixes; exact base/candidate hashes are in MANIFEST-R1.json. It does not replace the immutable 50ac S1 candidate baseline.

## Actual failures and exact correction

The current Host affected-cohort receipt at root-20261129-restored/finite-ci-compatibility-qualification-r1/host-affected.log reports five failures: two lifecycle checks and three calls to legacyAbsentKeyRuntimeFixture. These fail at fixture setup before the cold behaviors under test. The executed receipt is evidence for the failure location, not a passing result for this new candidate.

For runtime-team-bootstrap-profile.test.ts, the public team.lifecycle.read route delegates to HostProjectTeamLifecycle.read. Its exact projection contains kind, revision, deletedAt and cleanupPending; only the internal TeamLifecycleTransitions.view includes deleted:boolean. The fixture currently reads nonexistent before.deleted. Assert actual public deletedAt is null for active and a nonempty string for trashed. Preserve cleanupPending=false, the entire cold response equality, same retained Runtime binding, owner members/grants, unchanged raw selected profile, omitted launchPolicy and zero provider calls. No public field or production behavior changes.

For runtime-team-host.test.ts, legacyAbsentKeyRuntimeFixture already runs the actual ModelProbeOwner against FileManagementCommandStore, waits for its completed/released markerless original, and obtains the actual canonical captureReadinessReference. It also captures the real live TeamLaunchOwner and TeamOwner. The missing step is a real attachModelReadiness call: the helper reads readiness.consumers even though no readiness attachment was ever produced.

Before freezing the original launch bytes, select the actual durable launch definition member and require its binding/baseConfigurationDigest/configurationDigest/configRevision. Enter the real owner.withLaunchAuthority control fence and call the same live launch.attachModelReadiness with that actual selected member, the actual accepted probe reference, existing original runtime.open command/payload, and actor digest from the real principal/revision. The nested callback consumes only the already-held control fence; no arbitrary authorization or fabricated successful readiness is supplied. The cutoff is the minimum of the actual original reference expiry and saved readinessScope cutoff; no budget is renewed. Keep the probe reference markerless and do not manufacture initialProfile or a new probe.

Read back the resulting real launch record, require the exact single accepted group reference and actual consumer, then preserve all existing cold restart/seal retirement, original bytes restoration, absent Runtime record, zero pre-open allocations, exactly one historical probe, actual factory/account consumer checks and pending source/Stop refusals. No readiness object is directly fabricated, no current product guard is disabled, and no native invocation is added by this finite repair.

## Scope and gates

Only two already-existing test paths change. No production API, schema, method lane, source module, dependency, timeout, native budget or current ownership rule changes. The exact source repair joins are TeamLaunchOwner.attachModelReadiness and attachLaunchReadiness, HostProjectTeamLifecycle.read and the existing strict launch/probe codecs. The whole-C/S1 plan remains unchanged.

Root reviews and publishes the amendment, applies precise hunks to its actual current test bytes, runs canonical formatting/lint and complete Host test typing, and runs the relevant existing cold fixture cases against current Host output under unchanged timeouts. Report observed results without substituting the previous 209-pass cohort or claiming this candidate has already passed. No local execution was performed by the coordination agent.

<!-- END EXACT C-FOLLOWUP-03 -->

<!-- BEGIN EXACT C-FOLLOWUP-04 sha256=57d6902a127b4155520c287348a1c2943ab7b04e1bf490e2736bcd6013d1158b -->
# TeamHost saved-catalog bootstrap factoring — finite implementation amendment R1

Status: off-repository candidate against the actual root G2 TeamHost candidate and the current existing lifecycle module. This is a cohesive source move to satisfy the unchanged 800-physical-LF gate. No repository edit, formatter, compiler, test, native process, hook or publication was run by this candidate. Root remains the sole applier and runner.

## Exact scope and reason

Root's canonical-format census found the G2 TeamHost candidate at 935 physical LF. Move the complete contiguous block from `const attachTeam` through `registry?.restore(); imports?.restorePublished();` into an exported `createHostTeamCatalogComposition` factory in the EXISTING `packages/legacy-agent-host/src/composition/createHostTeamLifecycleComposition.ts`. `packages/legacy-agent-host/src/composition/TeamHost.ts` remains the startup owner and invokes that factory at the same point after lifecycle and WorkSync construction, before Runtime construction. The destination is one additional existing production edit beyond the recorded C union; it was not present in the exact R2 path ledger. Add it through this finite amendment without rewriting the historical matrices. No production/test module, durable record, map, queue, identity owner or exception is added.

## Preserved construction and authority

The moved block keeps this exact order: attach the static profile Teams; create the stopped-import composition; create the existing attachment composition; construct the registry if the profile permits creation; restore that registry; restore published imports. It returns the same imports, registry and attachments. It does not clone definitions or move the single guarded Goal definition clone out of RuntimeTeamInitialization.

The factory receives the same full copied profile, teams Map, lifecycle stores/retirement, currentness guard, lease writer guard, captured cross-Team source predicate, input preflight and review-default directory. These are the actual existing composition ports. The existing TeamOwnerStore creation, namespace checks, duplicate/case-insensitive name checks, retired-Team filtering, dynamic saved-definition comparison, owner/principal roster read, stored members/grants/settings projection and import context validation stay exact. The existing lifecycle factory still owns its one stores Map and cleanup/backup state. The new export receives that holder; it does not construct another one.

Runtime remains a getter. Both roster-edit validation and conversation reads resolve the same live Runtime at invocation time; they do not capture the initially undefined value. The registry additional-catalog callback closes over the actual local imports created before registry construction. The lifecycle importer callback in TeamHost continues to resolve the returned imports. The bounded source trace shows that bootstrap restore invokes retirement/attachment callbacks, while the lifecycle importer is invoked by the existing backup resource reads after construction; this factoring does not invoke it during the factory call. The two restore calls use the already-initialized local imports directly. No additional readiness event or deferred bootstrap queue is introduced.

All TeamHost text beginning with `// Saved configuration survives` through EOF is byte-identical to the input G2 candidate. Consequently Runtime construction, server/native-custody construction, the explicit startup kick after the server exists, methods, cleanup and catch paths are untouched by this patch. The reviewed S1 cleanup/drain change remains a separate precise hunk; this move is not evidence that the old unconditional lease-release finally is correct.

## Candidate evidence and qualification

The adjacent manifest records exact input and output SHA256 values and complete candidate files. The actual moved block is 106 physical LF. The input G2 TeamHost is 746 raw LF and this candidate is 644; the current lifecycle module is 148 raw LF and its candidate is 281. These raw counts are not the final formatter result or a cap PASS. There is no line compression. Root must apply ordinary formatting to the combined G2/S1 result and run the unchanged source-size guard. If meaningful formatting still exceeds 800 LF, retain the hold rather than reduce whitespace or add an exception.

Use the already counted real `packages/legacy-agent-host/tests/team-host.test.ts` and `packages/legacy-agent-host/tests/runtime-team-bootstrap-profile.test.ts` controls to preserve actual saved/static/dynamic Team initialization and active/retired cold profile behavior when the combined code is qualified. Keep the separately reviewed five-fixture correction and its actual original-readiness producer. This mechanical move adds no new test path or synthetic owner. The normal Host build, relevant existing test/type graph and canonical lint/format/guard steps remain root's qualification work; no result is asserted here.

Publication gate: independently review this exact move, append the single existing-path amendment to the current C documents, and publish through normal hooks before applying this additional destination hunk. The two complete files and unified patch are reviewable now; no other C design is reopened.

<!-- END EXACT C-FOLLOWUP-04 -->

### Finite follow-up R2 implementation observation

Applied the reviewed missing-witness three-seam repair, four actual retained-account controls, real cold fixture producer corrections and unchanged helper move. Current scoped lint PASS and production-size guard PASS (800 LF /139 frozen exceptions). The actual-source Codex completed-exit plus four deadline regressions passed5/5. Six existing Host test files retain their original layout after exact equality of ordinary formatter output proved that no reviewed code/assertion changed; no production formatting was reverted. The existing preparationOrigin variable receives an explicit undefined initializer because its first guard runs before later origin capture; moving that declaration to const would introduce a temporal-dead-zone failure.

The fresh canonical Host build under Node24.21.0 and pinned TypeScript7.0.2 ended137 after4.522s when observed available memory had fallen to approximately1.9GiB. It is inconclusive. Changed Host witness/cold behavior and complete current-source typing remain unqualified; no dependent behavioral run uses stale output. Root continues exact source integration of incoming Stage1 3b6e5aa and Goal2a2c2b6 while ordinary CI runs. This commit is reviewable implementation, not an integration-merge or release acceptance.

## Additive source integration amendments R3, R4 and selected-template wiring

These exact literals record additional source/design work after the published R2 plan at 0f1eb141b51306833858ff12463d247ccf0d1a96. They do not qualify code or execution. R3 adds one existing fixture-composition source path; R4 adds seven finite lint-correction paths; selected-template wiring promotes one existing preservation path and adds one existing Create coordinator. Historical literal bytes, source matrices, package scripts and recorded observations remain unchanged. Actual selected-source preparation, normal local merge/hooks and current matching build/type/test/CI evidence remain required before integration acceptance.

The separately reviewed launcher observer hunk forwards the same trusted request context and returns the actual qualifier reply before native-job bookkeeping. It adds one raw LF to the R3 scenario draft (791 to 792); the Profile helper draft remains 454 raw LF. These are unformatted source counts, not a source-size PASS. The ordinary Claude/Codex target recipe remains unchanged; integrated G2/P5 must preserve that branch rather than accidentally route it through the strict legacy original-row bridge.

<!-- BEGIN EXACT C-FOLLOWUP-05 sha256=8bed843bc611826fa723f80e50be781961079cd1796e4c5bed577b4a38afd7d4 -->
# R3 additive G2 native fixture composition amendment

Status: reviewed-source candidate only. No repository application, local hook, formatter, typecheck, build or native execution is claimed. The currently published C plan remains commit 0f1eb141b51306833858ff12463d247ccf0d1a96 until this amendment is published through the normal local-hook and expected-head flow.

## Concrete need and cohesive placement

The exact Goal 2a2c2b67a8b0b16e12ac83c5f6c574ab795a4151 nativeEmulatedSourceScenario.ts has 793 physical LF (blob 3073ffb3852dd6bf386c62b0b05cd600bc3d60f7). Installing its real Desktop/raw-profile holder and deriving the distinct retained management target produced an unformatted 803-LF draft before the private source-family marker. That draft is not admissible under the unchanged 800-LF guard.

Place the complete source-installation and private management-selector capture in the existing nativeEmulatedSourceProfile.ts fixture composition module (blob c1d7cc92160ad9df2b4f354a3601aadbc6e79708, 426 physical LF). The scenario calls this operation at exactly its current descriptor-read point, after the existing TEST OpenCode configuration file is written. The fixture file owns this immutable selection construction; the scenario retains the actual client, jobs, deadlines, action sequence, observations, lifecycle and final cleanup. This adds no module, ownership layer, header, writer lease, native process, RPC or execution budget.

## Exact implementation contract

The helper loads the actual retained Desktop descriptor, selects its original management row, obtains that row's actual RetainedDesktopOwnerOriginal, refuses its absence and captures the grant from that original row plus the same holder. It returns descriptor, holder, grant and the private management-target projection.

For fresh OpenCode, management identity is runtimeSourceManagementTargetId(grant.targetId, {kind:'source', sourceId, revision, profileId, configRevision}) from the already validated published source. Require a real non-null revision; the strict leaf also requires exact runtime-source:<revision> labels. Attach the private targetIdentity {version:1, kind:'source-family'} through the existing named CapturedProviderManagement options. This is not a runnable proof or a new Host/renderer wire authority.

Claude and Codex retain their prior management target recipe and omit that marker. Do not infer a historical OpenCode recipe from a missing marker in this fresh producer, try alternative hashes, synthesize a descriptor row for new authority, or replace the independent stored-source guards.

Pass the SAME owner original to captureMainWindowsCustody and the SAME sourceInstallation to CapturedHostClient. The helper receives no Main writer lease or Host issuer. The original scenario order, actual validated source, ordinary source methods and all cleanup evidence remain intact.

## Exact additive scope

New edited existing path: tools/owned-process-broker/nativeEmulatedSourceProfile.ts, disposition edit-production, component g2, pathKind tool-source, normal 800-LF guard, no exception. The already counted scenario path remains edit-production. No other path is promoted by this amendment.

After R2, core C has 270 unique paths and 237 edit paths, including 166 production edits. R3 makes these 271, 238 and 167. Including the separately counted finite corrections, the combined surface moves from 284 unique / 251 edit / 171 production edit paths to 285 unique / 252 edit / 172 production edit paths. Combined remaining dispositions stay 71 tests, 8 documents, 1 workflow, 24 dependencies and 9 preservation paths. New production modules, test modules, workflows and exceptions remain zero.

Preserve the 18 historical source matrices, 17 original literal embeddings and all R1/R2 literal bytes, hashes and recorded offsets. Append an explicit R3 role/count override and this reviewed literal to the existing reconciliation plan, manifest, qualification record and b49 integration plan. Do not rewrite historical statements to pretend this path was already counted.

## Delivery and qualification

The private cohesive draft currently measures 791 physical LF for the scenario and 454 for the existing profile fixture. These are raw-source measurements, not formatter or guard results. Verify the complete current local files after reconciling the normal Goal merge, rather than applying whole immutable-baseline files over newer fixes. Current Goal f3131673ca524a2d4ba582cdc6fa96865c6427f3 adds the Stage 1 test/import and documentation corrections; its production source is unchanged from 2a2c.

Before repository application, independently review this amendment twice, hash the exact text, publish its normal-hook commit with nonforced expected-head verification, then apply only the reviewed cohesive hunks. Check exact formatter output, unchanged 800/139 source-size policy, original tool/source type graphs and existing Main/Host source-proof cases after a fresh matching Host build. Require normal current-source CI evidence for any Windows execution; do not dispatch, rerun or consume new genuine/native budget. A source comparison, old build or empty-step failed CI job is not a successful execution.

The local executor is unavailable. Private V8 drafts are not an applied or qualified result. Local merge completion, ordinary hooks, canonical checks, matching artifacts, publication and integrated acceptance remain open.

<!-- END EXACT C-FOLLOWUP-05 -->

<!-- BEGIN EXACT C-FOLLOWUP-06 sha256=8bb95d7eddfe135b485fbf364326891d4f344e0961452ac6d6c604be16a491ff -->
# R4 finite current-source CI corrections

Status: private source-reviewed scope; no repository application, hook, formatter, typecheck, build or test execution claimed. This is additive to the separately reviewed R3 fixture-composition amendment and requires the same ordinary local-hook publication before any new-path code edits.

## Actual evidence and limited corrections

Actual run 46200624065 on immutable Windows PR head e047d67a32a8c8e5591662fda0ba88e040a95811 produced completed step logs: renderer lint job 141197931488 reported one error; features lint job 141197931492 reported eleven errors; Host workspace test job 141197931639 reported three failures. The latest observed Goal source f3131673ca524a2d4ba582cdc6fa96865c6427f3 has been read by exact file/blob. Failed jobs with no executed steps are not source evidence and are excluded.

Keep the existing lint configuration and compiler. Correct only the nine existing files named below: five import-sort sites, three redundant non-null assertions and four semantic-preserving style corrections in CapturedProviderOAuth. Count twelve lint diagnostics, not twelve distinct files.

- src/renderer/components/team/teamSessionHistory.ts: Remove CI-confirmed redundant non-null assertion on narrowed legacy selection.
- src/features/agent-backend/contracts/groupChats.ts: Sort existing type imports under unchanged simple-import-sort.
- src/features/agent-backend/contracts/operations.ts: Sort existing imports under unchanged simple-import-sort.
- src/features/agent-backend/main/adapters/output/projectBackendResult.ts: Sort existing imports under unchanged simple-import-sort.
- src/features/agent-backend/main/adapters/output/projectTeamSessionHistory.ts: Remove CI-confirmed redundant non-null assertion from existing log projection.
- src/features/agent-backend/renderer/createHostCrossTeamApi.ts: Sort existing imports under unchanged simple-import-sort.
- src/features/token-usage/main/infrastructure/__tests__/CodexJsonlUsageImporter.test.ts: Remove CI-confirmed redundant non-null assertion from existing event fixture.
- src/features/agent-backend/renderer/createHostGroupChatsApi.ts (already counted edit-production): sort its existing external imports with the actual configured formatter/linter.
- src/features/runtime-provider-management/main/adapters/output/CapturedProviderOAuth.ts (already counted edit-production): change the object alias PreparedOAuth to an interface; split pending.directResult assignment from its return; preserve immediate synchronous preparation admission and early observation of the same preparation promise while satisfying no-try-promise; split pending.creation assignment from its await. Do not defer prepare behind a new microtask or journal read, replace captured promises, add suppressions or change cancellation/replay semantics.

## Existing Host failures: preserve incoming fixes, repair one retained witness

The MCP continuation failure was on old test blob f352bce9396add9b86a5551ab53c6bd16152e1db, which issued the comment as human. Incoming blob 03d6d8a93e47490467218843125dfdad72829cb0 issues it through the actual task owner alice and checks completed before capturing commentId. Keep this path's existing preservation role and run the real current test; no new MCP implementation or fixture change is justified by the old failure.

The qualified-model transition failure was on old test blob 79911cf3, which omitted authWitnessKdf required by the exact tested transition. Incoming model-selection-contract.test.ts blob f98bd46cc383213ce2894e799e2e19b31ebcb00a includes actual authWitnessVersion:2 and authWitnessKdf. The current transition does not read the outer credential fingerprintKdf, which remains optional in that separate command schema. Do not add an unrelated KDF marker or claim current PASS from source inspection.

The native cross-provider Create fixture now uses an actual prepared account, selected target, original guard and captured origin. Its current blob 525c3ec8a9f17655049b7a927d479c962be99a09 still returns account only when hasAccount() is true. In this already-counted test path change only `return { prepare, account: account?.hasAccount() ? account : undefined };` to `return { prepare, account };`. A prepared observation of an absent selected file remains a real witness; preserve it through admission under the already-committed production missing-witness fix. Non-OpenCode still has undefined account. Keep the actual guard, probe, native factory ordering and cleanup assertions. This does not assert the old failure had only this cause.

In the already-counted Create fixture moved to tests/fixtures/runtime-source-selection.ts, preserve the same actual prepared account with the same one-line projection change. The raw whole-function movement copies and all fourteen test bodies remain preserved; this additional candidate hunk carries no new path or test count.

## Exact additive ledger

The seven newly edited existing paths above add six production edits and one test edit, all within the separately tracked finite-correction surface. The OAuth and GroupChats paths already belong to core C; the native Create fixture already has edit-test disposition. No new module, workflow, exception, runtime owner or native execution budget is introduced.

After R3, core C remains 271 unique paths / 238 edit paths: 167 production, 62 tests, 8 documents, 1 workflow, 24 dependencies and 9 preservation paths. Combined C plus finite corrections changes from 285 unique / 252 edit to 292 unique / 259 edit: 178 production, 72 tests, 8 documents, 1 workflow, 24 dependencies and 9 preservation paths. Six plus one is seven; 178 + 72 + 8 + 1 = 259 and 259 + 24 + 9 = 292.

Preserve all 18 historical source matrices, 17 original literals and R1/R2 bytes/hashes/offsets, plus the separately reviewed R3 literal. Append an explicit R4 finite-path/count override and exact reviewed text to the same existing plan, manifest, qualification and b49 documents. Historical results remain attributed to their actual source.

## Qualification and delivery

After environment recovery, read back current merge state and off-repository candidates; finish the normal Goal merge and integrate f313. Check current exact source before applying the minimal hunks. Run actual configured import autofix/formatter only on the listed files, then current lint, unchanged 800-physical-LF/139-exception source-size guard and applicable types. No new tests for mechanical syntax changes. Run existing affected Host tests only after a fresh matching canonical Host build; do not reuse old dist or infer execution from this plan.

Require normal local hooks, exact-tree publication, nonforced expected-head compare/update and readback, then current integrated CI. Do not dispatch, rerun, cancel or consume new genuine/native budget. #982 remains open and unmerged with auto-merge off; no main merge, release or default activation. #1315 merges into Stage1 only after integrated gates. All checks and publication are still outstanding while the local execution environment is unavailable.

<!-- END EXACT C-FOLLOWUP-06 -->

<!-- BEGIN EXACT C-FOLLOWUP-07 sha256=cac42f7e92ee2523e5d5237b8b937fd95ecb1bfdaebfa3a973d0844ac526ae81 -->
# Same-owner selected Runtime template preparation - finite implementation amendment R1

Status: NEW additive source/design amendment to the published C plan. It fixes one missing private options/consumer route discovered while implementing the approved Cold split. No source is applied or executed by this document. Source references are immutable Goal 2a2c2b67a8b0b16e12ac83c5f6c574ab795a4151; already reviewed incoming/root corrections remain independent overlays.

## 1. Exact existing boundary and scope correction

createHostProviderManagementComposition.ts (blob 179ba93776ff27f7b44cfa846b5eeca8396d24f3) currently owns one templates value, captureTemplates and initialize. initialize prepares the entire original template array. RuntimeTeamCoordinatorOptions.ts (593bf8c4c287a8d3dbe3fd6feb56f2480c85b0fd) exposes only initializeSources and captureTemplates; it cannot request selected preparation. Calling the existing initialize function is therefore not selected-only preparation.

The published 268-path ledger already names RuntimeTeamCoordinatorOptions.ts at row 34 as PRESERVATION, from frontend unchangedPreservationForTheseComponents/4. Promote that existing row to production EDIT. It is not a new path or a dependency promotion.

One additional existing source path is necessary: CreateTeamLaunchCoordinator.ts (30aa2b7714358f0a29a81bd16bc553833458f2f8). Its prepareModels needsProtected branch awaits initializeSources before captureCreateTeamDraft. That call would retain global preparation even after the Runtime coordinator switches to selected work. Add this exact consumer to the edit ledger. No other new source/test/module/store/owner/workflow is introduced.

With the separately reviewed root R4 corrections, the resulting core count is 272 unique paths, 240 edits: 169 production, 62 tests, 8 documents and 1 workflow; 24 dependencies and 8 preservation paths. The combined finite-correction ledger is 293 unique paths, 261 edits: 180 production, 72 tests, 8 documents and 1 workflow; 24 dependencies and 8 preservation paths. These are plan classifications, not formatting or execution results. Preserve the immutable historical 268-path matrix.

## 2. One private callback from the existing template owner

Export this type from the EXISTING PreparedRuntimeRecipeTemplates.ts module:

    export type PrepareRuntimeRecipeTemplates = (
      providers: readonly RuntimeMemberProfile['provider'][],
      assertPreparationCurrent: () => void
    ) => Promise<PreparedRuntimeRecipeTemplates | undefined>;

Expose prepareTemplates with that type from createHostProviderManagementComposition. Add the same optional prepareTemplates property to RuntimeTeamCoordinatorOptions, the existing RuntimeTeamInitialization options, CreateTeamLaunchCoordinator options and HostScheduledRuns options. The scheduled composition already derives the HostScheduledRuns constructor options; it forwards the same callback. TeamHost forwards the one actual providerManagement.prepareTemplates value to these existing owners. It creates no alternate template preparer or identity owner.

The callback copies the provider list before its first await. Empty selection returns undefined after its actual admission/original checks and performs no header capture or KDF. Nonempty selection uses the same ManagementFingerprintIdentity.capture, the complete original unfiltered template array, stable actual lease/full-array currentness, and the caller's separate original/cutoff guard. It prepares only missing requested providers. The caller cannot supply a template, salt, digest, replacement profile or currentness authority.

Stable template/header original checks use the actual cleanup writer/lease, independent of input seal or caller expiry. Fresh admission and assertPreparationCurrent are checked outside the material's sticky original-loss closure before and after awaits. The callback returns only after the actual local preparation/adoption work completes; its existing selected caller retains that promise/finalizer under the published S1 ownership rules. It does not hide a remote qualifier settlement behind this Promise: launcher preparation retains its separate result/settlement handle.

The existing captureTemplates getter remains the synchronous reader of this SAME owner-held value. No new cache/registry or mutable proof registration API is created.

## 3. Monotonic adoption of real selected proofs

PreparedRuntimeRecipeTemplates.prepare retains its existing async signature and default all-template semantics. Its implementation delegates to prepareSelected with every actual original provider. The new prepareSelected takes the FULL original templates array, a copied selected provider list, the actual captured identity, stable original guard, optional preparation guard and optionally the same owner's already prepared nominal. All original array validation and the exact runtime-template/v2 preimage remain unchanged.

Retain the actual CapturedHostFingerprintIdentity privately in the class. The actual FileHostFingerprintIdentity (d8c5d9a0eb3011b0fe085961527ed1d29987d1fb) returns a new capture wrapper but reuses original.value after strict physical/bytes checks. Reuse/union requires reference identity of that actual retained value, both real current guards and complete template-array equality. Descriptor/salt equality alone is insufficient.

Only requested slots absent from the private fingerprint map derive. Reusing an already prepared selected set returns its original nominal after currentness/preparation checks. A synchronous merge(other) accepts only another real nominal from that same retained header and same full original array, rejects inconsistent overlap, and unions the at-most-three existing private fingerprints. A merge with no additions returns the old object. A merge with additions retains both original guards; the guard chain can grow only with at most three actual added providers.

After an async result, the composition checks actual material and caller currentness, then merges with the current owner-held templates value synchronously. Concurrent A/B completion cannot replace A's prepared slot with B's partial result. A conflicting or expired caller cannot poison B's unchanged original. No all-provider initialization is performed merely to produce an empty metadata result.

## 4. Actual selectors and consumers

Factor the pure decision body of runtimeCaptureUsesTemplates in EXISTING runtimeCaptureSource.ts (cd07f620b0ff8e00576e3aded29827b6a11fa968) into runtimeCaptureTemplateProviders. Preserve its saved-settings/cwd/runtimeSelectionVersion checks, exactly one lead, runtimeRecipeSelection for the lead, and each member's explicit-provider-or-lead-default rule. For each actual usesTemplate result, select the corresponding original template through the existing runtimeProviderId mapping and return unique native providers. The old boolean function delegates to whether this returned list is nonempty. No template fingerprint or createMemberEntry is needed to make this metadata choice.

RuntimeTeamInitialization's selected path receives this callback through RuntimeTeamCoordinator. It invokes it only for the actual captured request's selected template slots, before building qualified candidate entries or claiming native work. Its existing full original, role-pair, cutoff and post-await checks remain. Metadata initialization does not invoke it. Callers without the optional selected port retain the original initializeSources/all-template path and its error behavior.

Create uses the already strict input captured by prepareModels. The source selector uses the same explicit draft profile as captureDraftSource: runtime.members is empty, original providerTemplates are retained, the lead has memberId lead/role lead/empty settings, and each actual draft member uses its existing creation-preflight-member identity and memberSettings. The team observation ID is the existing creation-preflight ID from ownerId/profileId/preparationId. This is a readonly selection projection of the actual captured input, not a new mutable draft or a guessed provider-label mapping. The actual normalized lead/default/member rules above select the providers.

Run selected preparation only inside the existing owned prepareModels callback after originalAnchor/legacy selection, with anchorUnchanged and the original admittedAt/cutoff. Actual saved markerless read/cancel paths remain original-first. Do not change the accepted Create aggregate preimage, which intentionally binds its original full aggregate, or claim that reducing per-template jobs changes that separate work.

Scheduled start similarly uses its actual captured lead/config/recipe selection and SAME active run/preclaim owner. Read/cancel/original replay does no new template preparation. The existing createHostScheduledRunComposition all-source call remains the compatibility fallback only when the selected port is absent; actual new selected start joins its real source/template obligations before capture/claim.

The template callback is not a replacement for selected RuntimeSourceIndex preparation. Provider's precise same-Index handoff is prepareCurrentRecipe(scope, projectPath, recipe, assertOperationCurrent): Promise<{ reference: RuntimeSourceReference | undefined; assertCurrent(): void }>. It captures the exact metadata-selected record/receipt and same custody before its first await, derives only that original, and performs zero source/header jobs when no source is selected. Its returned guard rechecks the exact chosen current relation and original. Actual retained references use the separately owned original-reference entry; absence of a saved reference must never mean current. The exact source method implementation remains the existing G3/P5 integration dependency, not an already implemented feature.

Every selected source consumer captures all actual source choices before its first preparation await and retains every started material callback through its actual finalizer, including a sibling callback's rejection. It rechecks the exact source guards before synchronous recipe/source compilation. Removing global initializeSources is permitted only together with this actual selected-source join. No current fallback, missing-source acceptance or fabricated source/reference is introduced by this amendment.

## 5. Finite path and verification placement

Production changes already in the C edit ledger: PreparedRuntimeRecipeTemplates.ts, createHostProviderManagementComposition.ts, RuntimeTeamCoordinator.ts, RuntimeTeamInitialization.ts, TeamHost.ts, runtimeCaptureSource.ts, createHostScheduledRunComposition.ts and HostScheduledRuns.ts, all under packages/legacy-agent-host/src/composition. RuntimeTeamCoordinatorOptions.ts is the one preservation-to-edit promotion. CreateTeamLaunchCoordinator.ts is the one additional existing production path.

Use already counted existing tests under packages/legacy-agent-host/tests:
- runtime-template-identity.test.ts: selected-only missing-slot derivation, same original-header reuse, different header object/original rejection, unchanged full-array checks, missing/unprepared slot refusal and exact default all-template recipe.
- runtime-template-composition.test.ts: same composition holder, legitimate concurrent A/B adoption, no lost earlier slot, no extra derive on ready reuse, caller expiry outside sticky material loss, actual settlement before disposal.
- team-host.test.ts: actual metadata startup performs no template/header work; actual selected operation uses the forwarded callback; a caller without that optional port preserves the previous initialize-all behavior.
- team-create-launch.test.ts: real strict draft/default/member selection reaches the owned Create preflight, excludes unselected per-template jobs, retains complete aggregate preparation and original saved-read/retirement controls.
- scheduled-run-host.test.ts: real selected run prepares only the actual selected recipe before its original claim; read/cancel/replay and actual cleanup remain independent.

Preserve full existing test bodies and current fixture/helper factoring. No new test file or native invocation is authorized by this amendment. Meaningful callback/finalizer and actual-header tests, canonical formatting/caps, typechecking and focused runtime execution remain root-owned gates. No such gate has run for these V8-only candidates.

<!-- END EXACT C-FOLLOWUP-07 -->


## Additive selected-member MCP and profile-pair reader amendments R6 and R7

These two complete exact literals extend the previous private R3/R4/R5 assembly. They preserve every published literal, matrix and historical observation. The MCP amendment adds one existing production path; the profile-pair amendment promotes one existing dependency to a production edit and adds one existing production path. The independently checked cumulative union is core 274 unique paths / 243 edits and combined 295 unique paths / 264 edits. These remain plan classifications and source/design work. Application, ordinary hooks, publication and runtime qualification have not occurred for these additions.

<!-- BEGIN EXACT C-FOLLOWUP-08: coordination/SELECTED-MEMBER-MCP-CAPTURE-AMENDMENT-R1.md -->
# Selected member MCP and capture compilation - finite C04 amendment R1

Status: NEW bounded additive implementation amendment. Root has source/design approved the exact MCP helper body (6643 UTF-8 bytes /140 raw LF, SHA256 83fe534474fda5628321bf7473094c2897fbf51577aec9af5022b683d1ad8952); the selected compiler, pure move and focused tests remain review candidates. This is not applied code, a formatted-size result, typecheck or runtime PASS. It supplements the published Cold/profile/S1 contract and the separately reviewed selected-template callback amendment; it does not replace their immutable literals.

## Problem and exact boundary

The actual existing captureRuntimeMcp.ts (Git blob 3e98f6ab325cd91aabf8cdf00b3ef6006e605b31, 106 LF) eagerly observes the true lead before mapping the complete recipe array. That behavior is correct for existing full capture. Calling it from an explicit one-member preparation would also read an irrelevant lead catalog for appOnly/custom policy. Supplying a synthetic lead or copying the MCP policy algorithm into another module would give the selected path a different meaning. Root independently verified this exact blob at current Goal665f.

Add captureRuntimeMemberMcp in the SAME existing module, backed by the SAME internal call-local catalog reader/cache and policy projection as the full helper. No new file, owner, registry, lease, queue, native action, persistent record, wire operation or deadline is introduced. The full helper still reads its actual lead before mapping. The selected helper invokes its actual captureLead callback only for the lead itself, absent policy, or inheritLead. appOnly and custom policy never evaluate that callback. Actual inherited missing/corrupt metadata still refuses. Preserve current policy normalization, catalog scopes, source projection, error adapters, V1 plugin capture, V2 forbidden fields and exact empty-V2 return.

## Selected source and proof

The existing runtimeCaptureSource module exposes runtimeCaptureMemberBaseRecipe and compileRuntimeCaptureMember. Both parse the complete original source with its unchanged 512-KiB bound, worktree rules and original MCP artifact validation. They select exactly one existing member ID through the actual provider/default rules. They validate the full reference shape, but resolve material only for that member's actual saved source reference; absent saved reference remains the original seed and never means current-source fallback. Only the chosen template needs its real template nominal.

For original MCP artifacts, load the selected member's actual captured artifact. For legacy mcpCaptureVersion:1, the new helper reads the true lead's raw slot only if this selected member inherits its MCP defaults. Use provider's pure runtimeRecipeSlot original unfiltered ordinal; no fabricated MemberEntry or template proof is returned from that metadata lookup. Actual applyOpenCodeRuntimeSource blob958e53a9 and RuntimeSourceIndex.resolveRecipe blobdb2c9168 change configuration/model/executable/protocol fields, but not the mcpCatalogSource/capturedMcpServers fields consumed from the lead here. The surrounding selected owner must retain the same full physical/raw profile original and capture guard; this pure lookup grants no native/account/source authority.

Public lead provider is taken directly from the saved settings or actual lead member settings. If absent, resolve its metadata only when the selected member actually needs a provider default or an inherited model/effort/fast value. An explicit member whose own/default-independent values suffice must not resolve a missing unrelated lead template. The pure model marker normalization is shared with the unchanged app-choice mapper.

The selected compiler requires the real PreparedRuntimeProfileIdentity even when the actual saved recipe is markerless. Provider's exact assertRuntimeCaptureRecipe chooses historical/protected comparison solely from the actual original recipeIdentity; absence of a nominal is not a legacy fallback. A retained global template descriptor is compared to that SAME real selected profile header, without deriving another unused template. The returned source and registration remain complete; compileRuntimeMemberProfile receives the entire parsed original source for capture configurationRevision. No filtered or reconstructed source is hashed.

## Cohesive existing-module placement

Move the existing pure compileRuntimeMemberProfile app-choice body from runtimeCaptureSource into already-counted runtimeRecipe, retaining its original public export/signature as a wrapper. The wrapper supplies the actual runtimeCaptureCwd closure; it is invoked at the original point after launch-choice mapping. Preserve provider/backend/default/variant/fast/permission/context/instruction mapping and all error reasons. Full source and member ID remain the configurationRevision input. The same pure explicit-model normalization also supports the selected-only lead-dependency predicate. No owner map, guarded transition, claim or mutation moves.

The selected compiler source includes the separately supplied P7 strict pair schema/material omission, fresh writer and comparison helper as exact semantic overlays, not a new algorithm. Provider's earlier P2a raw-slot export remains a separate precise overlay on runtimeRecipe. Whole-file replacement of another agent's P2a/P7 candidate is not authorized.

## Exact path delta

Only packages/legacy-agent-host/src/composition/captureRuntimeMcp.ts is newly added to the manifest, as one existing production edit. Root verified it absent from the frozen matrix and the then-current core272/combined293 private unions. The other three paths are already edits: composition/runtimeCaptureSource.ts, composition/runtimeRecipe.ts and tests/runtime-template-composition.test.ts, all under packages/legacy-agent-host.

This amendment's own delta is +1 unique/+1 edit/+1 production, with every other disposition unchanged: core272/240/169production becomes273/241/170; combined293/261/180 becomes294/262/181. Provider's independent P7 FileTeamRuntimeBindings addition and validateLaunchRecord promotion are separate additive rows; root composes their cumulative union. Do not overwrite those fields or regenerate historical268-path matrices.

## Meaningful controls and remaining integration

The existing runtime-template-composition test candidate adds real catalog files showing selected appOnly/custom never observes a broken unrelated lead while full capture still does; lead/default/inherit reads the true metadata and retains its refusal. Selected exact-member and selected-template cases use actual FileHost header, real selected template preparation and PreparedRuntimeProfileIdentity. They retain the complete source/configurationRevision and registration, reject missing material nominal, preserve actual markerless comparison, avoid unrelated source resolution, and refuse genuinely needed inherited lead MCP. The earlier exact selected-template and empty-selection controls remain.

Tests are not executed. Their pure capture fixture is not claimed as a persisted TeamOwner/startup test; actual Cold startup, prepared command and owner finalizer controls remain in their already-approved destinations. The new raw candidate does not become runnable merely because it exists. Actual RuntimeTeamInitialization/RuntimeTeamCaptures adoption must forward the real prepared base/effective options under the SAME original/request/settlement owner; those remaining consumer hunks are separately tracked, not described as done by this helper.

Current raw candidate sizes: MCP140, capture685, recipe209 and test455 LF. These are source text counts only. Normal formatting, combined P2a/P7 imports, physical <=800 production cap, typecheck and focused tests remain root gates. No new exception or compressed formatting is authorized. Plan publication precedes application of the new path.

<!-- END EXACT C-FOLLOWUP-08 -->

<!-- BEGIN EXACT C-FOLLOWUP-09: provider/P7-PROFILE-PAIR-READER-COVERAGE-AMENDMENT-R1.md -->
# P7 finite profile-pair reader coverage amendment R1

Status: NEW additive source/design amendment to the published profile/role R2 component and its existing qualification matrix. The exact source candidates are private V8 drafts; no repository edit, formatter, compiler, build, test, native run, hook or publication is represented. Publish this finite role/count amendment through the normal plan process before applying either newly classified path.

## Two exact existing-path changes

1. Promote `packages/legacy-agent-host/src/team-launch/validateLaunchRecord.ts` from dependency to edit-production. Actual immutable baseline is Goal2a2c blob `45f70d56972c959b25ed13e175d2a2eabf9606c8`. The complete private candidate is 3,768 UTF-8 bytes / 92 raw LF / SHA256 `77a893687e2147abfce3b0750c2992f7e1e5fc8e8a8dc970d38251749251023d`. It imports the already-reviewed structural pair validator and checks actual definition members before the unchanged existing retry, restore, preparation and readiness validation. It creates no new required legacy digest and no material authority.
2. Add `packages/legacy-agent-host/src/adapters/team/FileTeamRuntimeBindings.ts` as one newly edited EXISTING production path. It was absent from the validated published union. Actual immutable baseline is Goal2a2c blob `488f240a7d9600fd98ee73d28163db4446cb7f0a`. The complete private candidate is 15,976 UTF-8 bytes / 306 raw LF / SHA256 `a60c69c15f9df5a651aa9f4f60b21fe72f2f95e3b63dc871d36a13c9b787edf7`. This is the existing authoritative launch-file projection, not another store or wrapper. Keep its store read/token/cache, full original launch checks, generation, action, restore and live-history ownership unchanged.

The latter reader validates new companions through the actual original validators, compares each complete base/effective pair when joining preparation, restore and checkpoint history, and copies each companion only alongside its OWN digest from the actual selected or historical parent. A legacy unmarked base plus a protected effective selection remains valid. A protected successor cannot attach its marker to an old base hash. Checkpoint fallback uses the actual validated preparation's effective pair; absent historical effective evidence remains absent. The reader never derives material or creates a header.

## Required-field and legacy preservation boundary

The shared `sameProfileDigestPair` helper is a structural comparison, not a standalone record validator. Two absent legacy digest fields can compare equal. Every runnable comparison retains the actual required-field guards: restore atoms and strict native actions require both hashes; captured live selection requires its parsed base hash and matching effective pair; readiness consumers require both hashes; FileTeamRuntimeBindings.current requires both actual selected hashes; checkpointSource invokes the existing complete launch/live/preparation validators before examining original fallback rows. The existing genuine unconfigured/null-digest Skip and no-allocation control branches remain valid.

Two already-counted private entry guards are explicit in the separate ten-reader R2 candidate: publishLaunchPreparation validates its already-required input hashes and companion before provisional pair copying, and selectedReadinessSource validates its declared required configuration hash before a possible no-source return. The former still performs complete validation before its existing commit. These guards do not change caller-intent fingerprints, fabricate proofs, upgrade saved rows or change native eligibility. Their complete private candidates are respectively 8,663 bytes / 198 raw LF / SHA256 `521f81cc19717f0601552a467f3da8edea05841abfc2f68049346a19b38e3ab0` and 29,036 bytes / 451 raw LF / SHA256 `8c861bc0f9e68be27d25504f8729331d0e7fa411e22af36b04c766e3a74179d4`. Earlier R1 candidate bytes remain attributed and unchanged.

## Existing test destinations

Use the ALREADY published T4 destination `packages/legacy-agent-host/tests/launch-preparation-lineage.test.ts`, PR-12 and PR-13. Exercise actual launch validation and the real FileTeamRuntimeBindings projection through the existing launch/Team store fixture. Preserve mixed unmarked-base/new-effective and protected/protected positives, unchanged preparation intent across configured Restart then Skip, technical retry, Restore then Restart/Skip, live Remove/Restore, and the real null-digest unconfigured Skip. Reject a wrong, malformed, one-sided removed or borrowed companion before a runnable selection or checkpoint can be returned. A checkpoint positive must assert that its effective marker came from its exact original history/preparation while its base retained the original parent pair. Missing required selected hashes must not become a match through two undefined values. These are existing behavioral case groups, not new modules or reported execution counts.

Keep the existing T10 `packages/legacy-agent-host/tests/runtime-worktree-capture.test.ts` PR-10/PR-11 capture/compile and old-seed/new-effective live coverage, T9 `packages/legacy-agent-host/tests/native-member-creation-runtime.test.ts` PR-14 native/readiness coverage, and T2 `packages/legacy-agent-host/tests/runtime-template-fingerprint-history.test.ts` history/header controls. Their existing placement is unchanged; this amendment does not introduce a separate guessed bindings test file or broaden the native budget.

## Exact additive accounting

These TWO role changes add one unique existing path and two production edit dispositions, and remove one dependency disposition. They add no test, document, workflow, exception, module, owner, registry, header, lease or timing scenario. On the root's reviewed R3/R4/selected-template union before the separately reviewed MCP helper addition, core becomes 273 unique / 242 edits and combined becomes 294 unique / 263 edits. Including that ONE independently reviewed new-existing-path MCP addition, core becomes 274 unique / 243 edits: 172 production, 62 tests, 8 documents, 1 workflow, 23 dependencies and 8 preservation paths. Combined becomes 295 unique / 264 edits: 183 production, 72 tests, 8 documents, 1 workflow, 23 dependencies and 8 preservation paths. Thus 172 + 62 + 8 + 1 = 243, 243 + 23 + 8 = 274, 183 + 72 + 8 + 1 = 264, and 264 + 23 + 8 = 295. These are pending integrated plan totals, not a claim of a new publication.

Preserve all published original literals, source matrices, prior hashes and historical results. Append this exact finite disposition/count override to the same plan/manifest/qualification documentation; do not rewrite old attributed counts. Initial V2 and live/native/scheduled paired producer work remain in their already authorized component scope and are not represented as complete by these reader changes.

## Application and qualification gate

After the root restores the executor, read back actual staged merge/source and retained candidates. Apply exact function/import deltas onto the integrated Goal/Stage1 tree, preserving neighboring S1/cold and source-family edits. Root alone runs the normal formatter, unchanged 800-physical-LF/139-exception guard, applicable types, fresh canonical Host build, and the finite existing behavioral cohorts. No source-only metadata check is a compilation or test result. Require ordinary local hooks, exact expected-head nonforced publication and readback. No workflow dispatch/rerun/cancellation, new provider/native invocation, timeout increase or main/default activation is authorized by this amendment.

<!-- END EXACT C-FOLLOWUP-09 -->


## Additive retained native launcher fixture amendment R8

This finite addition covers one existing fixture whose actual Main and generated Host constructors must adopt the same real launcher qualification contract. Its independently reviewed scope adds one test edit and no new module, process action, owner or deadline. Earlier literals, matrices, hashes and results remain unchanged.

<!-- BEGIN EXACT C-FOLLOWUP-10: frontend/RETAINED-NATIVE-FIXTURE-LAUNCHER-AMENDMENT-R1.md -->
# C-FOLLOWUP-10 / R8: retained native fixture launcher admission

Status: NEW finite existing-fixture plan amendment. No implementation, repository application, formatting, compilation, test execution or native invocation is represented. Publish this exact additive path/count amendment through the normal plan process before editing the newly classified path.

## Concrete source and bounded changes

Add only `test/features/agent-backend/fixtures/retainedNativeCustody.ts` as edit-test. It is an existing 603-LF fixture, not a new module. Its actual Git blob is `c2a23405f8e90face1927707d741cd8f462e35b8` at BOTH `50ac6378eac8c82f3ef98b6879e9cd6b62642e7f` and `665f851e694affb6787b09265744a68ff8c76cef`; the complete read is 29,798 bytes, SHA256 `84d8b7cb8ce39b73d713c5d819ebd3c3ae854fe6917257333809328106c474e7`. These are source identities, not execution evidence.

Three generated Host fixture sources -- retainedNativeHostSource, retainedNativePressureHostSource and retainedServiceHostSource -- currently construct HostWindowsLaunch ports before the server exists and without the new completed fifth argument. Preserve their original methods, process spec, member counts, stream/service oracles and cleanup sequence. Construct each required port inside its existing explicit launch path after the SAME actual header observation and actual bridge.prepareLauncher result/confirmed settlement; supply that exact completed private value. A parsed header, copied launcher pair, cast, prototype-shaped nominal or restored raw digest cannot replace it. The metadata child/server construction does not invoke fresh launcher preparation. Keep the true captured server/native client and its original cutoff; no alternate queue, synthetic ACK or renewed budget.

The same fixture's assertRetainedServiceCapacity currently uses old profileDigest constructor/binding fields and an allocation without the completed launcher pair. Update it to an actual fixture-owned physical header, an independent read-only Main observation, the actual RetainedWindowsCustody qualifier, and its returned same-owner pair. Preserve the existing 320-allocation retained-service interval, held callbacks, released-cache pressure, service admission count and all original stop/drain/release assertions. It remains an inert native primitive test; its actual material/header preparation does not make it a real Windows execution.

Keep cohesive physical-header/source fixture setup in this existing fixture module where shared. The already-counted capturedHostClient.test.ts adapts its five RetainedWindowsCustody construction sites and its same-source attachment assertion to the new private originalLauncherSource contract. No additional path is introduced for those changes. Capture the complete original launcher projection; do not retain a fast raw-secret digest compatibility export. Both sides use the same actual header and copied original guards. Header creation, when required by fixture setup or the explicit selected Host path, belongs to that real fixture issuer, never the production Main read-only adapter.

Register cleanup before the first new await and observe every admitted promise immediately. Retain the actual result/finalizer through public expiry, transport loss and close. Cleanup cannot call a public rejection settled, erase retained material debt, fabricate a native receipt, or allow a stale result to authorize a successor. Existing process, owner, service, byte/count limits and cutoffs remain unchanged. No new provider/native action, retry, dispatch/rerun, workflow, production module, owner, map, lease or size exception is added.

## Exact additive accounting and qualification

core274 unique /243 edits /62 test edits becomes core275 unique /244 edits /63 test edits. Combined295 unique /264 edits /72 test edits becomes combined296 unique /265 edits /73 test edits. Every other disposition is unchanged. This amendment adds one existing test-fixture path and one test-edit disposition only; do not rewrite prior matrices, literal bytes, hashes or historical counts.

The real existing capturedHostClient suite and its service/custody helper remain the execution destinations. The published L01/L02/L05 controls cover metadata start, same binding, public timeout versus strict terminal settlement, current original admission and unchanged native cleanup. Preserve the separately owned L03/G2 and selected source/BASE cases; no new guessed test file or timing scenario is introduced. Root must read back the exact integrated Goal/Stage1 source and apply cohesive hunks, then run the normal formatter, unchanged size guards, type/build gates and finite existing test cohorts against a fresh matching Host build. New closed API cases are acceptance controls, not a manufactured baseline RED caused only by missing exports. No source-only review, old build or mocked native primitive is a native PASS.

<!-- END EXACT C-FOLLOWUP-10 -->

## Additive implementation amendment R9: actual prepared launcher contexts

The six existing production paths below extend R8 without changing its preserved matrices or earlier literals. The effective core is 281 unique paths / 250 edits (178 production, 63 test, 8 document, 1 workflow, 23 dependency and 8 preservation paths). The effective combined scope is 302 unique paths / 271 edits (189 production, 73 test, 8 document, 1 workflow, 23 dependency and 8 preservation paths). No new production module, test module, workflow, exception or native invocation is added.

<!-- BEGIN EXACT C11-R9 -->
# C11 / R9 - carry the actual prepared launcher into existing provider contexts

Status: NEW finite implementation amendment to the published Family C plan at 677dcc275bd6e7b35bc079358438b7df0334c123. The source candidates are retained in memory only during the executor outage. This amendment adds six existing production paths; it introduces no module, public RPC, wire field, owner, map, queue, header, timeout or alternative material algorithm. Root must publish this additive amendment through normal hooks before applying those six files. Other previously authorized implementation joins continue.

## 1. Exact missing producer-to-consumer route

The reviewed Runtime/Launch preclaim and scheduled ActiveRun design assigns the actual qualification handle to those same owners. Their completed value must reach the actual provider constructors. The current MemberProviderContext and ScheduledRunProviderContext carry the bridge and final process origin but have no field for that private value. The three process-backed member adapters still call HostWindowsLaunch.port with four arguments, and both scheduled process constructors use the old two-argument wrapper. A well-shaped source/digest cannot fill this missing nominal route.

Add the optional private field preparedLauncher?: PreparedHostLauncher to MemberProviderContext in existing MemberProvider.ts and to ScheduledRunProviderContext in existing ScheduledRunProvider.ts. Import the type from the same existing owned-process/HostWindowsLaunch.ts. Optional describes the legitimate standalone and in-process branches only. Actual Main-backed process construction requires the same completed nominal; omission cannot select a legacy or unqualified Main branch.

The actual Runtime factory supplies that value only after its SAME RuntimeOpenPreparation callback has joined the qualifier result and confirmed settlement, including actual selected source/BASE finalizers. The new explicit RuntimeSessionPreparation continuation is consumed only after TeamLaunch's existing claim and full original recheck. The scheduled producer supplies its SAME ActiveRun-owned value. A public fast rejection never releases either owner's actual pending work. These owner/producer files and their existing settlement tests are already counted in C; this amendment does not move preparation into a synchronous provider constructor.

Extend existing capturedNativeProcessFactory(bridge, origin, qualification?) with the third private value. Its existing strict origin capture remains. In the SAME module add the small closed capturedWindowsProcessPort helper: absence of a bridge preserves the standalone path; a bridge without qualification refuses before constructing a CapturedProcess; otherwise call that bridge's port(profile, current, captureCurrent, origin, qualification). The real port remains responsible for its private issuer token, actual same binding/header/source checks and prospective frame admission. The helper never creates, adopts or certifies a nominal.

ClaudeMemberProvider forwards the value at its one actual retained Windows port. CodexMemberProvider forwards it both at its retained process port and its separate readCodexMcpCatalog process factory. OpenCodeMemberProvider forwards it at its actual V1 process port. ScheduledRunProvider forwards it to both its session process factory and its Codex catalog process factory. Each receives the exact same private object from its existing owner; no extra preparation is started in these adapters.

The earlier capturedRuntimeMcpRecipes Codex catalogue executes before Runtime open. Its existing processOrigin(selectedProfile) callback gains a sibling preparedLauncher(selectedProfile) callback, and the same third factory argument is forwarded for that exact selected profile. The callback returns an already completed private value from the actual selected owner; it performs no new async work. An array of members cannot reuse one arbitrary member's qualification. Existing historical artifact reads still return before fresh catalogue construction.

The bounded immutable census also found the two existing createHostProviderManagementComposition sites: bare source native-check construction and selected management captureProcess. That file is already an edit. Both must consume the actual per-operation completed qualification from their SAME source/catalog/credential/OAuth/probe preparation owner. Do not bind an undefined qualifier permanently at metadata startup or qualify eagerly to fill the field. Their actual ownership/finalizer integration remains required alongside these downstream forwarders.

OpenCodeV2EmbeddedMemberProvider is unchanged. Its actual in-process branch has no retained Windows process call and does not start launcher work merely because the Host has a bridge. Claude/Codex source identity algorithms remain their separately selected historical branches. The new qualification does not substitute for account, profile, template, BASE, source or readiness proofs.

## 2. Exact existing path delta

All immutable source observations below are from remote 677dcc275bd6e7b35bc079358438b7df0334c123:

- packages/legacy-agent-host/src/adapters/providers/MemberProvider.ts: blob 4a6f0ca52d15537e67236d3e9191e71bfd56a71e; SHA256 0ed68cf29197183a4774192a613901e9b2e0becc712e9ac10929f38bd29ca6df; 87 LF.
- packages/legacy-agent-host/src/adapters/providers/ClaudeMemberProvider.ts: blob 97bdb81c565426910d17b54675357d9bc19762db; SHA256 13631c862eb7b7467e2e225bd8f69aa61e0f8b57776306012bba7b3ebe2b8ce5; 203 LF.
- packages/legacy-agent-host/src/adapters/providers/CodexMemberProvider.ts: blob 48e9decc6ff6344234ac03df9ddc4090d260cd71; SHA256 9a221fd80ff7e39159b534be0e56c35ed3bdfd1cec5280cf2d5f3e036a238b67; 370 LF.
- packages/legacy-agent-host/src/adapters/providers/OpenCodeMemberProvider.ts: blob 046fa413d99035bf47365efb92c737143f82a332; SHA256 6061f51e4537a966b3c33c595d2538cb0a7be1bf1fdce0975a0e07eeecb0f3f1; 516 LF.
- packages/legacy-agent-host/src/adapters/providers/ScheduledRunProvider.ts: blob e6861511417070c9202458253a16a3ffb20216ae; SHA256 77cb82d6c1938b3f858b4b65484c9ab123ec6b0c8e4bab2c20793b6708f51c08; 166 LF.
- packages/legacy-agent-host/src/composition/capturedRuntimeMcpRecipes.ts: blob 91de45c7fb2dabff50f2da5d253a1c9c480f1f5d; SHA256 a110c4b66982e2e13769b5d2c0bdde1eba253705f72afee66c89af58a93c6684; 299 LF.

Root independently verified that all six are absent from the published 296-path combined ledger. Promote none from a guessed prior role: add exactly these six existing production edits. The shared capturedNativeProcessFactory.ts is already an explicit edit (base blob 6eed54e3253a8e714cdc984835c74474d7edb054); it adds no unique path. The resulting root-verified arithmetic is core 281 unique /250 edits /178 production /63 tests, and combined 302 unique /271 edits /189 production /73 tests. Both keep 8 docs, 1 workflow, 23 dependencies and 8 preservation paths. Historical matrices remain unchanged; append this delta.

## 3. Existing qualification placements and limits

Use the already approved windows-provider-routing.test.ts for exact same-object forwarding, missing/foreign private proof refusing before native allocation, standalone compatibility, Codex's secondary catalog route and the V2 no-launcher positive. Use runtime-open-preparation.test.ts for public rejection versus actual settlement and explicit preparation-to-claim handoff; use scheduled-run-host.test.ts for SAME ActiveRun preparation/publication/cancel ownership and its two downstream process uses. These are existing counted paths under packages/legacy-agent-host/tests; no new test module or blanket native invocation is added. Tests must obtain the private value from the actual closed qualifier fixture; a cast or arbitrary digest is not a positive nominal.

Preserve each actual parent's original admission cutoff and native allocation budget. The separately reviewed HostWindowsLaunch correction carries its own per-request admitted cutoff through the preparing RemotePending; stable source/header validation for an already running process and original cleanup do not expire with a past allocation window. A scheduled start and a native-MCP owner without an actual numeric application cutoff receive no invented application deadline: the existing private-channel deadline is anchored once before queueing when no parent cutoff exists. Existing real parent cutoffs are always forwarded and may only shorten that channel budget. This is an existing-path correction to the same bridge, not another R9 path or an increased timeout.

All seven complete candidate files and the exact patch are retained under V8 key cold-launcher-context-forwarding-r9-draft-r2. Raw candidate lengths are 89, 204, 371, 518, 168, 41 and 301 LF in the candidate manifest's order; these are not a formatter, typecheck or runtime PASS. The source-size rule remains 800 physical LF with the same 139 frozen exceptions. Root owns final composition, actual formatting, focused qualification, hooks and publication after executor recovery.

<!-- END EXACT C11-R9 -->


---

## Additive implementation amendment R10 — management process carrier

This appended amendment follows R9; prior matrices, exact literals and historical evidence remain unchanged. Its effective counts supersede R9 only by the three explicit existing production paths below. Normal hooks and publication precede application of those paths; all implementation and execution gates remain open.

# C12 / R10 — preserve the same prepared process in management operations

Status: additive implementation amendment after the published R9 plan at 79543afc76f5bb629c7d42794c1ceccff8f364c0. This amendment adds exactly three existing production paths. It introduces no module, public method, wire field, persistent record, owner, custody map, queue, new material algorithm or native run. Publish the reviewed amendment with normal local hooks before applying those three paths. Already authorized source work remains authorized.

## Observed missing route

Root read the complete current ClaudeManagementCoordinator, CodexManagementCoordinator and ClaudeAuthenticationCoordinator, the actual recovered S1 ProviderManagementCoordinator and ProviderModelProbePreparation, and the native Claude/Codex conversation constructors. Probe constructors already accept an optional selected factory, but metadata reads, credential mutations and OAuth construction still consume the startup factory. The Host now requires the actual completed PreparedHostLauncher for a Main-backed process. Capturing an undefined qualifier at startup fails closed but does not implement those product operations.

The correction belongs to the existing operation that owns the request. Pure metadata initialization continues to avoid selected source material, header derivation and launcher qualification. An explicit catalogue/read, credential mutation, OAuth start or model probe captures its actual raw profile/source selector before its first preparation await. The same callback prepares only that selected source and target, captures the actual header, waits for both the original launcher result and confirmed settlement, then supplies the exact private factory to the native constructor. No missing broker, missing qualifier or derived digest permits omitting an installed Main bridge.

## Existing owners and exact forwarding

Expose a trusted read-only profile selector from the existing Claude and Codex coordinators, retaining their current profile Maps and validation. Do not create a parallel profile registry. Their existing native read and mutation methods receive or prepare an operation-local factory, preserving current namespace fences, endpoint/account queues, target comparisons, currentness callbacks and retirement.

ClaudeAuthenticationCoordinator forwards the same factory through create, read, prepare and forget to its existing ClaudeAuthConversation. CodexManagementCoordinator forwards it through prepareLogin, read and mutate, retaining its existing enqueue/runOnce path and the already present probe override. ClaudeManagementCoordinator forwards it through read and its already present probe override. Optional factories preserve the explicitly standalone constructor API only; the configured Main composition always supplies the qualified route.

The already counted ProviderManagementCoordinator and createHostProviderManagementComposition supply the asynchronous preparation callback and selected source/header/launcher carrier. The already counted ProviderModelProbePreparation captures actual raw input, stable material callback, optional actual parent cutoff and lazy final process origin before its first await. Its same callback joins preparation before any ModelProbeOwner claim or native construction. The actual OpenCode V2 in-process branch may prepare its selected source/account but never performs launcher qualification merely because the Host has a bridge.

In the already counted CredentialCommandOwner and OAuthOperationOwner, extend the existing selected-preparation callback to return an optional operation-local effect/native-construction factory. Retain that value in the existing callback/operation, not a new global cache or reconstructed receipt. The same original input, full record checks, cancellation and actual callback finalizers remain with the existing owner. A retained replay/read/cancel does not prepare a new process, source, header or account. Credential mutation still follows validation, original secret fingerprint and durable claim; OAuth construction still performs no native allocation before its durable admission.

The already counted createProviderManagementMethods routes native metadata reads through their own selected callback so an outer target-preparation await cannot precede raw selector capture. Skills/extensions and their read-only original paths keep their existing preparation contract. The Coordinator's existing preparations Set owns finite read preparation and close waits for it; each native owner rechecks sealing and original target after every preparation wait before inserting a process into its existing active collection.

## Source authority and lifetime

Add a pure captureManagementLauncherSourceSelection method to the already counted RuntimeSourcePreparation and forward it through RuntimeSourceIndex. It captures the actual derived-profile-to-record relation, full source receipt, original unfiltered management slot, raw seed and strict management-source selector. It must not call retainedSeed, current, bind, prepare, a header getter or KDF. Missing/ambiguous derived source material refuses. The retained callback checks the same complete physical originals; a coherent replacement does not become the old original.

The same operation then invokes prepareManagementProfile for a selected published source and obtains the final process origin only after its real material exists. Stable source/header/profile guards remain separate from cancellation, Host admission seal and an allocation cutoff. Preserve an actual parent cutoff when one exists. When the existing owner has no numeric parent cutoff, do not substitute a profile timeout or create an application deadline; each original private request and native allocation retains its own existing bounded budget. Qualification-request expiry is not proof that an already running OAuth process lost custody. Original cleanup remains addressable and joined.

Claude authentication can allocate a finite status child after the human login child completes. Its existing account operation and real expiry remain authoritative for that later child. Do not accidentally make the qualification request's short channel budget a new lifetime limit for the whole conversation; do not refresh the deadline of an already queued native allocation. Review the full repeated-process path together with cancellation and cleanup.

## Exact added paths and accounting

These source bytes are unchanged between 677dcc275bd6e7b35bc079358438b7df0334c123 and the published R9 tree. Root verified every complete file and absence from the R9 edit ledger:

- packages/legacy-agent-host/src/composition/ClaudeManagementCoordinator.ts — blob 3185139bfb557155f78616771393c313c017765e; 10,353 bytes; 241 LF; SHA-256 52a559e8c7d58df27ed23d729c48cc791c40c18c39332270f790da9e0a25f827.
- packages/legacy-agent-host/src/composition/CodexManagementCoordinator.ts — blob 0c5aaa66a9b368bd9c4b4d6d4c16a3d2164b579b; 11,624 bytes; 303 LF; SHA-256 47de8a01a29e36af46e4b9da9b21a7d1e3a62725b892adf53a05596e95258efb.
- packages/legacy-agent-host/src/composition/ClaudeAuthenticationCoordinator.ts — blob 5f129052b232eed045304284167bc9258141b720; 7,797 bytes; 193 LF; SHA-256 c5004da14dbf88f92a8a56984f7d0c6e31f4cff27e1f00f3b3f2a5e382f35a81.

R9 core 281 unique / 250 edits / 178 production / 63 tests becomes 284 unique / 253 edits / 181 production / 63 tests. R9 combined 302 unique / 271 edits / 189 production / 73 tests becomes 305 unique / 274 edits / 192 production / 73 tests. Both retain eight documents, one existing workflow, 23 dependencies and eight preservation paths. Append this delta; do not rewrite the historical matrices or exact prior design literals.

## Qualification

Extend existing counted management-preclaim-preparation, management-credentials, management-oauth, management-oauth-durable-cleanup, model-probe-preparation and windows-provider-routing test files as needed. Exercise actual same factory identity, all three providers, metadata and mutation paths, missing/foreign qualification refusal before effects, V2 without launcher work, cancellation while preparation remains unsettled, seal during preparation, repeated-process OAuth, actual original cutoff and original-only replay. Do not use a cast or arbitrary digest as a positive nominal. Existing genuine/native and Desktop gates remain separate and no new execution budget is authorized.

Canonical formatting, the unchanged 800 physical-LF ceiling and 139 frozen exceptions, pinned compilers/runtimes, actual complete typing, focused and required full tests, independent review, ordinary hooks, exact-tree publication and current required CI remain necessary. This amendment is source/design scope, not an implementation or execution PASS. #982 remains open, ready and unmerged with auto-merge off; no main merge, release or runtime default activation is included.
