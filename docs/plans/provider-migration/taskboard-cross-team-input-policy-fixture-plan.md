# Taskboard Cross-Team original input policy: fixture-only correction plan R1

## Status and scope

28 November 2026. This is a new, unapplied source proposal, not a product runtime fix. The finite actual-Host test candidate is complete outside the repository. The fixture edits described below are a concrete implementation specification; they have not been applied or represented as an already compiled candidate. No build, formatter, test, lint, native process, UI probe, CI control, commit or publication was performed for this proposal.

Reviewed source baseline for this draft is `b749699cef973dfbbca85cbb6311e83b8c8e7dea`; the seven proposed file originals are byte-identical at Goal `245d32aa207eb260bcd3e8ed071cc73ea56f4ebb`. Root subsequently reported Stage1 `36df9dceba8b080e876952fdce619af447c797c0`, including changes to TeamOwnerStore/team ports/lifecycle admission. Its direct integration is a pending source gate, not an assumed semantic match. Goal `41b59a7a66dae96550aa35841d0a6493196a3b45` is also a later baseline to reread before publication. Do not overwrite either branch with these historical full files.

The proposed repository plan path is `docs/plans/provider-migration/taskboard-cross-team-input-policy-fixture-plan.md`. First obtain independent source reviews, then publish the reviewed plan through the normal checked docs-only route. Apply the associated test/fixture implementation only after that publication. No Host product source, native admission guard, public request schema, timeout, retry, queue limit or workflow change is proposed.

## Established failure and its limit

The original d4b Main job 140953507815, run 46131875301, performed one trusted first Send and then timed out waiting for its original source receipt. The exact retained profile has Alpha/Beta lead delivery bindings but no `runtime` or `management` field and no retained Runtime/launch originals. Their command directories contain the initial task seed receipts only. The screenshot shows the optimistic bubble as Delivery unknown. Neither the private attempt record nor the exact IPC refusal was retained, so the diagnosis must not assert which earlier guard returned first.

There is, independently, a deterministic source admission blocker. Actual TeamHost always supplies an inputPreflight closure and throws hold if no RuntimeTeamCoordinator exists. Merely putting a delivery tuple in a Team definition does not supply captured input policy. The Cross-Team composition calls that closure with the complete formatted target input before the source receipt/outbox/target publication. Its generic `runtimeInputFits` fallback is reachable only when a separately constructed composition omits the callback; it is not the actual TeamHost branch. Ordinary `team.execute/message.send` to a delivery-bound member has the same required policy boundary. Root's reviewed P1 policy is preserved.

A legitimate positive exists. A strict original Host runtime profile creates MemberEntry metadata during construction; `createMemberEntry` does not allocate a provider. Fresh preflight uses that exact entry's current binding, original Team authority and inputBytes. Runtime admission can retain an unopened input. `kick()` dispatches only an attached allocated nativeReady Runtime; it never opens one. Thus configured-but-unopened input admission is different from unconfigured delivery and does not require a native launch.

The legacy Main CrossTeamService's offline inbox behavior and `requireRuntimeDelivery` option do not establish authority for the strict Host request. No new Host product-only capability is invented here. The renderer's swallowed refusal/unconfirmed presentation is a separate, still-open error-parity review; this fixture correction does not silently convert a refusal to sent or retry a command.

## Actual Host tests, exact candidate

Existing path: `packages/legacy-agent-host/tests/runtime-team-host.test.ts`. Reuse the actual `createTeamHost`, its real JSON-RPC envelope, real disk-backed Team owners, real Cross-Team composition and real runtime input preflight. The only provider seam is the existing controlled provider factory; every new case asserts it is never called. No Runtime row, profile selection receipt, fake active session, endpoint or native authority is injected.

The existing unit profile uses a deliberately nonexistent TEST executable because these are composition tests. They prove original configuration/admission ordering and zero allocation. They do not qualify an actual vendor binary. The Desktop fixture described below separately uses the existing real pinned native selection and never substitutes that unit executable.

The added four cases are:

