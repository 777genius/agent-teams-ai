# Ordinary solo CLI Stop census compatibility: finite correction plan R1

Status: NEW off-repository source/design proposal, 29 November 2026. Not implemented or executed. It addresses two demonstrated ordinary-CLI inventory mismatches; the exact first refused branch in the original failed Stop remains unobserved. This is not a release-authority relaxation or a new native Stop owner.

## 1. Evidence and objective

Original job141121783743/run46186428714 explicitly checked out e047d67a32a8c8e5591662fda0ba88e040a95811. Artifact15289551996 is 263457 ZIP bytes, SHA256 df70cffa20d91cda762666a49a8d98ea239fdf88418d31f68d66484fa17a74c9. It contains the actual current solo source produced with pinned runtime0.0.161, CLI2.777.777 and Node24.21.0, including the native visible reply, one real header Stop, an unbranded stopped marker and the post-failure cleanup.

The actual lead config includes subscriptions:[]. The current strict lead-key set rejects that key. The actual source also retains bootstrap-state.json and bootstrap-journal.jsonl; the current native-name inventory rejects both. Both checks are byte-identical at a5909762497a4ade17629b9218981bc6e82d143b and ba6918c6375aadfe146a22190856106c445bd950. Fixing only the first mismatch leaves the second one.

The goal is to recognize this finite, completed original solo bootstrap metadata alongside the actual same original process, then let all existing Stop/release/WorkSync checks decide whether a branded proof can be issued. Do not manufacture a release from metadata, delete these source files to satisfy the census, normalize the saved Team, or turn an unknown Stop into a confirmed one.

## 2. Finite implementation manifest

EDIT-PRODUCTION (one existing file):
- src/main/services/team/provisioning/LegacyNativeStopCensus.ts

EDIT-TESTS (two existing files):
- test/main/services/team/LegacyNativeStopRelease.test.ts
- test/main/services/team/LegacyNativeStopOrdering.test.ts

UNCHANGED PRESERVATION / DIRECT REVIEW DEPENDENCIES:
- src/main/services/team/provisioning/LegacyNativeStopRelease.ts
- src/main/services/team/provisioning/LegacyNativeStopPublication.ts
- src/main/services/team/provisioning/LegacyNativeStopWorkSyncCensus.ts
- src/main/services/team/provisioning/TeamProvisioningStopCleanupCompatibilityFacade.ts
- src/main/services/team/provisioning/TeamProvisioningStopFlow.ts
- src/main/services/team/provisioning/TeamProvisioningConfigMaterialization.ts
- src/main/services/team/TeamLaunchStateStore.ts
- src/main/services/team/LegacySavedTeamNativeIdentity.ts
- src/main/utils/cliProcessCustody.ts
- scripts/legacy-agent-host/desktop-stopped-import-prior-run.ts

No new production module, owner, state store, durable proof field, test dependency, fixture native process or workflow. The census currently has271 physical LF; use ordinary cohesive helper functions inside that existing file and remain below800 after normal formatting. Do not compress statements or raise an exception. Tests have no new production-size exemption.

Any need to modify release/publication semantics, introduce another schema/version, or change a writer is outside this finite manifest and must be separately reviewed. Root may name the repository plan path when publishing this proposal; implementation follows that checked docs-only publication.

## 3. Empty subscriptions is a closed known product shape

Keep absence of the lead's subscriptions field accepted exactly as today. When the field is present in the decoded config, accept it only when it is an actual empty JSON array. Reject null, strings, objects and every nonempty array. Do not add subscriptions to the native-identity key predicate, interpret its contents as custody, or extend this change to arbitrary config/member keys.

This is evidence-backed by the actual ordinary CLI output. The native lead must still match the exact captured name/agent identity, allowed provider, sole-member inventory and every existing config/roster/meta condition. The complete source is never rewritten. The empty array contributes no new native identity or release authority.