1. **No runtime profile:** ordinary target send and Cross-Team send hold; direct lookup is absent, Cross-Team lookup is absent, source outbox is empty, both Team product fingerprints/command journals/delivery outboxes are unchanged, both Runtime rows remain absent, and provider contexts/Open/session counts remain zero.
2. **Runtime exists, exact target policy absent:** keep the original source MemberEntry but omit the target runtime profile. The same two caller paths must hold with the same zero-publication/zero-allocation assertions. This prevents a fix that treats any runtime presence as target authority.
3. **Both originals captured, neither opened:** ordinary target send, the original Alpha→Beta Cross-Team message and its Beta→Alpha reply complete product publication through the real Host. Verify original message/command/conversation/target tuple joins, canonical source and target receipts and immutable queued deliveries. Exact lookup and replay preserve receipts and return the existing deduplication semantics. Existing Runtime rows, if admission has created them, must remain unopened, released, config/openFingerprint null, nativeReady false and inputs merely admitted. Context/Open/session counts remain zero. No `runtime.open`, `team.launch.start`, action prepare/execute, model probe or native dispatch is called by the test.
4. **The target's full inbound policy is used:** a raw one-byte Cross-Team text fits an eight-byte target limit, but the complete original inbound text does not. It is invalid before any command/product/delivery/Runtime publication and before allocation. This guards against a raw-text-only or generic-budget shortcut.

These are behavior-preservation and configuration-discrimination tests. The existing Host implementation is expected to pass them. Do not describe an artificially expected Host failure as a product RED. The decisive historical RED is the actual incomplete fixture, and the finite same-envelope no-policy/captured-policy comparison explains why its original configuration is insufficient.

Full candidate: `candidate/packages/legacy-agent-host/tests/runtime-team-host.test.ts`, 327275 bytes, SHA256 `da020d9fff92f6f28d7c05db9fa83930f002f3690341cd0f7efdfd24b0e6cf2e`, 5506 physical LF lines. Original: 315541 bytes, SHA256 `f0a0248dcf5e19ce22ba7814fdd41ea808b837ef43975e2f68abef63975914f8`, 5302 LF lines. The original test bodies are unchanged; only three type-import lines and the appended finite cases/helpers differ. See `host-tests-r1.patch` and metadata alongside this plan. No executed result is claimed.

## Real fixture selection already available

The existing Main Desktop job stages the exact Claude SDK 0.3.305 native executable before every matrix mode, verifies its binary SHA and exports `LEGACY_DESKTOP_CLAUDE_PATH`. For its macOS arm64 tuple the expected SHA is `ea3ea3c08d2a9634a4651e687fcf900d410c489bce2b00f22bd7352b91ba704f`, already returned by `desktopClaudeSha256()`. The workflow also captures the real Node24.21.0 binary and Host entry hashes. No new download, vendor version, workflow step, model server or external credential is needed.

Do not enable `nativeClaude` wholesale in prepareDesktopBackendFixture: that branch also gives the base Taskboard Alice a delivery, native principal and runtime member. That would change the board's scope. Instead use the same verified native selection and the existing default no-model-server Claude profile values only for the two Cross-Team leads. The base board Team and its members remain byte-equivalent at the definition level and have no native delivery.

At the existing pre-start Cross-Team overlay, pass an explicit selection `{node: fixture.node, executable: {path: LEGACY_DESKTOP_CLAUDE_PATH, sha256: desktopClaudeSha256()}}`. A missing path holds setup; no ambient executable lookup, sentinel fallback or candidate placeholder. Verify canonical realpath of both files, executable SHA against the existing reviewed platform pin, and Node SHA against the actual original profile owner. The existing descriptor's selected owner/profile must name that same Node. Keep the ordinary single writer lease around Team owner initialization and the profile/descriptor publication, and keep the existing physical profile and descriptor hash update. No second owner or runtime journal is written by setup.

## Exact finite profile construction

Extend the existing pure TEST selection module `desktop-claude-native-selection.ts` with a narrow builder/validator, rather than modifying the 797-line general backend fixture or introducing a new authority owner. The current `desktopClaudeSha256` literal remains unchanged. The builder may prepare only these two fixed original selections, before the Host starts:

| Field                   | Index 0                                    | Index 1                                    |
| ----------------------- | ------------------------------------------ | ------------------------------------------ |
| Team name / ID          | test-cross-alpha / TEST-cross-0            | test-cross-beta / TEST-cross-1             |
| runId                   | TEST-cross-run-0                           | TEST-cross-run-1                           |
| member name / ID / role | team-lead / lead / lead                    | team-lead / lead / lead                    |
| principalId             | TEST-cross-session-0                       | TEST-cross-session-1                       |
| sessionId               | TEST-cross-session-0                       | TEST-cross-session-1                       |
| configRevision          | TEST-cross-config-0                        | TEST-cross-config-1                        |
| generation              | 1                                          | 1                                          |
| accountBinding          | TEST-CROSS-LOCALHOST-ONLY-0                | TEST-CROSS-LOCALHOST-ONLY-1                |
| home/config/tmp         | root/cross-team-claude-0/{home,config,tmp} | root/cross-team-claude-1/{home,config,tmp} |