The present synthetic post-launch unit fixture must be extended with this real field; invoking the production post-launch materializer on an input that never contained the CLI field is not coverage of it.

## 4. Admit only the exact completed solo bootstrap pair

Replace no prefix rule globally. Preserve rejection of every other bootstrap-*, runtime-*, stop-* and otherwise unqualified native artifact. Introduce one private closed validation branch for the two exact filenames bootstrap-state.json and bootstrap-journal.jsonl, at the current artifact-census stage.

### Presence, physical reads and bounds

- Both absent: preserve the current census/nativeDigest path byte for byte.
- Exactly one present: refuse.
- Both present: read both through the existing bounded regular-file/no-symlink/stable-read primitive, with fatal UTF-8. Keep the existing1MiB per-file default and existing1024 root-entry census limit. No executable, new process, followup probe or namespace traversal is involved.
- Decode the state as one JSON object and the journal as the actual JSONL event sequence. Reject invalid lines, arrays/primitives in place of records, unknown own fields, unsupported variants, extra records, malformed identities and unqualified files. A trailing line ending is not a new event. Do not accept a truncated journal by ignoring its final malformed line.
- These are two additional bounded original metadata reads; this plan makes no new aggregate-memory or timing claim. Normal source/size qualification remains required.

### Exact observed state branch

The currently evidenced state is a completed mode=create solo bootstrap. Its own field set is exactly:
version, runId, requestHash, teamName, mode, ownerPid, ownerStartedAt, phase, phaseEnteredAt, startedAt, updatedAt, realTaskSubmissionState, members, terminal.

Require version=1, mode=create, phase=completed, members=[], realTaskSubmissionState=submitted, and terminal exactly {status:"completed",finishedAt:<timestamp>}. Require a64-lowercase-hex requestHash. All timestamp values must be nonnegative safe integers; preserve their original values. The original start/phase/update ordering must be coherent, including startedAt===ownerStartedAt, phaseEnteredAt===terminal.finishedAt and updatedAt>=terminal.finishedAt. No comparison to a newly observed wall clock grants authority.

Bind teamName and runId to the existing captured LegacyNativeTarget. Bind ownerPid to that target's exact rootPid from captureCliProcessStop. The timestamp named ownerStartedAt is metadata; it is not substituted for the captured OS process birth identity. Do not infer target/session/source from this file.

Do not broaden this initial correction to resume/rebootstrap, failed, interrupted or still-active bootstrap states. Those remain unsupported unless another actual producer contract is separately reviewed.

### Exact observed journal branch

Use the eleven-event completed create sequence recorded by this artifact, not an open-ended event decoder:

1. phase validating_spec
2. phase loading_existing_state
3. phase acquiring_bootstrap_lock
4. lock acquired
5. phase creating_team
6. phase spawning_members
7. phase auditing_truth
8. lock released
9. terminal completed
10. real_task unknown with detail "runtime is preparing the first real user task"
11. real_task submitted with detail "runtime queued the first real user task"

Every event has the exact original runId and a nonnegative safe-integer ts, in nondecreasing order. Each variant has only its actual keys: phase={ts,type,runId,phase}; lock={ts,type,runId,action,ownerPid}; terminal={ts,type,runId,status}; real_task={ts,type,runId,state,detail}. Both lock ownerPid values must equal the captured target rootPid. The terminal ts must equal the state's terminal.finishedAt; the initial and final event timestamps must agree with the corresponding saved state's startedAt and updatedAt. These equalities match the original artifact and must be checked against the literal fixture when implementing.

This is intentionally a finite known producer branch. Other ordering or a later/native-bearing event is refused, not silently discarded. In particular a foreign run/session/PID hidden behind an unknown key is not admitted.

### Native census binding and legacy compatibility

Append the two fully validated original records, preserving their exact JSON values, as one deterministic input to the existing nativeDigest calculation. Do not persist them in a new sidecar or expose them in the outward proof. Keep LegacyNativeStopRelease's current version/shape and all its brand checks. With the pair absent, do not change the old digest preimage or its byte-order behavior.