Each is a normal strict Claude runtime member: `provider:'claude'`, `cwd:join(root,'workspace')`, `model:'claude-sonnet-4-6'`, the exact qualified executable, `nativeTools:[]`, `autoAllowedTools:[]`, no nativeOptions, no template/management/readiness substitute. Limits reuse the existing default TEST Claude profile: queuedInputs 2, inputBytes 8192, outputBytes 1000000, outputEvents 1500, pendingInteractions 4, timeoutMs 45000. These are existing profile values, not extended deadlines for this failure.

Environment is an exhaustive closed construction, matching the existing no-model-server TEST Claude recipe with only the necessary separate account directories: HOME, CLAUDE_CONFIG_DIR, TMPDIR as above; PATH `dirname(node)+':/usr/bin:/bin'`; SHELL `/bin/sh`; ANTHROPIC_API_KEY `TEST-LOCALHOST-ONLY`; ANTHROPIC_BASE_URL `http://127.0.0.1:9`; ANTHROPIC_CUSTOM_MODEL_OPTION `claude-opus-4-6`; ANTHROPIC_CUSTOM_MODEL_OPTION_NAME `Opus 4.6`; CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC `1`; CLAUDE_CODE_DISABLE_AUTO_MEMORY `1`; DISABLE_AUTOUPDATER `1`; DISABLE_TELEMETRY `1`; DISABLE_ERROR_REPORTING `1`; NO_COLOR `1`. No inherited user environment. The localhost:9 value is the existing non-running model-server branch, not a new server or a substitute provider. Unexpected native launch must fail the proof, regardless of whether connection later fails.

Use distinct accountBinding values because the real assertAccountNamespaces forbids a single captured account from selecting different HOME/CLAUDE_CONFIG_DIR namespaces. Add each native principal grant (`read`, `task.write`, `message.write`) to that exact lead before createFilesystemTeamOwner initializes the original Team. Preserve the original human grant, all delivery tuples, names, task seed commands, handles and scopes. Append the two profiles as `runtime:{members:[alpha,beta]}`; no providerTemplates, management profiles, restored source, new journal, fabricated Session or readiness receipt. Strict-parse the complete profile before publication. Preserve initial task/creation owner semantics.

## Strict scope guard, not a deleted assertion

A shared TEST-only validator in the selection module must recognize exactly two finite states:

- The existing no-runtime/no-management board fixture with an unbound base Team.
- The exact three-definition combined fixture: unbound base board Team plus Alpha/Beta above, exactly those two runtime members, exhaustive equality against the builder's profile fields, exact scopes/delivery/principal grants, no extra runtime fields or members and no management. Verify the captured Node/executable and current profile/descriptor hashes through the existing fixture pins. No arbitrary profile is accepted merely because it says Claude or has an inputBytes field.

Callers that require the Cross-Team proof must select the second branch explicitly; a missing policy is not silently accepted as the legacy branch. The standalone Taskboard mode can retain the first branch. The validator preserves the existing owner.storageRoot and TEST-human assertions; it may factor them out of the Taskboard UI module to stay below the existing line ceiling.

Separately inspect the same original Runtime records through the existing FileRuntimeStore adapter with read-only fenced callbacks. Do not call a Runtime owner method or `tx.put`. Before and after the existing Cross-Team Send/Reply/reload sequence, and before the owner-routing continuation, every record for those two exact member/binding keys must be absent or a single original unopened/closed record with null config and openFingerprint, released custody, nativeReady false, no native session reference/interactions/control, and only admitted or cancelled input phases. Closed/null originals are permitted after ordinary Host cleanup; no claimed/consumed/terminal-success/unknown/native session can qualify. The adapter may use its normal read locks/directories; it creates no Runtime row or native authority. Retain those bounded observations in the existing proof object. A state mismatch fails the original proof, not a retry or cleanup signal.

This record check is not an assertion that metadata alone proves physical provider absence. Keep the existing owner-routing process-table assertions that actual Host processes have zero native children. The actual-Host tests also assert zero provider factory invocations. Original top-level process custody and Quit evidence remain unchanged; do not change held cleanup to a fabricated release.

## Exact implementation manifest and joins

Seven existing paths; zero product production-source paths and zero workflow paths:

1. `packages/legacy-agent-host/tests/runtime-team-host.test.ts` — complete finite test candidate above.
2. `scripts/legacy-agent-host/desktop-claude-native-selection.ts` — reuse existing physical pin; closed TEST profile construction, exact original scope validation and bounded unopened-record observation. No new native call.
3. `scripts/legacy-agent-host/desktop-cross-team-ui-smoke.ts` — pass/verify the explicit selection before setup; add only the two native principals/profiles before first owner construction; retain existing lease/publication/pins. Replace the runtime-absent run precondition with the required closed two-peer scope and unopened-record checks. Keep every original UI expression, click, message ID, Send/Reply count, product wait, timestamp/conversation/receipt assertion, reload and deadline unchanged.
4. `scripts/legacy-agent-host/desktop-proof-fixture.ts` — supply the already captured fixture.node plus existing environment-selected/pinned Claude file to that overlay. Do not enable nativeClaude for the base fixture, start a model server or alter mode selection.
5. `scripts/legacy-agent-host/desktop-task-board-ui-smoke.ts` — replace its three whole-profile owner/principal/runtime assertions with the shared equally strict owner/base-scope validation. Standalone no-runtime mode stays allowed; the combined mode permits only the exact unrelated unopened peers. Its current 800 physical lines require actual factoring of these existing checks into the shared validator; no compression, exception or ceiling increase. Taskboard actions/assignees/receipts/limits remain unchanged.
6. `scripts/legacy-agent-host/desktop-host-routing-proof.ts` — F08 explicitly requires the exact two-peer unopened scope instead of absence of the whole Host runtime. Preserve the original selected board task, target Alpha identity, physical Host read interception, reply and all deadlines. No new read retry or extra mutation.
7. `scripts/legacy-agent-host/desktop-owner-routing-fixture.ts` — source and continuation validate exact original A's board-plus-unopened-peers scope. Keep its creation context, original A bytes/physical pins and descriptor rollback identities. Owner B is still explicitly constructed from owner/principal/creation/empty teams ONLY: it must not inherit runtime, management, provider templates, credentials, endpoints or A's profiles. Preserve the existing native-child-zero checks in owner-routing-ui-smoke unchanged.

All six fixture originals also match b749→245d; see `fixture-baseline-metadata.json`. No new production exception is requested. The existing selection module is 8 LF lines, Cross-Team 249, proof fixture 223, Taskboard 800, F08 helper 773 and owner-routing fixture 211; format the real implementation normally and run the actual cap guard. Do not claim planned line estimates as a completed guard. The existing source receipt closure already names all six fixture paths: desktop-proof-sources.ts names Cross-Team, Taskboard, F08 and proof-fixture; its imported desktop-proof-management-sources.ts names desktop-claude-native-selection.ts; its imported desktop-proof-supplementary-sources.ts names desktop-owner-routing-fixture.ts. This direct bounded source check adds no eighth path and needs no provenance-list edit. Revalidate those existing includes at the implementation head.

## Verification order and remaining gates

1. Reread latest source and incoming 36df TeamOwnerStore/ports/lifecycle changes, preserving original store validation/caching and Goal ordinary-admission behavior. Rebase by exact hunks, not full historical-file replacement. Root owns integration.
2. Independent R2/R3 of this plan and the actual Host test candidate; publish the reviewed plan first with normal hooks. No source implementation before that publication.
3. Build through the canonical Host toolchain, run strict Host test typing and then the finite Node24 Host cohort using the package's existing Node test runner and original deadlines. For the added cases the finite selection is `node --test --test-concurrency=1 --test-name-pattern='P1 actual Host' tests/runtime-team-host.test.ts` from the Host package under its qualified Node24.21.0 profile. This is a future recipe, not an executed command. Existing P1/Team input admission/Cross-Team cases remain the adjacent regression gate; do not broaden merely to repeat optional tests.
4. Implement the seven-path fixture change after the reviewed plan. Check the actual generated profile with the strict reader and actual createTeamHost path before any UI run. The finite positive must still have zero provider invocations. Validate exact selected binary/Node hashes, unchanged base board Team, complete two-peer policies, owner B without runtime, all unchanged UI expressions/action counts/deadlines, physical lines and source-provenance closure.
5. Run the original Taskboard/Cross-Team acceptance through the normal current-source CI path, with its original one Send/one Reply. A PASS requires every original canonical receipt and downstream F08/owner-routing/cleanup assertion plus the new unopened-state checks. No test-only product mutation, injected successful IPC result, manual inbox/Runtime row or repeated Send can produce it. Do not transfer historical partial Taskboard PASS or unit composition PASS to this current Desktop gate.

Open gates: independent review; exact fixture implementation/formatting/types/cap and existing source-provenance closure; incoming 36df/41b59 compatibility; actual Host execution; actual real-profile fixture preparation; current-source Desktop acceptance and original cleanup. The renderer's refusal classification/error visibility and the missing historical private attempt evidence remain separate. No fix for them is bundled.

## Completed source review before implementation publication

Provider R2 independently approved the exact R1 plan and complete Host test candidate; root R3 reviewed the full plan and test diff. The seven original files are byte-identical at b749, Goal245d, Stage1 `36df9dceba8b080e876952fdce619af447c797c0`, Goal `7dfc005b1e5db473bda5531be9cbf90eaaebdbc3`, and target `2c80a5e765778d4b31f3c028916f90c184bc8a1d`. This closes the initial source-compatibility and independent-review gates above, not the implementation or execution gates. The complete R2 review is SHA-256 `36f116ceec3876c7606b4fe52fedd51ce79629bf02b9f2b0bf194fde2931cc43`. Recheck newer source before applying.

# Taskboard unopened Cross-Team policies — reviewed Linux emulated-input amendment

Status: approved implementation-plan amendment, published before its implementation. R1: provider_team_parity authored the complete Linux producer/consumer correction. R2: frontend_parity independently reviewed the exact 17,258-byte proposal and ten-path manifest. R3: root independently read the full proposal, original smoke/evidence/workflow joins and installed-package selection boundary. The original proposal SHA256 is `6d6b57cbf785a36fc95553b30f1515ad38227e6e6d1b2be2c48414ad3264cd37`; its seven-path candidate remains frozen until the revised ten-path source is separately reviewed. No implementation or execution qualification is claimed by this plan.

Source checkpoint: correction-branch `71e41febc6870d636b3ab764dee6c1b394a8ee2c`; the seven frozen baselines are independently byte-equal to both that head and `36df9dceba8b080e876952fdce619af447c797c0`. Incoming lifecycle/store cache guards remain untouched. Goal integration, Family C and vendor qualification are outside this amendment.

## 1. Proven producer and consumer chain

The existing `.github/workflows/host-emulated-acceptance.yml` Cross-Team matrix lane runs Linux x64 and maps to `task-board-cross-team-ui`. Its frozen install goes through `install-dependencies-with-retry.mjs`, whose actual arguments are `install --frozen-lockfile` plus the allowed child-concurrency option. The action `prepare-host-emulated-inputs` exports Host/Node/Corepack/process-launch inputs and `LEGACY_DESKTOP_EMULATED_ONLY=1`; it exports no Claude executable.

The actual admission guard explicitly rejects every inherited `LEGACY_DESKTOP_CLAUDE_PATH`, including an empty value, before fixture preparation. The frozen candidate instead requires that variable in the Cross-Team composition. Supplying it from the workflow would violate the existing guard. Selecting a file alone also leaves the next blocker: the smoke entrypoint's emulated-only branch requires `profile.runtime === undefined`.

The evidence chain has two further exact joins. `captureDesktopProofScope` currently derives `runtimeConfigured` only from a finite-provider runtime mode, so it would falsely record false for the new two-policy profile. The workflow's final strict `receipt.emulation` comparison independently expects that same false value for Cross-Team. These require explicit changes, not a weakened comparison or a misleading record.

The original macOS source Desktop lane is different. Its existing `ci.yml` input step resolves the pinned Claude SDK native binary, checks its SHA and supplies `LEGACY_DESKTOP_CLAUDE_PATH`. That explicit selection stays unchanged. The only other direct `prepareDesktopProofFixture` caller found is the existing ordinary `team-ui` fixture test; it does not enter Cross-Team selection. The only current `captureDesktopProofScope` caller is the smoke entrypoint. The standalone `cross-team-ui` mode remains outside the emulated mode allowlist.

## 2. Exact Linux selection from the existing installed closure

Add the narrow selector in the already-counted `desktop-claude-native-selection.ts`, called only from the existing Cross-Team branch of `desktop-proof-fixture.ts`. It does not run a command.

For `LEGACY_DESKTOP_EMULATED_ONLY === '1'`, require exactly `mode === 'task-board-cross-team-ui'`, Linux x64, and absence of the Claude environment selector. Preserve the current environment admission check; do not add a permitted key or change the action. Reject an invalid emulated flag rather than treating an empty/other value as native mode. The repository input is the original smoke caller's repository path, not an environment-selected package root.

Use the same deterministic pnpm relationship already present in `qualify-linux-process-sdk.ts` and the original macOS input step:

```ts
providerRoot = realpath(join(repo,
  'packages/legacy-agent-host/node_modules/@agent-teams/provider-implementations'));
sdkRoot = realpath(resolve(providerRoot, '../../@anthropic-ai/claude-agent-sdk'));
nativeRoot = realpath(resolve(sdkRoot, '../claude-agent-sdk-linux-x64'));
executable = join(nativeRoot, 'claude');
```

Read only those package metadata files. Require provider package name `@agent-teams/provider-implementations` and its SDK dependency `0.3.305`; SDK name `@anthropic-ai/claude-agent-sdk`, version `0.3.305` and matching Linux x64 optional dependency; native package name `@anthropic-ai/claude-agent-sdk-linux-x64`, version `0.3.305` and actual Linux/x64/glibc metadata. These are present in the current installed package and lockfile. A missing optional package refuses this fixture; it never initiates installation, download or a search for another executable.