The final census is still read after the actual physical Stop and WorkSync drain, and existing cold readback recomputes its exact digest. A later changed, missing, foreign or partial pair invalidates that proof. An actual old proof with no pair remains on its exact old input. No existing proof is upgraded, relabeled or rewritten.

A completed bootstrap means only that the same original solo bootstrap finished. Its final real task state is submitted, not proof that task input completed. Neither record proves process exit, child cleanup, WorkSync settlement, source release or permission to import. Those meanings remain solely with the existing process/owner/source proof chain.

## 5. Guards and ordering that must remain exact

The following current behavior is a preservation condition, not optional coverage:

- Capture runs synchronously before the first Stop await, from the same tracked run, original ChildProcess, session, target and directory.
- captureCliProcessStop and readVerifiedCliProcessRelease retain the existing original PID/pgid/birth/incarnation relationship. A parsed bootstrap ownerPid cannot mint that relationship.
- The solo request, provider, members, mixed lanes, current-attempt generation, launch/freshness run/session checks and no-other-owner conditions stay unchanged.
- The current Source/WorkSync fence is captured, drained and rechecked in its actual order. There is no absent-fence fallback for an inventory that needs it.
- An initial capture rejection remains null. Completion still waits for actual verified release; an empty native map or a metadata terminal is not sufficient.
- Only the existing publication writer can publish the branded proof, with original stop authority, exact saved digest/incarnation and durable readback.
- Same-name replacements, foreign run/session/native identities, files replaced during read, extra native artifacts, malformed records and custody loss remain refusals.
- The fixture's single Stop,90-second deadline, target/birth equality assertions, pre-Quit absence proof and later import sequence stay unchanged.
- Post-failure Quit/cleanup never repairs this original outcome. Existing controls/read/replay are not repeated to get a better result.

This proposal does not claim that one of the two corrected checks was the original first rejection. If the corrected fresh run still refuses before publication, retain that failure and observe the existing owner/capture boundary in a separately reviewed finite diagnostic amendment; do not keep adding allowlists.

## 6. Meaningful existing-API regressions

Extend the existing fixtures without replacing the actual capture/census/publication functions.

A. Empty-subscriptions positive in isolation: add the exact observed empty field to the existing sole lead. Before a verified original process release, capture may exist but complete must still return null. After the existing test's branded release registration, normal publication and cold readback must agree. The unchanged baseline should fail at the positive capture assertion, not because of a new import or fabricated input requirement.

B. Bootstrap-pair positive in isolation: use the observed complete state/journal shapes, with only the fixture's own original team/run/PID values substituted explicitly. Keep subscriptions absent to expose the second independent baseline failure. Use exact original identities; no replacement PID, fake runtime or bypass flag is introduced.

C. Combined actual shape: materialize the current sole config including empty tmuxPaneId/subscriptions, plus the same completed pair. Exercise capture -> no-proof-before-release -> actual existing release registration -> publication -> real readLegacyNativeStopRelease. This is a finite API/unit boundary control, not a native process PASS.

D. Closed negative table: nonempty/wrong-type subscriptions; half pair; malformed UTF-8/JSON/JSONL; unknown state/event keys; wrong state version/mode/terminal; nonempty bootstrap members; foreign team/run/ownerPid; wrong journal terminal or final timestamp; missing/reordered/extra event; a bootstrap-unknown file; a native identity hidden in an extra field; and changed/removed pair after publication. The existing foreign-session bootstrap negative must remain a refusal.

E. Original/order controls in LegacyNativeStopOrdering: add the same bounded metadata to its existing real Stop-facade fixture. Confirm that physical release and actual WorkSync drain still precede branded publication, failed/unconfirmed drains remain held, and a changed original never publishes. Preserve exact existing callback counts and original-only guards. Do not add a new native child or use fake IPC.

Where a table would only mirror a trivial helper implementation, prefer the actual capture/readback boundary. Existing foreign-marker, replaced-directory, process-release and WorkSync controls remain part of the selected finite cohort. No result is claimed before root executes it.

## 7. Qualification and publication order

1. Independent R2 source/design review of the exact closed state/journal branch and root R3; reconcile any current-head delta in these three paths.
2. Publish the reviewed plan through the normal checked docs-only sequence before the associated test/production implementation.
3. Apply only the approved finite tests to the unchanged current census and capture meaningful positive-case RED. Retain all failures; unrelated earlier refusals are not hidden by changing a fixture's authority.
4. Apply the one-file census correction, format normally and check the actual production800-LF cap. Run the bounded existing API cohorts, applicable strict types and lint with normal tooling.
5. Qualify the actual current Desktop scenario with the same original runtime/input pins and unchanged single Stop/deadline/assertions. Only that can establish a real branded pre-Quit release and allow the downstream Task/import assertions to run. No legacy result, unit mock or post-Quit cleanup is substituted.

The Create lead-thread failure is outside this plan. Its selector remains unchanged and its exact handoff/list/catalog decision remains open.

## Independent review and publication baseline

The exact finite R1 proposal received independent provider R2 source/design approval (review SHA25606049932ecd539c1e39f00b6784430802036e888ce40fab930de8103e8e132d9). Root separately read the complete Census/Release consumers, literal original state and all eleven journal events. All three edit paths are byte-identical across original e047, Stage1 5c08, Goal ba691 and correction275b47. The original producer runs bootstrap in the same captured CLI process; the actual executable and runtime-admission observations agree on PID16543 and the original run. The historical failed Stop emitted no release target, so that observed agreement is not reported as a successful capture. Implementation must compare to its actual live captured target and refuse every mismatch. This plan is published before the finite test/production change; all execution and native gates remain open.

## Applied correction and finite verification — 29 November 2026

The plan was published at f6642f42a7062637e6cacb3e3181685c129cd31f before implementation. Root and the independent provider review approved the exact three-file candidate (full patch SHA256 1e4c318c913f12d3427a2527968725294c3affe72974e49e8d78ebaddeab24f6); the full independent review is 1cc6ae7d7f449615998d1ef452ceb9cb73a216fca9f661ff9d1f8181b03175e4. Production changes only LegacyNativeStopCensus; original process capture/release branding, publication, WorkSync owners and deadlines remain unchanged.

On current root integration 165814b81de7324b28f0b74d7e30d8923bd73113, tests-only baseline RED selected exactly three cases: empty subscriptions, completed bootstrap without subscriptions, and their combined ordinary CLI shape. All three failed at the actual non-null capture assertion; 115 other cases were filtered, not passed. Node was 26.12.1; exit 1 after 4.299 seconds; log SHA256 b003983aa15bb6136ecfec705cf3a7b2316e57c2722d6f2141940399ede457c5.

After the reviewed production correction and normal formatting, LegacyNativeStopRelease.test.ts completed all 118 cases successfully, including the preserved absent-pair digest and release-brand controls and the new strict metadata/currentness cases. The same two-file invocation was then killed by SIGKILL before Ordering results; its overall exit was 1 after 27.128 seconds. Log SHA256 82e3f1bc5965dd0dbbb9903aa5fdefdc52222ba91d9f14416e72bb439acbd40b. A separate invocation of only LegacyNativeStopOrdering.test.ts, with the tool heap bounded to 768 MiB under the observed memory pressure, also received SIGKILL before results after 17.752 seconds (log SHA256 d44ac4074a7cbc686e15a6fd571ed008ff7a234d2265e35b1fc1700229b0ff1a). No Ordering or whole-cohort PASS is claimed, and the unchanged interrupted graph is not rerun. Application/test deadlines were not changed.