Keep this metadata read finite: at most the three exact regular package.json files, each bounded to 64 KiB with a bounded read and an over-limit refusal. Canonicalize only the prescribed package symlink joins, then require each selected leaf's canonical path and regular-file identity. The final executable must be the `claude` leaf at that exact resolved native package root, nonempty, regular and at most the existing qualification's 512 MiB input bound. Hash it using the existing streaming fileDigest and require:

`86cb722ab68348877dba7971e4d0c659919e05e6228c05e006e83da320e656ef`.

The current `desktopClaudeSha256()` already contains that Linux pin; do not alter either existing platform pin. Pnpm hardlinks are allowed: the current installed file has multiple links. Do not copy/chmod the binary or impose a new one-link requirement. The selected path is passed to the same original two-peer builder and its physical-byte validator. No `--version`, SDK import that starts a process, native query, PATH lookup, NODE_PATH lookup, user installation, sentinel, emulator, alternate platform binary or fallback is authorized.

The local read-only inventory found a 290,532,720-byte installed executable with this exact SHA and matching package metadata. That establishes the local installed input, not a CI/native execution result. The existing lockfile and frozen install establish the CI dependency recipe; actual future runner selection still must verify the real files.

For the non-emulated path preserve the original explicit `LEGACY_DESKTOP_CLAUDE_PATH` requirement and existing platform pin/current file checks. Missing or blank selection refuses; it does not switch to the Linux installed-closure branch. The native macOS matrix continues to use its exact original input. Other proof modes do not call this selector.

## 3. Same two policies and same pre-start publication

The selector changes only where the Linux Cross-Team fixture obtains its already-pinned physical executable. Keep every frozen candidate field: exactly Alpha/Beta lead profiles, distinct TEST account bindings and private HOME/config/tmp directories; actual captured Node; exhaustive TEST localhost-only environment; no tools; unchanged limits; full native principal grants before Team owner initialization; unbound base board members; and no management/template/readiness substitute.

The existing single ProfileWriterLease still encloses the Cross-Team Team owner initialization and profile/descriptor publication. The existing strict full-profile parse, same physical pin updates, exact base/profile checks and closed validator remain. Missing selected input fails before the Cross-Team overlay publishes authority. Base fixture setup may already exist, as it does today; this is not a claim of zero filesystem effects.

Read-only Runtime observation keeps the existing fenced adapter, actual original binding, absent-or-single unopened/closed record rules and no `tx.put`. Normal read-lock/directories are permitted; no Runtime row, native session or readiness receipt is synthesized. File hashing and metadata capture do not open the selected provider.

## 4. Factor the complete existing smoke validation phase

The current smoke entrypoint is exactly 800 LF lines. Do not add an exception, compress unrelated code or use formatting tricks to fit the new branch.

Move its complete existing pre-spawn emulated validation phase into the already-counted `desktop-proof-fixture.ts`. A private TEST composition helper receives the original prepared fixture, exact mode/emulated flag and the existing optional management/runtime fixture references. Use the real verifier parameter types, not casts to invented fixture authority. It returns a boolean fact that is true only after successful validation of the exact unopened Cross-Team scope.

Preserve branch behavior:

- An existing emulated runtime fixture still calls the same `verifyDesktopEmulatedRuntimeFixture`.
- In the emulated `task-board-cross-team-ui` branch, require no management/runtime peer fixture and call the SAME `readDesktopTaskBoardFixture` with `requireCrossTeam=true`, `fixture.pins` and the actual `fixture.node`. This permits only the exhaustive two-peer profile, checks physical files and observes the original unopened Runtime records.
- Every other emulated-only mode retains the existing `profile.runtime === undefined` assertion, the same management or Skills verifier where applicable, and the same profile/descriptor management-absence assertions elsewhere.
- Non-emulated behavior stays unchanged.

The smoke entrypoint retains one awaited call at the same pre-spawn position. Keep the later emulated-runtime verifier call in its original UI branch: it is a separate existing check, not dead code. Imports of the three existing verifiers can move/reuse their existing modules; the inspected modules do not import `desktop-proof-fixture.ts`, and their ordinary imports already occur in the smoke entrypoint. Check the actual revised import graph and strict types before execution.

No provider creation, app start, native callback, new timeout, owner, journal or lifecycle operation moves into this helper. The current native-child checks before the first canonical read and after the UI remain at their original positions and still receive no allowed peer for Cross-Team.

## 5. Truthful evidence and exact workflow verifier

Add `desktop-proof-evidence.ts` as an explicit ninth path. Pass the actual validated unopened-policy fact from the preceding helper into the sole `captureDesktopProofScope` call. A true fact is valid only for emulated `task-board-cross-team-ui`, with both emulated management/runtime mode flags false.

For that case the unchanged emulation record keys become:

```ts
{ only: true, runtimeConfigured: true, managementConfigured: false }
```

The existing later checks still append their actual `noNativeHostChildrenBeforeUi` and `noNativeHostChildren` observations. Add no synthetic process fact. The scope wording states two captured unopened input policies and original Taskboard/Cross-Team/Host persistence. Keep `provider sessions`, vendor authentication, native model execution and full Stage1/release/default activation excluded. Other modes retain their exact existing evidence.

Add `.github/workflows/host-emulated-acceptance.yml` as the explicit tenth path, verification block only. Change only the existing expected field:

```ts
runtimeConfigured: runtime || crossTeam
```

Keep the `runtime` variable itself unchanged. Its value controls real finite-runtime proof branches and management expectations; folding Cross-Team into it would be incorrect. Keep `managementConfigured: mode === 'emulated-management-ui' || codexLogin || runtime || skills` unchanged. Do not add a general extra-field allowance or skip the strict deep equality.

Preserve inputs/action/env whitelist, `nativeProviders: 'forbidden'`, checkout/dirty/source-freeze checks, zero-native-child facts, cleanup/remaining-process assertions, every existing screenshot/receipt/F08/three-owner-epoch assertion, matrix entries, triggers, timeouts and run counts. The separate Review-only `runtimeConfigured:false` assertion is unrelated and remains exact. The summary's `nativeProviders:'not executed'`, vendorAuthQualified:false and releaseQualified:false remain.

The existing input action's description concerns the inputs it emits: it still captures no vendor executable. The new selector only reads an already installed binary to bind an unopened profile. It creates no exception allowing vendor execution. The original process checks are finite observations, not a proof of arbitrary future absence or a vendor authentication/inference qualification.

## 6. Finite manifest — ten repository paths

Retain the original seven paths and their reviewed semantics:

1. `packages/legacy-agent-host/tests/runtime-team-host.test.ts` — unchanged full candidate da020d9fff92f6f28d7c05db9fa83930f002f3690341cd0f7efdfd24b0e6cf2e.
2. `scripts/legacy-agent-host/desktop-claude-native-selection.ts` — add only the exact installed-closure selector above; preserve builder/validator/record observation.
3. `scripts/legacy-agent-host/desktop-cross-team-ui-smoke.ts` — preserve frozen candidate.
4. `scripts/legacy-agent-host/desktop-proof-fixture.ts` — select the exact input branch; own the extracted pre-spawn validation phase.
5. `scripts/legacy-agent-host/desktop-task-board-ui-smoke.ts` — preserve frozen candidate.
6. `scripts/legacy-agent-host/desktop-host-routing-proof.ts` — preserve frozen candidate.
7. `scripts/legacy-agent-host/desktop-owner-routing-fixture.ts` — preserve frozen candidate, original A binding and explicit empty owner B.
8. `scripts/legacy-agent-host/desktop-backend-smoke.ts` — extract only the complete existing validation phase, call it at the same location and forward its factual result.
9. `scripts/legacy-agent-host/desktop-proof-evidence.ts` — exact mode-specific evidence above.
10. `.github/workflows/host-emulated-acceptance.yml` — one strict expected-field expression only.

The original source-provenance closure already includes selection, proof fixture, smoke and evidence modules. No additional provenance-list file is needed. The workflow is the existing exact-checkout runner/verifier; no new runner or module is introduced. This count excludes the separately published plan document. Any further file requirement must be reviewed before editing it.

## 7. Preserved full-candidate review and qualification gates

The six full fixture candidates were read, and the unchanged full Host test candidate is pinned to its earlier complete R2. All seven frozen baselines/candidate hashes were independently checked at the source checkpoint. No additional source blocker was found in the complete two-peer construction, before-owner grants, single lease, profile/descriptor pins, unchanged UI actions/deadlines, F08 target, original-only Runtime observation or owner-B noninheritance.

Cross-Team before/after/reload observations remain in its existing proof, F08 remains in its proof, and the pre-continuation observation remains an assertion plus return value. The current continuation caller does not serialize that return value; do not claim a saved receipt for it. The existing continuation still checks exact captured Hosts and zero native children in each cold epoch and preserves original cleanup/rollback.

After the completed independent R2/R3 and normal publication of this amendment, prepare a revised full candidate without overwriting the seven-path freeze. Review its exact diff, import graph, all ten hashes and formatted physical line counts. The smoke/evidence modules must independently satisfy the existing line guard.