The exact three formatted files passed fast ESLint. The normal source-size guard passed with 5,598 production files, the unchanged 139 frozen exceptions and 800-line limit; the production correction is 390 physical LF. The existing Team Provisioning architecture guard passed. Formatting, lint and guards used the pinned Main Node 26.12.1; the compiler/typed-lint, Ordering, current CI and actual native Desktop pre-Quit release/import gates remain open. Unit fixtures do not establish actual native process exit.

Currentness remains the established FINAL-census contract: complete() validates the captured directory and original target after physical Stop/WorkSync drain, then brands that final census. The new during-drain foreign-run case tests a target mismatch, not a new rule freezing every initial bootstrap value. Still-valid requestHash/event-time changes AFTER publication invalidate the original proof through the complete final digest. No initial-census policy expansion is introduced.


## #982 reconciliation — original macOS artifact 15316251228 (29 November)

Integrate the independently reviewed #1318 census and its two regression files from
`aad5a285674ea82e494139b26deb96f22995648a`. All listed direct preservation dependencies
were checked against #982 parent `ca25b9d9`. The historical 118-case donor result is
not an integrated qualification; the donor Ordering run was interrupted.

The separate actual failed job [141362025419](https://github.com/777genius/agent-teams-ai/actions/runs/46264636051/job/141362025419)
has ZIP SHA-256 `8b656560221e7805125372185957b5e89f23e13fc9565ace8d6bae4565a1e9a1`.
Its ordinary completed state has terminal.finishedAt=1795964357358 and
phaseEnteredAt=1795964357359; terminal journal ts=1795964357359, final submitted
ts=updatedAt=1795964357362. The pinned [v0.0.161 state writer](https://github.com/777genius/agent_teams_orchestrator/blob/v0.0.161/src/services/teamBootstrap/teamBootstrapStateStore.ts#L223-L260)
retains caller finishedAt but uses its own timestamp for both phaseEnteredAt and
the terminal event. Require startedAt <= finishedAt <= phaseEnteredAt <= updatedAt
and exact terminal event/phaseEnteredAt equality, not equal finishedAt. Keep all
eleven event/identity/order checks and the old equal-time fixture. Add a one-ms
distinct timestamp positive and a mismatched journal/phase negative.

Within the bootstrap branch, this reconciliation supersedes the earlier section 4
timestamp equalities: the terminal journal timestamp equals phaseEnteredAt, while
finishedAt may precede it under the ordering above. The existing 1 MiB file bounds,
1,024-entry census bound, closed field sets, eleven-event sequence, original
process and WorkSync release requirements, and single-Stop deadline remain unchanged.

The same real source retained exactly
`members/team-lead/.member-work-sync/runtime-admission/capability.json` alongside
journal.jsonl. The pinned [headless producer](https://github.com/777genius/agent_teams_orchestrator/blob/v0.0.161/src/cli/print.ts#L2982-L3011)
explicitly owns GROUP only and never advertises recoveryProtocolVersion 2. Its
[identity](https://github.com/777genius/agent_teams_orchestrator/blob/v0.0.161/src/utils/groupMailbox.ts)
uses the same bootstrap/runtime run, PID and both run keys. Accept only that closed
12-field original group record, with the same captured team, lead, run, PID, both
protocol versions, exact run keys and valid timestamp. The optional directory must
contain the one regular unlinked capability file only; every mailbox/control/ack,
unknown field, foreign or unresolved owner remains refused. Include the original
group record and directory in the existing final census digest, with absent-file
digest unchanged. Keep the clean original WorkSync snapshot, report/outbox,
token, identity, original process release and drain guards. No native capability
is created/retired by this reader; it only classifies already retained metadata.
Extend the existing WorkSync census tests and real capture API unit boundary.
Do not claim this historical artifact or the finite tests are genuine native PASS.
No new modules or public contracts; current CI and original Desktop Stop/import
remain required.