Retain the published actual-Host four-case gate and adjacent existing admission regressions, then the existing admission/fixture tests and normal strict script types. Existing environment tests must still reject inherited vendor selectors. The ordinary Team fixture test must still produce no runtime/management. No assertion, inherited compiler option or guard is disabled.

Finite future boundary checks must cover: (a) the exact installed Linux selection with an absent vendor selector; (b) an inherited or blank selector under emulated admission refusing; (c) wrong/missing SDK metadata, missing native package or wrong canonical leaf/bytes refusing without a fallback or executable invocation; (d) non-emulated missing selection refusing and explicit native macOS selection preserving the original path; (e) wrong/missing/extra runtime members and any management/native-ready state refusing in the closed scope; (f) the truthful three initial evidence fields and original strict verifier; (g) unchanged other emulated mode branches; and (h) original Cross-Team UI, F08, owner continuation and cleanup with zero provider sessions. Any temporary finite verification driver must call the actual exported TEST boundary, be retained with its exact source/command/results, and remain outside the repository; no copied validator or fake successful IPC result is acceptable. If a new repository test path is required, amend this manifest first.

Do not claim these checks ran during source review. Actual Node/build/types/format/cap results, the corrected real fixture preparation, original Linux emulated acceptance and original macOS acceptance remain open. No additional CI dispatch, retry, native probe, vendor version, time budget or release qualification is authorized here.


---

# Owner-routing continuation: retain the final original Runtime observation

Status: narrow reviewed-candidate amendment to the published Taskboard input-policy plan. No implementation or new execution is claimed here. Publish this amendment before applying its two fixture edits.

## Concrete gap and intended result

The current Taskboard/Cross-Team fixture reads the two exact original Runtime records before and after the Cross-Team sequence and before the three owner-routing epochs. The continuation then checks live children and cleanup, but does not reread those Runtime records before setting its proof to PASS. A short-lived unintended native open can leave a closed record with non-null config/openFingerprint after its process has disappeared. That record must fail the original no-native proof.

The existing before-continuation observation is returned by prepareDesktopOwnerRoutingContinuation but is not currently serialized. Retain it in the existing ownerDefaultRoutingProof, and add one final read after all three original epochs, their actual cleanup and source checks, immediately before either proof/evidence status becomes PASS.

## Exact two-file implementation

1. scripts/legacy-agent-host/desktop-owner-routing-fixture.ts: expose a closure on the existing prepared object. The closure rereads the actual original A profile through the existing bounded readTeamHostProfile using the captured originalProfileBytes digest, requires complete equality with the already validated original profile, then calls the unchanged observeDesktopUnopenedCrossTeam predicate. It retains no new owner/cache or mutable selector. The final descriptor legitimately contains the published B handle, so it must not be compared to the initial descriptor or used to retarget A.
2. scripts/legacy-agent-host/desktop-owner-routing-ui-smoke.ts: retain unopenedRuntimeBeforeContinuation in its existing proof and assign unopenedRuntimeAfterContinuation from that exact prepared closure after unchangedOriginalCommands/assertSources and before PASS. A thrown mismatch reaches the existing original failure/finally save path with INCOMPLETE status. No retry, provider call, Runtime write, cleanup substitution, extra UI action, loop, timeout or epoch is added.

All existing original binding/member/generation/profile checks and the unchanged absent-or-unopened/closed-null-config predicate remain exact. A closed record with a real open fingerprint still refuses. Current production source caps remain800; the UI file starts at794 lines and should add only two ordinary statements. Existing assertions are not compressed or removed.

## Review and finite qualification

Root traced the actual three epochs, final failure/status/persistence path, captured original profile and current FileRuntimeStore predicate. Independent review must check the exact two-file candidate and this amendment, then root checks that the final diff matches it.

Use the actual strict Host script project, ordinary changed-file formatting/lint and source-size guard. Extend the already retained off-repository finite fixture driver with bounded calls to the real prepared closure: absent records; valid closed/null originals; a store-valid closed record with non-null config/openFingerprint; and an altered original physical profile. Negative Runtime rows are explicit TEST-only fault inputs written through the actual FileRuntimeStore validator; they are never part of the native fixture's normal setup and are not claimed native execution. Check observations are read-only and original fault cleanup is confined to the driver-owned TEST files. Do not call new-API absence a behavioral RED.

The actual original Taskboard/three-epoch Desktop workflow remains the end-to-end gate. Pure fixture controls cannot establish native absence, UI/epoch completion or complete Stage1 qualification. No manual CI dispatch/rerun/cancellation is introduced.
