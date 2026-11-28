# Family C profile identity foundation — new consolidated design

## Publication status

This is the complete NEW review candidate assembled from the exact retained components listed below. It is not recovery of the lost 190,483-byte fd5 plan or its 121-path manifest. It has no implementation, schema/type/runtime, timing or native PASS claim. Component reviews do not replace final root acceptance of the complete manifest and publication.

Proposed normal repository plan path: docs/plans/provider-migration/opencode-profile-identity-family-c-foundation-plan.md. Publish this complete reviewed design, its exact machine manifest and expanded command companion through the normal checked docs-only workflow BEFORE applying associated tests or production implementation. This checkpoint performs no repository mutation or external publication.

## Normative precedence and scope

The complete original texts are embedded below without semantic edits. Their historical status paragraphs and references to future companion chapters document when each component was written; they do not reopen a source question expressly resolved by a later listed amendment. Runtime/valid-fixture/timing gates remain open. In a precise conflict the later specified amendment governs:

1. Recovered bridge plus 3D/3E supply their exact original/legacy requirements; they are components, not a recovered complete old plan.
2. New A and B1 establish the foundation, then B2-r2 and its addendum establish cold metadata, action preclaim and D13. Ref is217 bytes; B3A explicitly supersedes the older214-byte sentence.
3. B3A-r3 supersedes preliminary public Ref-plus-callback issuance and defines closed original issuers, protected changed reference, initial admission and actual effective-configuration observation.
4. B3B-r4 supersedes preliminary eager adapter claims with ONE actual original read for both classifications in the NEW adapter. Direct legacy APIs retain their existing ordering. The exact completion-only contract and explicit Refresh UI remain separate from native readiness.
5. The codec/route addendum and readiness-integrity-r2 define Main/private probe discrimination and the protected full readiness pair, including the mixed legacy integrity branch.
6. The final routing/Windows r2 explicitly closes synchronous known-C bypass, the same router mode/cutoff forwarding, shared original BASE recipe, deferred sidecar, early physical version-broker inventory and late exact original C grants. The new facade import uses ./profile-identity; the owned-process barrel is unchanged.
7. Qualification-r3 and manifest-r4 are the final finite scope/size/job/command contract. Expanded commands-r2 is an adjacent exact companion.

The manifest has264 unique paths:125 existing production edits,5 new production modules,1 existing configuration edit,50 existing test edits,3 new test files,3 edited native fixture files,64 read-only production/config dependencies and13 preserved read-only tests. The five new production modules and three new tests are exact enumerated paths, not an allowance for later helpers. Source-size800/frozen2010/other existing exceptions remain unchanged; no additional exception is authorized.

The source review snapshot is Stage1 227b364284ae419788026ef8937d1ccb52d6cf0e with Goal4b525710b16dd29f40756044b78b6a81f2493fe3. selectedOriginal is a review baseline, never whole-file overwrite authority. Root has subsequently integrated Taskboard and incoming6a on fd1e07f73f92b217021100e152dc8ed575b21428; preserve those actual changes and any separately reviewed later incoming clarification/CodeQL changes during normal application. No claim is made that all local files still equal the older review snapshot.

The six Goal-only production joins and five tests/shared fixture apply ONLY AFTER actual authorized normal #1315 merge and integrated checks. Independent Stage1 foundation implementation may follow plan publication without importing absent Goal files; neither partial activation nor whole-C completion may be claimed before their required consumers and actual gates. #982 remains open/ready/unmerged/auto-off as separately instructed; this document authorizes no PR merge or CI control.

## Complete component texts

Component filenames below identify exact checkpoints. Their full text is embedded in this file, so an implementer does not need an unavailable historical agent store. The adjacent machine manifest retains exact full source blobs/bytes/hashes; the adjacent qualification commands expand finite paths and do not execute themselves.



---

## Embedded component 1: Recovered source bridge

Source checkpoint: C-source-bridge-r1-A1-A2-complete.md. SHA256 fdb3451cd459c61b6d4a53fa607528065ecee36b4adfdaa3b301172a656cdc6f.

# C source transition, trusted startup binding and logical tails — NEW companion r1

Status: a NEW complete source/design amendment, not a recovered historical bridge. It supersedes alias-r1's same-material carry requirement and adds the independent early source binding missing from the old source. No implementation, compiler, runtime, timing or final approval is claimed. Source facts were reread at ff7a9c7ca31779b02dc5e1845905b69ccac8b1d5; these source paths are unchanged from a37 except unrelated later integrations. Keep the independently reviewed Windows work and incoming ModelProbeOwner sticky-original guards.

## 1. Actual independent boundary and legacy anchor

Actual TeamHostProfile has NO sourceGrants field. selectRuntimeSourceSeed checks owner/revision, teamScopes, unique management profile/config/provider and project cwd. bindGrant consults actual original source command/index but cannot independently authenticate a newly supplied Main descriptor/preferences digest. A hash or callback supplied with that same late request is not such authentication.

Actual legacy record revision is:
  runtimeDigest({
    previousRevision: input.expectedRevision,
    commandId: input.commandId,
    grant: input.grant,
    candidate: input.candidate,
    ...(input.intent ? {intent:input.intent} : {})
  }).
The strict publication input is exactly grant/commandId/expectedRevision/candidate/optional intent. Its separate fingerprint is runtimeDigest(input). readStoredPublication compares every saved source/resource/profile/config/provider/revision/expectedRevision field to that decoded input. validateRuntimeSourceHistory requires one selectionDigest per legacy source; first previousRevision equals that selectionDigest and every later previousRevision equals the preceding revision. Therefore an alias's exact tail revision commits its canonical publication identity and, through the validated chain, the original seed selection. Mutable phase/resource/native-outcome state is checked separately by its existing rules; it is not falsely described as immutable revision content.

Alias is the four-field strict literal from alias-r1:
  {commandId:Id256, revision:Hex64, authorityDigest:Hex64, slotKey:Hex64}.
Its revision is a COPY of the ACTUAL original legacy record selector, not a freshly computed secret surrogate. This is explicitly an old fast witness retained for that old original. An outer KDF does not erase it. Never use it as fresh material/native authority or as an input to semantic target/seed/profile/native identity. Legacy original responses and the exact old expectedRevision selector in a real transition retain their established identity; no additional raw-secret hash is created.

Alias.authorityDigest remains the separate source-grant authority domain:
  managementDigest({
    domain:'agent-teams/opencode-runtime-source-grant-authority/v1',
    ownerId,ownerRevision,contextId,projectPath,runtimeId:'opencode',
    profileId,configRevision,teamScopes:normalizedOriginalScopes
  }).
All values come from the actual original strict grant. Only targetId is excluded; its exact value remains pinned by the saved revision/publication. Scopes remove exact duplicate triples and use code-unit tuple sorting. This is NOT the full Main authority digest below.

## 2. Exact full nonsecret base authority and artifact commitment

The full Main base-source authority A is a closed explicit projection of ONE actual loaded descriptor row and owner, before source.current selects any derived revision:
  {
    version:1,
    owner:{
      ownerId,revision,storageRoot,
      profile:{
        profileId,reviewTransport?,
        nodeExecutable,nodeVersion,nodeSha256,
        hostEntry,hostEntrySha256,expectedBuildId,cwd,
        startupTimeoutMs,requestTimeoutMs,writeTimeoutMs,shutdownTimeoutMs
      }
    },
    selected:{
      runtimeId:'opencode',owner:{ownerId,revision},
      contextId,projectPath,profileId,configRevision,
      preferences?:{projectRoot,globalRoot}
    },
    teamScopes:normalizedOriginalScopes
  }.
Use exact validated strings/optional-field presence. Do not resolve a storageRoot spelling that the current descriptor decoder did not normalize. The owner profile env is excluded; its inherited/private execution material is represented by the actual qualified profile/slot, never a fast env digest. Physical executable/delivery pins keep their physical-integrity meaning. The base descriptor profileId/configRevision are included; EFFECTIVE runtime-source route labels are not substituted for these base labels.

  AHash = managementDigest({
    domain:'agent-teams/desktop-opencode-source-authority/v1',
    authority:A
  }).

The artifact Body gains one REQUIRED strict field:
  sourceAuthorities: SourceAuthorityCommitment[0..64]
where
  SourceAuthorityCommitment = {
    slotKey:Hex64,
    authorityDigest:Hex64,       // AHash
    grantAuthorityDigest:Hex64  // the source-grant projection above
  }.
No raw A copy, env, raw profile hash, arbitrary targetId, callback, final Ref or token is added to this list. Entries are canonically sorted by authorityDigest/slotKey/grantAuthorityDigest. Require uniqueness both in that tuple AND in (slotKey,grantAuthorityDigest), so exactly one full A can bind a given original source-grant/slot in this artifact. Actual descriptor uniqueness by (runtimeId,contextId,projectPath) supports this rule; future descriptors do not silently inherit an older A. Contradictory bindings hold. Each slotKey must name exactly the matched existing OpenCode management slot. The list equals the actual admitted per-owner OpenCode source rows, never arbitrary extra commitments. 64 is the actual Desktop descriptor management-row maximum, not a new limit imposed on its unrelated retained source history.

The preparer accepts these ONLY through a nominal captured-source-input object constructed by the trusted Main composition from the actual digest-verified descriptor and exact raw profile. It accepts full typed nonsecret authority inputs at this early trusted boundary, computes both digests itself and binds them in the SAME artifact proof. Late RPCs cannot add, replace or construct a commitment from a supplied hex. A standalone/adopted profile without a captured early binding retains its original metadata/cleanup; it cannot invent a fresh Desktop source A. Empty binding is explicit, not a legacy-algorithm selector for protected originals.

C TargetIdentity.authorityDigest now uses this BASE AHash for both base and source-derived Main targets. Effective profileId/configRevision remain the separately approved flat original tuple; an exact source reference stays in TI.source where applicable. Derived semantic identity comes from the actually qualified effective management core. This is an explicit C-only recipe decision; the original v1 target hash is unchanged.

The source-family profileIdentity uses the EXISTING generic TI codec with source REQUIRED ABSENT:
  {version:1,capture:Ref,slotKey,authorityDigest}.
This is 400 bytes, versus SlotMarker315. No duplicate sourceAuthorityDigest field is introduced. Other family SlotMarker codecs and the generic TI shape remain unchanged.

## 3. Real Main producer and two sequential leases

The existing normal Desktop path is registerDesktopAgentBackend -> digest-bound external descriptor -> DesktopBackendFeature.load -> CapturedHostClient.open -> CLI's pinned profile reader. There is no existing product raw-profile writer here; nativeEmulatedProfile is not used as a production issuer.

Implement the early producer in the ALREADY PLANNED createDesktopProviderManagementPort module and its DesktopBackendFeature caller. Physical initialize captures a nominal bootstrap object from the actual descriptor/owner/client selection only; it performs zero KDF, source adoption or Host start. It validates/selects only exact ownerKey rows. Full async preparation occurs from the client's existing original start flight before spawn.

Count CapturedHostClient.ts as one NEW existing production path in this amendment. Its private constructor receives the nominal bootstrap made by that composition, not a public callback or arbitrary authority map. Its existing single startPromise owns the actual async preparation. A thin pre-spawn call may delegate into the already-counted helper so the 800-line cap remains unchanged; no new exception or hidden module. The final formatted source cap is a gate.

Before acquiring any lease or writing:
- Re-read the same physical LEGACY_AGENT_HOST_PROFILE_PATH/SHA256 using the existing bounded reader and retain exact octets, at most256KiB.
- Strictly parse that profile and compare its ownerId/revision/storageRoot to the ACTUAL descriptor owner.
- Match each selected source row to one exact raw management profile/config/provider and the corresponding slot; preserve actual context/scopes/project checks.
- Recheck the descriptor selection's physical pin/current client/owner and reject transport-only or missing profile inputs as a source of fresh authority.
No renderer data, latest descriptor selection or Windows-only source association creates this binding.

Main then acquires the EXISTING acquireProfileWriterLease(storageRoot), calls shared prepareProfileIdentities with the nominal early inputs and exact raw profile bytes, and uses the same pending/artifact/head recovery protocol. Adopt preserves the profile bytes; the new authority commitments are artifact metadata, so no original profile file is rewritten and no second sidecar/journal is added. Source aliases are minted only after exact old-source joins; no grant or token is returned before the settled head/readback and currentness checks.

Main releases its lease in a finally block after the ACTUAL preparation has settled. An early raced public cancellation cannot free this lease or its crypto reservation while work is still running. The client is fenced before/after the await; cancellation/seal/owner change prevents a late spawn. A live foreign Host lease is not stolen, and absence of a child is not proof of released native debt.

Only the exact settled Ref is passed in a reserved Main-owned startup environment key LEGACY_AGENT_HOST_PROFILE_IDENTITY_REFERENCE, as strict canonical JSON (214 ASCII bytes). Do not transmit full source authorities through the environment, add them to the public handshake or mutate the original SelectedHostProfile/physical digest. Reject a caller/profile-owned conflicting reserved key. Ordinary native prompt/review settings keep their existing paths. This new binding is captured before spawn, not accepted through a management RPC.

CLI passes this exact startup selection plus raw bytes into the NEW async createTeamHost path. createTeamHost acquires its own existing lease ONCE, rereads physical profile and exact original Ref, checks raw-octet equality with that artifact, and constructs owners while retaining that SAME lease. It must not acquire in CLI then reacquire inside createTeamHost, or release its verified lease before owner construction. No latest-head fallback. Main's earlier lease and Host's retained lease are sequential, never simultaneous. CLI signal installation/cancellation before its first await stays as previously specified.

A standalone Host may prepare its own trusted non-Desktop runtime profile under its normal lease, with empty sourceAuthorities; it gains no fabricated Main source grant. Already-ready Main original read/cancel uses the ready-only lane and does not wait for this fresh start/preparation. Metadata-only cold startup and unrelated startup failures retain their previously stated distinct outcomes; this amendment does not promise every unavailable Host can be cancelled through a replacement start.

Use one original monotonic prestart budget captured before the first new await and intersect actual caller/startup remaining bounds. Do not reset it at lease, KDF, spawn or handshake. Exact max-work timing remains UNQUALIFIED; this chapter does not approve 90seconds universally. Source bindings add only bounded nonsecret SHA work and the same artifact job, not64 extra KDFs. The independent Host original verification is another actual artifact qualification and must be counted, not called free.

## 4. Independent Host fresh-source and target verification

For each late fresh source/management request the Host receives the private captured base TI and exact flat route/grant fields. It:
1. Requires the exact independently qualified original artifact/slot, never an incoming-version fallback.
2. Finds the exact artifact sourceAuthorities entry for TI.slotKey and TI.authorityDigest.
3. Recomputes grantAuthorityDigest from the actual strict base grant and requires equality to that committed entry; validates the normal Host seed/owner/scope/cwd predicate against that ORIGINAL profile.
4. Uses the actually qualified base/effective management core, selected source relation and material to compute the expected C target:
     managementDigest({
       domain:'agent-teams/opencode-provider-management-target/v2',
       authorityDigest:TI.authorityDigest,
       profile:qualifiedManagementCore
     }).
   No captureId, full Ref, pointer revision, effective route labels or old legacy hash enters this semantic preimage.
5. Compares the supplied targetId to that independently derived value and qualifies the exact route/optional original source separately before admission.

This is not trust in an RPC's hex: the full A and grant commitments were independently installed before the RPC and are covered by the actual artifact proof. A caller can neither add A nor choose a different base slot by constructing a TI. The source command's base TI forbids TI.source; source-derived OAuth/management TI may name its exact source under the existing separate route contract. Ordinary Runtime captures do not acquire a Desktop-only field.

Legacy targetId is never checked with the new formula. The early Main alias issuer verifies the ACTUAL original old descriptor target relation using the old recipe privately; the artifact's legacy alias then pins that actual old record. An alias alone cannot bind a new A or turn old source material into C material.

## 5. Alias carry is lineage, not material or readiness

This explicitly SUPERSEDES alias-r1's same-M carry clause. Carry unchanged commandId/revision when the verified predecessor has the same source-grant authority/locator AND the same independent full-A source binding. New slot material/token may change. This retains one logical source family across a new base-secret admission; it does not say the old seed, key, readiness, native generation or recipe is equal.

The new slot/account material/policy and every fresh publication are independently qualified. Old references retain their exact old artifact/record/material requirement. An old original whose material is unavailable remains an honest original-only hold for new native use; metadata and cleanup do not borrow the new seed. Different preference roots/full A cannot carry the alias merely because grantAuthorityDigest is equal. The alias's (slotKey,authorityDigest) joins the UNIQUE sourceAuthorities (slotKey,grantAuthorityDigest) entry in that SAME artifact. On carry, require that predecessor and candidate entries have the exact SAME full AHash. An unbound metadata-only alias cannot become bound merely because a later artifact adds a matching grant digest; the trusted Main producer must perform a NEW exact old-descriptor/old-target admission, or omit that alias from the new artifact. If a preference change makes that admission fail, preserve the old artifact/originals and treat the new A as a separate family. Do not carry an old read-only alias into a body where it would accidentally match a new A. Replacing the alias command/revision is a new exact original-tail admission, not a latest refresh. Missing original or a changed old tail after an await holds; no guessed alias repair.

## 6. Exact protected publication and index variants

Keep the old v1 command, unversioned record and schemaVersion1 index decoder/recipes as the exact legacy branches. Add strict C-only publication/command/record branches.

The private captured protected publication is:
  {
    schemaVersion:2,
    grant:RuntimeSourceGrant,
    commandId:Id256,expectedRevision:Hex64,
    candidate:strictProtectedRuntimeSourceCandidate,
    intent?:'configuration',
    profileIdentity:BaseTargetIdentity, // TI with source absent
    sourceMetadata: {nativeGeneration:'v1'} |
      {nativeGeneration:'v2',engineVersion:'2.1.4'},
    selectionDigest:Hex64,
    predecessor:{kind:'base'} | {kind:'source',commandId:Id256}
  }.
The original C seed selection is minted from the nominal seed:
  managementDigest({
    domain:'agent-teams/opencode-runtime-source-seed/v2',
    sourceId:grant.targetId,
    profile:qualifiedBaseManagementCore
  }).
It contains no original Ref/captureId or copied legacy seed hash. selectionDigest is copied explicitly into both the protected record and receipt so structural replay can compare the exact seed identity without materializing a profile. It is not inferred from generation or an opaque returned hex.

The protected record uses the same fields except expectedRevision is named previousRevision, plus its required revision:
  managementDigest({
    domain:'agent-teams/opencode-runtime-source-record/v2',
    publication:theExactPrivateProtectedPublication
  }).
The protected command fingerprint is:
  managementDigest({
    domain:'agent-teams/opencode-runtime-source-command/v2',
    publication:theExactPrivateProtectedPublication
  }).
These are ORIGINAL publication-integrity recipes, not native/profile semantic recipes. They bind exact PI/full A, sourceMetadata, selection, predecessor and all existing public/native/source inputs. Their revision still supplies the existing runtime-source:<revision> routing labels; C roles exclude those labels from semantic identity. The old expectedRevision in a legacy transition is the copied existing original selector required by that actual command, never a freshly computed raw-secret surrogate.

The source receipt explicitly picks its fields: schemaVersion2/kind runtime.source, existing command/source/resource/profile/config/provider fields, selectionDigest, exact BaseTI/sourceMetadata/predecessor, expectedRevision/revision/fingerprint/publicationJson and current phase/outcome fields. resourceId remains its actual grant.targetId. No generation/identity field leaks into unrelated strict families through target spreading.

The protected candidate may contain only the actual C version of configuration observations or a valid original-compatible structural candidate. Before producing a fresh protected candidate, a copied legacy configuration reference must be independently qualified/transformed under the exact C policy at the already-owned async source preparation seam. A raw legacy file SHA is not inserted into a new semantic proof by relabeling it. Family A/B original domains and native physical delivery pins remain unchanged.

Index v2 is strict:
  {schemaVersion:2,records:(LegacyRecord|ProtectedRecord)[0..1024],
   current:{sourceId:Hex64,revision:Hex64,commandId:Id256}[0..256]}.
The existing private file checksum and8MiB physical cap remain. Old records are retained with their exact fields/algorithms; the complete index file naturally changes when its new row/pointer is appended. Do not rewrite old command receipts or convert old record IDs.

## 7. One logical tail and exact CAS

For C rows, the logical family is the immutable full base A + slotKey + computed source-grant authority, not targetId/token/current profile. Different A/preferences are different families. A source-grant digest alone never merges rows. Legacy families retain their original sourceId until an explicit verified bridge edge joins one.

predecessor.kind=base is legal only when this qualified family has no actual original tail. expectedRevision must equal this exact nominal base seed selection. It cannot be selected merely because the requested new targetId lacks a current pointer.

predecessor.kind=source names ONE actual earlier indexed command. previousRevision must equal its ACTUAL saved revision, and it must be the currently unconsumed logical tail. For a legacy predecessor, the current nominal artifact must contain its exact alias commandId/revision and the independent full-A binding above. For a protected predecessor, its actual command/index/publication BaseTI/sourceMetadata/selection are cross-checked and its family must match. Every edge points backward in the existing record order; self links, forks, missing predecessor, duplicate commands/revisions, cycles, ambiguous family joins or a stale tail hold.

An original published command is looked up BEFORE choosing a fresh tail and returns that exact original. It never acquires the current successor's PI/metadata. A retained incomplete original resumes only its saved publication/expected predecessor under its existing owner and remaining bounds. Supersession is not permission to rebase it.

The pure history validator builds a bounded temporary logical-tail relation during the existing read. It retains legacy checks within each original legacy segment, validates every C command/index/publication identity, and requires current to equal exactly the graph's unconsumed tails. It does not demand one selectionDigest across a C family after a legitimate independently qualified base change; each protected row's own seed identity is immutable and cross-bound. Metadata parsing/grants are not runnable qualification.

The first C transition replaces the predecessor's ONE current pointer with the new actual sourceId/revision/commandId and appends ONE record. It does not keep both old and new pointers, delete old history, add aliases as index records or consume an extra current slot. At256 logical tails, replacing one is legal if the full1024/8MiB budgets fit; adding a257th distinct family is refused. At1024 records any new append holds. No history eviction, cap increase or fallback to a second journal.

Before the first new prepared receipt/native effect, preflight the actual completed versioned receipt/publication and prospective index serialization against existing bounds. Repeat the exact original tail/receipt/index checks after every relevant await and at the existing synchronous publication boundary. The existing FileRuntimeSourceIndex owner may factor a pure prospective-index builder/preflight; it does not gain another persistent owner.

For C only, commit the validated index row/pointer before exposing the newly admitted management selection, then finish the existing command ACK. The protected prepared/verified receipt already exists. A crash after index before admission/ACK is an existing-original lost-ACK case, not authority to republish a different candidate. Metadata lookup can reconcile only that exact index/receipt/publication after all original guards; runnable selection remains independently qualified. Legacy publication ordering/bytes remain on its original branch.

## 8. Unfinished work and resource guards

Keep source resourceId=actual grant.targetId and all credential/account fences unchanged. Extend the EXISTING RuntimeSourceIndex.assertSourceReleased predicate to the exact validated logical family: all predecessor/successor namespace IDs and matching original protected family records, including still-unindexed source commands. An actual legacy anchor identifies its old namespace; unrelated equal source-grant digests do not.

Any other prepared/verifying/verified command or resourceHeld original blocks the transition, including an old namespace with cleanup debt. Do not migrate while such work is hidden behind the new targetId. Same original command/flight duplicate semantics remain; stale finally/cleanup cannot retire a successor. Unknown/ambiguous malformed family membership holds new admission. Source close keeps its original checks/custody cleanup without fresh profile/KDF. The physical account resource grouping and A/B credential descriptors are not changed.

## 9. Actual old current, frozen base, and original-only restore

Before the first C publication over an aliased legacy tail, current/retained selection returns/selects the ACTUAL old original reference and truthful original metadata. It does not rewrite the old sourceId, revision, profile IDs, generation or readiness as a new protected-ready summary. That metadata does not supply new-slot material. If the old original lacks the material/metadata required by its original algorithm, that operation holds; separately addressable read/cleanup remains. A new publication may independently qualify the new seed and perform the exact old-tail CAS without borrowing old native readiness.

CapturedRuntimeSources gains a private ORIGINAL-selection branch tied to the captured nominal base binding and independently validated old command/index or protected family. Its sourceId validation is not globally loosened: same-ID remains the ordinary case; a different actual original ID is accepted only through that exact bridge/original relation. Public DTO shape is unchanged. No returned generation or marker hint creates the relation. current freshness stays separate; original lookup never invents configurationCurrent.

If there is NO published source, a new protected base selection is explicit and frozen before a launch captures it. Main source summary uses its actual protected base grant/seed selection and real base route. For Runtime recipe capture without a Main source publication, a private nominal virtual base reference is:
  sourceId = managementDigest({
    domain:'agent-teams/opencode-runtime-source-base/v2',
    slotKey,scope,projectPath
  });
  revision = managementDigest({
    domain:'agent-teams/opencode-runtime-source-seed/v2',
    sourceId,profile:qualifiedOriginalBaseRuntimeCore
  }).
scope is the exact existing {teamId,projectId,workspaceId}; projectPath is the captured original path. The member's already-required SlotMarker pins the exact artifact independently. No extra index row, command receipt or fake published summary is created. Non-OpenCode/legacy undefined-source behavior remains exact.

Original resolution first qualifies the saved parent/PI and exact reference. A virtual base must match BOTH values computed from that ORIGINAL base, not the current profile; a published source must match the actual exact indexed sourceId/revision. If neither or both branches match, hold. Missing expected published state never falls back to a base; missing base never follows a later pointer. This deterministic exact-domain check is not an inference from missing marker/record. A launch captured before first publication keeps its original base after a later publication. No Ref/captureId/artifact checksum enters semantic native/profile identity. Compiler/current/inspect callbacks consume an already-prepared nominal result and do not start KDF.

Original source lookup/close and metadata bootstrap do not walk/KDF every history row. Selected fresh/recover/native work qualifies only its actual original PI/material under the existing async owner. Structural history may read the bounded exact alias original metadata; it never returns that as a runnable seed. Missing committed original data is not adopted or recreated.

## 10. Exact bounds and path effects

The required new authority list is253 bytes per independent entry;64 entries plus separators is16257; adding the Body field costs16278 bytes. Combined with the alias revision amendment:
  Body 1746207
  artifact KDF preimage 1746270
  Envelope 1746370
  immutable capture file including LF 1746371
  Preparing state 1746736
  preparing state file including LF 1746737
  Settled282 / file283.
Ref214; base TI400; source-bearing TI567 remain unchanged.
These are exact compact-JSON independent maxima, not a valid duplicate-filled schema specimen or runtime qualification. Raw profile and physical descriptor remain their existing256KiB inputs; source bindings are only compact nonsecret commitments, not repeated full descriptors. Existing8MiB aggregate KDF-input budget, source index8MiB/1024/256, publication limits, Main intent16KiB and all capture/launch bounds remain. Prospective actual byte preflight is required; no universal all-maxima-fit claim.

Current reconstructed core121 gains ONE existing path: src/features/agent-backend/main/infrastructure/CapturedHostClient.ts, for the real pre-spawn trusted binding. Proposed core becomes122. No second new helper: createDesktopProviderManagementPort already owns the Main bootstrap factory; four foundation modules own the shared strict commitments/preparer/artifact adapter; existing CLI/createTeamHost/readProfile/package export carry exact Ref and lease. ProfileWriterLease implementation does not change; expose/reuse the existing acquisition through the counted package entry rather than a duplicate lock.

Already-counted source paths: RuntimeSourceIndex, FileRuntimeSourceIndex, runtimeSourceContracts, runtimeSourceGrantAuthority, commandRecords, createHostProviderManagementComposition, createRuntimeSourceMethods, CapturedRuntimeSources, capturedRuntimeSourceGrant, DesktopBackendManagementTargets/Feature and exact source/runtime capture consumers. SourcePI full-TI and selectionDigest/predecessor fields are explicit schema changes, not hidden annotations. Any additional necessary factoring path must be counted before creation. R4, tests and Goal remain separate manifests.

## 11. Finite decisive qualification

- Actual unchanged legacy record/command/seed: alias pins complete revision chain; coherent command+index rewrite fails alias, no latest repair.
- Normal Desktop real descriptor/pinned profile: prestart Main artifact -> lease release -> Host original requalification under retained lease -> fresh source succeeds; no fixture-only issuer.
- Descriptor owner/root/profile mismatch, absent transport-only raw profile, wrong slot/provider/scopes, arbitrary late A/TI, changed preferences roots or reordered/deduped-scope mismatch refuse before authority publication. Exact scope normalization positive remains.
- Cancellation/timeout at each Main/Host KDF, lease/head/readback and pre-spawn boundary: no late spawn/hello/grant; actual crypto/lease reservation retained until settlement. Already-ready original read/cancel does not wait for startup.
- Changed base SECRET with same full nonsecret family: NEW token/material independently qualifies and ONE logical current slot is retained through exact publication. Old original metadata/cleanup/replay retains old PI; old readiness/material cannot be borrowed. Changed A/preferences is a different family and cannot use the alias.
- Full256-tail migration positive with one pointer replacement;257th new family,1024-record append and exact byte overflow refuse before source/native admission. No old receipt rewrite or dropped history.
- Unfinished old prepared/verifying/resource-held command prevents migration; cleanup remains exact; subsequent new action succeeds only after actual release and fresh original-tail check.
- Stale predecessor, fork, same command different original, foreign alias/source A, missing command/index/publication, PI/metadata/selection-only tamper and mutation at each await hold without overwriting foreign/missing originals.
- First original base captured before any publication restores that exact base after a new pointer; published-old reference never falls back to current/base; ambiguous reference resolution holds.
- Lost ACK: index present/original receipt valid -> exact original result; index-only or receipt-only mutation/missing state -> hold/no manufactured repair. Config-only V2 source retains explicit original engine/generation; native V1 protected path is selected by C marker independently.
- Legacy index/command/target recipes and bytes remain exact; Main native-old unavailable behavior remains honest. No fresh legacy downgrade from missing new fields.
- Same128/256 selected-original material and present-origin cost gates remain open. Count actual startup artifact preparations and selected source material work, not fake/tiny proofs. Native/Host deadlines are not extended by this plan.

Root/provider/coordination R2/R3 are required for this NEW complete companion before replacing the assembled plan and publishing it.

# C source bridge r1 — finite review clarification A1

Status: NEW source/design supplement to the frozen 32,475-character r1. It answers root's five consolidated R3 findings; r1 itself is unchanged. No repository edit, runtime test, source implementation or full-plan freeze is claimed. The full older fd5 assembled document and its exact 121-path list are not confirmed in V8; recovering/reconciling those files is a publication gate.

## A1.1. Concrete client factoring, with an honest manifest delta

At current 0e7, CapturedHostClient.ts has 800 physical lines. Its existing lines139–162 own one pre-spawn phase: physical selected-profile validation, Electron Node launch resolution, fixed environment assembly and spawn options. selectedHostProfile.ts already owns captureHostProfile, validateHostProfile, remainingHostStartup and Electron Node resolution. Move that complete preparation phase into that existing infrastructure module, together with the immutable prompt/review environment capture currently held in two client fields and constructed at116–119. Keep the prompt-suggestion callback and notification buffer in the client.

The client retains the SAME startPromise, actual spawn call, immediate this.child assignment, child listeners, handshake/custody binding, ready bit, native request/reply maps and shutdown/disposal. The preparation function returns a private prepared launch input: command/args/options, the one original remaining-budget closure and a synchronous final-currentness assertion. It neither spawns nor owns a child. No await separates the final assertion, existing spawnWithLinuxChildLaunch call and this.child assignment. bindNative receives that same remaining-budget closure; it cannot reset the C prestart cutoff through the old default startupTimeoutMs behavior.

The prepared function accepts only the private nominal C bootstrap captured from the trusted composition, not a renderer callback or arbitrary authority map. Define its carrier/factory contract on the infrastructure side. The composition helper captures the actual descriptor/owner/client inputs and invokes that factory; use type-only imports for descriptor shapes and no runtime import from infrastructure into composition or back into the descriptor loader. The existing loader's runtime import of captureHostProfile must remain acyclic. Shared identity preparation is invoked through the already-counted package export. Callback predicates from the existing client/owner are currentness checks, never substitutes for the exact descriptor/raw-profile/artifact proof.

This extraction removes the complete old22-line preparation block plus the duplicate environment fields/capture code, rather than compressing comments or changing formatting. Add only the prepared-input call, final synchronous guard and original child handoff to the client. The final formatted client and selectedHostProfile must independently satisfy the existing production line guard; no exception, cap or formatting-rule change. If the actual formatted implementation does not fit, stop and review further principled factoring before widening the patch.

Manifest delta is explicit: CapturedHostClient.ts AND selectedHostProfile.ts are affected existing paths. CapturedHostClient was newly counted by r1. We cannot currently prove whether selectedHostProfile was already in the older121. Therefore122 if already counted /123 otherwise is CONDITIONAL, not a verified final total. Reconcile the actual saved manifest before whole-plan publication. No additional new helper file is proposed.

## A1.2. Exact raw currentness after lease, before commit, and before spawn

The pre-lease read is only a bounded rejection/capture step. After acquiring the SAME Main ProfileWriterLease, reread the exact original profile path and expected physical SHA through the bounded raw-octet reader, and recheck descriptor selection, owner id/revision/storageRoot, client identity, selected slot/provider/scopes and exact raw-octet equality with the captured input. Perform this before any NEW pending write or artifact admission.

For a new admission, retain that original physical selection and repeat the raw/currentness predicate after every preparation await and immediately before each authority-changing synchronous boundary: pending publication, immutable artifact commit and settled-head commit/readback. Repeat it after settled readback before returning the bootstrap Ref. A changed/missing/replaced selected file, descriptor or owner holds that new flight; it must not bless the previous bytes as the changed input. No current profile is substituted into an old body.

The approved pending-recovery exception stays explicit and separate: an existing saved pending:{reference,body} can be completed from its exact SAVED body under its original state/lease guards even if a later caller has different current profile bytes. That is settlement of the old unissued original, not admission of the later caller. It returns no handle for the different caller. Only a separately checked fresh admission may satisfy that caller, and its physical-currentness gates apply normally. Do not accidentally make recovery depend on incoming profile equality, or describe recovery's old body as the new file.

After ACTUAL preparation settles and Main releases its lease, synchronously revalidate the exact selected physical bytes/pin and descriptor/client/currentness immediately before spawn. Any intervening replacement refuses spawn even if an old immutable artifact/head was legitimately committed. The Host independently reopens the selected physical profile and exact startup Ref after acquiring its own ONE retained lease, and before constructing owners. A later external file mutation cannot make an old artifact refer to new bytes. These checks do not claim atomic control over an external writer that ignores the profile lease.

The final pre-spawn check uses the original bounded synchronous raw reader; it does not start a second KDF. Cancellation fences late output while the real preparation promise/lease reservation stays owned until callback settlement.

## A1.3. Negative custody evidence cannot be filtered by an unqualified PI

A positive selected family is anchored by this operation's ACTUALLY qualified original artifact/slot, the independently installed sourceAuthorities binding, and its exact original grant/target derivation. A legacy namespace joins it only through the actual alias command/revision and full-A relation admitted into that proved artifact. Pure history parsing does not brand a claimed stored PI as qualified.

During the existing bounded commands/index validation pass, retain all unfinished/resource-held source originals as negative evidence. Check actual command file key/type, strict receipt/publication/index equality and every original namespace selector (sourceId, resourceId and publication grant.targetId), in addition to predecessor/alias links. A contradictory or claimed-foreign PI cannot remove a row already tied to the selected namespace, legacy anchor, or potentially matching original grant/locator. In particular, do not filter still-unindexed commands first by their claimed TI.authorityDigest.

To exclude a potential unfinished row as genuinely foreign, require an independently established original binding already available to the selected action/Host (a qualified nominal original or an exact pinned legacy anchor), with strict actual receipt/publication joins. A raw PI hex, valid local checksum, copied metadata, generation hint or a body read without its proof cannot establish that exclusion. Unknown or ambiguous unfinished family membership holds NEW publication/recovery effects; it does not merge two semantic families, select another seed, delete a receipt, or block separately authorized original read/cleanup.

No all-history KDF pass is added. The already qualified artifact can validate its own multiple compact authority entries without extra crypto; existing exact alias anchors can identify their originals structurally. Other unresolved originals remain conservative debt. If independent foreign original qualification is unavailable, do not solve availability by trusting that row's asserted PI. Finite tests must include both independently established different-family noninterference and unqualified foreign-looking unfinished rows that remain blocking.

Read-only lookup can return the ACTUAL selected original's metadata under the existing private selector/owner contract. Metadata availability is not runnable/native authority and does not erase this negative-debt inventory.

## A1.4. C index-before-admit and the exact lost-ACK outcome

Do not copy legacy lookup162–164 into the C branch. Legacy publication/admission ordering and its existing reconciliation remain unchanged.

For C, a successful foreground sequence is:
1. Actual prepared/verified receipt, exact candidate/source qualification and confirmed required native verification/cleanup.
2. Atomic index row + one logical-tail pointer commit.
3. Synchronous admission of the exact already-qualified source profile.
4. Exact original guards, then the published receipt ACK.

A C indexed row with an ACTUAL nonpublished receipt is an incomplete ORIGINAL, not proof that step3 completed. C lookup returns that original nonpublished phase (or an honest held outcome when its native/resource state is uncertain), with NO fabricated published selection and no profile admission/KDF. It never auto-promotes merely because the index row exists. C current/new-source selection must not treat that unresolved row as a runnable source; original old-reference reads remain addressable. This precisely narrows r1's generic “metadata lookup can reconcile” / “index present -> result” wording.

An explicit same-original publish/recover resumes this case. It captures the actual command/index/publication, original PI/source metadata and original native result, qualifies only that selected original under the owned request/budget, and rereads them after awaits. It does NOT rerun a successfully committed native version check or append another index row/pointer. It performs only any still-needed original material/currentness qualification, the exact same admission, and the ACK. Unknown prior native outcome/resource custody still holds; an indexed row is not a native outcome certificate by itself.

If admit throws, cancellation/seal wins after index commit, or the ACK cannot be confirmed, preserve the committed index and actual receipt. Do not roll back the tail, create a different command, write a held replacement from a stale local receipt, or repeat prior native effects. A later explicit original recovery can complete the remaining steps. Partial in-memory admission is not a permission: every protected source-derived fresh effect must still check the actual exact original record/receipt and its published state through the counted C source qualification path. Mere profile-map membership cannot bypass it. No second admission map or journal is introduced.

For an ALREADY published C receipt, cold lookup remains metadata-only and returns its exact original selection with zero artifact KDF/native start. Future native work still requires exact original material qualification; published metadata never substitutes for it. This keeps the approved published-lookup positive while making the new pre-ACK crash window truthful.

## A1.5. Full-original guards on success, error and cleanup writes

The existing RuntimeSourceIndex pending flight/check custody remains the owner. Extend that C flight's private state with its exact expected durable receipt, original publication/index/tail relation and sticky originalLost flag; install the exact token before the first new C await. Do not create a second owner, map of authorities, or durable journal.

Before/after every relevant await and before EVERY C receipt/index/admission mutation, compare the actual command to the full expected original value, verify the same flight/check object, writer (or the existing cleanup writer for allowed cleanup), and actual original index/expected logical tail. Before own index commit require the unchanged expected predecessor and absence of a conflicting own record; after commit require the exact own record and the correct original phase of the tail relation. Independently validated unrelated-family appends do not require whole-index byte equality, but cannot alter this relation. Original completed lookup may observe legitimate successors without retargeting its result.

An allowed own state transition updates the private expected snapshot only after its own write succeeds and the exact readback is accepted. A failed/ambiguous write is not permission to adopt arbitrary current bytes. Missing/changed receipt, command/record/publication mismatch, broken original tail or loss of the actual owned flight/check latches originalLost. Identical bytes reappearing cannot revive that flight. Seal NEW source admission on detected original-integrity loss; retain read/cleanup truth. Ordinary caller cancellation/expiry is not itself original-integrity loss.

Apply this guard specifically to the catch writes after verifyRuntimeSourceCandidate and executable/configuration awaits; verifyNative's claim, post-run and post-close result write; settleRetainedCleanup; close's release write; index publication; published ACK; and all lost-ACK/recovery paths. Native run/proof/close callbacks cannot overwrite foreign or missing originals with a fabricated held result. Physically successful close does not prove that canonical resource debt was safely released.

The actual original native check is still closed through its captured custody on failure; coalesce its close with the same existing owned flight/check cleanup. If original integrity is lost, close may be physically confirmed but no canonical release/receipt/index rewrite occurs. Preserve the held/unknown debt and report it truthfully; no stale finally deletes a successor or treats an originalLost check as released. Shutdown must not turn that mismatch into success merely because the child closed.

Finite new controls: mutate/delete the actual source receipt at post-KDF, post-native-run, post-close, pre-index and pre-ACK boundaries; mutate the exact predecessor/index; restore identical bytes after first mismatch; make close succeed after canonical loss. Require zero foreign/missing overwrite, no false published/runnable result, preserved debt and one original cleanup. Add ordinary successful and legitimate same-original cancellation controls so own expected transitions remain usable. These are C branch tests; legacy recipes, Family A/B descriptors and account resource locks do not change.


# C bridge r1+A1 — finite provider R2 clarification A2

Status: source/design proposal only, appended without rewriting the reviewed r1/A1. This closes two concrete source findings from provider, including coordination's shutdown-snapshot edge. No source edits, execution or full-plan publication.

## A2.1. New exact raw-input API in the already-counted readProfile module

Actual owned-process/readCapturedProfile.ts (170a541781c1cc8bc88d667ea526fde219fe24b5) returns JSON.parse(bytes.toString('utf8')); composition/readProfile.ts (7fe16d5e9aef9949072f251690b5c32f35197ac2) returns a strict parsed TeamHostProfile. Neither is an existing byte-return API. A1's “bounded raw reader” names the following NEW C API, not either current return value.

Add captureTeamHostProfileInput(path:string, expectedSha256:string) to packages/legacy-agent-host/src/composition/readProfile.ts. It returns an opaque operation-local CapturedTeamHostProfileInput with the strict parsed profile, a copyOriginalBytes():Uint8Array accessor and assertCurrent():void. The implementation retains the exact accepted byte buffer, original path/hash and private physical observation; accessors validate the nominal local carrier and never parse/serialize the profile to recreate bytes. Returned byte arrays are copies so a caller cannot mutate the saved original. No persistent owner, cache or file is created.

Its NEW bounded physical read enforces the same canonical absolute path, no-follow/regular-file and expected physical SHA requirements, plus a bounded readSync loop using at most256KiB+1 storage and post-read checks. It rejects a file that grows past the limit instead of first reading an unbounded buffer. Record bigint dev/ino/size/mtimeNs, compare before/after fd and final no-follow path identity, verify exact byte count and expected SHA, and retain the original observation. assertCurrent reopens that SAME path/expected SHA, repeats those checks, and requires the same physical observation and exact byte equality. It never follows a new path/digest/current descriptor. No POSIX permission-bit condition or ctime/link-count identity is introduced here.

The composition's physical selected-profile SHA is the existing allowed delivery pin; this helper does not make it a semantic profile identity. Strict profile parsing is applied to the original bytes. Existing readCapturedProfile and readTeamHostProfile legacy APIs/recipes can remain unchanged; NEW C Main/CLI preparation uses the new exact-input API. A fresh direct programmatic C input retains its separately reviewed explicit raw256KiB contract rather than pretending it has a physical file observation.

Expose this specific helper/type through a package.json subpath ./team-host/profile -> ./dist/composition/readProfile.js and its declaration file (the package manifest is already counted). Main selectedHostProfile preparation imports that subpath; CLI imports the same composition module directly. Both acquire their prescribed lease and rerun original.assertCurrent at the A1 boundaries; Main also invokes it synchronously immediately before the existing spawn. The preparer receives copyOriginalBytes, not JSON.stringify(profile). The Host uses its own newly captured physical original and independently matches those exact bytes to the startup Ref under its own retained lease.

No edit to owned-process/readCapturedProfile.ts or its barrel is proposed for this API. The affected implementation/export paths are the already-planned composition/readProfile.ts and package.json, plus the A1 Main factoring path. They must still be verified in the recovered final manifest; no hidden extra path or claim of an existing byte-return API.

## A2.2. Sticky state lives with the retained checks-map custody, including pre-native flights

For C, the existing RuntimeSourceIndex.checks map value becomes a discriminated retained custody value instead of only a naked native check. Keep the legacy native-check branch unchanged. The C value contains:
- the exact original command/publication token and current expected durable receipt, or an explicit preclaim/no-receipt observation;
- the exact original index/predecessor/tail relation;
- sticky originalLost;
- optional ACTUAL native check, its physical state, and its coalesced in-flight close promise;
- the actual preparation completion/settlement state needed to distinguish a public raced result from completed underlying work.

The existing pending entry references this SAME object. Register it in checks before the first new C await, even when no native check exists yet. The optional native field is assigned only when the same existing original frame actually captures that check. There is no second map, fake native check, fake Runtime/receipt, second custody owner, or synthetic resource claim.

Therefore publish finally deleting its pending result does NOT delete originalLost/expected-receipt/debt state. verifyNative, settleRetainedCleanup and close compare checks.get(commandId)===that SAME value and retain it after a failed native close or any canonical loss. A physically clean check whose canonical receipt disappeared/changed remains originalLost negative evidence; neither foreign resourceHeld:false nor a missing row permits deletion or successful shutdown.

A C custody value may be removed only after ACTUAL work and cleanup settle and the exact final canonical state is re-read and accepted: the own completed publication/release or a permitted own held/released outcome, with no originalLost and the required original index relation. A never-claimed/no-native cancelled preparation may be removed after actual callback settlement and exact confirmation that it never published a receipt/index/authority. Loss of that original no-claim observation is held, not permission to manufacture an empty record. An originalLost value is retained until held teardown; it is never revived by identical bytes reappearing and never writes a fabricated release.

Coalesce close on the SAME captured native check. A confirmed close is not repeated. An unsuccessful settled close can retain the existing explicit original cleanup-retry behavior; retry never calls run again, substitutes a current profile/check, or deletes the custody value before canonical release. The native state “none” only records that no native check was captured, not that some missing original native authority was released.

C close first seals new admission. It may snapshot and close currently captured checks, but after awaiting the ACTUAL pending preparations it MUST inspect the CURRENT checks values again, including pre-native values and originalLost entries created/updated after the first snapshot. Coalesce/await any actual late captured original close, then recheck current retained values and actual original command/index state. Any originalLost, unsettled work, unknown/unclean physical custody or unconfirmed canonical release yields held cleanup. The initial snapshot plus a later empty/foreign journal is insufficient. Sealing/currentness guards prevent new native allocation after cancellation; this final scan accounts for work already in flight, not new recovery work.

The current C delete-before-settlement sites corresponding to verifyNative485, settleRetainedCleanup530 and close560 must change accordingly. The same map also makes a pre-native original-integrity loss visible after pending finally, so close cannot falsely succeed merely because no native check was ever allocated.

Finite additions: cancel at pre-native crypto with its public result settled before real callback; delete/change original during native close; close completes cleanly after canonical loss; lost entry remains while pending removes itself; a late callback updates the retained C value after close's initial snapshot; identical row reappears; normal never-claimed cancellation and normal published/confirmed-release cleanup still remove only their own settled value. No new source path beyond RuntimeSourceIndex is needed for this lifetime clarification.

## A2.3. Current-summary shape and the existing physical index guard

The current() API returns RuntimeSourceSummary, not a phase union. For a C logical current tail that is indexed but not actually published, current() therefore throws the existing held outcome; it does not fabricate a phase field, return a ready-looking summary, or silently substitute the predecessor as current. lookup exposes the original nonpublished phase, and explicit old-reference reads keep their exact original behavior.

A1's relational allowance for independently validated unrelated-family appends concerns the owned flight's identity across awaits. It does not relax FileRuntimeSourceIndex's actual observedDigest/observed-file checks or its immediate original-read-versus-index equality before atomic rename. Preserve those existing physical writer checks. An own legitimate intervening append is accepted only through the same store's normal read/validation path plus the unchanged selected-family relation; external replacement/corruption still holds.


---

## Embedded component 2: Recovered external material component 3D

Source checkpoint: C-material-external-v2-part3d-r4.md. SHA256 bbd75903bc9709319b1797019979abfd1d83af8637362bbf0b4ce400979b4a1f.

# C typed original handoff — part 3D
Source/design proposal. All types below are PRIVATE and illustrative names; none is a renderer DTO or an implemented API. Reuse the existing MemberEntry.modelReadinessFileHandoff slot and existing launch/runtime owners.

## Nominal material capsule
The already-planned openCodeProfileIdentity module owns a non-serializable nominal PreparedOpenCodeAccountIdentity. Its private immutable state is:
- original: exact independently verified SlotMarker and original Kdf descriptor; no latest ref;
- account: exact normalized original {provider:'opencode',accountBinding,HOME,XDG_CONFIG_HOME,XDG_DATA_HOME,XDG_CACHE_HOME};
- providerId: actual selected provider;
- keyObservation: null OR {sourceKind:'auth-store-key'|'configuration-key',present:boolean,digest:privateHex64};
- sourceObservation: null OR {digest:privateHex64,selectedKeyOrigin:({kind:'file',path,digest:privateHex64}|{kind:'inline',digest:privateHex64})|null,selectedFileDescriptorDigest:privateHex64|null}; explicit nulls represent the already validated original absence, not a fallback;
- publicIdentities: required protected sourceDigest plus the exact applicable nativeScopeDigest, initialAccountDigest and/or readinessAccountDigest; a selected B file uses its existing nominal scope instead of a new C plain-key proof;
- purpose: 'initial'|'readiness'|'continuation', with the fields required for that purpose.
A readiness consumer cannot use a capsule lacking its readiness-account value; initial requires initial-account/source. Continuation requires the original source qualification and the applicable native credential state below, not an unconditional hex scope. A proof may contain more than one already-qualified output only when the original action actually prepared them.

No raw key, file bytes, parsed auth store, raw profile, CapturedKey/ConfigurationSource object, or old isCurrent/readKey/account-read/authorized callback is retained. Private fast equality digests never leave this nominal or become a public/persisted companion. There is no public structural constructor/snapshot getter; tests must issue real nominals through the existing preparation port.

Existing openCodeProbeAccount.ts supplies:
prepareOpenCodeProbeAccountIdentity({originalIdentity,capturedInput,purpose,budget,preparedFileKey?})
 -> Promise<PreparedOpenCodeAccountIdentity | undefined>;
bindPreparedOpenCodeAccountIdentity({prepared,originalIdentity,currentObservation,preparedFileKey?})
 -> BoundOpenCodeAccountIdentity.
The first is async and guards before/after crypto. The second is synchronous and has no KDF: currentObservation is freshly captured under THIS caller's exact owner/account-read guard. It compares original full Ref+slot or an explicitly qualified derivation from that original, full account tuple, provider, key kind/presence/private digest, selected source/descriptor facts and original policy. Public scope/salt equality alone is insufficient. Only after all checks may the bound result expose protected outputs and the current capture's readKey/source functions for this operation. It never returns the old action's closure.

CaptureKey's equal-auth shortcut and bind preserve sourceKind. C protected/native V1 is selected by original C policy, not native generation or B witness presence. Existing original legacy branches return their unchanged recipes. Missing protected material is held rather than inferred legacy.

Inline first production is a separate PRIVATE provisional frame, not this issued nominal API: before the final Ref exists, the frame may prepare initial input identities under its internally allocated original slot/account descriptor. It has no fabricated SlotMarker and cannot install a handoff, return a profile/identity, or authorize a native effect. Only after exact artifact/head settlement and original readback does the existing frame finalize a PreparedOpenCodeAccountIdentity bound to that committed Ref/slot; all source/pending/lease/abort checks must still hold. The final profile bytes contain the preallocated captureId and input outputs, never their own final Ref. A failure before settlement leaves only the existing recoverable pending body, with no issued capability.

For probe-backed selected files, sourceObservation additionally retains readinessFileObservation: null OR {scopeDigest:hex64,witnessDigest:privateHex64}. It is constructed only from the actual PreparedModelFileKey.proof issued for the same original command/context and released receipt. Preparation checks Accepted.matches against the current selected source, actual proof.encoded equality with the original nativeFileKeyWitness, filesCurrent(), and actual original receipt/consumer before and after await. The private readiness-account observation uses THAT nominal proof.scopeDigest in the literal key field; selected-file descriptor equality alone is never sufficient. The fresh synchronous bind receives the same original-qualified preparedFileKey, repeats those existing receipt/source checks, and compares scopeDigest plus private digest of the exact original witness before exposing the prepared readinessAccountDigest. It never accepts a caller-supplied scope string or keeps the B proof's callbacks in the C capsule. Non-probe initial selected-file deferral and existing checkpoint restore keep their distinct original branches; they do not invent a released probe witness.

Continuation purpose validation preserves the actual credential union. For a C plain present key, the capsule requires the prepared protected native scope and the fresh bind proves current presence/material; the actual restored native credential must carry that scope. For a proven absent key, the capsule has an explicit private {kind:'absent'} credential state and a freshly revalidated absence observation; actual restored.credential must be undefined, as the existing authless restore permits. It does not invent a scope for absence. For selected-file credentials, it has a private {kind:'selected-file'} state and follows the existing B nominal original/wrapper or explicitly authorized legacy-checkpoint restore branch. Scope comes from that actual B original and actual readSession/GET qualification; C does not manufacture a selected-file scope or require a nonexistent released probe witness. The plain present state is {kind:'plain-key',scopeDigest:hex64}. These states are independently selected from the qualified original source/parent and freshly checked selected input, never from a missing marker or a guessed opaque scope. Existing native-V1 transport behavior is unchanged; this credential union applies where that transport actually has session credential state. All branches retain original readSession comparison before Connect. A mismatch observable during preclaim source/parent/nominal preparation causes zero claim/native allocation. A mismatch discovered only by actual restored readSession occurs after the existing owned restore child starts; it causes zero Connect/new session/replacement and preserves original child cleanup/custody, not a claim of zero prior child allocation.

## One private carrier union
Preserve PreparedModelReadinessReference's existing real reference and optional B fileKey; add optional nominal openCodeIdentity. The existing handoff carries the following discriminated payload:
type PreparedMemberModelMaterial =
 | {kind:'probe', prepared:PreparedModelReadinessReference}
 | {kind:'initial', initial:{
      captureDigest:hex64, commandId:id256, actionDigest:hex64, memberId:id256
    }, openCodeIdentity:PreparedOpenCodeAccountIdentity}
 | {kind:'continuation', continuation:{
      reference: actualExistingRestoreReference,
      sourceBinding: actualExistingRuntimeBinding
    }, openCodeIdentity:PreparedOpenCodeAccountIdentity};
The initial branch is for real native-bootstrap initial consumers, not a fake ModelReadinessReference. Initial native-local-readiness retains its actual probe reference branch and can additionally carry the required initial source/account facts. The continuation payload is an exact immutable copy of the existing consumer.continuation/entry.selection.restore pair, not a newly minted token or new readiness. Original parent marker remains inside the nominal and is verified against the actual original parent.

Existing handoff owner fields remain:
exact launch port object; exact MemberEntry object; current Host incarnation;
private original binding/profile/base-profile/OpenConfig observations;
their separately computed public C semantic configuration identities;
expectedAttemptId; the original actual consumer identity and the payload above.
Actual consumer.cutoff is present only when it exists. Do not manufacture a cutoff for initial/continuation, add a persisted timestamp, or reuse Runtime input timeout. The active preclaim invocation enforces its separately reviewed preparation budget before claim. Once the owner has claimed the attempt, the real attempt deadline controls allocation.

Eligibility is B fileKey OR required C nominal. A wholly legacy no-file branch keeps current behavior. No replacement of an occupied slot, second map, queue, cache, tombstone or authority owner.

The actual validated original StoredModelProbe selects the C account/configuration recipe: a protected OpenCode schemaVersion:2 row requires its exact profileIdentity SlotMarker and the new original fingerprint contract. The existing evidence.schemaVersion:1 may remain the evidence shape; its opaque accountDigest/configurationDigest does not select an algorithm. Cold inspect and account rebind first qualify the actual parent/marker, then compare the appropriate prepared outputs and original scope. A legacy schemaVersion:1 probe retains its exact historical recipes, including already protected B selected-file witnesses; B's version does not silently select C. A mixed-provider v1 row carrying only a nested C readiness-origin marker changes origin integrity only, not that other provider's account algorithm.

## Guards and lifetime
Installation checks the actual launch.readModelReadiness result, exact entry/launch/Host/configuration, expected attempt, and branch-specific original:
- probe: full real reference equality, same command/context, actual consumer cutoff/expiry and original receipt; B filesCurrent and C current-observation match;
- initial: actual consumer.initialProfile captureDigest/commandId/actionDigest; exactly one matching immutable admission+member target; original binding/base profile and target source/account commitments; no probe reference; original current action and initial/expected attempt;
- continuation: actual consumer.continuation equals saved pair AND entry.selection.restore equals it; exact retained Runtime/launch original parent; restore-only mode. Same account/salt cannot transfer to another parent/reference.
Read-only preclaim checks re-read these actual originals; they never initiate preparation.

At factory selection, after captureMemberProviderAuthority and BEFORE await assertRuntimeWorktree, take that exact handoff once. Require current own slot identity; matching normalized OpenConfig; actual claimed pending-bootstrap/opening expected attempt, current Host incarnation, !noAllocation, positive startedAtMs, valid original deadline and current disposition. Delete only that exact slot before yielding. Later checks use the taken immutable payload and reread actual original consumer/record; they do not look up a successor slot.

The existing settle helper can discard only this original unused payload. An older cleanup cannot remove a replacement. No artifact/KDF starts from take/inspect/consume/allocation callbacks. Initial/continuation helpers supply their pure original comparisons to the carrier; the 778-line prepareTeamModelReadiness must remain orchestration. Put nominal/account preparation, type/pure match helpers in existing openCodeProbeAccount or planned foundation module; no new stateful helper/file/cap exception.

MemberProviderContext gets a separate optional nominal openCodeIdentity for EVERY needed C variant. Factory forwarding is independent of the existing readiness.kind==='preparation' condition. assertReadinessCredential remains readiness-only. EmbeddedMember receives the original identity before server allocation; actual restore readSession still compares original native scope before Connect. V1 provider plumbing is counted only where needed by its C original input/coordination authority, not invented from the generation label.

## Exact preclaim placements
1. Probe-backed actions: capturePreparedModelReference/prepareMemberModelReadiness await C proof beside existing B preparation, then reread actual reference/consumer. Keep same first-capture action/currentness; marker, not nativeGeneration/file witness, controls C branch.
2. Initial attach: attachInitialRuntimeModelAdmission is already async. Capture action/payload/admission/entries before await; prepare initial source/account BEFORE its current first sourceFor/inspect at line238. sourceFor stays synchronous and consumes the prepared capsule; it never compares raw legacy account hash to protected value. Final batch reread precedes attachModelReadiness. Native-bootstrap returns its real initial payload in the same existing map, without a probe/captureReference.
3. Initial restart: prepare in the existing first verifyNewWorkAllowed flight BEFORE Stop/retire. captureInitialRuntimeRestart/sourceFor then consume facts and rebind under the successor's current guard; no old callback moves.
4. Continuation: prepareMemberModelReadiness cannot blindly return undefined for a C consumer.continuation. Resolve actual original parent/readiness source, prepare scope before opening, reread exact restore pair/parent, and install the continuation payload. No re-probe or new reference.
5. Action installation: broaden fileKey-only gates in createRuntimeNativeMemberCreation, executeCapturedRuntimeControl, executeLiveRosterMembership and executeRuntimeLaunch; existing executeMemberAction/executeNativeMemberAction install paths inherit the broader helper. Preserve preflightNativeMemberModel's {prepared} ownership and createRuntimeTeamLaunch's synchronous preclaim read plus existing onProgress settlement. Every same-slot write follows all-source checks and original attempt selection.

## Finite decisive cases
Use real nominal issuance and actual barriers:
- old action's callback is revoked/throws; a new valid consumer recaptures under its own guard and succeeds without calling the old closure; same material with wrong original Ref/slot/parent refuses;
- auth/config equal-key shortcut keeps provenance; changed selected file/config/key/ancestor during KDF is held after original reread;
- C native V1 without B file gets its required capsule; exact legacy V1 keeps old recipe;
- inline provisional input preparation never issues a SlotMarker/handoff before settlement; abort/pending-write/crash boundaries yield no native effect;
- same selected-file descriptor with changed actual B scope/witness or command/context rejects before readiness/native admission; the original matching B proof and C readiness aggregate remain joined;
- native-bootstrap C has no ModelReadinessReference/cutoff yet prepares before sourceFor; 1 ms Runtime input timeout does not become preparation timeout;
- initial/restart source mutation during KDF leads to zero attach/claim/Stop/native allocation;
- continuation wrong restore pair/parent or scope refuses without fresh probe; actual original native read still precedes Connect; valid authless absence and original B selected-file/plain-checkpoint continuation remain positive controls, while absent-with-restored-credential refuses;
- handoff A taken before worktree cannot be replaced by B after await; stale settlement cannot delete B; duplicate invocation cannot replace A;
- first/current reference deleted or changed during crypto, claimed attempt/Host changed, deadline elapsed, or provider scope revoked yields zero native allocation;
- 90-second candidate remains UNFROZEN, with shared-account and real representable unique-max measurement prerequisites from 3B/3C.

Source precision: selectedKeyOrigin here is the exact non-value sourceOrigin of the current OpenCodeConfigurationSource result (file kind/path/digest or inline kind/digest). Do not copy origin.value, which can contain the key/file spelling. Any raw origin comparison stays in the fresh current capture and is represented only by its existing private equality digest in the nominal.


---

## Embedded component 3: Recovered material component 3E

Source checkpoint: C-material-external-v2-part3e-chapter-r2.md. SHA256 00c15f674847aa19542fad1260cacce98a76fc4b175e68ee1bf85fc9fe48c595.

## 3E.1 Exact early capture fields and original version selection
Introduce a strict C branch, not an optional fresh-authority marker on the legacy branch. RuntimeCaptureSource's original branch continues to have NO schemaVersion property. Its C branch requires schemaVersion:2. NativeMemberRuntimeCapture and LiveRuntimeCaptureSeed/LiveRuntimeCapture keep their exact schemaVersion:1 legacy branches and add schemaVersion:2 C branches. Existing fields, original row order, selected source references and physical byte limits remain.

Within a C source, each member selected from a protected OpenCode original has exactly two additional required fields on its existing member row:
  profileIdentity: SlotMarker;
  baseRecipeMaterial: RecipeMaterialWitness;
The actual protected selected original determines this requirement; an unmarked incoming row cannot declare itself legacy. Non-OpenCode rows retain their strict existing row shape. A C aggregate requires at least one protected OpenCode row. Native/live C member rows require both fields. Unknown or partial versions/markers/witnesses fail closed. Incoming version/marker omission cannot reinterpret an independently retained protected parent as legacy.

baseRecipeMaterial is the EARLY witness and remains byte-identical through worktree intent, live seed and final capture. It is not overwritten by finalMaterial. Actual selected provider comes from the independently qualified original and pure application-choice mapping, so it is not duplicated in this row. The MCP-v2 materialProviderId must equal BOTH reconstructed early/base and final profiles' actual selected provider. A member row's SlotMarker and baseRecipeMaterial must exactly equal the artifact's profileIdentity and baseMaterial. The final witness remains in the existing MCP artifact; the existing original source's mcpRecipeReference binds it. No second witness journal or new state owner.

A no-MCP capture still follows the current existing MCP artifact flow, including its empty-map and V2 legacyEmpty reconstruction. Exact equality can reuse the already qualified early material within this invocation. It cannot treat absent and empty material as equal unless actual reconstruct() returns the same profile. An early deferMcp source may not yet contain an MCP reference; it still contains the protected early row before the FIRST recipe identity or durable intent.

Strict metadata parsing can identify a protected original for absence discovery and locate its immutable artifact. It gives no runnable recipe. validateCapturedRuntimeMcpRecipe remains synchronous and, for C-v2, validates structure, safe header/reference and actual original-parent linkage ONLY; it cannot claim whole raw overlay integrity. Actual async preparation qualifies the saved raw early/final material against the exact original slot and parent. This must precede the current prior-artifact shortcut at prepareCapturedRuntimeMcpRecipes219-222. The synchronous loadCapturedRuntimeMcpRecipe/compilers require that exact already-qualified nominal preparation; neither starts KDF nor upgrades a header into authority. Legacy artifact validation/load keeps its exact original contract.

The existing 512 KiB source/capture bounds, 1 MiB launch bounds and 2 MiB MCP artifact bound are not increased. Validate the prospective actual versioned serialized record before its first write. New fields consume the existing budget; no truncation or claim that every previously maximal unversioned draft still fits. Positive 256-member representability and exact boundary refusals remain qualification gates, together with the independent 256 KiB new protected raw-profile bound.

## 3E.2 Shared fixed projection and acyclic derivation
Use one pure implementation in planned openCodeProfileIdentity, with a closed literal role and an independently qualified original/material input. No caller supplies an arbitrary omit list, arbitrary semantic material or unchecked target ID. A projection of a base slot consumes its settled nominal token synchronously; a changed opaque material projection consumes the exact prepared witness. Identity digests use an explicit domain and the shared canonicalManagementValue recipe. No generic hash helper or Family A/B original recipe changes.

The runtime-profile allowlist is exactly:
provider, protocolRevision, nativeGeneration; cwd, executable, windowsBroker; accountBinding;
teamId, memberId, principalId, sessionId, generation; model, limits, mcpLifetimeMs;
endpoint, nativeSessionId, managedPreferences, mcpCatalogSource, capturedMcpSource, mcpPolicyPlugin;
embedded:{version,directory,manifestSha256,platform,arch,externalDirectory,configurationSource:<independently qualified protected source projection>};
nativeOptions:{providerId,agent,variant,toolApprovalMode};
material:<qualified {kind,value}>.
These are exact typed field paths of the parsed OpenCode runtime profile. Optional undefined fields are omitted canonically. configurationSource is never copied as an unqualified old file/inline SHA wrapper.

The management-profile allowlist is exactly:
provider, nativeGeneration, protocolRevision; cwd, executable, windowsBroker; accountBinding;
endpoint, nativeModel, variant, timeoutMs, modelProbeTimeoutMs, oauthTimeoutMs, managedPreferences;
the same explicit embedded delivery/protected-source projection; material:<qualified {kind,value}>.
The native-options allowlist is exactly {providerId,agent,variant,toolApprovalMode,material}. Do not spread nativeOptions.

The role output is {version:1,role:'runtime-profile'|'management-profile'|'native-options',...allowlistedFields}. Explicit digest domains are:
recipe/template/profile projection: agent-teams/opencode-runtime-recipe/v1;
native options: agent-teams/opencode-native-options/v1;
generated configRevision: agent-teams/opencode-config-revision/v1;
configurationDigest: agent-teams/opencode-configuration/v1.
Each digest is managementDigest({domain,profile:<qualified runtime/management core>}) or, for options, managementDigest({domain,options:<qualified options core>}). Existing public binding atoms needed by a particular config identity remain explicitly present in that core or in the original checked producer envelope; no raw source object is added. configRevision keeps its existing producer's string prefix and the new digest; configurationDigest is independently derived from the same complete qualified core. Neither is input to the other.

Both profileId AND configRevision are excluded together from EVERY role. The enclosing runtime.initialModelAdmissions, captureId, profileIdentity/full Ref, head/previous, initial admission/profile/recipe/selection/mechanism/context digest labels and MCP artifact reference are also excluded by their exact enclosing field paths. No recursive key-name deletion inside environment, providerConfiguration or MCP JSON. Those opaque subtrees, argv and instructions occur only through the complete qualified material. A physical executable/plugin/delivery SHA remains its existing physical code-integrity input; a raw profile/material SHA is not smuggled into the core as a generated identity label.

Factor the existing deterministic application-choice stage in runtimeCaptureSource: applyLaunchConfiguration's model/variant/limits/permission mapping, saved argv, and exact Role/workflow append produce the effective private candidate BEFORE any new C recipe/profile/configuration identity. This stage does not assign a digest-derived configRevision. Assignment of principal/session/generation uses the existing checked public binding and occurs without changing opaque material. Later compilation verifies/consumes the SAME result; it must not append Role/workflow or argv a second time. Legacy compilation remains the exact old algorithm. Existing pure option-validation and parsing remain; no KDF is placed in them.

resolveRuntimeRecipe's current template hash is an earlier outward sink than captureRuntimeSource. Its protected branch uses the settled BASE-template runtime role, before it derives template principal/session/configRevision; it never hashes raw template bytes. It receives the original nominal selection via the existing composition's private identity port. No fallback when a protected original lacks this port. Exact-member lookup, source relation and all old legacy recipes remain independently checked. RuntimeSourceProcessOrigin and Windows source association use the same qualified base account/source identity relation, with model/run/worktree nonsecret derivations unable to substitute the account/code original.

Derived management/probe/native adapters must qualify their actual derivation from that original, not relabel a foreign profile with a slot marker. Where an adapter intentionally drops runtime-only fields (the existing teamModelProbeProfile mapping), it may consume the already-qualified original runtime projection before that fixed mapping: checked copied environment/embedded/account/delivery bytes and the existing original role mapping establish the relationship. It must not pretend the smaller management material equals the full runtime material or accept an arbitrary profile. A new opaque value introduced by any derivation requires its own material preparation; a fixed deletion/copy does not create an independent account/policy. Generated temp HOME/random protocol password injection stays an explicit original-owned adapter derivation after the original projection, not a fresh slot or public digest of injected raw credentials.

Readiness ownerDigest is UNCHANGED. Actual BackendOwnerRouter constructs only ownerId,revision,protocolVersion,profileId,buildId,nodeSha256,hostEntrySha256,storageRoot and the Create/team origin callers pass that closed binding. The earlier descriptor-owner attribution was incorrect. Public Create origin.selectionDigest likewise keeps its structural recipe. The distinct capturedRuntimeSourceGrant descriptor owner still contains raw SelectedHostProfile.env and requires the already-counted protected normalized-authority/slot projection. Do not add a readiness owner KDF or a second selection hash to hide public canonical intent.

Base/template/early/final recipeDigest, Create selection grouping key, optionsDigest, generated configRevision/configurationDigest, probe native session IDs, V1 coordination trusted binding, V2 member trusted binding and key-operation namespace all consume the corresponding qualified role. Original-only physical/currentness hashes stay private. No full Ref/captureId or artifact-header digest enters a semantic native/profile identity.

## 3E.3 Original owner order and effect boundaries
RuntimeTeamCaptures: complete early material before captureRuntimeSource277, compile312, captureLaunchModelReadiness313 and prepareReadinessCapture320. The same early row/witness is used by deferMcp recapture385 and the worktree-intent write396. Actual worktree materialization412-420 precedes existing async finalizeSource. Its actual-cwd prepareCapturedRuntimeMcpRecipes336-350 is the permitted late preparation seam, before final capture352/compile438/registration. Recheck the captured source/owner/roster/admission, actual earlier original receipts and the SAME preparation expiry after every await. No renewal per member or per stage.

Live roster: early material BEFORE immutable seed158; owned worktree171-184 precedes late MCP196 and final capture210. Native creation: existing runtime.prepare86 completes early material before MCP103 and expected/final capture publication. These paths can have real worktree filesystem effects before the late proof. Their existing receipt/custody/cleanup semantics remain truthful; late failure does not imply zero earlier filesystem effect.

The factory receives/takes the completed C3D handoff before its later assertRuntimeWorktree. That later call verifies an already-owned worktree/capture and does not perform fresh recipe or account crypto. current()/inspect/take/consume/allocation callbacks remain synchronous consumers only. Cold original reconstruction uses the existing async owning capture/preparation path before these callbacks; it cannot lazily start KDF from a compiler or substitute the current head.

CreateTeamLaunchCoordinator owns the new pre-await flight below. Prepare's first capture69 and submitNew's first capture377 become async-prepared callers. Current recheck106 and final recheck386 consume the SAME nominal synchronously. legacyProbeContext200 is an explicit validated legacy-original route only. No new Team namespace is created merely to prepare the draft.

## 3E.4 One existing Create coordinator flight and truthful cancellation seed
Add only a private bounded preparing map and seal method to the existing CreateTeamLaunchCoordinator. A flight is keyed by original preparationId and holds token, exact normalized public inputDigest/contextId, seedDraftDigest, admission time, monotonic preparation expiry, phase and an owned AbortController. No durable record, second command owner, completed cache, promise subscribers or waiter array. The ordinary invocation already owns its bounded input/profile frame; the map need not retain another raw private profile.

Before the first new await: strict-parse/capture the public input, check the existing original owner/context and base identity, capture source choices and the safe base seed, then atomically install the flight. Same preparationId and same exact input during an active flight returns the existing typed hold path, with zero additional KDF/probe. A different input/context conflicts and cannot retire/delete the first flight or clear submitting. This is an explicit finite in-flight refusal; post-settlement original replay remains available through the existing owners. Existing submitting Set semantics for submit command IDs remain.

The coordinator's preparationLimit is supplied from the SAME resolved Host limits used by createHostServer: resolveHostProfileLimits(profile.reviewTransport,{disposeTimeoutMs:TEAM_HOST_DISPOSE_TIMEOUT_MS,...streams.limits}), then maxPendingRequests-reservedControlRequests. TeamHost can resolve this once and pass the same values into its server and coordinator; contracts.ts/index.ts do not require behavior changes. Defaults are 32-8=24 work requests; overrides are preserved, so 24 is not a universal cap. Control reservations stay unchanged. Retired/cancelled flights continue consuming a slot until the underlying crypto callback settles; cancellation must not free capacity for an unlimited backlog of abandoned KDFs. Direct constructor tests supply the same finite policy explicitly.

The flight uses one monotonic expiry captured before its first await, intersecting actual incoming preparation remainingMs/original anchor or already admitted cutoff. Keep the initial admittedAt for captureReadinessPreparation; waiting must not reset remainingMs. The new unclaimed C budget remains the separately declared UNFROZEN policy gate, not a silently approved universal 90-second constant. Read/poll does not create a fresh flight. A read may verify an actual retained original; absent a qualified original or while a flight is pending, it returns a typed hold instead of inventing a ready or full source-qualified result.

Cancel validates the SAME preparationId/input/context first, marks only that exact flight retired before abort/await, then invokes the existing same-original contextual probe cleanup. It never waits for material preparation and never obtains a new source, artifact or KDF. Foreign input/context cannot retire the original. Late callback checks exact entry identity, phase, owner/source and expiry before a probe/registry/roster effect; its finally deletes only that same map entry and cannot affect a successor. Seal retires active entries synchronously alongside existing TeamHost onSeal owners. Constructor failure is still fenced by the original sealed/lease guard.

After ALL needed material awaits and actual original rechecks, the final flight/source/expiry check is immediately followed, without another await, by existing startPrepared or registry.create. The downstream owner installs its real original before the preparation flight is released. Probe currentness after transfer is the original profile/source guard, NOT a map-presence condition that would become false when the flight's finally removes the entry. Cancellation after transfer addresses the actual existing probe owner. submitNew's internal read consumes the same prepared draft instead of recursively starting another public preparation flight. Existing source-change/partial-probe cleanup, submission receipts and registry/roster behavior remain.

Cancel's returned draftDigest is currently a seed-style digest, while ready preparation can include sourceReferences. Preserve that distinction. For C, BOTH seed writers use the same explicit seed constructor: the existing structural profile.owner/principalId, exact PUBLIC draft, and providerTemplates where OpenCode templates use the qualified settled BASE runtime role while other providers retain their existing representation. Base slot qualification already exists before the flight; no late-derived KDF is needed to compute this seed. Capture it before await. Full ready draftDigest keeps the existing seed-plus-sourceReferences rule. A cancel result stays ready:false and its seed is never accepted as a full source-qualified ready proof. If an original base cannot be qualified, already-addressable contextual probes may still be cleaned up; projection then holds truthfully, without raw-template fallback or fresh adoption.


---

## Embedded component 4: New foundation A

Source checkpoint: FOUNDATION-PART-A-r1.md. SHA256 123ad9ec24d8944d070725dde58c8df51b52f20b24cafbaa896575b259c507d4.

# Family C foundation — NEW design r1, part A

## Status and review request

This is a new, concrete design proposal. It is not reconstruction of the lost fd5 plan or historical 121-path manifest. It builds on the exact bridge r1+A1+A2, account/handoff 3D r4 and role/order 3E chapter r2 retained in the adjacent recovery checkpoint. New literal decisions are explicitly identified below. Nothing in this file has been implemented, compiled, tested or published.

The primary source baseline is ed6af11110f95d448486934cf451e0f730b2ccd3. The verified ed6→b749699cef973dfbbca85cbb6311e83b8c8e7dea delta changes only the renderer Edit Team submission helper and its test; it does not intersect this foundation. Existing root fixes in the working tree are not overwritten or used as retrospective ed6 evidence.

This first part is submitted for review before the larger cold/S1/Main OAuth plan. It makes the four foundation modules, wire algebra, private capabilities, persistence and KDF responsibilities concrete. It does not claim that the cold consumer graph or all effectful constructors are closed. Part B must supply that integration before full C freeze.

## 1. Exactly four proposed new foundation production modules

| Exact new path | Responsibility | Explicit exclusions |
| --- | --- | --- |
| packages/legacy-agent-host/src/composition/openCodeProfileIdentityContracts.ts | Leaf strict schemas/types; canonical wire validation; Ref/SlotMarker/base TI, Body/Artifact/Pending/Head, slot locator/material witness | No filesystem, crypto jobs, Runtime owner, current-profile lookup or module-global authority map |
| packages/legacy-agent-host/src/composition/openCodeProfileIdentity.ts | Public private-to-Main/Host facade; runtime-branded immutable nominals; fixed role projection; checked readers; asynchronous issuance entry points | No public structural constructor or raw/private state getter; no new owner, cache or queue |
| packages/legacy-agent-host/src/composition/prepareOpenCodeProfileIdentity.ts | Internal algorithms for one caller-owned preparation/verification frame; currentness around existing KDF; body assembly; exact pending settlement | Does not acquire a second lease, create its own request lifetime, renew budget or start native work |
| packages/legacy-agent-host/src/adapters/profile/FileOpenCodeProfileIdentityStore.ts | Bounded physical reads and synchronous immutable/atomic writes under the supplied existing writer lease | No profile selection, key read, KDF, native operation, implicit adoption or background recovery |

These four names are **new proposed names**, not a claim that these were the lost four. The already recovered new Main factory, src/features/agent-backend/main/composition/createDesktopProviderManagementPort.ts, is separate: four foundation modules plus that one Main composition module means five named new production paths so far. No other unnamed helper may be created to evade the 800-line ceiling.

Each module must remain at most 800 physical lines after normal formatting. The split allocates codecs to the leaf, projections/branding to the facade, state transitions to the bounded worker and physical I/O to the adapter. If actual implementation cannot fit without moving an authority owner or compressing code, revise this explicit manifest before implementation. No new source-size exemption is proposed.

### Runtime import direction

Contracts is a runtime leaf except for zod and the existing secretFingerprint descriptor schema. It has no runtime import of runtimeProfile, teamHostProfile, runtimeSourceContracts, readProfile, the facade or the worker. Type-only imports are allowed.

The generic source-bearing TI codec is assembled in the EXISTING runtimeSourceContracts.ts from the leaf BaseTargetIdentity codec and its existing runtimeSourceReferenceSchema. That preserves one owner for the actual sourceId/revision schema and avoids a runtime cycle. The facade may re-export that codec. Runtime/profile schema modules import only leaf codecs when needed, never the facade.

The facade invokes the worker and privately brands its verified result. The worker uses contract types, existing parsed-profile validators, existing canonical/KDF helpers and the store port; it imports facade types only. The adapter imports leaf codecs and the existing lease type. No reverse runtime edge is required.

## 2. Scope and privacy claims

C protects opaque profile/material/account/source observations used in new semantic or outward identity recipes. It does not change generic managementDigest/runtimeDigest, Family A/B/G1 KDF parameters, existing physical executable/delivery/plugin pins, or the publicly authored product-intent hash family.

No raw profile/env/key/parsed auth store or fast hash of that opaque material is added to these persisted codecs. Raw-octet and material equality digests used during a frame remain private and are not returned as public companions. Source-grant aliases retain their ACTUAL old command/revision for that old original, as the bridge already states; they are not fresh semantic identities or material authority.

The actual original, not nativeGeneration, opaque hex shape or marker absence, selects legacy versus C. A known C original with missing/corrupt proof holds. A retained exact legacy original keeps its existing recipes. Fresh trusted bootstrap admission of OpenCode slots uses C even for native V1. No renderer/RPC caller selects a legacy downgrade by omitting a field.

New fields below are for the C artifact protocol, which has no implemented historical data to migrate. The old recovered Ref/Body byte totals are not reused: these newly specified literal constructors require their own canonical size fixtures.

## 3. Primitive codec rules

- Hex32 and Hex64 require the EXACT indicated length and lowercase ASCII hex, not only an anchored regex that may accept a terminal newline.
- KdfV1 is the existing strict version:1/salt descriptor, additionally checked for exact salt length at this new codec boundary. The shared scrypt algorithm remains N32768/r8/p3/maxmem64MiB/output32B.
- ID locators preserve the already validated original field spelling and its existing maximum of 256 UTF-16 units. No case folding, Unicode normalization, path resolution or command-prefix rewriting is introduced by artifact decoding. Body.scope.storageRoot uses the existing hostOwner.storageRoot string bound (1..256 UTF-16 units) and the actual canonical storage-root/lease checks. Other paths retain the existing captured Host/native path validators. No unbounded string is introduced by the algebra's explanatory string notation.
- Every object below rejects unknown keys. Every union is closed. Optional fields are absent only where explicitly permitted; null and absent are not interchangeable.
- Persisted C Artifact/Head bytes are canonicalManagementValue(parsedValue) followed by exactly one LF. The reader requires exact byte equality to that serialization. This rejects duplicate JSON member spellings, noncanonical numeric spelling and unknown textual rewrites without changing legacy raw-profile parsing.
- Public parsed DTOs remain plain data, never capabilities. A decoder success does not qualify material, currentness, source publication or a native effect.
- SourceReference uses the EXISTING strict sourceId/revision codec. Base TI must have source ABSENT; source TI must have the complete source object. A partial, unknown or mixed variant refuses.

## 4. Normative field-by-field wire algebra

The complete normative algebra is also saved in FOUNDATION-CODECS-r1.ts.txt. It is specification text, not an implementation file.

```ts
// NEW DESIGN r1 — normative wire algebra, not implemented TypeScript.
// Every object is strict. No coercion, unknown keys or partial-version fallback.
type Hex32 = string; // exactly 32 lowercase ASCII hex characters
type Hex64 = string; // exactly 64 lowercase ASCII hex characters
type Id256 = string; // existing parsed ID spelling, 1..256 UTF-16 units
type KdfV1 = { version: 1; salt: Hex32 }; // existing scrypt recipe, unchanged

type IdentityScope = { ownerId: Id256; storageRoot: string; profileId: Id256 };
type Ref = { version: 1; scopeDigest: Hex64; captureId: Hex32; digest: Hex64 };
type SlotMarker = { version: 1; capture: Ref; slotKey: Hex64 };
type BaseTargetIdentity = {
  version: 1; capture: Ref; slotKey: Hex64; authorityDigest: Hex64;
};
type SourceReference = { sourceId: Hex64; revision: Hex64 }; // EXISTING codec owner
type SourceTargetIdentity = BaseTargetIdentity & { source: SourceReference };
type TargetIdentity = BaseTargetIdentity | SourceTargetIdentity;

type SlotLocator =
  | { kind: 'management'; profileId: Id256; configRevision: Id256 }
  | { kind: 'runtime-member'; teamId: Id256; memberId: Id256 }
  | { kind: 'runtime-template'; provider: 'opencode' };
type AccountRecord = { accountKey: Hex64; externalPolicy: KdfV1 };
type SlotRecord = {
  slotKey: Hex64;
  locator: SlotLocator;
  accountKey: Hex64;
  materialToken: Hex64;
  configurationSourceToken: Hex64 | null;
  profileDigest: Hex64;
};
type SourceAuthorityCommitment = {
  slotKey: Hex64;
  authorityDigest: Hex64;       // full Main AHash
  grantAuthorityDigest: Hex64;  // separate actual legacy/base grant authority
};
type LegacySourceAlias = {
  commandId: Id256; revision: Hex64; authorityDigest: Hex64; slotKey: Hex64;
};
type LauncherCommitment = {
  authorityDigest: Hex64;
  fingerprintKdf: KdfV1;
  fingerprint: Hex64;
};
type ProfileFingerprint = { fingerprintKdf: KdfV1; fingerprint: Hex64 };
type Body = {
  version: 1;
  scope: IdentityScope;
  scopeDigest: Hex64;
  captureId: Hex32;
  previous: Ref | null;
  profile: ProfileFingerprint;
  accounts: AccountRecord[];                       // 0..273
  slots: SlotRecord[];                             // 0..273
  sourceAuthorities: SourceAuthorityCommitment[];   // 0..64
  legacySourceAliases: LegacySourceAlias[];         // 0..256
  launcher: LauncherCommitment | null;
};
type Artifact = { schemaVersion: 1; reference: Ref; body: Body };
type Pending = { reference: Ref; body: Body };
type Head =
  | { schemaVersion: 1; scopeDigest: Hex64; state: 'settled'; current: Ref }
  | {
      schemaVersion: 1; scopeDigest: Hex64; state: 'preparing';
      previous: Ref | null; pending: Pending;
    };
type InlineCaptureTag = { version: 1; captureId: Hex32 };
type RecipeMaterialWitness =
  | { version: 1; kind: 'slot' }
  | { version: 1; kind: 'derived'; fingerprint: Hex64 };
```

### 4.1. IdentityScope and Ref

**New decision D1:** IdentityScope is the stable Host owner/profile store namespace: actual parsed hostOwner.ownerId, hostOwner.storageRoot and hostOwner.profileId. It does not contain current host incarnation, owner revision, build pins, a command ID or a profile-file path. Those facts remain in the actual parent/caller guards, whole-input commitment and role projection where applicable.

The store root must be canonical and accepted by the EXISTING ProfileWriterLease. Scope strings are compared exactly to the selected actual owner; the bridge's Main A projection keeps its independently specified original descriptor spelling.

scopeDigest is:
```ts
managementDigest({
  domain: 'agent-teams/opencode-profile-scope/v1',
  ownerId: scope.ownerId,
  storageRoot: scope.storageRoot,
  profileId: scope.profileId,
})
```

Ref.captureId is a fresh internally allocated 128-bit random identifier encoded as Hex32. Ref.digest is:
```ts
managementDigest({
  domain: 'agent-teams/opencode-profile-artifact/v1',
  body,
})
```
It commits every strict Body field. Ref.captureId/scopeDigest must exactly equal Body.captureId/scopeDigest. Artifact.reference and Pending.reference must equal the Ref recomputed from their exact body.

Ref and captureId are ORIGINAL INTEGRITY selectors only. They never enter a semantic profile, native-options, account, source or native-session preimage.

A retained original read uses its exact independently retained parent Ref. It never follows current Head to substitute another capture. A new bootstrap selects an exact settled Head/Ref under its own admitted startup flight; it does not turn a caller-supplied JSON Ref into authority.

### 4.2. Slot locators and account rows

**New decision D2:** locators use the actual existing selection keys, not array indices:

- management: original profileId plus configRevision;
- runtime member: teamId plus memberId;
- runtime template: provider:'opencode'.

The whole private raw profile is parsed by the existing schema before enumeration. Enumerate every OpenCode management row, runtime member and OpenCode provider template. C fresh admission refuses duplicate locator keys instead of choosing the first ambiguous row. This is an explicit new C admission rule; legacy stored originals are not rewritten.

slotKey is:
```ts
managementDigest({
  domain: 'agent-teams/opencode-profile-slot/v1',
  locator,
})
```

The current schemas permit at most 16 management rows, 256 members and one OpenCode template (templates are unique by provider), hence at most 273 C slots. This is a syntactic cardinality bound, not a valid simultaneous-maxima or timing claim.

accountKey is:
```ts
managementDigest({
  domain: 'agent-teams/opencode-profile-account/v1',
  provider: 'opencode',
  accountBinding,
  HOME, XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_CACHE_HOME,
})
```
All values come from the actual parsed original profile. Do not lowercase native paths or regroup merely by a display account name. This is a public structural account tuple, not a hash of a secret key or whole environment.

Account rows are sorted by accountKey and unique. Every slot points to exactly one row; no unused account row is accepted. All slots with the same complete accountKey use the same externalPolicy descriptor in this artifact. Reusing a committed predecessor's descriptor is policy continuity only; it does not qualify old material or authorize a new action. Different accountKey gets a fresh descriptor. Salt equality never grants transfer.

Slots are sorted by slotKey and unique, with slotKey recomputed from locator. A locator's kind selects its projection role: management-profile versus runtime-profile. There is no caller-supplied role override in a SlotRecord.

### 4.3. Whole input, material and configuration-reference commitments

**New decision D3:** the whole raw physical profile is protected with:
```ts
deriveSecretFingerprint({
  domain: 'agent-teams/opencode-profile-octets/v1',
  encoding: 'base64',
  bytes: exactOriginalRawBytes.toString('base64'),
}, originalProfileKdfIfVerifying)
```
The actual helper argument order is value, descriptor. No fast raw-profile hash is persisted in Body. The pre-existing physical SHA pin remains in the private captured-input guard.

**New decision D4:** base SlotMaterial is the following explicit private value, computed from the parsed ORIGINAL OpenCode row:
```ts
{
  environment: entireOriginalEnvironment,
  extraArgs: actualExtraArgs ?? null,
  instructions: actualNativeOptionsInstructions ?? null,
  providerConfiguration: actualEmbeddedProviderConfiguration ?? null,
  capturedMcpServers: actualCapturedMcpServers ?? null,
}
```
Ordered arrays remain ordered. Empty arrays/objects/strings are not replaced by null. For a management row, fields not present in that schema are null. No secret-key-name filter or recursive vendor-key deletion is used.

Its private observationDigest is managementDigest(that complete value). It is never stored or returned. materialToken is:
```ts
deriveSecretFingerprint({
  domain: 'agent-teams/opencode-slot-material/v1',
  accountDigest: accountKey,
  observationDigest,
}, account.externalPolicy).fingerprint
```

configurationSourceToken is null only when the actual original embedded.configurationSource is absent. Otherwise it is:
```ts
deriveSecretFingerprint({
  domain: 'agent-teams/opencode-slot-configuration-reference/v1',
  accountDigest: accountKey,
  observationDigest: managementDigest(actualWholeConfigurationReference),
}, account.externalPolicy).fingerprint
```
This token protects the static captured reference, including its existing opaque file/inline digests; it is NOT proof that external configuration bytes are current. Current selected-source/key/account preparation is the separate 3D operation. The actual capturedMcpSource schema contains paths and public selection policy, not the server credentials; its current 3E role treatment remains explicit. Whole capturedMcpServers is already inside opaque material.

profileDigest is the recovered closed-role recipe digest computed with this qualified material token and protected configuration-source projection. It excludes generated profileId AND configRevision, Ref/captureId and the other exact generated labels specified in 3E. Locator fields remain original integrity facts in SlotRecord, not hidden material inputs. The role's source projection is exactly null/absent as the actual role requires, or a tagged protected configurationSourceToken; an old raw reference hash is never copied through.

This extra protected profileDigest is deliberate: a retained selected slot can later verify its public base role and private material without requiring all unrelated slots or the entire newer physical input to remain unchanged. The whole-profile fingerprint is for exact bootstrap/raw-octet admission, not a demand to KDF every historical profile during one original action.

### 4.4. Source authorities and aliases

sourceAuthorities is REQUIRED, including [] for a standalone source-unbound artifact. It is exactly the trusted Main inputs from bridge section2; it cannot be supplied by a late RPC. Sort by authorityDigest, slotKey, grantAuthorityDigest using code-unit comparison. Require tuple uniqueness and uniqueness of (slotKey,grantAuthorityDigest). Every entry names a management SlotRecord.

legacySourceAliases is the recovered exact four-field alias shape. Sort by slotKey, authorityDigest, commandId, revision. Require unique exact records and no ambiguous competing tail for the same slot/grant-authority relation. Each names an actual management slot and an actual validated old command/index tail. Max256 follows the existing current-tail capacity; it does not authorize scanning/materializing arbitrary historical profiles.

Full-A and grant-authority hashes are distinct. Alias.authorityDigest is the grant-authority digest; sourceAuthorities.authorityDigest is full Main AHash. The preparer joins them through the exact slot and actual old grant/tail. An unbound carried alias must not accidentally become bound when a new artifact adds a matching entry: either perform the bridge's NEW exact original admission, or do not carry it into that matching relation.

The strict body decoder validates shape/references/uniqueness. It cannot prove the actual old command/index or Main descriptor; the issuer must prove those with the real owners before and after awaits. Unknown or unqualified potential resource debt remains blocking for new source publication.

### 4.5. Main launcher commitment and the Windows binding boundary

**New decision D5, specifically submitted for review:** Body.launcher is null for standalone preparation. For trusted Desktop bootstrap it is one LauncherCommitment, computed from that actual captured Main owner/client selection before spawn. It contains no raw env or fast env digest.

Its authorityDigest is a new closed nonsecret launcher projection:
```ts
managementDigest({
  domain: 'agent-teams/opencode-host-launch-authority/v1',
  ownerId, ownerRevision, storageRoot,
  profile: {
    profileId, reviewTransport?,
    nodeExecutable, nodeVersion, nodeSha256,
    hostEntry, hostEntrySha256, expectedBuildId, cwd,
    startupTimeoutMs, requestTimeoutMs, writeTimeoutMs, shutdownTimeoutMs,
  },
})
```
Use the actual validated descriptor spelling, not a new normalized route. Its fingerprint is:
```ts
deriveSecretFingerprint({
  domain: 'agent-teams/opencode-host-launch-material/v1',
  authorityDigest,
  environment: exactCapturedSelectedHostProfileEnvOrEmptyObject,
}, originalLauncherKdfIfVerifying).fingerprint
```

The Main-only qualified launcher capability can compute the fresh C custody binding:
```ts
managementDigest({
  domain: 'agent-teams/opencode-host-custody/v1',
  authorityDigest,
  material: { kind: 'launcher', value: fingerprint },
})
```
No raw physical capturedHostProfileDigest is included in this protected digest.

This keeps original SelectedHostProfile and its physical/currentness helper unchanged, as the bridge requires. It proposes a C-only protected value at the actual outward custody binding producer. Legacy original binding remains exact. Host may verify the artifact/reference and its own raw profile, but must NOT claim to independently observe Main's original declared env: only Main can issue PreparedHostLauncherIdentity. A parsed LauncherCommitment is not such a capability and cannot create a native custody owner.

The exact deferred/factory constructor join for the actual Main retained custody owner is reserved for the outward-boundary section of Part B. If it cannot preserve original cleanup/read availability, D5 must be revised before freeze; it must not be implemented as a setter that silently retargets an existing owner. This is not approval to change a Windows protocol, physical SHA check or unrelated owner.

### 4.6. Body-wide relationships and recorded removal

Body.scopeDigest is recomputed from Body.scope. Body.previous, if present, has the same scopeDigest and a different captureId. The actual existing settled head must be that previous Ref at admission. A raw field equality alone is not the current-head CAS.

Every SlotRecord is recomputed/verified from the actual selected original. sourceAuthorities and aliases name existing management slots. The complete sorted slot list equals the actual OpenCode enumeration; no extra or omitted slot is accepted at whole-profile preparation.

**New decision D6:** zero slots/accounts is permitted only for a recorded removal after an actual prior C head. It requires previous non-null and empty sourceAuthorities/legacySourceAliases. First-ever trusted profiles with no OpenCode and no C namespace return not-applicable without creating C state. This does not permit a known C retained original to fall back to legacy.

A Desktop launcher commitment may remain in a recorded-removal artifact; it is still scoped to that exact Main bootstrap. Empty source authority conveys no fresh Desktop source permission.

## 5. Pending, head and immutable artifact protocol

**New decision D7:** under the existing canonical storageRoot and existing ProfileWriterLease, the adapter uses:
```text
profile-identities/<scopeDigest>/head.json
profile-identities/<scopeDigest>/artifacts/<captureId>.json
```
All names are internal deterministic hex paths. No arbitrary path is decoded from Ref. There is no second lock, index, authority journal or background recovery owner.

The FileOpenCodeProfileIdentityStore constructor performs no mkdir or write. Original/read-only opening never creates a namespace. A fresh-admission write explicitly creates a missing namespace under the live lease. Existing files with missing/corrupt head are not treated as an empty new scope. Unknown entries or ambiguous partial state hold rather than being deleted or adopted.

Maximum raw profile input is 256KiB. Artifact and preparing Head each have a 2MiB physical limit, including canonical JSON and final LF. Settled Head has a 1KiB limit. These are explicit new storage limits aligned with the existing preparation design; actual complete valid maxima must be measured. No old approximate Body size is asserted as proof.

### Fresh admission sequence

1. Capture/validate actual raw input and trusted Main inputs; compute stable scope and complete slot catalog. Observe exact current head or a genuinely empty namespace. Allocate captureId and private provisional policies/frame.
2. Under the SAME existing caller lease/budget, compute required KDF outputs sequentially. Reuse an equal job only inside this bounded frame after exact account/material/source-reference equality. This is not a global cache or subscriber queue.
3. Before/after every await, check actual caller ownership, same admitted deadline, writer lease, raw physical input and descriptor/original parent. A cancellation or mismatch prevents new mutations and issuance. The underlying callback must settle before this frame/lease reservation is released.
4. Form the complete Body and Ref; perform all strict, relational and actual serialized bounds before writing pending.
5. In one synchronous guarded boundary, publish preparing Head with exact expected previous. Reread and require exact own value.
6. Create the immutable artifact without overwriting a different existing file; existing identical content is an idempotent original case. Reread exact canonical bytes, reference and body.
7. Replace the exact preparing Head with settled Head. Reread exact settled value and original artifact. Repeat physical input/descriptor/owner guards.
8. Only now issue a nominal and return its Ref. Main rechecks again after releasing its lease and immediately before spawn. Host independently reopens under its own one retained lease.

No await separates the final synchronous original qualification from each own write. Physical file operations still do not promise a filesystem CAS against actors ignoring the profile lease.

### Pending recovery

An actual preparing Head is an already saved unissued original, not material for a newer caller. Recovery takes its exact SAVED reference/body, validates all structural relationships and original physical head observation, completes that exact immutable artifact and settles that exact head. It does not recompute from a different current profile or fabricate a new captureId.

This settlement issues no handle for a different input. The caller must independently qualify its own raw input/original afterward. Unknown write outcome, mismatched file, missing prior or conflicting artifact holds; no stale rollback, overwrite or replacement head is written.

Existing-original verification never uses the current head as a source substitution. A fresh bootstrap must match its selected settled Ref; a retained parent uses the exact Ref actually retained by that independently guarded parent. Metadata parsing cannot prove that an unissued preparing reference was committed. The retained-commit provenance must be supplied by the actual parent path that could only persist an issued marker; a preparing reference cannot be promoted by a generic read.

### Physical adapter requirements

Use bounded fd reads (limit+1), bigint file identity and exact before/after fd/path checks, fatal UTF-8 and strict canonical reserialization. Validate the canonical namespace and parent identities. Do not readFile an unbounded file based only on a prior size observation.

For immutable artifact publication use an actual no-clobber operation or the repository's equivalent proven immutable publication primitive; never a check-then-overwriting rename. A temporary hardlink publication must be fully settled and cleaned before original readback/issuance; do not turn temporary link-count/ctime changes into an unrelated original identity rule. Head replacement retains exact observed-head and parent checks immediately before the existing atomic writer pattern.

Persisted error outcomes expose only fixed private refusal categories. They do not log bytes, arbitrary field names, token preimages or secret-bearing exceptions.

### Exact physical store port

The adapter is constructed by the counted composition with the actual existing lease's assertCurrent, stable scope and canonical storage root. It exposes the following internal port; observation types are adapter-private runtime brands, not caller-created DTOs:

```ts
type HeadObservation = Opaque;
type ArtifactObservation = Opaque;
type HeadRead =
  | { kind: 'empty'; observation: HeadObservation }
  | { kind: 'present'; head: Head; observation: HeadObservation };
type ArtifactRead = { artifact: Artifact; observation: ArtifactObservation };

interface ProfileIdentityStore {
  readHead(): HeadRead;
  readArtifact(reference: Ref): ArtifactRead;
  assertHeadOriginal(observation: HeadObservation): void;
  assertArtifactOriginal(observation: ArtifactObservation): void;
  publishPreparing(options: {
    before: HeadObservation;
    head: Extract<Head, { state: 'preparing' }>;
  }): HeadObservation;
  ensureImmutableArtifact(options: {
    preparing: HeadObservation;
    artifact: Artifact;
  }): ArtifactObservation;
  settleHead(options: {
    preparing: HeadObservation;
    artifact: ArtifactObservation;
    current: Ref;
  }): HeadObservation;
}
```

All methods are synchronous. No method accepts an arbitrary filesystem path, rewrites profile bytes, runs crypto or issues a semantic nominal. Mutations enforce this adapter instance, actual scope/lease, exact physical observation and permitted state transition; a parsed Head cannot be passed as an observation. The worker still repeats its caller/material/descriptor guards immediately before invoking a mutation.

readHead reports empty only for an actually absent or genuinely empty scope under a valid captured parent. Its bounded namespace check must stop on the first incompatible entry; it does not enumerate every historical artifact. Existing valid settled history is addressed by head/Ref and never scanned for adoption. readArtifact requires the caller's exact Ref and returns plain bounded metadata plus a private physical observation.

publishPreparing accepts empty→preparing with previous:null or settled→preparing whose previous equals the exact observed current. An existing preparing value is handled only by its exact original recovery. ensureImmutableArtifact requires that same observed preparing body/ref and permits only absent→exact artifact or byte-identical own artifact. settleHead requires that same preparing observation, exact artifact observation and their same Ref; it cannot jump to a different capture or omit artifact readback. Each successful write returns an observation made from an actual confirmed reread. A throw, including uncertain publication, returns no successor observation.

The port has no remove, repair, force, adopt-current or update-artifact operation. A stale caller cannot request a transition by supplying a newer DTO. Test ports may fault/delegate at the physical boundary, but product composition constructs only the real adapter under the one retained lease.

## 6. Private API and runtime branding

**New decision D8:** the facade owns runtime-private brands. Constructors require a module-private token and private fields; wire DTOs, subclasses/duck-typed methods and TypeScript casts cannot satisfy the runtime brand check. There is no exported structural issuer or snapshot getter. The worker returns internal verified data to the facade; it cannot be called from a renderer or public RPC to manufacture a capability.

The following is the proposed API surface; exact exported argument/result names are part of this new review:

```ts
type PreparationBudget = {
  readonly signal: AbortSignal;
  readonly deadline: number;       // this caller's existing monotonic deadline
  now(): number;
  assertOwner(): void;             // SAME existing request/flight, not renewed
};

// Existing readProfile module supplies the real physical capture.
type CapturedTeamHostProfileInput = {
  readonly profile: TeamHostProfile;
  readonly path: string;
  readonly expectedSha256: string; // private existing physical pin only
  copyOriginalBytes(): Uint8Array;
  assertCurrent(): void;
};

// Nominal types; declarations do not expose constructors or private payloads.
type ObservedProfileIdentityOriginal = Opaque;
type PreparedProfileIdentity = Opaque;
type PreparedOpenCodeProfileSlot = Opaque;
type PreparedOpenCodeRecipeMaterial = Opaque;
type PreparedHostLauncherIdentity = Opaque;
type CapturedDesktopProfileIdentityInputs = Opaque;

observeProfileIdentityOriginal(options: {
  reference: Ref;
  expectedScope: IdentityScope;
  store: ProfileIdentityStore;
  assertParentOriginal(): void;
}): ObservedProfileIdentityOriginal;

prepareProfileIdentities(options: {
  input: CapturedTeamHostProfileInput;
  desktop?: CapturedDesktopProfileIdentityInputs;
  store: ProfileIdentityStore;
  lease: ProfileWriterLease;
  budget: PreparationBudget;
}): Promise<
  | { kind: 'not-applicable' }
  | { kind: 'prepared'; prepared: PreparedProfileIdentity;
      launcher?: PreparedHostLauncherIdentity }
>;

verifyProfileIdentities(options: {
  input: CapturedTeamHostProfileInput;
  reference: Ref;
  store: ProfileIdentityStore;
  lease: ProfileWriterLease;
  budget: PreparationBudget;
  assertBootstrapOriginal(): void;
}): Promise<PreparedProfileIdentity>;

prepareOriginalOpenCodeSlot(options: {
  original: ObservedProfileIdentityOriginal;
  locator: SlotLocator;
  originalProfile: OpenCodeManagementProfile | OpenCodeMemberProfile;
  store: ProfileIdentityStore;
  budget: PreparationBudget;
  assertParentOriginal(): void;
  assertProfileObservationCurrent(): void;
}): Promise<PreparedOpenCodeProfileSlot>;

profileIdentityReference(prepared: PreparedProfileIdentity): Ref;
preparedOpenCodeSlot(prepared: PreparedProfileIdentity,
  locator: SlotLocator): PreparedOpenCodeProfileSlot;
openCodeSlotMarker(slot: PreparedOpenCodeProfileSlot): SlotMarker;

assertPreparedOpenCodeSlot(options: {
  prepared: PreparedOpenCodeProfileSlot;
  original: ObservedProfileIdentityOriginal;
  currentProfile: OpenCodeManagementProfile | OpenCodeMemberProfile;
  assertParentOriginal(): void;
  assertCurrentObservation(): void;
}): void;

prepareOpenCodeRecipeMaterial(options: {
  original: PreparedOpenCodeProfileSlot;
  effectiveProfile: OpenCodeManagementProfile | OpenCodeMemberProfile;
  budget: PreparationBudget;
  assertOriginalAndDerivation(): void;
}): Promise<PreparedOpenCodeRecipeMaterial>;

assertPreparedOpenCodeRecipeMaterial(options: {
  prepared: PreparedOpenCodeRecipeMaterial;
  original: PreparedOpenCodeProfileSlot;
  effectiveProfile: OpenCodeManagementProfile | OpenCodeMemberProfile;
  assertCurrentOriginalAndDerivation(): void;
}): void;

projectOpenCodeProfile(options: {
  original: PreparedOpenCodeProfileSlot;
  material: PreparedOpenCodeRecipeMaterial | 'original-slot';
  profile: OpenCodeManagementProfile | OpenCodeMemberProfile;
  role: 'runtime-profile' | 'management-profile' | 'native-options';
  assertCurrentOriginalAndDerivation(): void;
}): QualifiedClosedRoleProjection;

preparedHostCustodyDigest(options: {
  prepared: PreparedHostLauncherIdentity;
  assertCurrentMainOwnerAndLaunchInput(): void;
}): Hex64;
```

These APIs receive actual parsed profiles and real owner guards, not caller-supplied semantic values/digests or a selected salt. The facade computes material and closed-role preimages itself. Account tuple, original marker/policy, fixed delivery relation and parent/derivation guards must hold at every relevant check. A callback is an internal owner assertion from the counted composition, not a public proof field; no callback is retained in a returned nominal.

ObservedProfileIdentityOriginal exposes only bounded original metadata needed to select/locate a proof. It has no projection, key, native allocation or source-admission capability. Reading it is synchronous and performs no KDF or writes. It is not interchangeable with PreparedOpenCodeProfileSlot.

prepareOriginalOpenCodeSlot verifies ONLY the selected original slot's account, material/source-reference tokens and public base role. It does not verify every registered capture or select a newer Head. The original parent must be reread before and after its await. Material unavailable yields a typed original hold; it does not select current material to repair history.

Synchronous assertions recompute only private equality observations and repeat actual original/current guards; they never derive a KDF or acquire a new artifact. Successful bind uses the new caller's current observation. Private nominals retain primitive qualified metadata/digests, never raw profile/key objects or the old action's closures.

Runtime-to-management and temporary injected native adapters remain the exact approved fixed derivations from 3E. A smaller management material is not asserted equal to a full runtime material. Any new opaque value must take the asynchronous material path under the actual owning action.

### Recipe and external observation preimages

The recipe witness is the strict slot/derived union in section4. If effective M is exactly the original slot M, use slot. Otherwise the private derivation is:
```ts
deriveSecretFingerprint({
  domain: 'agent-teams/opencode-external-observation/v1',
  accountDigest: originalAccountKey,
  providerId: actualEffectiveSelectedProvider,
  sourceKind: 'recipe-material',
  observationDigest: managementDigest(actualEffectiveM),
}, originalExternalPolicy).fingerprint
```
This preserves the recovered recipe proposal. No command ID, member label, Ref, captureId, artifact digest or deadline enters this semantic material fingerprint.

The existing openCodeProbeAccount module remains responsible for account/source/current-key facts and real B proof joins from 3D. A private internal foundation derivation helper may derive a closed purpose-labelled external observation under the branded original policy, but that raw hexadecimal result is not an account capability. The account factory must still validate actual original receipt/source/key/B facts before and after the await and issue its real nominal. Exact initial/readiness/native-credential observation literals will be specified in Part B; they are not delegated to an arbitrary public preimage callback.

### Trusted Desktop input issuer: part-A boundary

CapturedDesktopProfileIdentityInputs is an early input capture, not a prepared SlotMarker, launcher capability or source-admission result. Its only product issuer is the separately counted Main createDesktopProviderManagementPort factory using the actual captured descriptor/client/router selection. It must join the exact raw management profile/config/provider, current owner and normalized source scopes before calling preparation. No public RPC accepts this input object.

The final spelling and cross-package port of that issuer remain a named Part B obligation: it must be callable by the real Main factory without granting a structural constructor for PreparedProfileIdentity or PreparedHostLauncherIdentity. Part A therefore approves no unsafe fallback that turns a supplied authorityDigest, env object, callback or marker into that capture. The four-module design can expose an internal capture entry only after its exact closed Main input is reviewed. This is one explicit API gap, not a claim that the pseudo-signature above is already an implementable complete Main integration.

## 7. Inline first production without a self-reference

**New decision D9:** add an optional strict root field to the private TeamHostProfile:
```ts
profileIdentityCapture?: { version: 1; captureId: Hex32 }
```
It is only an unissued inline capture tag, not a SlotMarker or Ref. Adopted existing profile bytes are not rewritten and need not gain it.

The internal fresh-inline frame allocates captureId/policies before initial account/recipe outputs. It computes those outputs from actual input material while keeping the frame provisional. The trusted writer then forms the final private profile bytes with that captureId and required initial output fields, but no final Ref. Whole-profile fingerprint, Body/Ref and pending/artifact/head settlement happen afterward.

No public provisional API returns a runnable profile, SlotMarker, native scope authority or handoff before settlement/readback. A function receiving only the capture tag cannot construct a prepared nominal. A known tagged input without its exact issued/pending original refuses instead of generating a different ID.

This closes the reference cycle; it does not invent a production raw-profile writer where none currently exists. Main's ordinary path remains adoption of the actual existing digest-bound raw file. The actual inline production/test callers must be explicitly counted in the full integration plan.

## 8. KDF ownership, limits and failure behavior

Use ONLY existing deriveSecretFingerprint and secretFingerprintsEqual. Do not modify its before/after-canonicalization reentrancy checks, one-active/eight-queued limit or 8MiB retained-input bound. C caller cancellation does not cancel a buffer's real callback or free its reservation early.

Within one preparation frame, jobs are started sequentially. Exact equal observations under the same actual original descriptor may reuse a completed output inside that frame; no promises/waiters are shared across callers. Cross-account, cross-original or merely equal salt/scope never joins authority. Retired frames wait for the actual current job's callback before final cleanup/lease release and start no later jobs.

PreparationBudget has no default duration in this design. The proposed 90s value remains unqualified. Full fresh bootstrap and independent Host verification can require multiple actual jobs, including whole-profile and static source-reference commitments; D5 adds a real Main launcher job. The normal startup remaining budget cannot be silently reset or replaced with Runtime input timeout.

The exact Main→Host remaining-budget transport and metadata-only startup behavior are integration obligations for Part B. This part does not solve them with a hard-coded timeout, wall-clock assumption or a catch that turns failed verification into a prepared identity.

Malformed schema/currentness/original loss yields the existing typed invalid/held category appropriate to the caller. KDF busy is a bounded refusal before any issued capability. Original-integrity loss is sticky in the ACTUAL existing source/action owner; no new global tombstone owner is added here. The source bridge retains its checks-map custody value until actual work/canonical cleanup settle.

## 9. Existing-path amendments required by this part

These are concrete integration candidates, not implementation already performed:

- composition/readProfile.ts: actual bounded raw-octet capture API from A2.
- composition/teamHostProfile.ts: private InlineCaptureTag codec only.
- composition/runtimeSourceContracts.ts: source-bearing TI codec assembled from the leaf BaseTI and actual source reference.
- packages/legacy-agent-host/package.json: expose ./profile-identity facade and ./team-host/profile helper; reuse/export existing lease acquisition through a counted entry.
- cli.ts and TeamHost.ts: async independent bootstrap/one retained lease and cancellation setup.
- Main CapturedHostClient.ts, selectedHostProfile.ts, DesktopBackendFeature.ts and createCapturedHostClient.ts: recovered existing-owner bootstrap wiring/factoring.
- The explicitly named new Main createDesktopProviderManagementPort.ts: issue trusted early desktop input; no late structural constructor.
- CapturedWindowsCustody.ts and the actual native-custody constructor/binding producer require the D5 source-backed join review in Part B before adding a concrete extra edit path.

The generic digest helpers, secretFingerprint implementation, ProfileWriterLease implementation, owned-process/readCapturedProfile, A/B/G1 original codecs and native wire contracts remain unchanged unless a separately reviewed concrete integration necessity is established. A facade export is not permission to expose raw preparation internals to renderers.

## 10. Finite tests and review gates

Proposed NEW foundation test paths, separate from the four production modules:

1. packages/legacy-agent-host/tests/opencode-profile-identity-codecs.test.ts
2. packages/legacy-agent-host/tests/opencode-profile-identity-store.test.ts
3. packages/legacy-agent-host/tests/opencode-profile-identity-preparation.test.ts

Before implementation publication, confirm these paths do not collide with then-current work and assign any existing cohort reuse. Tests must exercise actual exports, actual store/lease and real nominal issuance. No copied guard or structural cast stands in for a capability.

Required finite cases:

- Exact positive Ref/SlotMarker/base/source TI and every strict unknown/partial/version/length failure, including terminal newline hex and nullable-versus-absent fields.
- Complete valid Body with actual enumerated profiles; duplicate locators, orphan/unused account, unknown slot source authority, ambiguous aliases, wrong scope/Ref/body/predecessor and recorded-removal constraints.
- Real original raw-byte equality with different JSON formatting/escaped spelling; artifact canonical encoding rejects equivalent-but-rewritten artifact bytes while raw adopted profile is preserved exactly.
- Same material/account under original policy stable across commands; different actual material/source reference/provider or original cannot borrow a proof. Slot role/profileDigest verifies the correct public base.
- Plain DTO, fabricated/subclass/duck-type and foreign nominal rejection; no current/inspect/assertion KDF; old callback revoked while a valid new current observation binds.
- Exact preparation/cancellation/deadline barriers before and after each real async boundary; no pending/issued capability after failed guard; real callback retains reservation.
- Saved pending recovery with different incoming profile settles only the old saved body and returns no handle for that different caller.
- Real-file head/artifact deletion, replacement, uncertain write, same bytes after first observed loss, artifact collision and no stale overwrite. No head/namespace recreation for a retained original.
- D5 Main-only launcher proof: changed env changes protected output without raw env companion; Host metadata cannot issue a launcher capability; exact original legacy binding remains.
- Inline provisional tag never acts as SlotMarker; no profile/authority effect before final bytes, artifact/head and actual original readback.
- Validator-valid serialized boundary fixtures within 256KiB/2MiB/1KiB, plus exact over-budget refusal. Measure actual serializer output. Do not reuse the lost plan's maximum-byte numbers or claim all independent maxima are simultaneously representable.

Normal typing, formatting/lint, source-size checks and pinned runtime tests are still unrun. No timing or native result is inferred from this document. Full C review must additionally close Part B's cold/S1, Main OAuth exact preimages, effectful constructor graph and all outward consumers.

## 11. Explicit review decisions still requested

D1–D9 above are new decisions submitted to root review. In particular, review stable scope keys, duplicate-locator refusal, per-slot public-role commitment, separate static configuration-reference token, Main-only launcher proof, zero-slot recorded removal and new storage layout/canonical encoding.

The exact cold metadata/runnable contracts and Main OAuth v2 literals remain deliberately unclaimed in part A. They must consume these capabilities without turning a header/parsed record into authority. A constructor or outward sink that cannot be supported by the four modules must produce a counted manifest amendment, not an unrecorded helper.

The next checkpoint will address those consumers against the real current sources after this foundation review. No source implementation is authorized by a partial component verdict.


---

## Embedded component 5: New Main B1

Source checkpoint: FOUNDATION-PART-B1-MAIN-r1.md. SHA256 7b3f60c3f3b6f64b669cb6866894c163ee72ea7d838952b1f98dee345514872f.

# Family C foundation — NEW design r1, part B1: Main inputs and OAuth

## Status

This is a new design proposal following FOUNDATION-PART-A-r1.md (SHA256 123ad9ec24d8944d070725dde58c8df51b52f20b24cafbaa896575b259c507d4). It is not the lost Main OAuth text or the historical full C plan. It uses frozen ed6 source where available and names the few additional direct bodies read in the current root workspace separately. No source has been edited or executed by this work.

The recovered bridge's full A, alias and one-lease rules remain normative. New decisions here are B1–B5. The cold graph is a separate part B2. D5's actual Windows lifetime still has a specifically identified gate in section7; do not implement a partial custody change from this document.

## 1. Early Main issuer and closed inputs

Actual path: descriptor loader → DesktopBackendFeature.load → original CapturedHostClient.start/open → original CLI/TeamHost. Descriptor load validates the physical pin and freezes actual owners/rows. Its maximum is16 owners,64 management rows and512 handles; the underlying descriptor is at most256KiB. Runtime source scopes come from same-owner/same-context actual handles.

The NEW Main createDesktopProviderManagementPort factory is the only product caller that issues CapturedDesktopProfileIdentityInputs. The foundation facade owns that early object's runtime brand, but the early object is explicitly NOT a material/runnable capability. Public RPCs cannot instantiate it. The Main factory passes actual validated fields, not hashes or an authority map.

**New decision B1:** the facade exposes this private composition capture entry:

```ts
captureDesktopProfileIdentityInputs(options: {
  owner: {
    ownerId: string;
    revision: string;
    storageRoot: string;
    profile: {
      profileId: string;
      reviewTransport?: 'review-v1';
      nodeExecutable: string; nodeVersion: string; nodeSha256: string;
      hostEntry: string; hostEntrySha256: string; expectedBuildId: string;
      cwd: string;
      env: Readonly<Record<string, string>>;
      startupTimeoutMs: number; requestTimeoutMs: number;
      writeTimeoutMs: number; shutdownTimeoutMs: number;
    };
  };
  selected: readonly {
    runtimeId: 'opencode';
    owner: { ownerId: string; revision: string };
    contextId: string;
    projectPath: string | null;
    profileId: string;
    configRevision: string;
    preferences?: { projectRoot: string | null; globalRoot: string };
    teamScopes: readonly { teamId: string; projectId: string; workspaceId: string }[];
  }[];
  assertCapturedMainSelection(): void;
}): CapturedDesktopProfileIdentityInputs;
```

The literal above is a private argument, not a new persisted or renderer schema. Main constructs it explicitly from the loaded descriptor: all OpenCode rows for exactly this owner, with scopes derived from the actual matching handles. It does not select a current RuntimeSourceSummary first. The facade validates every field with the existing Main-compatible limits, verifies each row's owner, duplicates/normalization and the raw-profile owner/slot join during prepare, and computes full A/grant digests itself. No caller field named targetId, authorityDigest, materialToken, Ref or slotKey is accepted in this early input.

The callback belongs to the admitted original Main bootstrap frame and checks the actual descriptor pin/identity, exact owner/client selection and sealing. It is retained only by that bounded input/preparation frame; issued material nominals do not retain old callbacks. Main already retains the captured descriptor/environment for its own lifetime; this design does not add a global raw-env cache.

At physical initialize this factory captures those inputs and a bootstrap handle only; zero KDF, zero artifact write, zero Host spawn. The client is installed in the existing clients map and router before its first asynchronous start, preserving Quit's ability to seal the actual client.

The full A constructor is exactly the recovered bridge:
```ts
{
  version: 1,
  owner: {
    ownerId, revision, storageRoot,
    profile: {
      profileId, reviewTransport?,
      nodeExecutable, nodeVersion, nodeSha256,
      hostEntry, hostEntrySha256, expectedBuildId, cwd,
      startupTimeoutMs, requestTimeoutMs, writeTimeoutMs, shutdownTimeoutMs
    }
  },
  selected: {
    runtimeId: 'opencode', owner: { ownerId, revision },
    contextId, projectPath, profileId, configRevision,
    preferences?: { projectRoot, globalRoot }
  },
  teamScopes: normalizedOriginalScopes
}
```

AHash is managementDigest({domain:'agent-teams/desktop-opencode-source-authority/v1',authority:A}). Alias/source-grant authority remains the distinct existing bridge literal with targetId excluded. Exact field spelling and optional-field presence are preserved. Descriptor storageRoot is not silently resolve-normalized when creating A; the actual lease/canonical storage check is separate.

### Startup ownership remains concrete

The client's existing startPromise owns normal preparation. The actual raw profile reader must preserve exact octets; Main reacquires/recaptures under the one Main ProfileWriterLease before pending/artifact writes. Its finally waits for actual crypto callback settlement before releasing that lease. Recheck client/seal/raw descriptor and profile after every await and again immediately before spawn.

The original SelectedHostProfile is not rewritten with reserved environment values. Spawn gets a separate explicit environment projection. A caller-provided LEGACY_AGENT_HOST_PROFILE_IDENTITY_REFERENCE is rejected. If the metadata-start mode in B2 adds a second reserved key, both are rejected as caller-owned keys; neither can become part of the original declared env accidentally.

The normal prepared branch sends only the exact settled Ref and independently qualified remaining startup selection. Host acquires its own existing writer lease once, independently verifies the actual original raw profile/Ref, then retains that same lease while constructing owners. Count that second qualification as real work. CLI never acquires and drops a temporary lease before createTeamHost.

No default90s or blanket bootstrap timing is approved. Existing request timeout, Runtime input timeout and startup timeout are different budgets. A new preparation duration must be explicitly measured/reviewed and intersect the caller's original remaining budget.

## 2. Captured Main target: route facts versus semantic identity

**New decision B2:** CapturedProviderManagement becomes a closed private union. The existing legacy object keeps its exact targetId/profileId/configRevision/preferences/refresh/isCurrent/request behavior. The C variant additionally carries readonly profileIdentity:TargetIdentity, qualified by the existing composition and never accepted from renderer payload.

Its exact original tuple is:
```ts
{
  targetId: Hex64,
  profileId: Id256,
  configRevision: Id256,
  profileIdentity: TargetIdentity
}
```

This is route/original evidence, not a semantic preimage. Full TI contains the exact artifact Ref/slot/AHash and, only for a derived original, its exact sourceId/revision. A same-semantic targetId cannot replace that tuple after an await.

The C semantic targetId remains the bridge's:
```ts
managementDigest({
  domain: 'agent-teams/opencode-provider-management-target/v2',
  authorityDigest: TI.authorityDigest,
  profile: qualifiedManagementCore
})
```

The flat effective profileId/configRevision, full Ref, captureId and source index revision are NOT inserted into this semantic preimage. They are checked as separate original-route facts against the independently retained source/slot.

captureProviderManagement's private request constructor owns profileIdentity just as it currently owns profileId/configRevision. Reject caller payloads that contain any of those selection keys, capture payload bytes, and append only the original tuple. Deep-freeze the TI/reference/source copy. No shallow frozen alias may let a later mutation retarget a control.

DesktopBackendManagementTargets must not derive a C target by calling the old raw selected/owner hash with effective profile labels. The new factory provides the exact base A plus independently qualified effective management role. Source-derived targets retain their actual source relation. The old capturedRuntimeSourceGrant recipe remains callable only for actual legacy originals and exact legacy bridge anchors.

Restoration takes an original tuple, not targetId alone, for C. Change the private restore path/port and its caller together; targetId-only scanning is preserved only for real legacy intents. C restoration addresses its explicit TI.source or base slot and validates the actual original record. It never refreshes settings/current source, regenerates an intent, or picks a latest artifact to make a cold read succeed.

## 3. New strict Main OAuth V2 record

This is a newly specified literal, not a claim to have recovered the missing old11-field text.

**New decision B3:** the complete V2 ORIGINAL HEADER has exactly these11 fields:

```ts
type ProviderOAuthIntentHeaderV2 = {
  schemaVersion: 2;
  runtimeId: 'opencode';
  operationId: string;
  targetId: Hex64;
  profileId: Id256;
  configRevision: Id256;
  providerId: string;
  methodIndex: number;
  authOptionId: string;
  displayName: string;
  profileIdentity: TargetIdentity;
};
type ProviderOAuthIntentV2 = ProviderOAuthIntentHeaderV2 & {
  fingerprintKdf: KdfV1;
  fingerprint: Hex64;
};
```

The record has13 fields total. Every field is required; no extra keys. Existing operationId syntax stays [A-Za-z0-9][A-Za-z0-9._:-]{7,127}. profileId/configRevision keep actual1..256 constraints. targetId/fingerprint are exactly64 lowercase hex; descriptor salt exact32. methodIndex is a safe integer0..10000. providerId/authOptionId/displayName keep the existing nonempty≤2048/NUL-free Main string bound. runtimeId:'opencode' is explicit, not an omitted-default algorithm switch.

Both base and source TI are strict using the same foundation codec; source presence must match the actual captured original. The original route's profile/config tuple must match the restored target independently of targetId equality.

V1 decoding, optional runtimeId, absent/old KDF branches and exact original bytes remain unchanged. A C known original with a missing V2 header/TI does not downgrade. Genuine legacy V1 records continue using the historical array/localeCompare recipe. This is not an upgrade-in-place migration.

The existing FileProviderOAuthIntentStore path and physical reader remain. V2 create must check actual serialized JSON+LF≤16384 BEFORE atomicCreateAsync, so it never publishes a V2 record that its own bounded reader cannot read. Keep immutable no-overwrite create. New metadata consumes the existing16KiB limit; no simultaneous-maxima promise and no limit increase. Preserve the independently reviewed physical Windows reader behavior.

## 4. Exact V2 preimage, replay and pending identity

**New decision B4:** exactly one existing slow helper derives the V2 fingerprint:

```ts
deriveSecretFingerprint({
  domain: 'agent-teams/main-provider-oauth-intent/v2',
  header: {
    schemaVersion: 2,
    runtimeId: 'opencode',
    operationId: original.operationId,
    targetId: original.targetId,
    profileId: original.profileId,
    configRevision: original.configRevision,
    providerId: original.providerId,
    methodIndex: original.methodIndex,
    authOptionId: original.authOptionId,
    displayName: original.displayName,
    profileIdentity: exactCopiedOriginalTI
  },
  fields: Object.entries(capturedFields ?? {}).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0
  )
}, savedDescriptorWhenReplaying);
```

There is no preliminary fast hash of fields, raw profile/env or the preimage. No extra requestId, current display label, current artifact head, timestamp or method list enters this literal. Use the existing canonicalManagementValue inside deriveSecretFingerprint. Field keys sort by exact UTF-16 code units; preserve key/value spelling, empty map and order semantics. Do not change V1's localeCompare.

Fresh header uses the actual captured input displayName after its existing bound. Replay constructs the preimage from the SAVED original header, including the SAVED label. A refreshed current label can change the caller's presentation input but neither rewrites the saved intent nor changes its original KDF comparison. Compare every other original routing/TI field to the exact restored original and compare the new caller's fields through that saved descriptor.

V2 direct active identity must include the full tuple before same-semantic target joining:
```ts
canonicalManagementValue([
  'direct-v2',
  {
    targetId: target.targetId,
    profileId: target.profileId,
    configRevision: target.configRevision,
    profileIdentity: exactCopiedOriginalTI
  },
  capturedConnectInput
])
```

This is a private in-flight equality value, not a persisted/outward digest. A different original TI with the same semantic targetId conflicts rather than joining a previous direct request. The original legacy direct identity remains exact.

connectPrepared retains its current public-input duplicate semantics: prepare is called synchronously after active.set and before the already queued original-read microtask; the first captured context owns the flight. The inherited lint correction's async try/await form must remain. A duplicate does not invoke a second prepare callback or replace the original target. Once preparation produces the actual C target, capture its full tuple and use it in every actual currentness/original comparison.

All original lifetime rules remain: observe both synchronous preparation throws and asynchronous rejection while original read is pending; no create/start/browser before the appropriate read/qualification; same pending.result/directResult identity; sticky cancellation; candidate creation bytes retained on uncertain write; no replacement create after a lost response.

### Cold controls cannot recompute unavailable fields

submitCode/cancel/read do not have the original secret fields and must not pretend to verify the Main fingerprint by hashing an empty field map. They parse the exact saved V2 record, restore its explicit original tuple/TI, reread whole immutable intent at existing boundaries, and ask the ORIGINAL Host owner to validate/control its corresponding original receipt.

Host management request/receipt/snapshot joins therefore must preserve full C tuple/TI selection; merely matching legacy profileId/configRevision/providerId is insufficient when two C originals share labels. This is an explicit interface obligation for the S1/Host original-control section, not a claimed property of today's snapshot code.

A completed original replay may derive the saved-descriptor fingerprint from caller-supplied fields, then perform only original readback. It does not call oauth.start, a current target resolver, account preparation or browser opening. The original label is returned from its saved record. Cancellation after completion must preserve the existing completion-wins behavior.

### Keep the almost-full Main owner below800

CapturedProviderOAuth is near the hard source cap. Move existing PURE intent capture/route checks, old values constructor and snapshot-agreement helper into the EXISTING FileProviderOAuthIntentStore module, with legacy literals byte-equivalent. That module already owns the exact intent contract and is far below800.

Do not move active maps, enter/admit/replay/cleanup or browser/native ownership. The V2 pure header/preimage/tuple constructors live beside that existing contract; the owner's actual derive call and before/after guards remain in the owner. No new Main helper module is created merely for line count. Exact final formatted counts are a gate, not estimated PASS.

## 5. Outward interaction preview: exact corrected projection

Actual CapturedInteractionPreview keeps a private workspace.source from runtimeDigest({binding,config,profile}). It currently nests that workspace in outward sourceFingerprint, so the private raw-profile hash leaks as a public companion even though the top-level code hashes again.

**New decision B5:** keep that private currentness equality untouched. Add a separate closed public workspace projection for C:

```ts
const publicSource = managementDigest({
  domain: 'agent-teams/opencode-interaction-source/v1',
  binding: entry.binding,
  config: entry.config,
  profile: exactQualifiedRuntimeRole
});
const publicWorkspace = {
  binding: workspace.binding,
  path: workspace.path,
  configuredPath: workspace.configuredPath,
  identity: workspace.identity,
  source: publicSource
};
```

Use an explicit constructor, no spread/delete of the private Workspace. exactQualifiedRuntimeRole comes from the entry's actual already-qualified material/original slot, including protected configuration-source projection. capture/read are synchronous consumers; neither starts crypto.

Both existing-file and missing-file sourceFingerprint branches use publicWorkspace for C and retain their exact existing captured interaction, actual authority and file/existence atoms. Legacy uses the old workspace recipe. The public source contains no full Ref/captureId or artifact revision. Actual binding/config may contain already protected generated configRevision, but never a private raw profile hash used as a shortcut.

HostInteractionControls already supplies principalId/revision authority and rereads the actual entry/interaction/workspace grant. Preserve those checks, paging/expectedSource rules, private file identity checks,2MiB/384KiB bounds and physical file SHA. A metadata-only entry cannot create a preview grant. The qualified-only map and actual opened workspace still select it.

## 6. Exact existing paths in this Main/preview part

Required edits proposed here:

- src/features/agent-backend/main/composition/DesktopBackendFeature.ts
- src/features/agent-backend/main/composition/DesktopBackendManagementTargets.ts
- src/features/agent-backend/main/composition/createCapturedHostClient.ts
- src/features/agent-backend/main/composition/recoverCapturedHost.ts
- src/features/agent-backend/main/infrastructure/CapturedHostClient.ts
- src/features/agent-backend/main/infrastructure/selectedHostProfile.ts
- src/features/agent-backend/main/infrastructure/capturedRuntimeSourceGrant.ts
- src/features/agent-backend/main/infrastructure/CapturedProviderManagement.ts
- src/features/runtime-provider-management/main/adapters/output/CapturedProviderOAuth.ts
- src/features/runtime-provider-management/main/infrastructure/FileProviderOAuthIntentStore.ts
- packages/legacy-agent-host/src/composition/CapturedInteractionPreview.ts

The new Main factory and four foundation modules are already explicit Part A paths. Host request/schema/owner original joins are assigned to B2, not hidden in this11-path list. CapturedWindowsCustody and RetainedWindowsCustody remain an explicit proposed D5 integration option below, pending its source/design verdict. BackendOwnerRouter is a read/compatibility dependency; no edit is justified unless the selected D5 option demonstrably needs it.

Direct read-only evidence also includes loadDesktopBackendDescriptor, BackendOwnerRouter, RetainedWindowsCustody and current FileProviderOAuthIntentStore. The current store includes root's independent Windows reader WIP; this file was not falsely described as frozen ed6. Its unchanged header/parser contract was the evidence for this proposal.

## 7. D5 Windows join — concrete issue and proposed same-owner option

Actual DesktopBackendFeature constructs RetainedWindowsCustody synchronously BEFORE constructing/registering CapturedHostClient. Router copies that exact nativeCustody object into its RegisteredOwner. Explicit recovery requires the same object, compares the entire original SelectedHostProfile, installs a replacement client, and preserves Main's physical allocations. RetainedWindowsCustody's constructor itself allocates no native process; attach later compares profileId/mainEpoch/profileDigest.

Therefore do not move preparation into a newly created physical owner, overwrite Router's owner later, alter the original profile or set a successor digest on an existing attached owner.

The smallest source-backed option currently proposed is a C-only deferred **readonly binding accessor** supplied to the SAME RetainedWindowsCustody at construction. The original startup context is captured synchronously alongside that owner/client. Only the actual original frame may finish its one commitment; access before completion refuses, and after completion always returns that immutable original digest. It is not a setter or a lookup of current Head.

Actual nativeOwner/Router object identity remains unchanged. Client bindNative reads the same captured accessor, so the two sides cannot accidentally compute from different inputs. Explicit recovery receives that same original context and digest; it verifies the exact saved Ref/raw/descriptor without selecting a fresh artifact. Legacy string input remains exact. Original close/Stop/observe never call the accessor or launch preparation.

This option counts changes in existing CapturedWindowsCustody.ts, RetainedWindowsCustody.ts, CapturedHostClient.ts and recoverCapturedHost.ts. It adds no new physical owner, map, durable journal, Windows wire version or protocol field. The RetainedWindowsCustody constructor option can be a strict internal string-or-captured-accessor variant; the getter is created only by the counted Main composition, never by renderer data. It must enforce one immutable original and refuse an attempt to reset after attachment.

**Still open before D5 freeze:** metadata-only cold startup cannot wait for this KDF or claim that an unqualified launcher header is the prepared capability. The selected original metadata/control lane must remain available while any fresh allocation is gated before the actual allocation callback. Source proof must establish exactly where to gate mixed-provider broker allocation without blocking original cleanup or silently permitting unqualified C native work. Today's selectBroker does not receive provider selection, and verifyLaunch is later than allocate. Do not claim that verifyLaunch alone proves zero earlier allocation. This issue is deliberately unresolved; Part A's D5 commitment remains a candidate.

## 8. Finite qualification

Use actual builders/owners; do not test copies. New exact Main tests belong in the existing capturedProviderOAuth and intent-store suites. Real Main/Host startup/custody suites must cover the actual ports after the final D5 decision.

Required Main cases: V1 old vectors unchanged; V2 full header/TI/tuple mutation refuses; code-unit fields with non-ASCII keys; saved-label replay after a current label refresh; same semantic target/different TI does not join; synchronous prepare throw/asynchronous reject while read pending; actual cancellation barriers around KDF/create/start; unchanged original code/cancel with unavailable secret fields and zero replacement start/browser; strict16KiB create/read boundary.

Preview cases: real nominal issued from original, current private profile drift held, same material across commands, wrong slot/parent held, existing and missing file branches never include private source hash; original interaction/authority and paging remain required.

No execution/schema/runtime/native/timing result is claimed. Full freeze needs B2's cold/S1 controls plus the explicit D5 and budget decisions. Any changed original receipt or unknown cleanup remains held; no new retry rule is inferred.


---

## Embedded component 6: New cold graph B2

Source checkpoint: FOUNDATION-PART-B2-COLD-r2.md. SHA256 5533d5b1a2a6ef8ecbd6eb4b38fb7616bce43cb3a965bee5f2ec98421b8d56af.

# Family C foundation — Part B2: original startup, cold views and selected preclaim — new draft r2

## 1. Status and exact relationship to Part A/B1

This is a NEW design proposal, continuing FOUNDATION-PART-A-r1.md and FOUNDATION-PART-B1-MAIN-r1.md. It is not the lost 190,483-byte plan or its historical 121-path manifest. Nothing in this document has been implemented, compiled, executed or published. Part A received root's source/design concurrence on D1–D9, conditional on these integration boundaries; that is not implementation approval.

The frozen principal source remains ed6af11110f95d448486934cf451e0f730b2ccd3. The two renderer changes at b749 do not alter the listed C producers. Goal's five direct workspace/evidence helpers were additionally read at 7dfc005b1e5db473bda5531be9cbf90eaaebdbc3, as specifically authorized by root. The incoming 36df lifecycle-cache change is incorporated only at its observed boundary in section 14. No runtime result is transferred between these heads.

This part proposes exact closed capability distinctions, startup/request-budget transport and S1 behavior. NEW decisions D10–D13 below require independent source/design review. Where existing source does not yet provide a seam, the document calls it new. A future implementation must not describe these as already available helpers.

## 2. What the actual source currently does

- cli.ts synchronously calls createTeamHost(readTeamHostProfile(...)); its signal handlers are installed after that call. TeamHost acquires the sole ProfileWriterLease, constructs the management/source owners, admits Team namespaces, restores registrations and constructs RuntimeTeamCoordinator.
- RuntimeTeamCaptures.prepareRestore/restore currently reconstruct runnable profiles for retained captures. RuntimeTeamCoordinator's entries map contains full MemberEntry values. Several read-only helpers accept MemberEntry even when they use only a binding/config/launch witness.
- TeamLaunchComposition constructs TeamOwnerStore with its default namespace creation. TeamLaunchOwner reads its prior record and calls both finalization predicates before its ordinary validate path. Passing original.definition alone does not prevent a constructor write.
- Saved model configuration reads currently call captureRuntimeSource and compileRuntimeCapture. ModelProbeOwner.start/startPrepared synchronously select a target, reserve the account fence, construct the native adapter and write its running claim. Async C preparation cannot be inserted into these synchronous selectors and described as preclaim.
- CapturedProviderManagement currently starts the Host for both fresh work and retained controls. CapturedHostClient.start owns one physical startPromise. Without a supplied recovery remaining callback, remainingHostStartup returns the configured startupTimeoutMs afresh; adding new awaits without an original cutoff would renew the budget.
- HostHandlerContext.signal is the transport-disposal signal. It is explicitly not an application command-cancellation receipt. The context currently has no carried preparation deadline.
- ProfileWriterLease is a structural TypeScript interface. A supplied object with assertCurrent/release methods is not runtime evidence that the existing lock was acquired.
- RetainedWindowsCustody can allocate its original broker before verifyLaunch. A late verification callback alone cannot establish zero prior allocation.
- The five current Goal helpers distinguish actual ready providers, current grants, original Runtime/config evidence and negative workspace inventory. Removing every unqualified C member from all of these inputs would lose existing cleanup/evidence and exclusion behavior.

These facts justify the counted seams below. They do not imply that a valid parsed private profile is runnable C authority.

## 3. Capability hierarchy and retained-parent provenance

There are three different private results. They must not be represented by one boolean or by a MemberEntry containing an unverified profile.

1. An OriginalProfileObservation proves an exact physical artifact/header and independently selected original parent. It can supply structural metadata. It contains no runnable profile, secret, provider, endpoint, readiness result or native scope.
2. A PreparedOpenCodeSlot proves the selected original account/material/source-reference tokens and closed public role after the actual bounded KDF and all-source rereads. A PreparedOpenCodeRecipeMaterial additionally proves the actual derived material. They are runtime-branded by the facade and are not wire values.
3. A MemberEntry eligible for provider construction has the original prepared slot/recipe and the separate 3D readiness/account capsule installed by the actual owning action. The factory still requires current claimed attempt, original launch/Host, deadline and provider authority. Preparation alone never claims or opens.

### 3.1. An original parent is an actual owner read, not its claimed Ref

Observe an original only through the counted actual owner: current settled bootstrap Head; strict original source command/index/publication; original retained launch/registration/live/native member capture; or the exact Main immutable OAuth intent/retained management operation. The reader must qualify the entire existing original record and its selector/context before passing its Ref/SlotMarker to the facade. A caller's object, a raw PI hex, a public request's optional marker, a recomputed checksum, or the existence of an artifact file is insufficient.

The facade accepts a runtime-branded original selection minted by that closed composition, with the actual parent kind, parent identity and a private equality observation. This is a request-local evidence value, not a durable second index. The owning composition supplies a NEW currentness assertion for this action. An old closure retained in a previous nominal is never revived.

A saved Ref equal to the CURRENT preparing Head.pending.reference is not issued authority. It refuses all metadata-to-effect promotion until that exact pending capture has been settled/read back by its original authorized recovery. A contradictory complete parent claiming such an unissued capture is held. The independently retained preparing Head.previous can remain an original read anchor; pending is never substituted for previous.

A prior issued Ref does not have to equal today's Head.current. An independently retained original parent continues to address its immutable artifact. The reader rechecks that exact parent; it does not adopt current Head or require a full history KDF. This preserves original cleanup and historical evidence without blessing an orphan artifact.

### 3.2. Empty and orphan namespace observations

An absent head.json is an empty C store only when the actual scope directory/namespace observation also proves there is no artifact, temporary publication, preparing remnant or other entry for that scope. An existing nonempty artifacts directory with no Head is held, including if its only file happens to validate. Unknown files, missing expected directories, a partially published Head, or changed directory identity are not first-run absence.

A brand-new scope may be created only under the one actual writer lease after that empty observation and its immediate recheck. Retained original reads never create the namespace. C cancellation or failure does not remove artifacts/Head to manufacture emptiness. No recursive scan, adoption, repair, overwrite, rollback or new history journal is added.

## 4. Cross-package facade and actual lease provenance

NEW decision D10 refines Part A's API; it preserves the existing ProfileWriterLease implementation.

The existing package manifest adds only these explicit exports for this feature:
- ./profile-identity -> dist/composition/openCodeProfileIdentity.{js,d.ts}.
- ./team-host/profile -> dist/composition/readProfile.{js,d.ts}, for the reviewed bounded raw-input capture helper.

The four foundation modules retain Part A's exact paths. The worker and store have no public package subpath export. The facade exposes the strict DTO types/codecs and the closed preparation/read APIs, never an issuePrepared/brand/register-proof function, a nominal constructor, or an arbitrary-digest projection API.

Instead of accepting an arbitrary structural ProfileWriterLease, the facade provides acquireOpenCodeProfileLease(storageRoot). That function itself invokes the existing acquireProfileWriterLease ONCE and returns a module-branded wrapper retaining that actual lease/root. Store writes and preparation functions that mutate identity state accept only that wrapper. Its assertCurrent and release delegate to the original lease; no second lock, token protocol, age policy or lease namespace is introduced. Main's pre-spawn preparation and Host's own bootstrap use separate sequential acquisitions of the SAME existing lease, never simultaneous ownership.

The wrapper may be passed to existing owners through their existing assertion callbacks, but a callback cannot be converted back into the wrapper. A cast, clone, lookalike, subclass or foreign module instance cannot satisfy the facade's runtime brand. Capturing an already acquired external lease by a structural wrapper is not an exposed operation. This supersedes the preliminary idea of editing ProfileWriterLease to add a WeakMap issuer.

Main can call the facade only through the counted createDesktopProviderManagementPort composition. It supplies the explicitly enumerated actual descriptor/selection inputs from Part B1. That capture is a branded selection observation, not a prepared identity: only successful actual preparation/verification can yield a runnable nominal. Renderer/provider RPC input cannot call a facade issuer. A test must import the REAL package subpath and show that forged wire data plus a callback does not issue a slot/launcher nominal.

For read-only verification after a metadata Host already owns the lease, Main must NOT acquire a second writer lease. A separate closed verifyMainHostLauncher operation consumes the exact previously captured Main-owner/artifact observation, performs no store mutation, verifies the saved launcher fingerprint against the actual original declared env and rereads the actual descriptor/artifact/current owner after its await. Its result is valid only for that original Main owner/attachment. This is a new explicit read-only API, not the writer API accepting a fake lease.

## 5. Original startup modes and one elapsed budget

NEW decision D11 introduces two C startup modes inside the SAME CapturedHostClient start owner. Legacy startup without C remains byte/recipe compatible.

### 5.1. Exact private startup envelope

Preserve the recovered bridge's exact reserved key LEGACY_AGENT_HOST_PROFILE_IDENTITY_REFERENCE and its strict canonical Ref JSON (214 ASCII bytes for the Part A Ref shape). Do not change it into a different envelope or transmit source authorities through it.

Add one NEW companion key, LEGACY_AGENT_HOST_PROFILE_IDENTITY_STARTUP, for strict canonical JSON:

  { version: 1, mode: 'prepared-current' | 'original-metadata',
    budget: { remainingMs: positive safe integer <= 300000,
              expiresAtNs: canonical positive decimal uint64 } }

C startup requires BOTH keys, bound to this one actual captured start; partial presence refuses. The Ref key remains the original identity selection, while the companion supplies only mode and elapsed budget. All fields are required, unknown fields refuse, zero/expired/fractional/unsafe values refuse. The 300000 value is the existing SelectedHostProfile budget ceiling, not a newly approved C duration. Decimal clock syntax follows the actual existing Host custody pattern: no leading zero, at most 20 digits, <= 2^64-1. The selected profile's configured startupTimeoutMs and any incoming recovery/request remaining time can only reduce the budget.

Reject any caller-declared collision with EITHER reserved key BEFORE Main preparation/spawn. Add them only to the actual child environment; do not rewrite the adopted profile or include either injected value in the original Main launcher env commitment. Existing LEGACY_AGENT_HOST_PROFILE_PATH/SHA256 remain physical pins, not C semantic identities. The companion is an explicit D11 addition; it does not reinterpret the recovered Ref codec.

Capture a monotonic expiry before the first newly introduced Main await. Every phase uses the same expiry. Before spawning, carry both its remaining duration and absolute monotonic expiresAtNs; Host's effective remaining duration is the smaller of the carried duration and expiresAtNs - process.hrtime.bigint(). The absolute field prevents transport/startup delay from renewing the window. Use the existing local-process clock convention already used by Host custody; never convert a wall timestamp to a new full budget.

In Main, validate profile/node pins, prepare/verify C and publish if authorized, settle all actual callbacks, release the actual Main lease, spawn/assign the child immediately, handshake and bind all use that same cutoff. Recovery supplies its earlier cutoff and cannot be extended by startup. In Host, the envelope is parsed before its first C await; acquire the sole lease, capture exact raw input, perform the mode's work, then construct applicable owners. The Host does not choose a fresh duration.

### 5.2. Prepared-current startup

This is an explicit normal fresh-work startup. Main may prepare/settle the current capture under its original startup frame. The independently leased Host verifies the exact captured raw profile and required current bootstrap slots before admitting them. Count both Main preparation and Host verification as actual crypto work.

Only the selected current profile/bootstrap set is involved. Do not qualify every registered historical runtime/source or every historical artifact. Retained captures enter metadata inventory and are qualified individually when a later explicit action needs them.

CLI must await an async C bootstrap entry in the EXISTING TeamHost module; the legacy synchronous createTeamHost entry remains available for unchanged legacy fixtures/callers. The C entry captures its cancellation/seal handler before the first await and acquires the lease once. SIGTERM/SIGINT/EOF observed during preparation retires the same frame, prevents owner/native admission, and retains the lease until underlying callbacks settle. Do not install cancellation only after bootstrap completes.

The async C factory passes its already acquired lease wrapper and prepared current bootstrap evidence into the shared private construction body. That body does not reacquire/release/reacquire the lease. Constructor failure seals and cleans up only resources actually created; successful factory ownership transfers the same lease to existing Host shutdown.

### 5.3. Original-metadata startup

This mode starts the captured Host solely to read/control an independently retained original. It performs bounded physical profile/artifact/parent validation and structural observation, with ZERO artifact, slot, derived-material or launcher KDF. It never calls prepared-current and reports that work as zero.

It creates no C semantic identity, no new source publication/admission, no probe, no readiness capture and no runnable retained entry. Retained-only launch construction uses section 9. Current initial/raw public profile facts may support only the verified structural role observation in section 7, never native authority.

This is not a promise that all existing product-owner initialization is a filesystem no-op. Existing Team/bootstrap metadata operations independently authorized by the captured physical owner keep their exact contract. Every constructor side effect is classified in section 9. A requested retained original that is missing/ambiguous remains held; metadata startup must not initialize a replacement launch/receipt/profile to make it available.

CapturedProviderManagement chooses original-metadata only for its closed original read/control operations, using the actual saved tuple/TI. Fresh work goes through its explicit effect-preparation path. Other callers keep ordinary start semantics. If a physical Host has already started in metadata mode, later fresh work does not spawn another Host or silently mutate its captured profile: it performs only selected original qualification under that Host's existing owner/lease and section 12's Main launcher verification. No current/latest substitution is permitted.

## 6. Per-request preclaim budget and cancellation are explicit new seams

The actual Host RPC context has no application deadline today. Add an optional, strict private identityPreparation envelope on the existing RpcRequest transport object, with the same {version:1,remainingMs,expiresAtNs} budget codec. It is not placed in application params, so it cannot be silently stripped by an operation's legacy parser. The client sets it only from a closed C operation frame; a renderer field cannot override it.

The server validates the envelope before dispatch and passes a readonly local budget observation in HostHandlerContext. The actual original method/target branch decides whether it is required. Missing/malformed C budget refuses BEFORE a C preparation job, while legacy requests retain existing parsing/behavior. Do not globally change the timeout of an unrelated method or reuse the native custody 30000ms duration.

At Main's first C action admission, capture the actual caller cutoff; intersect it with the existing configured request limit and any earlier source/Create/readiness/restore cutoff. The client deducts startup/queue elapsed time and sends the same absolute cutoff. Host does not restart it at receive, qualification, native claim or replay. A wall-clock expiresAt stored by a probe/readiness owner is bounded by the same admitted remaining duration; live checks also use the monotonic cutoff so wall-clock movement cannot extend an in-flight preparation.

A request timer expiring or returning a held result does not cancel crypto physically. Application cancellation uses the actual original owner's selector/token and synchronously retires that exact preparation frame. Host transport disposal additionally seals/aborts through context.signal. Do not interpret context.signal as a durable cancellation receipt.

All preparation owners retain:
- exact original command/action, normalized input and original parent/TI;
- own token, actual admitted cutoff and same AbortController;
- phase active/retired plus the underlying settlement promise;
- only the material already bounded by the actual KDF/own operation frame, not a new cross-action raw-profile cache.

Capacity comes from the SAME resolved Host limits used by the server, maxPendingRequests - reservedControlRequests, and the existing helper's one active/eight queued/8MiB limits still apply independently. A retired job continues to occupy its preparation slot until its underlying callback settles. Duplicate active original requests return the existing typed hold rather than create another job or an unbounded list of waiters. Conflicting input/context cannot retire/replace the first job.

Every post-await effect rechecks the actual parent/receipt/TI, same owner/flight token, writer/Host incarnation, current action, original deadline and disposition. Finally removes only the same owned token after settlement. A successor is immune to the predecessor's finally. Public read/poll never initiates this preparation.

The new budget plumbing is a counted existing contracts.ts/index.ts/CapturedHostClient/CLI/method-composition change. It is a proposal requiring source and transport tests, not a claim that current APIs already carry these facts.

## 7. Structural public-role observation without material qualification

No new Body field is needed for safe saved public defaults. Part A already stores SlotRecord.profileDigest and the closed protected role can be recomputed using that slot's SAVED materialToken/configurationSourceToken.

The facade's observeOriginalPublicRole consumes the independently qualified original observation and a strictly parsed candidate from the captured physical original input. It constructs only the fixed allowlisted role from actual public fields, inserting ONLY the actual saved slot's tokens. It compares the resulting role digest to SlotRecord.profileDigest. The caller cannot supply an arbitrary token/role/hash. This checks the public structural facts against the independently committed original; it deliberately does NOT check whether the current opaque env/argv/instructions/config/server material equals those tokens.

Its return type is an OriginalPublicRoleObservation, a separate runtime brand. It can expose the finite public model/options/workspace/limits facts and the exact original protected base identity required for display/input validation. It cannot be passed to prepare-consume/native-role/handoff APIs as a PreparedOpenCodeSlot. A changed public model/cwd/limits/account/delivery field fails the comparison. A changed opaque field can leave this metadata available but every fresh effect must still fail or complete actual material preparation before claiming.

This distinction makes the zero-KDF claim precise: public-role observation verifies an ordinary closed structural commitment whose opaque component is an existing protected token. It is not slow-fingerprint verification and not proof that raw private material is current. The actual profile-file pin and original-parent/read-currentness checks remain required separately.

## 8. C capture codecs, safe MCP header and typed metadata

Retain recovered 3E exact legacy/C branches:
- RuntimeCaptureSource legacy has no schemaVersion; C requires schemaVersion:2.
- NativeMemberRuntimeCapture and live seed/final capture retain exact schemaVersion:1 legacy and add strict version2.
- Each actual protected OpenCode row requires its exact SlotMarker and baseRecipeMaterial witness. Unknown/partial versions hold; an unmarked row cannot reinterpret an independently protected original as legacy.
- Early witness never changes in the immutable seed; final witness lives in the existing MCP-v2 artifact and its existing reference.
- Keep source512KiB, launch1MiB and artifact2MiB physical caps; count new metadata inside them.

The strict C MCP-v2 artifact adds the reviewed inputPolicy field to its Part3E exact safe header:

  inputPolicy: { version:1, nativeGeneration:'v1'|'v2',
                 inputBytes: integer 1..262144 }

It is constructed from the ACTUAL qualified final profile before original artifact/reference/launch publication and included in the header/reference digest. Absent nativeGeneration is mapped to v1 only from the actual validated V1 original; it is not a missing-marker fallback. Preserve the exact selected provider and legacy-empty reconstruction rules.

Cold reads validate exact original launch/registration/selected lineage -> saved mcpRecipeReference -> strict artifact/header digest -> member/SlotMarker/early witness/provider/cwd/inputPolicy agreement. That chain supplies a NONRUNNABLE structural input-policy view only. It is not raw overlay integrity. Async selected preparation must reconstruct the actual saved overlay, verify finalMaterial and reread the same originals before any compiler/provider consumption.

### 8.1. Metadata type in existing MemberEntry.ts

Introduce a readonly CapturedRuntimeMemberMetadata type carrying ONLY:
- actual HostedTeam reference, DeliveryBinding, normalized RuntimeBinding;
- original OpenConfig identity and its existing selected/restore relation;
- public profile projection needed by existing reads: provider/nativeGeneration, memberId, principalId, cwd, sessionId, generation, configRevision;
- exact original baseConfigurationDigest/configurationDigest and capture/launch identity observations;
- optional original inputPolicy and live-capture lineage metadata;
- the private structural observation needed for immediate original rechecks.

It has NO environment, executable/native options, instructions, embedded configuration, prepared capsule, provider factory or endpoint. MemberEntry continues to have the full profile/baseProfile and actual prepared C capability. The global RuntimeTeamCoordinator.entries map remains qualified-only. A metadata object is not cast to MemberEntry and is never installed in that map.

Use the existing RuntimeTeamCaptures/retainedLaunches registration storage for metadata; do not add a parallel durable registry or cache. Retained launch inspection gains an explicit metadata-members view; qualified entries, when present, remain separate. Every read obtains/compares the actual original lineage. Existing helpers which require only metadata change their parameter type and exact digest joins; helpers that can dispatch keep MemberEntry.

### 8.2. Actual safe input behavior

Pure message preflight may consume the original inputPolicy before Open, after actual current Team/recipient/launch authority and original lineage checks. This preserves a legitimate captured unopened member's capacity policy. It does not grant runtime dispatch, Goal availability/readiness/intake, new model admission, workspace authority, attachment materialization or provider construction.

Missing/removed/ambiguous original policy keeps the existing hold; there is no default unlimited/64KiB substitution pretending equivalence. Initial static profiles can supply a policy only through their independently pinned original public-role observation or fully qualified bootstrap. The raw body of an unqualified changed MCP artifact cannot provide it. Actual decoder/UTF-8 normalization and all current input-preflight checks remain.

## 9. Effectful constructor joins and exact cold behavior

| Existing join | Current behavior relevant to C | Required C behavior |
| --- | --- | --- |
| cli.ts / TeamHost.ts | Synchronous bootstrap, late signal setup, sole writer lease | New async C wrapper captures signal/seal before await, owns one lease, passes it into shared construction; legacy sync entry unchanged |
| createHostProviderManagementComposition | Builds profiles from current profile plus retained sources before coordinator | Retained C rows become original metadata only; current bootstrap-qualified or explicitly selected-prepared rows alone enter runnable selection |
| RuntimeSourceIndex constructor/retainedManagementState | Restores source profiles from index and commands | Preserve exact source/index validation and negative debt; metadata lookups never auto-admit/KDF; explicit original publish/recover qualifies selected original |
| TeamOwnerStore / FileRuntimeStore / FileTeamRegistryStore | Constructors may create their namespace | Existing namespace creation remains only where independently authorized; retained-only reads use existing createNamespace:false or bounded original readers, never missing-original replacement |
| createFilesystemTeamOwner / initializeTeamOwner | Product owner can initialize/finalize actual namespace | Keep independently authorized product lifecycle behavior; C metadata does not authorize a new native capture. Do not claim global bootstrap zero-write |
| RuntimeTeamCaptures prepareRestore/restore | Compiles all retained profiles and installs entries | Validate full structural original inventory; install typed metadata into existing retained ownership; no all-registration KDF or runnable entry |
| TeamLaunchComposition | Default mkdir and derives launch definition from profiles | Original-only path uses createNamespace:false and actual retained definition; no compile/raw-profile substitution |
| TeamLaunchOwner | Both finalizers precede ordinary validate | requireExistingOriginal:true requires present original, FULL pure actual validation, then returns BEFORE both finalizers/writes |
| RuntimeTeamCoordinator | Seeds entries, RuntimeOwner callbacks and launch maps from compiled profiles | Qualified current initial entries only; original metadata supplies read/control/input/negative views through closed helpers |
| ProviderManagementCoordinator / ModelProbeOwner | Profiles selected synchronously, probe claim happens before async run | New explicit selected preclaim before map admission/fence/native construction; originals read/cleanup remain separate |
| RetainedWindowsCustody / Client.bindNative | C-unaware raw-env digest and allocation before late verifyLaunch | Original route observation is separate from prepared launcher permission; section12 gates allocation before selectBroker/allocate |

TeamLaunchOwner's existing pure definition validation is factored into existing validateLaunchRecord.ts to make room under800. Its actual writer fence, full original record validation and later owned methods remain; this is not a replacement read-only owner. TeamLaunchComposition and team-launch/contracts.ts carry the option. A constructor returning without writing is not itself permission to Open; later callbacks still demand the prepared entry/action.

36df's listDecoded is not a new constructor permission; see section14.

## 10. Per-original selected activation and the real effect order

RuntimeTeamCaptures gains an async prepareOriginalMember method under the EXISTING requesting action. It captures exact team/registration/launch/member/source/artifact/selection observations BEFORE await, qualifies only that original base/early/final material, rereads all originals/current authority/cutoff, then synchronously compiles and installs the matching qualified MemberEntry. It never scans for latest selection or creates a new launch/reference as recovery.

The frame belongs to the requesting existing owner, not to a new background activation service. Read/inspect/take/consume/current callbacks remain synchronous and cannot start KDF. An already qualified entry is reusable only with fresh same-original pure assertions; same salt/scope is not transferable permission.

Required placements:
- Create prepare/submit: existing CreateTeamLaunchCoordinator bounded preparing token and actual transport work-capacity from3E, before early recipe identities/first intent; current/read/cancel use only observed original or same prepared value.
- Full launch: before RuntimeTeamCaptures' first C recipe/profile digest and before start/readiness claim. Late actual-cwd MCP remains in existing async finalizeSource after owned worktree effects, with exact cleanup truth.
- Live/native addition: before immutable seed/recipe identity and before target replacement/native claim. The existing closeOriginalTargets/readiness order must not be moved earlier than successful required preparation.
- Initial attach: actual captured initial source/admission is prepared before sourceFor's first inspection and before attachModelReadiness. No fabricated probe/reference.
- Initial restart: prepare within the original verifyNewWorkAllowed flight BEFORE Stop/retire. Rebind the exact prepared facts under the successor guard; never invoke the old revoked closure.
- Continue/Restore: qualify exact original parent and restore pair, including the 3D absent/plain-key/selected-file union. Preclaim mismatch causes zero claim/allocation; a mismatch discovered only by actual restored readSession retains the owned restore child cleanup and causes zero Connect/new session/replacement.
- Factory: after captureMemberProviderAuthority and BEFORE await assertRuntimeWorktree, take the exact installed handoff once. Delete only its own slot; later code uses that immutable taken payload and rereads original consumer. No replacement handoff can be substituted after an await.
- Existing interaction response/interrupt/Stop/cleanup of an already owned driver uses that actual driver's original authority and does not prepare a new profile. Read-only evidence never opens/allocates to become available.

MemberProviderContext gets the separate C identity forwarding required by3D for every needed C variant, independent of readiness.kind. V1 plumbing is counted where its actual input/coordination authority needs it, never inferred just from a generation string.

## 11. S1: saved model views and direct ordinary probes

NEW decision D12 closes the specific missing S1 source contract without inventing a durable model-view owner.

### 11.1. Saved model view is metadata, not an early derived-material proof

For C, savedTeamModelProbe's read path uses the exact current public roster/settings and each original base slot's OriginalPublicRoleObservation. Apply only the existing pure public model/variant/permissions/limit mapping needed for selectedLaunchConfiguration. Do not call the runnable compiler or derive early/final opaque material during this read. Public metadata includes the same model, qualifiedModel, workspace/inherited flag, effort and capabilities; it must preserve actual provider-specific interpretation.

The C view uses a distinct saved-model-c1: prefix and a closed view digest over actual structural owner/Team authority, current roster revision/settings, selected original source references and protected BASE runtime-role projections. This is a public model-selection observation. It is not the final derived recipe/profile identity or readiness evidence. Keep the existing legacy saved-model- recipe exact.

A new probe start names this view and member/selection. Host captures the actual current base originals and source references, verifies the view relation, then prepares ONLY the selected member's actual effective recipe (including private+public argv/instructions). It compares the same whole model view and actual originals after awaits. A changed public roster/source view conflicts. A previously unverified changed private selected material fails its saved commitment instead of being adopted. Other unselected slots are not individually KDF-verified merely to render the view.

A same-semantic new Ref may yield the same view digest, but never authorizes replay of a different original command. New work captures its own current original; retained command replay must match its stored full TI/context. The view digest itself conveys no original-read or native right.

### 11.2. C ordinary probe preclaim

Add an async startQualified entry in EXISTING ModelProbeOwner for a C public/private composition request. Preserve synchronous legacy start/startPrepared behavior and their existing test contracts. The C entry strictly parses the request including full TI, captures the existing original command or strict absence, validates actual current authority, installs its bounded preclaim token BEFORE the first KDF, and invokes the selected preparation callback from actual composition.

The callback returns a branded prepared target/recipe; it cannot be supplied by public input. After it settles, recheck the same exact request, actual original/absence, current source publication, same owner/token and original cutoff. Only then may the same existing admit path select its target, reserve the resource fence, construct NativeModelProbe and write the running claim. There is no await between final admission validation and those existing claim steps.

Do not pass a speculative C target into the global profiles map before proof. Any temporary local target is owned by the same preclaim frame. A duplicate active ID with identical request returns held without second KDF; a conflicting request conflicts. A preclaim read is held rather than false durable absence. A preclaim cancel validates the actual same original selector/TI, retires the same token immediately, then reports honest held/unpublished state until underlying settlement; it does not fabricate ProviderModelProbeSnapshot or cancelled receipt when no claim exists.

Once transferred to actual ActiveProbe, the existing active/finish/native-close ownership remains. The preclaim frame is released only after all material work has settled and the real ActiveProbe/original claim exists. Its long-lived guard is actual original evidence, not presence of a temporary map entry later deleted. Seal retires preclaims; close joins actual outstanding callbacks before successful lease cleanup.

C native expiry uses the original admitted cutoff and actual native timeout as upper bounds, without resetting after preparation. The existing model-probe input timeout is not used as a fake estimate of KDF cost. Ordinary completed replay returns only the exact original result and never creates another preclaim/native run.

### 11.3. Original probe read/cancel and Host/Main full tuple

Store and propagate full C target identity in the C branch of actual ManagementTarget/receipt/request/snapshot codecs. The legacy strict branch stays byte-compatible. Branch selection is determined by independently retained/current original target, not by incoming marker absence; partial/mixed identity refuses. The exact existing record envelope version can remain its current version while a strict C identity branch requires profileIdentity:TargetIdentity; this is a separate versioned identity, not permission for an optional unchecked field.

ModelProbeOwner.read, contextual read/cancel and Main's immutable saved header compare the ACTUAL complete original C tuple/TI/context. A read/cancel does not call select/current-profile/KDF/native prepare. Current readiness consumption is different: readCurrent/captureReadinessReference must consume an already prepared original proof and preserve current account/source/readiness conditions.

Preserve the independently reviewed cancelRetained correction in current ancestry: pre-write full original check, sticky loss, original close once, exact final acknowledgement and foreign-row preservation. C preclaim does not replace that correction or weaken its full-record equality.

### 11.4. Other management effects

The same explicit separation applies to catalog/credential/OAuth/extension/skills fresh paths that need actual C profile material. Use their existing bounded operation owner/request before its first irreversible or native effect, forwarding the prepared original through ProviderManagementCoordinator/ProviderModelProbePreparation. Original lookup/pending/cancel/cleanup stays record-qualified and does not fresh-prepare.

Do not turn an unavailableTargets blanket gate into a new selection. Replace it only with operation-specific original-read versus prepared-effect checks. A source-index row/profile-map entry alone cannot supply fresh authority; the actual published source receipt is rechecked. Closed source read/current behavior remains the bridge contract: indexed-unpublished current holds, lookup reports its actual phase, explicit same-original recovery completes missing admission/ACK without repeating native verification.

## 12. Main Windows route identity versus allocation authority

NEW decision D13 resolves the PartB1 ordering concern as a proposed closed two-stage relation. It changes no Windows broker wire protocol or physical code pin.

The same RetainedWindowsCustody object is created by the actual Main owner as today. For C, it holds a readonly captured route-identity accessor derived from its exact observed artifact.launcher commitment and actual nonsecret authority. That accessor is fixed once for the original owner; callers cannot set/replace a digest. Client.bindNative and owner.attach consume the SAME route digest. Legacy uses its exact old digest string/recipe.

In original-metadata mode that route is only an ORIGINAL INTEGRITY address. It does not claim launcher env was KDF-verified. Read/stop/drain/release of already owned original allocations retain their existing authority and do not require new launcher preparation.

Before ANY new C-bound allocate operation, RetainedWindowsCustody invokes a synchronous private assertAllocationIdentity callback BEFORE selectBroker and port.allocate. The callback requires the actual prepared Main launcher nominal for this exact owner/attachment/source and a current original assertion. verifyLaunch later still checks its full current files/source; it is not the first gate. This is counted in RetainedWindowsCustody and CapturedWindowsCustody, not a new custody owner.

Fresh Main start/action obtains that nominal through actual normal startup preparation or the read-only verifyMainHostLauncher path in section4, under the original request budget. If the Host already owns the profile lease, Main's upgrade is verification of the SAME immutable original only; it does not publish/update Head or acquire the lease. The independently leased Host qualifies its own selected material. Both jobs count. Any mismatch holds; no owner/attachment/digest replacement or current-head adoption.

The route accessor and allocation assertion are distinct closed ports. Neither returns raw env or makes an observed header runnable. Ordinary request helpers must call the explicit fresh-effect preparation before an operation that can allocate; cold controls use the original-metadata path. Tests must prove an allocate call arriving before this preparation causes zero broker selection/allocation, including a non-OpenCode native call carried by the same C-bound Main Host. This protects the shared Host launcher relation without changing that provider's A/B/G recipes.

This D13 proposal is not yet source-approved. If actual current Main call routing cannot classify its first effect without an unsafe implicit preparation, freeze remains blocked at this named boundary; do not substitute a late verifyLaunch or silently make metadata startup run KDF.

## 13. Read-only, negative inventory and Goal integration

Change only the direct type/digest joins required by the metadata split:

- createRuntimeTeamReadViews, runtimeActivitySources, readLeadObservation, readTeamConversation, runtimeLaunchMembers and teamRoster consume exact metadata where they only read original binding/config/lineage. In runtimeActivitySources compare actual launch member configuration/base digests to the metadata's independently retained digests; never runtimeDigest an unqualified profile and call it C equality.
- RuntimeTeamCoordinator's RuntimeOwner authorize callback permits actual original read/control through retained metadata and existing Team grants. Admit can use the exact pure inputPolicy where applicable. Dispatch/factory always requires a qualified MemberEntry and live current authority.
- Original Stop/reconcile closes only an actual original driver/record. Do not route public metadata stop to a capturedCleanup helper that can synthesize an empty session for a different shutdown purpose.
- Attachment uploads/materialization, group dispatch and preview are still qualified-only where they consume effective profile/delivery authority. They cannot borrow the metadata input policy as a provider grant. Existing original response/evidence readers keep their own closed permissions.
- All registered/unsettled source, launch, native/live/restore and Runtime original rows remain in negative custody/workspace inventory, including unavailable C rows. Missing material cannot erase debt or shrink another Team's exclusion set.

### 13.1. Direct current Goal helpers

The exact seven-digit-prefix Goal7df source confirms:
- createGoalWorkSync.ready requires actual current entry, provider.isReady, allocated+attached+owned+nativeReady Runtime with no control and exact binding; V2 OpenCode is excluded there by existing policy.
- available/intake/readyForResume additionally use current roster/lead, original Goal run/binding, grants and restore ancestry. A structural input policy is insufficient.
- assertGoalWorkspaceIsolation includes other Teams' original unsettled inputs even after revocation. Do not feed it only qualified entries and thereby omit cold C workspace debt.
- captureGoalCompletionEvidence/readGoalProgressEvidence support exact closed/released original Runtime/config/restore ancestry, original command/outbox/task obligations and ledger evidence. Their GoalEvidenceMember already demonstrates a smaller metadata type; they do not need a fresh runnable profile just to finalize/read original effects.
- CapturedReviewWorkspaces corroborates initial profile identity and baseConfigurationDigest against retained selections. Its C branch must use the independently committed original public-role/base digest relation, while its current private raw-source equality, physical file pins, full original records and actual read authority remain. Raw private equality does not become a public C semantic hash.

Pass two views from the SAME existing capture inventory: qualified live entries for future ready/intake/continuation/dispatch, and all structurally qualified original metadata for exclusion/evidence/read/stop. No new independent owner or altered Goal wait/accepted/supersedes semantics. Original Goal read/Stop/extend/completed replay stays original-owned and does not perform fresh material preparation. A future fresh Resume which actually requires ready members still follows the existing ready path; replay of an already completed original Resume must not acquire that fresh requirement.

These five Goal paths are explicit integration edits/joins, not a full Goal audit or permission to merge its branch. Preserve root's current Goal fixes and all exact original callbacks/order. WorkSync r6 remains separately owned.

## 14. Current 36df lifecycle cache does not change C authority

Provider's fixed-source review records:
- TeamOwnerStore constructor/createNamespace/fenced/validateNamespace/read/list/write/readCommandResult are unchanged.
- listDecoded performs fresh enumeration and actual readFileSync on each invocation. Only missing directory itself yields []; an unreadable/disappeared enumerated file holds.
- teamExecutionAllowed caches pure JSON/lifecycle classification by SHA lookup AND exact bytes equality. Actual OwnerState.lifecycle is checked again separately.
- createOwnerLifecycleIdentity.assertWorkAllowed still obtains current actual state/read authority before its gate; Commands full original receipt reads/enumeration are not replaced.

C must preserve those facts. An exact-byte parse cache is not a prepared C nominal, not proof that material is current and not permission to skip source/parent/current lifecycle assertions. No additional TeamOwnerStore change is proposed by this part; existing createNamespace:false remains the retained-only constructor seam.

## 15. Size ownership and no new module exception

The four new foundation modules remain the only new Host foundation files. The already recovered Main factory remains the separate new Main path. This part adds no new generic metadata owner/helper file.

Keep state transitions/lifetime in their actual owners. To remain within800:
- TeamLaunchOwner moves only its existing pure definition checks to existing validateLaunchRecord.
- RuntimeTeamCoordinator moves existing read-only view plumbing to createRuntimeTeamReadViews and metadata/selected-original mechanics to RuntimeTeamCaptures; it remains the same owner and does not grow a second state machine.
- RuntimeSourceIndex moves pure codec/relational validation to existing runtimeSourceContracts/runtimeSourceQualification/runtimeSourceGrantAuthority or the counted foundation codec; pending/checks/tail/admission/close decisions stay in RuntimeSourceIndex.
- ProviderManagementCoordinator forwards selected proof through existing ProviderModelProbePreparation; profile/native selection and source currentness remain owned. ModelProbeOwner may move pure request/snapshot codecs into existing management command/contracts modules; preclaim/active/finish remains its own state.
- CapturedHostClient delegates preparation and pure envelope handling to existing selectedHostProfile plus the reviewed Main factory; its actual child/start/native attachment/shutdown ownership stays unchanged.

These are explicit bounded factoring directions, not a claim that unimplemented source is already below800. The final physical count after normal formatting is a hard implementation gate. If one module cannot fit without a new path or another owner, stop that implementation slice and obtain a finite manifest amendment; do not compress formatting or raise a cap.

## 16. Finite verification and real cost gate

Tests must use the real exports/lease/store/owner and canonical validators. Data-only source arithmetic does not qualify execution.

1. Real package exports: forged/serialized/cross-copy slot and lease lookalikes refuse; actual acquire -> preparation -> brand succeeds. Neither callback nor raw marker can issue a nominal.
2. Namespace provenance: true first empty scope succeeds; absent Head with orphan artifact/temp/unknown entry holds; preparing.pending Ref cannot promote through a fabricated parent; exact previous issued original still supports original read; changed parent after await holds.
3. Cancellation: retire pre-native crypto; public result may settle early but actual capacity/lease remain until callback. Exact successor survives old finally; Host seal accounts for late captured custody; zero new native effects after expiry/retirement.
4. Startup: separate prepared-current and metadata modes. Metadata cold published lookup/read/cancel has zero helper calls and zero source admission/probe. Main+Host fresh startup counts both actual preparations and uses one elapsed cutoff across Main crypto, spawn, Host verification and handshake. Expired carried cutoff never renews from remainingMs.
5. Read/metadata types: invalid raw MCP overlay can never open with a valid safe header; safe original inputPolicy supports legitimate unopened message preflight; missing/changed policy holds; dispatch/Goal/native still refuse a metadata-only value.
6. Constructors: missing original launch with requireExistingOriginal does not mkdir/write; both finalizers remain uncalled; full bad original validation refuses; ordinary new legacy/fresh qualified constructor behavior remains.
7. S1: saved C model read performs zero material KDF, exact original public defaults/view digest retained; changed public field rejects; changed private material does not get a runnable proof. One selected start prepares its effective member only, rereads whole view/originals, and claims once. Preclaim cancel/duplicate/conflict and retained completed read/cancel do not rerun.
8. Action seams: early argv/instruction material, final actual-cwd MCP, no-MCP legacyEmpty, initial/restart/continuation all use exact actual original; preserve worktree and restored-child cleanup truth. Take A cannot become B after await.
9. Goal/read controls: completed Resume replay and cold finalization evidence remain; other-Team cold unsettled workspace still blocks; no ready/intake from metadata. Include actual Runtime/config/command/outbox ancestry rather than a synthetic MemberEntry.
10. Windows: metadata route binds only its original owner; allocation before launcher verification calls no selectBroker/allocate; post-proof same original succeeds; different attachment/Ref/current descriptor refuses; original Stop/drain/release does not require new KDF.

Representability fixtures are built from actual strict schemas:
- one small complete C profile/body;
- maximum representable shared-account/current-member profile under the ACTUAL256KiB input and2MiB artifact/preparingHead caps;
- maximum representable distinct-account/material case found by serialized-byte construction, never simultaneous independent maxima by assertion;
- full early/final MCP and source/launch metadata near their unchanged512KiB/1MiB/2MiB caps;
- a boundary-equal valid file and one-byte oversized/limit+1 physical read refusal for each actual serializer.
All rows/aliases/source authorities must satisfy real uniqueness, original references and exact codecs. No invalid max strings or fake all-max profiles are accepted as evidence.

For timing, run actual pinned Node crypto only after plan approval/normal execution slot. Measure the COMPLETE admitted Main+Host pipeline and a selected cold original, including queue wait, serialization/rereads and all actual jobs. Record exact source/toolchain, validated serialized bytes, account/slot/distinct-material counts, helper job counts, wall duration, and refusal/cleanup outcome. Repeat each finite representable class twice only to expose obvious variability; do not label two observations a percentile guarantee. A shared-account equality reuse and a representable unique-max case are separate measurements. Concurrent independent frames must preserve the existing helper limits.

No duration is frozen by this draft. In particular90s is not approved. Do not increase any existing native/runtime/input/Host budget to make a measurement pass. If the complete valid case cannot finish within the original admitted window, report that concrete policy/representability conflict for review before publication.

## 17. Review status and next artifact

D10 lease/export provenance, D11 startup/request transport, D12 metadata/S1 and D13 Windows allocation relation are new reviewable decisions. Their exact implementation is unapproved. Part A and B1 remain preserved byte-for-byte; this part explicitly supplies/amends their named integration obligations.

A separate finite manifest will list every existing/new production path actually required by PartsA/B1/B2 plus recovered bridge/3D/3E, the exact read baseline and proposed disposition, and known size gates. Observed read-only dependencies will be separate from intended edits. It will not repeat the historical121 total. Final plan freeze requires that manifest, independent review of these new decisions and the strict field codecs/role joins; implementation/native/timing gates stay unrun.


---

## Embedded component 7: Cold constructor and D13 amendment

Source checkpoint: FOUNDATION-PART-B2-ADDENDUM-r2.md. SHA256 8e2ee5d5a15d3e7dbc1145ba782976db3f327f67ee8d37d53331bba496fd0f16.

# Family C foundation — B2 finite addendum r2

## Status and precedence

This is NEW source/design text, not an implementation or recovery of a lost document. It amends FOUNDATION-PART-B2-COLD-r2.md (SHA256 5533d5b1a2a6ef8ecbd6eb4b38fb7616bce43cb3a965bee5f2ec98421b8d56af). Part A, B1 and B2-r2 remain retained unchanged for review history. This addendum resolves two concrete R2 source joins and makes D13's previously conditional allocation boundary concrete. All proposed changes remain subject to independent review, typing, file-size and execution gates.

The exact Part A Ref JSON constructor has **217 ASCII bytes**, not 214. This corrects B2 section5.1's arithmetic only. Preserve the reserved key LEGACY_AGENT_HOST_PROFILE_IDENTITY_REFERENCE, exact field names and strict canonical serialization. The separately proposed LEGACY_AGENT_HOST_PROFILE_IDENTITY_STARTUP companion carries mode/budget; neither key is renamed, accepted from the caller environment, or included in the original declared environment observation.

## 1. Retained TeamLaunch installation is an in-place, original-only transition

Actual createRuntimeTeamLaunch.ts currently constructs a definition from entries.map and returns without installing new entries when its retained map already contains an owner. That behavior is insufficient for a C metadata owner whose runnable entries are intentionally absent.

For a retained C launch, construct TeamLaunchOwner with the complete actually read original definition and requireExistingOriginal:true, through TeamOwnerStore(createNamespace:false). Full original validation returns before either worktree/readiness finalizer. Never synthesize the retained definition from the qualified-only entries subset. The independent prepared-current creation branch may still construct a genuinely new definition from its complete, qualified creation batch.

createMemberEntry/projectMemberEntry currently changes selected.delivery and selected.launchPolicy on the passed team.definition, and installRuntimeCaptureEntries writes the registry during its map. C prevalidation must therefore use pure projection or an isolated candidate definition; it cannot mutate SAME captured.team.definition while merely testing candidates. A zero-qualified metadata owner is obtained from its retained owner/definition, never entries[0]. Complete validation precedes BOTH definition mutation and registry/entries installation.

The retained capture keeps the SAME original TeamLaunchOwner, authority A, team binding, definition, delivery, registration and mutable entries collection already captured by its closures. Do not replace that owner or allocate a parallel launch/registry. The C metadata collection and qualified-only executable entries are separate typed views of these originals.

When one selected original or one explicitly requested batch has completed async qualification:
1. Re-read the full retained launch/registration/source/selected restore/roster/admission originals and verify the same owner/capture object, request token, expiry and original absence/presence of each runnable member.
2. Validate the ENTIRE candidate batch against the retained definition, exact binding/delivery/configuration/base digests and member identity; reject duplicates, a conflicting installed entry or changed original before any installation.
3. Without another await, merge the candidate entries into that SAME retained captured.entries collection and the existing coordinator registry. Exact already-installed entries may be reused only through their actual original qualified identity, never because memberId or a semantic digest alone matches. No overwriting another entry, owner, team, authority or source row.
4. If registry insertion itself can throw after a partial in-memory mutation, its implementation must either prevalidate all throwing conditions or roll back only its own not-yet-exposed in-memory additions. No durable write/native effect is authorized between validation and complete installation. Original receipts and other entries are untouched.

The existing install early return must therefore distinguish an already complete matching installation from a retained metadata owner missing newly qualified entries. It must not silently discard the completed batch. Captured closures must observe the same collection after installation.

For runtime.read, an absent runnable entry is not evidence that the original Runtime row is absent. Read its actual retained metadata binding and actual Runtime store, retaining original visibility/currentness checks. Never manufacture Runtime readiness from metadata.

For assertModelReadiness, a configured C member without its required qualified entry/prepared account/readiness is held. The legacy early return for a non-applicable member cannot be used for this known-C case. Original published reads and original controls remain independent of that fresh-readiness requirement.

## 2. Structural message admission does not authorize native session commands

RuntimeTeamCoordinator's actual authorize path calls nativeSessionCommandAuthorized. That helper requires the actual installed provider, provider readiness and sessionCommands. Preserve those checks.

A qualified non-runnable inputPolicy view may bound and validate a literal ordinary message against the actual original recipient/authority. It does not permit native slash-command admission, native dispatch, Goal ready/intake, attachment resolution or a provider session command. A fresh native session command requires the actual qualified entry and native capability. The existing original receipt replay and Stop/control paths retain their own original authorization and do not become fresh commands.

Tests must cover the actual authorize branch, not just runtimeInputFits in isolation: a legal ordinary input to a captured unopened member can pass structural preflight; the same metadata cannot admit a native command or make an unavailable provider ready. Original completion/replay must remain readable.

## 3. D13: exact Main allocation boundary and closed private port

### Actual convergence, not an application-method name heuristic

All Main broker allocations made through retained Windows custody converge at RetainedWindowsCustody.handle(operation:'allocate'). Its actual order is input/capacity checks, selectBroker, createPort or createWindowsOwnedLaunchPort, then port.allocate. Existing verifyLaunch runs later during prepare/resume/service capture, and cannot protect that first allocation.

CapturedHostClient.receiveNative validates the strict custody frame, exact mainEpoch/Host incarnation/profile route binding, sequence and capacity, and installs a NativeRequest with one carried monotonic deadline. pumpNative reserves its reply slot before executeNative. This is the existing owner for the new preparation await.

Use that exact owned request for launcher preparation. Do not classify application RPCs by '.read', '.metadata' or by the renderer's intention. No application handler gains an allocation bypass.

The proposed private in-memory HostCustodyPort gains an optional prepareAllocationIdentity(call, admission) method. It is not added to the JSON-RPC wire, service/session protocol or public renderer API. Only the original Main's attach closure implements it for a C-bound custody owner. Its admission carries the actual request object token, original remaining-time callback, AbortSignal and original-current assertion supplied by CapturedHostClient. These fields are lifetime/cancellation observations, not material authority.

The C constructor branch of captureMainWindowsCustody installs a CLOSED identity dependency containing:
- the original captured Main descriptor/owner and actually qualified original artifact/Ref observation;
- the strict structural route digest from B2, for attach only;
- async preparation that calls the foundation's read-only verifyMainHostLauncher for that exact original;
- synchronous assertion of the resulting nominal and actual original descriptor/artifact/attachment before each allocation.

A structural callback, arbitrary digest, arbitrary profile or route match cannot issue a nominal. The existing foundation facade owns issuance from its branded original input and actual observation. No new public 'register proof' or 'accept hash' function is added.

RetainedWindowsCustody.handle independently calls that synchronous C assertion immediately BEFORE selectBroker. Thus a caller that bypasses prepareAllocationIdentity still cannot allocate through an unqualified C owner. Legacy constructor/port behavior is unchanged; a known C owner cannot select the legacy branch merely because the optional port method or marker is missing.

### Exact await order

For call.operation==='allocate', executeNative:
1. Captures the actual port, full binding, NativeRequest object, original call/capability, deadline and native abort/closing state. It already owns the normal reply reservation and request-capacity slot.
2. Installs the request's C preparation phase and owned AbortController before its first new await. Ask that SAME port to prepare the Main launcher identity. No broker selection, port construction or allocation has occurred.
3. On settlement, rechecks nativePending.get(id)===entry, the same port/binding, exact original call, non-retired phase, non-sealed/non-quiescing client, native attachment and the ORIGINAL deadline. Re-read the original descriptor/artifact through the foundation assertion.
4. Recomputes remaining time from the same deadline and clamps original budgetMs again; waiting never renews either budget. There is no await between these checks and port.handle(call).
5. The retained owner repeats its attachment/input/C nominal assertion, then performs its unchanged selectBroker/createPort/allocate sequence.

The proof is only that this boundary causes zero selectBroker/createPort/allocate when qualification refuses. It does not claim zero earlier Host command claim, Host RemotePending construction, application action, owned worktree or provider object creation. The independent Host selected-slot/material preclaim rule from B2/3D remains required before those claims/effects that it protects.

The metadata-start mode remains zero launcher KDF until a real allocation request reaches this boundary. Prepared-current startup may already hold the same original launcher nominal, so this method then performs a synchronous recheck and starts zero extra KDF jobs. An unchanged actual original can reuse its settled nominal within the same Main owner; a new owner/capture/profile or changed private material requires its own actual qualification. There is no global proof cache.

### No duplicate work or detached late allocation

The original captured Main custody identity dependency retains at most ONE unsettled launcher-preparation reference, keyed by the actual request token and attachment. It is a private field of the same existing owner, not a second owner/map/journal. A concurrent second first-allocation request receives a held/refused outcome; it neither starts another KDF nor subscribes to the first request's promise. An already settled exact nominal needs no such reservation.

Cancellation marks only the matching native preparation retired and aborts its observation signal; the underlying crypto job remains accounted for until its actual callback settles. The same Main field is retained until that settlement. A new Host attachment cannot erase it and start duplicate qualification while the old callback is still running. Finally removes only its own exact token.

CapturedHostClient's existing nativePending map retains a C preparation entry/reply reservation until actual preparation settlement, even if its public wire deadline has expired. The Host side already treats a timed-out caller result as non-ACK and retains its own slot until the original reply. Main sends no invented success. On transport seal it may retire the response channel, but must keep the captured unsettled preparation object alive and remove only that object after the callback settles; it must not free the shared crypto reservation early.

An authenticated original Stop for the SAME capability, received under the same actual binding, retires an in-flight pre-allocation request before its normal control dispatch. A foreign capability/binding cannot retire it. Retirement is not a cleanup acknowledgement. The ordinary Stop still consults the real retained allocation. If none exists, the existing unknown/refusal behavior remains. Do not create a fake pending process, TreeReceipt or no-local-dispatch receipt in Main to make cleanup look successful.

Quiesce/shutdown retires new allocation preparations before its existing sealInput/native shutdown sequence. Original read/observe/stop/drain/release remain available under their present rules. A late successful KDF result cannot install a runnable nominal for its retired request, invoke selectBroker or call allocate. Main retains actual pre-existing native allocations and their independent cleanup as before. In the actual RetainedWindowsCustody.close() path, seal/retire the SAME retained preparation dependency before taking the native allocation snapshot. Its current Promise.all(allocations).every(Boolean) is insufficient when the allocation map is empty: close must additionally account for actual identity preparation settlement and its sticky original-integrity state. No true result may be inferred while that original work is unsettled or its canonical identity is lost. The retained dependency survives CapturedHostClient.dispose/sealNative clearing transport state; a failed/unfinished preparation does not disappear because its NativeRequest reply channel closed. Recheck the SAME dependency after actual callbacks; stale finally cannot clear a successor. If the existing public shutdown budget expires first, return/retain the existing held or unknown result and keep the retired callback incapable of allocating, rather than extend the budget or fabricate settlement. Actual preparation settlement and actual physical cleanup remain distinct facts; Host child exit confirms neither.

### Actual Host failure/cleanup consequence

HostWindowsLaunch.RemotePending.stage sets dispatched=true at actual Host custody admission before it receives the allocate reply. RemotePending.failed consequently reports creation:'uncertain' after an allocate request was sent, even if Main can locally prove its new proof gate ran zero allocations. WindowsCapturedProcess retains that original pending object before async prepare; its Stop requires a genuine confirmed outcome and then drain/release.

Preserve this conservative result. A launcher proof failure or timeout after Host dispatch must not erase the actual Host claim or turn it into completed/cancelled/released success. If Main has no allocation for that sent capability, original Stop remains unknown, the existing provider close is false/held and the journal/fence retains original debt. This amendment does not add a new negative-allocation ACK or alter the custody protocol. A separate future change would be needed to discharge that conservative uncertainty; it is outside this C plan.

A proof failure before any Host claim because the independent Host slot/material preclaim guard refused has the separate, stronger zero-claim outcome. Tests and diagnostics must label which boundary actually failed.

## 4. Finite actual producer/caller coverage

These are convergence proofs and read dependencies, not proposed changes to all listed providers.

| Actual entry / caller | Actual process route | C Main launcher gate |
| --- | --- | --- |
| CapturedRuntimeProviderManagementClient catalog operations → CapturedProviderManagement.request → management.catalog | ProviderManagementCoordinator.catalog; V1 withV1Host creates OpenCodeManagementHost via capturedNativeProcessFactory | Its new Windows broker allocate reaches the same closed port even though this is discovery |
| management.claude.metadata | ClaudeManagementCoordinator.read → ClaudeManagementHost with the existing injected createProcess | Same allocate gate; no claim that 'metadata' means no native child |
| management.codex.metadata | CodexManagementCoordinator.read with its captured process factory | Same allocate gate |
| management.claude.auth, OAuth/credential operations with an actual process | ClaudeAuthenticationCoordinator and original management owners retain their native conversation and createProcess | Same allocate gate; original owner close/receipt behavior stays authoritative |
| management.probe.start and team/readiness probe producers | ProviderManagementCoordinator.prepareProbe/ProviderModelProbePreparation plus Claude/Codex/OpenCode management hosts | Same gate for process-backed Windows branches; Host selected C material still prepares before claim |
| RuntimeSourceIndex publish/recover requiring its original version check | createHostProviderManagementComposition's captured process/native-check port and existing RuntimeSourceNativeVersion | Same allocate gate; already-completed native verification is not rerun for original metadata lookup |
| Actual member Open/Restart/continuation | createRuntimeMemberProviderFactory → ClaudeMemberProvider, CodexMemberProvider or OpenCodeMemberProvider → retainedWindowsLaunch.port | Same gate regardless of provider in the C-bound shared Main Host |
| Captured MCP discovery / scheduled Claude or Codex work | capturedRuntimeMcpRecipes or ScheduledRunProvider → capturedNativeProcessFactory(retainedWindowsLaunch) | Same gate; this does not admit scheduled OpenCode, which still refuses through its existing rule |
| All above Host-owned process paths | WindowsCapturedProcess → HostWindowsLaunch.RemotePending.stage → HostCustodyClient → CapturedHostClient.executeNative → RetainedWindowsCustody.handle | No alternative Main allocation branch is added |

OpenCode V2 embedded/non-process native paths do not use this Windows broker mechanism. They still require the independent C prepared slot/account proof before their existing native allocation. This appendix does not claim that a Main broker guard covers them.

Closed custody operation disposition:
- allocate: async launcher preparation only if no exact settled original nominal, then synchronous guard before broker selection.
- launch-chunk, launch-commit, prepare, resume, write, end: operate on an actual already-guarded allocation; no fresh KDF. Existing verifyLaunch/current/input checks remain; a future C original change refuses new effects.
- service-capture: actual retained allocation plus original launch/source verification; no new broker or fresh launcher KDF. Existing service authority remains unchanged.
- read, observe, stop, drain, release, service-query, service-stop, service-settle, service-lookup: original-only observations/cleanup under their current capability and receipt rules; zero launcher KDF, no current profile adoption.

No call to host.native-custody from public CapturedHostClient.request is allowed; its existing rejection stays. No application prefix grants the private port.

## 5. Required finite tests and files

Extend actual private-port/transport tests, not a copied guard. Use a deferred real foundation preparation seam only where the production owner already injects dependencies; don't manufacture a prepared nominal from a JSON object.

Required controls:
1. Metadata attach performs zero KDF; its first legitimate allocate starts one preparation. Until it settles, selectBroker, createPort and allocate counters stay zero.
2. Valid prepared-current attach and later same-original allocate use the settled nominal with zero additional KDF.
3. Changed Main env/artifact/Ref, missing required C port, wrong original attachment and direct handle bypass refuse before ALL three allocation counters.
4. Concurrent first allocate is held without another KDF/waiter; expired/cancelled request retains its capacity until callback settlement. A later attachment/successor cannot be deleted by old finally.
5. Original Stop, client shutdown and Main seal during preparation prevent late allocation even when crypto eventually succeeds. Controls still reach actual prior allocations.
6. Exercise actual HostWindowsLaunch/WindowsCapturedProcess outcome: sent-but-refused allocate remains uncertain; no fabricated TreeReceipt, released fence or success. Distinguish zero Main allocation from the actual earlier Host claim.
7. Legitimate catalog, Claude/Codex and member allocation routes reach the same boundary. A pure original read/Stop works with proof preparation made to throw if called.
8. Both original monotonic clocks/remaining caps survive queueing and preparation; no timeout increase. Runtime cost is measured under actual HOST_CUSTODY_LAUNCH_MS=20,000 and ordinary caller budgets before duration freeze.

Existing edit paths added/confirmed by this appendix:
- packages/legacy-agent-host/src/owned-process/hostCustody.ts — private in-memory port method only, unchanged wire schemas/constants.
- packages/legacy-agent-host/src/owned-process/RetainedWindowsCustody.ts — closed C identity dependency, attach preparation port and synchronous pre-selectBroker guard.
- src/features/agent-backend/main/infrastructure/CapturedWindowsCustody.ts — actual captured Main identity dependency/one unsettled reference.
- src/features/agent-backend/main/infrastructure/CapturedHostClient.ts — exact native request lifetime/await/rechecks.
- src/features/agent-backend/main/infrastructure/CapturedHostClientState.ts — explicit preparation state on the existing NativeRequest and pure factored helpers if needed for the 800-line gate.

HostWindowsLaunch, WindowsCapturedProcess, broker implementations and provider adapters listed only as convergence/cleanup evidence require no D13 protocol mutation. C role projection changes in provider adapters are separately counted in the foundation manifest. No new production module is introduced here. Existing 800-line limits remain hard gates; factor shared pure state checks into the named existing state module rather than compressing source or raising the cap.

## 6. Review boundary

This is an exact proposed Main pre-broker boundary, not runtime qualification. Root explicitly allowed this distinction from the earlier Host claim; Host material preclaim obligations are not relaxed. Recovered bridge mandates pre-spawn Main prepared-current qualification and zero-KDF original metadata lookup; it does not establish a separately quoted rule requiring a fresh Main launcher KDF before every later Host journal claim. The actual cost, callback cancellation, current source integration and all valid input sizes remain execution/type/review gates.


---

## Embedded component 8: Closed issuers, source and effective configuration B3A

Source checkpoint: FOUNDATION-PART-B3A-ISSUERS-AND-SOURCES-r3.md. SHA256 9a2cfaa4d64b798d2ec402f060627872342e0b27c2640757f8d3debbd856b837.

# Family C foundation — Part B3A: original issuers, protected source and external literals — new draft r3

## 1. Status and precedence

This is a NEW source/design draft against the frozen ed6 sources and the directly read Goal 7df joins. It is not recovery of the lost fd5 document or its old 121-path manifest. No implementation, typing, schema execution, runtime, timing or native qualification is claimed. It continues Part A, B1, B2-r2 and B2-ADDENDUM-r2. The exact amendments below supersede the contradictory preliminary text; unchanged clauses remain.

Root has conditionally concurred with the direction, including the D13 pre-broker boundary and pure candidate installation. Independent R2 has found real integration gaps and has not approved this complete draft. This chapter closes their proposed design, with implementation and finite verification still required.

Precedence corrections:

- Ref JSON is 217 ASCII bytes for the exact Part A constructor, not 214. Its reserved environment key is unchanged. The STARTUP companion remains separate.
- Part A's public observeProfileIdentityOriginal({reference, store, assertParentOriginal}) signature is withdrawn. An arbitrary reference plus a caller callback is not an original issuer.
- Part A's material preparation must qualify a changed static configuration reference as well as whole M. The source reference is not secretly added to M.
- Bridge section 6's unresolved strictProtectedRuntimeSourceCandidate and its whole-publication hash are replaced for C by section 4 below. Raw reference digests remain private and are not reintroduced through the source revision.
- Recovered 3D's protected StoredModelProbe is a strict schemaVersion:2 branch. B2's discussion of retaining outer version 1 does not apply to that protected OpenCode branch. Genuine legacy/B-only probes retain their exact v1 branch.
- The current retained ModelProbeOwner debt guard is preserved before any no-active read/write retirement; a foreign released replacement cannot turn a repeated same-owner cancellation into success.

## 2. Closed original issuers and the public package boundary

### 2.1. Runtime brand placement and exports

The four foundation paths remain exactly those in Part A. No sixth production module is added for an issuer. The implementation worker, composition/prepareOpenCodeProfileIdentity.ts, owns the module-private issuance token and runtime-private nominal constructors; the facade forwards only the narrow reviewed public operations. This makes the import direction executable: leaf contracts -> internal worker/store -> public facade. TeamHost and its actual internal composition may import the INTERNAL worker; the package does not export a worker subpath or a constructor. Moving private brand issuance from the preliminary facade-only description into that unexported worker is an explicit implementation refinement, not a new authority owner.

The public ./profile-identity facade exposes DTO codecs, acquired-lease preparation, prepared projections, and the narrow Desktop bootstrap/launcher APIs. It does NOT export observe-by-Ref, issue/brand/registerParent, an arbitrary digest/preimage callback, a raw parent-reader constructor, or the internal Host parent-reader factory. Casts, clones and structural lookalikes fail the actual runtime-private checks.

The actual TeamHost bootstrap calls the internal createHostOriginalIdentityReaders only after obtaining the real branded lease/bootstrap context. It passes the EXISTING composition's original store/owner reads. The resulting port is passed privately to the SAME existing source, management and Runtime owners. It is not stored in a global second map, sent over RPC or put in a receipt. It does not own disposal independently of the actual Host/lease.

The internal factory has a CLOSED per-kind composition dependency object. Its fields are wired in TeamHost/createHostProviderManagementComposition/RuntimeTeamCaptures from the concrete paths below. There is no runtime registration API for new parent kinds. These trusted internal read dependencies are not exposed as inputs to the public facade. The original observation reader accepts SELECTORS only; it performs the actual read and full join itself. A parsed DTO supplied by a caller never becomes a brand.

### 2.2. Exact selector API

The following is the private API contract, not implemented TypeScript:

    type OriginalMemberParent =
      | { kind:'launch'; teamId:Id256; commandId:Id256; memberId:Id256 }
      | { kind:'native'; teamId:Id256; commandId:Id256; memberId:Id256 }
      | { kind:'live'; teamId:Id256; commandId:Id256; memberId:Id256 };

    interface HostOriginalIdentityReaders {
      bootstrap(locator: SlotLocator): OriginalProfileObservation;
      source(commandId: Id256): OriginalProfileObservation;
      management(commandId: Id256): OriginalProfileObservation;
      member(parent: OriginalMemberParent): OriginalProfileObservation;
    }

Each method returns the opaque original observation or the existing typed hold/conflict. It has no overload accepting Ref, SlotMarker, a decoded parent, a checksum, a function, a salt or a profile value. The selector is not authority: the method still establishes its actual owner's permitted scope and exact parent relationship.

OriginalProfileObservation is the single name for the B2 structural observation; it supersedes Part A's ObservedProfileIdentityOriginal spelling. Its private payload is an immutable original parent kind/key/full equality observation, exact artifact reference/slot, the actual scope, and the private store observations needed for immediate rereads. It contains no raw profile, source/key closure, native endpoint or runnable member. It exposes only explicitly reviewed structural projections. Equality includes the entire actual parent value, not just fingerprint/context or a current pointer.

The existing action supplies its NEW currentness/cancellation assertion to preparation. That assertion controls this live action; it is not the issuer and cannot replace parent equality. The observation retains no old action callback. Preparation internally asks its closed reader to reread the same exact parent before/after every await.

### 2.3. Actual per-kind read/issuer table

| Private selector | Actual owner/read path | Required original joins before issuing metadata |
| --- | --- | --- |
| bootstrap(locator) | cli.ts -> composition/TeamHost.ts -> composition/readProfile.ts -> the actual leased identity store | Exact physical profile pin/bytes and owner scope; actual SETTLED Head and immutable artifact; locator belongs to that captured input/body. A preparing pending reference cannot issue. |
| source(commandId) | composition/RuntimeSourceIndex.ts, actual adapters/providers/FileManagementCommandStore.ts plus adapters/profile/FileRuntimeSourceIndex.ts | Strict command, decoded publication, indexed record when required, source/resource/profile/config/provider/PI/selection/revision equality and exact original predecessor/tail rules. A not-yet-indexed original may supply its actual nonpublished metadata only; it cannot claim published/runnable authority. |
| management(commandId) | Existing ModelProbeOwner, OAuthOperationOwner, CredentialCommandOwner and SkillCoordinator original-read branches through the same actual FileManagementCommandStore | Strict kind-specific full saved receipt, owner namespace and actual requested selector; exact C tuple/TI/SlotMarker and corresponding source/base relation. A copied marker on another receipt is insufficient. Existing sticky loss/debt remains authoritative. No current select/prepare occurs merely to identify a control. |
| member({kind:'launch',...}) | RuntimeTeamCaptures retained launch read, TeamLaunchComposition/TeamLaunchOwner, actual owner/registry/launch records | Exact original launch definition and selected member, immutable source/reference/MCP header joins; requireExistingOriginal and createNamespace:false before both constructor finalizers. No synthetic launch row. |
| member({kind:'native',...}) | RuntimeTeamCaptures plus nativeMemberRuntimeCapture original capture/read/registration | Exact actual capture, registration, selected lineage and member/command relation; source row and artifact marker agree. A launch reference cannot be substituted for a native one. |
| member({kind:'live',...}) | RuntimeTeamCaptures plus liveRuntimeCaptureSchema/captureLiveRuntimeMember original live seed/final/registration reads | Exact immutable early row and existing final capture/reference; actual parent and Runtime/selection lineage. Early witness remains unchanged; final material lives in the existing MCP artifact. |

These paths already own the actual records; the new reader facade must delegate their real full-record checks, not implement an alternative permissive parser. Source and member reader factories close over their actual owner instance; a foreign selector cannot redirect to another owner's store. The protected branch is determined by the independently retained actual parent, not by optional incoming metadata.

A retained parent referencing Head.pending is held as an unissued original. A previous independently issued parent can continue to reference its immutable old artifact after Head advances. Missing Head plus nonempty/orphan namespace is held; no successful parse repairs or adopts it. OriginalLost remains sticky after identical bytes reappear.

### 2.4. Amended preparation signatures

    prepareOriginalOpenCodeSlot({
      original: OriginalProfileObservation,
      originalProfile: OpenCodeManagementProfile | OpenCodeMemberProfile,
      budget: PreparationBudget,
      assertCurrentAction(): void,
      assertProfileObservationCurrent(): void
    }): Promise<PreparedOpenCodeProfileSlot>;

    assertPreparedOpenCodeSlot({
      prepared: PreparedOpenCodeProfileSlot,
      original: OriginalProfileObservation,
      currentProfile: OpenCodeManagementProfile | OpenCodeMemberProfile,
      assertCurrentAction(): void,
      assertCurrentObservation(): void
    }): void;

The locator, artifact/store, descriptor and parent reader are taken from the issued original. Callers cannot replace them through arguments. The function verifies the selected original's complete account/M/static-reference/base-role commitments and exact original relation. It does not choose a newer Head or perform an all-history pass.

Host bootstrap and inline first production retain their distinct acquired-lease/provisional APIs. A provisional frame cannot be returned as OriginalProfileObservation or PreparedOpenCodeProfileSlot. No marker is issued before actual immutable-artifact and settled-Head readback.

Main's private new createDesktopProviderManagementPort factory supplies the corresponding issuer: it captures the actual Desktop feature/descriptor pin/owner/context before an await; reads the exact saved Main intent or original source/target tuple through the actual FileProviderOAuthIntentStore and DesktopBackendManagementTargets original restoration; and only then requests the facade's structural observation through its already captured Main bootstrap context. The public facade accepts the opaque CapturedDesktopProfileIdentityInputs/host-original observation, not a Main intent DTO or a free Ref. Main's original-intent read remains async and bounded; zero artifact KDF is not claimed as zero I/O.

The exact readonly launcher API is:

    verifyMainHostLauncher({
      owner: CapturedDesktopProfileIdentityInputs,
      original: MainHostOriginalIdentityObservation,
      request: CapturedMainNativeRequestAdmission
    }): Promise<PreparedHostLauncherIdentity>;

All three are runtime-branded values. owner is issued only by the counted actual Main factory; original is issued by that same factory from the actual saved bootstrap/attachment Ref and artifact; request is issued by CapturedHostClient.receiveNative for the exact live NativeRequest/call/binding/deadline/sealing owner. It cannot be created from a caller's budget object. The request capability limits lifetime only, not material/source authority.

The result binds the same Main owner/attachment/full-A/launcher commitment and actual declared environment. It performs no writer acquisition or store mutation while the metadata Host owns the existing lease. The D13 SAME retained dependency survives pending-map clear; actual close cannot succeed from an empty allocation map while this callback is unsettled or original integrity is lost. Prepared digest access remains synchronous after qualification. No additional broker protocol or negative-allocation ACK is introduced.

## 3. Derived static configuration reference is a separately qualified component

### 3.1. Exact strict witness

Add a leaf codec in openCodeProfileIdentityContracts.ts:

    type ConfigurationSourceWitness =
      | { version:1; kind:'absent' }
      | { version:1; kind:'slot' }
      | { version:1; kind:'derived'; fingerprint:Hex64 };

Every object is strict, all fields required for its branch, no unknown/partial fallback. This is distinct from RecipeMaterialWitness. It does not contain a raw file/inline digest or whole reference.

- absent means the ACTUAL effective embedded.configurationSource is absent.
- slot means the actual effective whole reference is exactly equal to the actual original slot's reference, and that slot has a non-null configurationSourceToken.
- derived means a present whole reference differs from that original reference, or the original has no reference. The new fingerprint is derived under the ORIGINAL account's externalPolicy and accountKey, never a new account inferred from temp HOME.

Use the SAME Part A source-reference derivation literal:

    deriveSecretFingerprint({
      domain:'agent-teams/opencode-slot-configuration-reference/v1',
      accountDigest: originalAccountKey,
      observationDigest: managementDigest(actualWholeConfigurationReference)
    }, originalAccount.externalPolicy).fingerprint

The reference is parsed by the EXISTING exact openCodeConfigurationReferenceSchema: scope global/project, files <=7 with normalized absolute path <=8192 and Hex64 digest, inlineDigest Hex64|null. Do not loosen it, hash an unparsed wrapper or discard file ordering.

In a semantic profile role, absent maps to the existing absent/null representation required by that role. Present slot and derived witnesses both project to the SAME tagged protected-token form, using the saved slot token or verified derived fingerprint respectively. The semantic role does not contain witness kind, full Ref, captureId, commandId or a raw reference hash. This is not proof that the external configuration is currently readable; the actual external-source/account qualification below remains separate.

### 3.2. Exact combined preparation API

    prepareOpenCodeRecipeMaterial({
      original: PreparedOpenCodeProfileSlot,
      effectiveProfile: OpenCodeManagementProfile | OpenCodeMemberProfile,
      budget: PreparationBudget,
      assertCurrentOriginalAndDerivation(): void
    }): Promise<PreparedOpenCodeRecipeMaterial>;

The API name is retained, but its private result now contains BOTH the exact M witness and the exact ConfigurationSourceWitness/private reference observation. The worker derives each only when needed. An unchanged source uses the already verified slot token; absence uses no invented token. Changed M and changed reference may require TWO actual KDF jobs. They execute within the SAME action cutoff/reservation and existing one-active/eight-queued/8MiB helper. A retired callback retains capacity until actual settlement.

The current pure effective-profile transformation runs first without publishing a semantic label. This includes actual applyOpenCodeRuntimeSource, launch configuration, saved ordered argv and role/workflow instruction append. Read and compare the original account/provider/source and exact derived profile again after each await. No double instruction append or provider substitution is allowed. assertPreparedOpenCodeRecipeMaterial and projectOpenCodeProfile synchronously compare BOTH exact components; neither derives crypto or copies the original slot token over a changed reference.

The actual source path can change a reference without changing M (applyOpenCodeRuntimeSource lines23–27), so a material-only equality shortcut is insufficient. Conversely, changing only M does not invent a new configuration reference. Public model/permissions mapping and private generated intermediate configRevision retain B2's explicit treatment; final semantic labels are assigned only from qualified cores.

### 3.3. Persistence in existing source/capture/MCP rows

C RuntimeCaptureSource and each protected native/live member row now require THREE explicit fields:

    profileIdentity: SlotMarker
    baseRecipeMaterial: RecipeMaterialWitness
    baseConfigurationSource: ConfigurationSourceWitness

This is a NEW amendment to recovered 3E's two-field row. Non-OpenCode rows and exact legacy versions retain their existing strict shapes. An incoming omission cannot select legacy for a known protected original.

Both early witnesses are immutable through worktree intent, live seed and final capture. The strict existing C MCP-v2 artifact adds required baseConfigurationSource and finalConfigurationSource. Its original-integrity header/reference constructor includes both explicitly next to baseMaterial/finalMaterial. The saved member row exactly equals the artifact's profileIdentity/baseMaterial/baseConfigurationSource. No independent witness journal or new material owner is added.

The actual existing reconstruction determines absence and V2 legacyEmpty behavior. Metadata header validation remains nonrunnable. Selected async cold preparation reconstructs raw M and raw reference, verifies BOTH saved witnesses under the actual original policy, and rereads the parent/file before synchronous compiler/load. A changed raw reference with an unchanged safe header cannot run.

Keep existing 512KiB source, 1MiB launch and 2MiB MCP artifact caps. New fields consume those same budgets. Recompute valid 256-member and full actual serialized boundaries; old size figures are not a proof of the amended shape.

## 4. Exact C runtime-source publication codec and integrity projection

The legacy RuntimeSourceCandidate/command/index/revision algorithms remain exact. C uses the following strict candidate; each listed existing field retains its EXISTING validator:

    {
      sourceKind,
      executable,
      embedded?,
      nativeCli?,
      openCodeConfiguration?: {
        reference: ExistingOpenCodeConfigurationReference,
        identity: ConfigurationSourceWitness   // absent is forbidden here
      },
      openCodeDefault?,
      openCodePreferences?
    }

All optional presence semantics remain exact; no default object is inserted. The raw reference is private in the existing source publication/index/receipt, where current source readers need it. The identity is verified from that exact reference under the selected original account, even when an application branch does not use the candidate reference. Such an unused but accepted input must not leak through a plain source fingerprint. Reuse an already prepared exact same reference within the same original frame; never charge/derive from a caller-provided witness.

A C publication additionally requires:

    appliedProfileIdentity: {
      material: RecipeMaterialWitness,
      configurationSource: ConfigurationSourceWitness,
      profileDigest: Hex64
    }

This is the actual effective MANAGEMENT seed after the existing pure applyOpenCodeRuntimeSource transformation, not every future member recipe. profileDigest is managementDigest({domain:'agent-teams/opencode-runtime-recipe/v1', profile:qualifiedManagementCore}), matching the closed role's existing profile/recipe domain. Member-specific later mapping still requires its own exact early preparation.

For metadata-only restoration of a source-derived management target, reconstruct ONLY the closed public management role using the saved material/reference token selected by these witnesses, compare its profileDigest, and bind it to the exact actual publication/record/receipt. A slot witness is resolved only through the independently retained BaseTI; a derived fingerprint is already a protected token. This is a separate structural role observation, not proof of current M. It permits recomputing the existing protected management targetId without a raw hash, secret, native allocation or new KDF.

The strict C private publication is bridge section6's object with its C candidate and required appliedProfileIdentity above. The exact integrity constructor is explicitly projected:

    {
      schemaVersion:2,
      grant: actualStrictGrant,
      commandId,
      expectedRevision,
      candidate: {
        sourceKind,
        executable,
        ...(embedded is present ? {embedded} : {}),
        ...(nativeCli is present ? {nativeCli} : {}),
        ...(openCodeConfiguration is present
          ? {openCodeConfiguration:{identity:exactVerifiedCandidateWitness}} : {}),
        ...(openCodeDefault is present ? {openCodeDefault} : {}),
        ...(openCodePreferences is present ? {openCodePreferences} : {})
      },
      ...(intent is present ? {intent} : {}),
      profileIdentity: exactBaseTI,
      sourceMetadata: exactOriginalSourceMetadata,
      selectionDigest,
      predecessor,
      appliedProfileIdentity
    }

Build every object explicitly; no spread-then-delete of private candidate data. The projected publication has no raw reference/path digest/inline digest. Existing executable and embedded delivery SHA values remain physical code pins, not material identities.

C revision is managementDigest({domain:'agent-teams/opencode-runtime-source-record/v2', publication:thatProjection}). C command fingerprint uses domain agent-teams/opencode-runtime-source-command/v2 with the SAME projection. This explicitly supersedes bridge r1's direct hash of the private protected publication. It does not change legacy revision/fingerprint bytes. Plain private file checksums/currentness comparisons may still cover raw private bytes; none is copied to the public semantic/revision field.

The command's publicationJson and exact index record retain the complete strict PRIVATE publication. Structural original reads require whole command/index/publication equality and recompute the public projected header. Metadata lookup cannot prove that a raw reference matches its witness, so no runnable selection is issued there. Every new source effect verifies selected M/reference and whole source/currentness before native claim, index mutation or profile admission. Existing sticky receipt/index/tail custody checks cover success, error, cleanup and lost ACK as in bridge A1/A2.

There is no extra current pointer, account regrouping, latest substitution or relaxation of1024 records/256 tails/8MiB index. Preflight the actual prospective receipt/index serialization, including new metadata, before first effect and again at the guarded write. The source receipt continues to select its exact fields rather than spreading target data into unrelated families.

## 5. Exact external observation literals

These NEW C literals supply the Part A promise; they are not a recovered missing 3B text. They use the original accountKey and original externalPolicy from the independently qualified slot, actual selected providerId, and the existing canonicalManagementValue inside deriveSecretFingerprint.

For each closed purpose:

    deriveSecretFingerprint({
      domain:'agent-teams/opencode-external-observation/v1',
      accountDigest: originalAccountKey,
      providerId: actualSelectedProviderId,
      sourceKind: exactPurposeBelow,
      observationDigest: managementDigest(exactPrivateObservationBelow)
    }, originalAccount.externalPolicy).fingerprint

The private observation digest is never stored, returned, logged, used as a public companion or accepted from a caller. No operation ID, command ID, Ref/captureId, deadline, temp HOME or random native password enters this preimage. Actual original account tuple and provider remain required equality guards outside the slow output.

| Output | sourceKind | Exact private observation |
| --- | --- | --- |
| protectedSourceDigest | configuration-source | source exists: {kind:'captured-configuration',digest:actualCapturedSource.digest}; otherwise: {kind:'embedded-configuration',digest:managementDigest(actualEmbeddedProviderConfiguration ?? null)} |
| initialAccountDigest | initial-account | {binding:profile.accountBinding,providerId:profile.nativeOptions.providerId,home:profile.environment.HOME,data:profile.environment.XDG_DATA_HOME,key:actualCapturedKey?.digest ?? null,deferred:actualSelectedFile?.descriptor.digest ?? null} |
| readinessAccountDigest | readiness-account | {binding:profile.accountBinding,key:actualPreparedBFileProof?.scopeDigest ?? actualCapturedKey?.digest ?? null,configuredKey:typeof actualResolvedConfiguredKey === 'string' ? actualResolvedConfiguredKey : null} |
| nativeScopeDigest for a plain PRESENT key only | native-credential | {sourceKind:actualCapturedKey.sourceKind,present:true,digest:actualCapturedKey.digest} |

Undefined HOME/data retains canonical omission exactly; it is not replaced with an empty value. All absent/null cases follow the actual reader, not a catch fallback. An absent CapturedKey can still have a meaningful private digest and is not collapsed to null when the existing reader returned it. The native-credential branch, in contrast, requires present:true and never invents a native scope for absence.

The captured source digest above is the actual private source observation, not a caller's old configurationSource SHA wrapper. It commits the reader's current exact file/inline observation; current source checks still run before/after each await. The static reference witness in sections3–4 has a different purpose and domain.

The account producer remains composition/openCodeProbeAccount.ts; initial input capture remains composition/initialRuntimeModelAdmission.ts. Existing source/config/key objects are freshly captured for this action. OpenCodeV2CredentialScope retains its PRIVATE raw equality/CAS recipes for filesystem read/write/rollback. It exposes a closed private sourceKind observation for the actual CapturedKey, preserving the equal-auth shortcut's kind; this does not change A/B credential semantics.

### 5.1. B-selected-file and absence remain distinct

For a selected file, the existing B proof and its exact scope/encoded witness remain unchanged. A readiness account uses ONLY actual PreparedModelFileKey.proof.scopeDigest after full original released probe/context/witness/filesCurrent checks. It does not accept a string from metadata. Initial deferred file descriptor remains a descriptor, not a present-key/native proof. Existing checkpoint restore follows its actual B wrapper/readSession branch.

A continuation with absent credential carries the recovered private absent state; restored.credential must be absent. A plain present key carries the new protected native scope. A selected file carries its existing B original scope. Whole original source/account/provider/key-kind/presence/private digest and parent equality are compared by the fresh synchronous bind. No KDF occurs in inspect/take/consume/allocation/current callbacks.

### 5.2. Closed preparation and bind API

Keep recovered 3D's actual account API in openCodeProbeAccount.ts:

    prepareOpenCodeProbeAccountIdentity({
      originalIdentity: PreparedOpenCodeProfileSlot | PreparedOpenCodeRecipeMaterial,
      capturedInput: CapturedOpenCodeAccountInput,
      purpose:'initial'|'readiness'|'continuation',
      budget: PreparationBudget,
      preparedFileKey?: PreparedModelFileKey
    }): Promise<PreparedOpenCodeAccountIdentity | undefined>;

    bindPreparedOpenCodeAccountIdentity({
      prepared: PreparedOpenCodeAccountIdentity,
      originalIdentity: PreparedOpenCodeProfileSlot | PreparedOpenCodeRecipeMaterial,
      currentObservation: CapturedOpenCodeAccountInput,
      preparedFileKey?: PreparedModelFileKey
    }): BoundOpenCodeAccountIdentity;

CapturedOpenCodeAccountInput is private and issued only by the same module's actual source/config/key inspection, never a public structure of digests. Its temporary lifetime may hold the current reader objects; the returned nominal does not. The nominal stores only recovered 3D's immutable private equality facts, exact original relation/policy, purpose and applicable protected outputs. Bind receives freshly captured objects under THIS invocation's current owner/account-read guard and never resurrects old callbacks.

Required outputs: initial needs source+initial-account, readiness needs source+readiness-account and the applicable native state, continuation needs source+the actual absent/plain/B state. Preparing multiple outputs counts all distinct real jobs. Reuse is allowed only for the exact same qualified observation, original account/policy/provider and purpose inside the current owned action; it is not a cross-action cache or timing shortcut.

Preserve actual V1 bracket/policy/source checks and the bound environment resolver, selected native provider/model schema, B filesCurrent checks, original released receipt proof, native readSession before Connect and all original deadlines/cleanup. The 36df lifecycle classification cache remains private and always freshly enumerates/reads files; it cannot replace these original comparisons.

### 5.2a. Actual effective readiness configuration is a separate protected observation

The actual OpenCodeLocalModelReadiness.observeProvider callback receives a bounded complete native provider object, clones it as next, checks credential/source/policy facts and retains effectiveDigest=managementDigest(next) only for repeated-observation equality. That next may contain options.apiKey. Its finish currently persists a fast configurationDigest over source.digest, effectiveDigest and optional policyOrigin.digest. Protecting the initial source/account alone does not protect this separate actual effective observation.

For a C original, the exact additional output is the direct fingerprint of:

    deriveSecretFingerprint({
      domain:'agent-teams/opencode-external-observation/v1',
      accountDigest: originalAccountKey,
      providerId: actualSelectedProviderId,
      sourceKind:'configuration-effective',
      observationDigest:managementDigest({
        source: actualCapturedSource.digest,
        effective: actualObservedProviderOrNull,
        ...(actualCapturedPolicyOrigin
          ? {origin:actualCapturedPolicyOrigin.digest} : {})
      })
    }, originalAccount.externalPolicy).fingerprint

actualObservedProviderOrNull is the exact immutable complete next accepted by the existing observeProvider checks, or null only when that original run actually had no effective observation. It is not options alone, a caller-provided digest, current catalog output or a reconstructed provider. The optional origin property preserves actual absence; the entire private observation is inside this slow boundary. effectiveDigest and all raw source/policy observation digests remain private currentness inputs. C evidence.configurationDigest is this returned fingerprint DIRECTLY. The legacy evidence branch retains its exact previous formula. Evidence schemaVersion:1 alone cannot choose a branch; the independently verified actual probe original does.

This is a finite NEW asynchronous seam inside the existing OpenCodeLocalModelReadiness.run, not a KDF in observeProvider/readiness/current. ProviderModelProbePreparation supplies the already prepared C original and SAME admitted request budget through its existing private adapter ports. The callback remains synchronous and effect-free: capture/check the exact next, reject inconsistent repeated observations, return the existing applicability boolean. It never submits crypto or hands off raw key data.

Every C terminal run branch that could produce readiness evidence must await preparation of this exact effective observation before calling the final synchronous evidence constructor. The known-missing/unconfirmed branch uses its actual null/observed value, not a fake successful provider. For branches with ordinary work, keep the existing run, ordinary close, metadata/coordination and original close order; the final preparation occurs after the observations used by that branch have settled and before evidence becomes visible or the owner can persist it. It does not rerun the native provider or convert physical close into account/material authority.

The same finalization also obtains/binds the already specified readiness-account output from the ACTUAL source/configuredKey/key or accepted file proof used by this run. The native-produced accepted file proof here is the actual original ordinary adapter proof, with its existing selected-file match and filesCurrent guards. It is not fabricated as a released whole-probe PreparedModelFileKey: that latter capability is issued only later from the actual released complete receipt. The readiness-account private literal is the same section5 formula in both cases. Existing proof ordering and whole-probe release requirements remain independently enforced.

Before submission and after every await, recheck the actual full owned ModelProbeOwner entry/receipt, original profile/slot/derivation, actual source/policy/key/file observations, unchanged captured effective object, signal, original cutoff and the same pending/run object. No newly computed token is accepted after retirement or canonical original loss. NativeModelProbe.readiness stays synchronous and returns evidence only after this finalization succeeds; a missing token holds and does not fall back to the old fast formula. No crypto runs under an account-read authority lock: capture/recheck in the existing synchronous bracket, await outside it, then freshly re-enter the bracket.

The wrapper's existing running promise includes actual crypto settlement. Its close aborts the same run and retains that dependency until the actual callback settles; the outer original budget may return held/unclean first without releasing the callback's capacity or original custody. No detached raced-result finally removes the active/debt entry, no late callback publishes evidence, and no empty native-child set is treated as proof that preparation settled. The underlying shared helper keeps its actual one-active/eight-queued/8MiB accounting, including retired callbacks. No timeout is renewed or enlarged by this new finalization.

Implementation remains within OpenCodeLocalModelReadiness.ts, ProviderModelProbePreparation.ts and the already counted private identity/account preparation seams; no new owner, module, journal, RPC shape or public raw observation is introduced. A private run-local immutable observation value contains only the existing bounded next and original source/policy equality facts while preparation is active; it is cleared after settlement. The returned capability/evidence contains only the protected digest and the already specified original binding, not native configuration or callbacks.

Required controls use the real readiness wrapper and owner: different effective apiKey with the same captured source must change the protected configuration result; equal repeated next remains valid and a changed second next refuses; source/policy/key/file or original-row drift during the final KDF yields no evidence/receipt publication; cancellation after ordinary close but before crypto settlement retains held cleanup/capacity and has zero second native run; known-missing null and ordinary-unconfirmed branches stay truthful. A legacy original retains its byte-exact formula. Record this extra actual job in selected-request timings and test cutoff exhaustion; no cost is declared free because native work already finished.

### 5.3. C initial-profile input is an explicit v2 branch

The actual initialRuntimeModelAdmission profileDigest currently hashes raw member/template/management profiles. It is not protected merely because its containing capture is later hashed. The C initial-input branch must not create that new raw oracle.

Keep initialRuntimeModelAdmissionSchema's complete legacy version1 branch and exact legacy comparison algorithms. Add a strict C version2 branch with these exact fields:

    {
      schemaVersion:2,
      captureDigest:Hex64,
      ownerDigest:Hex64,
      principalId:ExistingInitialId,
      teamDigest:Hex64,
      teamBindingDigest:Hex64,
      profileDigest:Hex64,
      identityCapture:{version:1,captureId:Hex32},
      action:ExistingInitialAction,
      targets:[{
        memberId:ExistingInitialId,
        binding:ExistingInitialRuntimeBinding,
        profileIdentity:{version:1,captureId:Hex32,slotKey:Hex64},
        recipeDigest:Hex64,
        sourceDigest:Hex64,
        accountDigest:Hex64,
        source:ExistingInitialNativeBootstrapOrProbeSelector
      }]
    }

ExistingInitialId, action, binding, source/probe selector, nonempty/unique target count1..256, target.memberId/binding/team/action relation and physical256KiB validator stay exactly the actual initialRuntimeModelAdmission.ts definitions. No arbitrary record or widened string is substituted. Every C target captureId equals identityCapture.captureId and the containing profile's strict profileIdentityCapture tag. Its slotKey equals the actual runtime-member locator in that provisional frame. This inline field is deliberately NOT SlotMarker or TargetIdentity: it has no Ref and no runnable authority.

The v2 captureDigest is managementDigest({domain:'agent-teams/opencode-initial-admission/v2',body:theExactOtherRequiredFields}). Its ownerDigest remains managementDigest(profile.owner), because this actual Host owner is the closed structural owner tuple, not a Main descriptor owner's profile.env. teamDigest remains the exact original public Team definition digest; teamBindingDigest keeps its existing explicit backendId/teamId/teamName constructor. The full original Team/grant/action comparison is still required.

C profileDigest is:

    managementDigest({
      domain:'agent-teams/opencode-initial-profile/v2',
      owner:profile.owner,
      principalId:profile.principalId,
      team:actualCapturedTeam,
      members:actualSelectedTeamMembers.map(closedOriginalProjection),
      providerTemplates:actualProviderTemplatesOrNull,
      management:actualManagementRowsOrNull
    })

Here every OpenCode element in ALL THREE arrays is explicitly replaced with its original qualified closed runtime/management role; non-OpenCode elements use the exact legacy values. Preserve original array order and undefined/null presence semantics. The implementation constructor must perform those projections, not hash the names shown above. It excludes initialModelAdmissions and all generated profile/config/admission labels as the role contract requires. Actual non-OpenCode private hash families are unchanged and are not claimed C-protected.

Each C target recipeDigest uses the actual selected member's qualified runtime-role recipe digest. Its sourceDigest and accountDigest are the exact initial outputs in section5. No digest is derived from unissued structural wire metadata. The private inline frame may compute them before a Ref exists, then write the final physical profile including these values. During that phase it holds only an internal provisional projected-role/account value: it is NOT PreparedOpenCodeProfileSlot, PreparedOpenCodeRecipeMaterial, a SlotMarker or any publicly/native-usable nominal. No handoff, adapter allocation or callable private identity-reader result is issued from that provisional value. Only the later actual whole-profile/artifact/Head settlement and original readback issue the corresponding runtime nominals. Preparing current input does not rewrite an adopted private profile on disk.

Actual current production-reference search found NO product call of captureInitialRuntimeModelAdmission outside its definition; the callers are the bounded Host tests/native fixtures named in the final manifest. Therefore do not invent a product profile writer. Add a C-only provisional preparation path to this existing module/foundation API; legacy synchronous writer stays exact. Tests must exercise the real provisional path and real finalized input.

An adopted input that already contains a genuine v1 initial admission remains an explicitly legacy original record. Its exact existing private original comparisons still run, including its copied legacy digest. It is not relabeled v2 or compared as if a legacy hex were a new C token. If a fresh native action uses a separately C-qualified slot, the handoff must independently validate that SAME old admission/source/account observation and then prepare/bind the C slot/account capability from that exact observation before claim. It may not use legacy initial metadata to skip C material verification or create a newly persisted legacy raw digest. A changed/missing old original holds; no regeneration or current-source repair. This is an explicit retained-original compatibility join requiring positive/negative tests, not blanket acceptance of missing C fields in a new v2 admission.

## 6. Goal and entry integration corrections

The B2 ADDENDUM-r2 pure-install rule is mandatory: createMemberEntry/projectMemberEntry currently mutate selected.delivery/launchPolicy, and installRuntimeCaptureEntries writes the registry during mapping. Build isolated candidate definitions/entries first, validate the complete batch and originals, then synchronously install into the SAME captured entries/registry/owner. No mutation of the retained team's actual definition occurs while a later candidate can still refuse. Zero-qualified-entry metadata construction uses the actual original definition/team, never entries[0].

Add the direct Goal producer composition/createNativeGoalConnection.ts to the edited manifest. Its propose branch currently calls captureGoalCompletionEvidence with entries:()=>options.entries.values(). Replace that evidence input with the separately typed original metadata/evidence view from the SAME RuntimeTeamCaptures/retained launch storage. Keep the initiating native entry qualified and its captureWorkSync/captureGoal/lead/source/currentness guards unchanged. Do not broaden native helper DO authority.

The five Goal helpers keep their distinct views: positive ready/resume/intake requires actual qualified providers; original terminal evidence and negative workspace inventory include all relevant actual cold originals. Neither metadata inputPolicy nor an unqualified PI grants Goal availability/workspace/native dispatch. No cast to MemberEntry, duplicate owner, hidden cache or current-profile adoption is permitted.

## 7. Finite tests and remaining freeze gates

Required real-boundary tests, not copied guards:

1. Public package import cannot create any nominal from Ref/SlotMarker/parsed DTO plus a callback; each real per-kind owner reader can identify its own original and refuses foreign/missing/replaced/unissued/orphan parents. Same semantic values cannot transfer a nominal to another full original.
2. Changed configuration reference with unchanged M produces/validates the derived reference witness; copying the slot witness refuses. Unchanged reference, true absence, changed M only and simultaneous changes remain distinct. Actual applyOpenCodeRuntimeSource path is covered.
3. Every strict new codec rejects unknown/partial/mixed variants. C publication revision is independent of exposing raw reference bytes while its verified witness still binds them; changing raw reference with unchanged header is metadata-only and refuses fresh native/publication effects.
4. Source raw/private publication, command/index equality, exact tail CAS and sticky original loss remain enforced around all new awaits. The actual fresh receipt/index preflight uses the amended bytes.
5. Each external literal gets an exact source-derived vector through the real account producer; mutate provider/account/source/key kind/presence/configured key/B proof one at a time. Absence and selected-file do not acquire a fake plain scope. Legacy/A/B vectors remain exact.
6. Cold metadata read does zero artifact/slot/external KDF and zero native allocation; selected preparation does its counted actual work under the original budget; lost/cancelled callbacks retain capacity until settlement.
7. Goal native propose sees required terminal cold evidence while no unqualified member can satisfy positive readiness/intake/workspace authority.
8. Real valid maximum fixtures pass their actual schemas before byte measurement. Measure complete raw profile/artifact/preparing Head/capture/MCP/source receipt/index/Main intent, not invalid giant objects. Timing measures actual distinct Main/Host preparation jobs and cancellation before any duration is frozen.

Still required before publication: the exact B3B OAuth/renderer contract, complete per-path edit/read/new/test manifest with final size constraints, independent R2/R3 over these amendments, and normal plan publication before implementation. No current source/runtime PASS is inferred.


---

## Embedded component 9: Main original-first OAuth and visible completion B3B

Source checkpoint: FOUNDATION-PART-B3B-OAUTH-r4.md. SHA256 e69c6b021f2f8089f30b7965efbb68b1bdfda958a2183a673621634946e3c32e.

# Family C foundation — Part B3B: original OAuth replay and truthful frontend completion — new draft r4

## 1. Status and exact new decision

This is a NEW design amendment. It supersedes Part B1 section4's claim that unchanged eager preparation could also give C completed replay zero fresh work. Actual source disproves that claim at TWO callsites. No implementation, test, compiler, formatter, runtime or timing result is claimed.

The source boundary is the actual CapturedProviderOAuth/CapturedRuntimeProviderManagementClient/Main composition and renderer consumers read from the restored repository. Root conditionally accepted an additive completion result and the explicit first-call metadata step, pending these literals and independent R2. Frontend supplied concrete source findings on onboarding, operation lifetime, directory refresh and source-size factoring; those are included, not treated as runtime evidence.

Existing V1/Claude DIRECT connect/connectPrepared APIs, fingerprints, browser ownership and relative eager-prepare/read/error order remain their actual legacy branch. A NEW private captured-context entry handles metadata classification and original-first discovery for ALL captured contexts. Its legacy adapter path now deliberately reads the actual immutable intent before invoking fresh preparation, in addition to the new metadata await. Root accepted this explicit ordering change after the reverse saved-V2/current-legacy case was proved. Do not claim the new adapter preserves eager prepare-before-read; do not change the direct legacy APIs, invent a synchronous resolver, add a peek/second read, or refuse all first calls.

## 2. Actual source problem and convergence

CapturedRuntimeProviderManagementClient.connectProvider currently passes an async callback to oauth.connectPrepared that immediately awaits capture(captured), then catalog(original,providerId). CapturedProviderOAuth.enter invokes that callback synchronously after active.set and before its queued original-read microtask. admit awaits both original and preparation before deciding replay.

There is a SECOND catalog call after connectPrepared returns: the caller computes connection(selected(await catalog(target,providerId),providerId)). Skipping only the first callback still performs fresh native/catalog work on completed replay.

Neither the immutable13-field V2 intent nor the completed Host OAuth snapshot proves current connection state, model counts, current auth methods, configuration ownership or readiness. Do not fabricate a RuntimeProviderConnectionDto from that record. Returning an error or empty provider would also be wrong: current renderer maps absence to a failed connection/unchanged credential and may invite a repeated Start.

The solution is a strict connect-only completed-original branch, with its own renderer outcome and an explicit Refresh. It does not change getProvider, connectWithApiKey or forgetCredential response semantics.

## 3. Actual shell issuer and metadata-only classification

### 3.1. Closed captured request context

Add a private captured-context dependency to CapturedRuntimeProviderManagementClient through the actual new Main createDesktopProviderManagementPort composition. Its source inputs come from src/main/ipc/agentBackend.ts:getDesktopProviderManagementPort:

- the actual captured active object, not a later value of active;
- original.captureSelection() called synchronously, its contextId and currentness;
- the actual original feature and immutable descriptor selection/pin captured by its constructor;
- the copied input projectPath/runtime/provider/auth selector/fields and actual request scope;
- the original admitted monotonic cutoff, cancellation token and disposal guard.

The NEW OpenCode CONNECT request-scope issuer is the already counted registerRuntimeProviderManagementIpc handler. Actual main/index.ts already supplies captureDesktopStatusRequest when the Desktop backend is selected. That callback captures the actual active object, captureSelection and captureSender(event), requires selected/current matching context, and returns their original live guard without material or async work. Existing authScope currently issues only for Claude; narrowly allow OpenCode for the CONNECT handler only, using the SAME supplied captureSender before any await and refusing null/noncurrent. All other handlers retain their current scope behavior, and the genuine noncaptured legacy route with no supplied captureSender remains unchanged. The captured C adapter requires that actual scope and combines it with its own captured feature/context; no renderer, default-true callback or later current context can replace it. Main/index.ts and captureDesktopStatusRequest are read-only issuer evidence, not new edit paths.

No renderer supplies a family, Ref, TI, owner, profile path or policy. The factory captures these facts before its first await. Calling this capture is not native/material qualification and does not call captureProviderManagement/captureCurrentManagementTarget.

The exact NEW private API shape is:

    captureOAuthRequestContext({
      projectPath:string|null,
      runtimeId:'opencode',
      assertCallerCurrent():void
    }): CapturedOAuthRequestContext;

    classifyOAuthRequestContext({
      captured:CapturedOAuthRequestContext,
      admission:CapturedOAuthPendingAdmission
    }): Promise<
      | {kind:'legacy'; context:CapturedLegacyOAuthRequestContext}
      | {kind:'c'; context:CapturedCProfileOAuthRequestContext}
    >;

All types are private runtime-branded. CapturedOAuthPendingAdmission is issued by the SAME actual CapturedProviderOAuth active entry before any await; it binds its exact operation/request/context token/cutoff. It limits the action, not the authority of a profile. No public function accepts a claimed source family.

Classification may await DesktopBackendFeature.initialize and the existing bounded physical profile/descriptor reads. Actual load registers the captured owner/client, handles and default owner but does not call router.startOwner. Its independently authorized metadata writes keep their existing truth; do not call this global zero-write initialization.

After initialization, select the exact management row from the captured descriptor/context/path, join the same actual owner/client and original identity bootstrap observation, and identify its actual legacy/C branch. Do not call sources.current, refreshCapturedRuntimeConfiguration, captureCurrentManagementTarget, current catalog/account preparation, profile admission or Host native startup here. A changed, sealed, cancelled or disposed captured request cannot adopt the now-current descriptor/context.

The same private context exposes these operations, not an arbitrary resolver callback:

    prepareFresh(admission): Promise<CapturedProviderManagement>;
    restoreOriginal(tuple:SavedCOriginalTuple, admission): Promise<CapturedProviderManagement>;

prepareFresh uses the actual captured management row and the existing fresh source/preparation path after original absence. The actual captured feature exposes restoreOriginal for a strictly decoded saved C tuple even when its CURRENT classification is legacy; restoration must prove the saved full route/TI and original caller context through B1/B2 or refuse. It never synthesizes a C tuple from the legacy current row or searches for the latest source. A genuine legacy original retains its own legacy capture/restore algorithms. These functions belong to the captured Main feature; callers cannot construct them from a DTO.

The counted existing API join is DesktopBackendFeature -> DesktopBackendManagementTargets -> CapturedProviderManagement, wired by the new Main factory and actual agentBackend.ts shell entry. Move that shell's provider-management factory body into the already-counted new composition helper where useful; do not grow the792-line shell past800 or create another generic shell owner.

### 3.2. One existing pending owner, exact early capture and read settlement

Add a private connectCapturedOriginal(input, capturedContext) entry to CapturedProviderOAuth. It returns the SAME pending result promise for an exact duplicate. It does not wrap the result in an async public method. The actual active Map remains the only operation owner; use a discriminated pending value, not a second active map, queue, cache or subscriber list.

Capture/deep-copy the public input/fields and original context before yielding. Install the exact pending entry first. Duplicate identity compares the captured input plus original actual feature/descriptor/context selection using the private existing canonical equality; it is not an outward raw-secret fingerprint. A changed context/input conflicts without replacing or retiring the first entry. A duplicate cannot start another metadata identification, KDF, catalog or native request.

The pending value retains original discovery, classification/preparation settlement, token/cutoff, cancellation, candidate/create/start facts and existing cleanup state. After successful metadata classification, start and await the ONE actual immutable-intent read BEFORE any fresh callback for BOTH current-family classifications. Cancellation during classification may initiate that same one original-only read for cleanup; later work joins it and does not read a second time to choose a friendlier family. No header peek or synthetic absence is added. Ordinary required whole-original equality rereads after later effects/awaits remain guards, not a second admission lookup or permission to prepare current material.

Do not leave a deferred original-read promise unresolved when classification throws or cancellation wins. Settle/reject it from its actual read/failure, observe all underlying callbacks, and keep the same token until actual classification/preparation work settles. A public raced timeout is not settlement. Finally may remove only its own active entry; it cannot clear a successor.

Legacy connect and connectPrepared called DIRECTLY retain their current exact synchronous callback capture after active.set and their existing original-read microtask/early-error observation. The NEW adapter's legacy branch uses the same original codec, fingerprint, completion and cleanup algorithms AFTER its actual original read; it does not recursively call public enter or create another owner. An actual read/decode/refusal error now wins before any legacy fresh callback on this new entry. If classification fails before the read starts, its actual failure settles the deferred branch without fresh work; if cancellation already started that read, observe its real settlement as well. Do not fabricate a successful absence, mask a read error with a later preparation error, or leave an unobserved promise.

### 3.3. Actual original selects the family; fresh work requires strict absence

After captured metadata classification, the SAME actual saved row determines the decoder and permissible original path:

1. A saved V2 original, including under a currently legacy-classified descriptor, is strictly decoded as C. Use the actual saved full tuple/TI and exact original restoration/currentness guards. If the captured request cannot address that original, return conflict with zero fresh capture/catalog/preparation. Do not reinterpret it as V1 or treat it as absent.
2. A saved V1 original under a genuinely compatible legacy captured context keeps its exact legacy recipe/read/control behavior. The new adapter's read-before-callback order is explicit; its later legacy preparation/replay semantics stay their original algorithm.
3. A saved V1 original under a C captured context remains the already accepted explicit conflict. Preserve its separately addressable original legacy read/cancel; do not manufacture missing TI, migrate it, invoke current C preparation or repeat Start.
4. Unknown/partial/mixed saved versions or a failed actual read refuse before fresh work. Missing fields are not authority to choose legacy.
5. ONLY strict actual absence permits prepareFresh under the captured current classification. For C, keep existing fresh capture/catalog/auth-option validation and exact methodIndex/nullish authOptionId, then the V2 header/fingerprint, immutable create/readback/start/browser ordering. For genuine legacy absence, preserve its old preparation/intent recipe within the NEW documented adapter order.
6. After each later await, recheck the same pending/context/cutoff and exact original absence or own immutable intent as appropriate. A foreign create winner is an original conflict/replay of its actual saved tuple only; it cannot authorize a second current capture. Uncertain create does not permit replacement.
7. Successful own NEW completion returns the distinct internal fresh-completed result, which may use its existing post-operation current catalog under fresh authority. A completed SAVED C original uses section4 and bypasses BOTH catalog sites.

The metadata classifier does not decide a saved original's family. Record removal/current profile changes do not erase an immutable operation. Duplicate and cancellation join the same admission/read/token; they do not select another original or retry a failed read.

## 4. Exact original completion proof and internal result

The strict V2 intent/header and exact slow preimage remain PartB1 unchanged:

- eleven original header fields: schemaVersion2, runtimeId opencode, operationId, targetId, profileId, configRevision, providerId, methodIndex, authOptionId, displayName and full profileIdentity TI;
- fingerprintKdf and fingerprint are the remaining two fields;
- code-unit-sorted submitted fields, saved original label and complete original tuple;
-16KiB physical create/read bound and whole original readback.

A completed replay may run the EXISTING saved-descriptor intent fingerprint verification against the caller's supplied fields. Count that actual KDF. The zero-fresh-work claim means zero current target/source resolution, zero artifact/slot/account/launcher preparation for metadata read, zero catalog, zero native Start/Connect and zero browser opening. It does NOT call one intent-verification KDF zero work.

Restoration compares the full saved route/TI to the actual original Host target. Read oauth.read from that exact original, validate every current snapshot/header selection join, and require its actual phase completed. Reread the whole intent before and after the Host await; repeat same pending/context/disposition checks. A held/failed/cancelled/missing/foreign original is not a completed result. A completed source row or source-map membership is not an OAuth completion certificate.

Use a private discriminated internal result:

    type CapturedOAuthConnectResult =
      | {kind:'unsupported'}
      | {kind:'fresh-completed'; target:CapturedProviderManagement}
      | {kind:'completed-original'; completion:ConfirmedOriginalOAuthCompletion};

ConfirmedOriginalOAuthCompletion has a runtime-private brand. Its issuer is only the actual successful saved-original verification path above. It is not created by parsing a public result, by a phase string alone or by the saved Main header without Host readback.

CapturedRuntimeProviderManagementClient switches on this result BEFORE its second catalog call. completed-original is mapped directly to the exact public branch below; fresh-completed retains existing post-operation catalog mapping; unsupported retains its ordinary refusal. No implicit Refresh is inserted into the completed-original branch.

Cold submitCode/cancel retain original-only saved tuple/TI restoration and actual Host outcome/cleanup. They do not verify an unavailable secret-field map by hashing empty fields, do not use current catalog, and do not invent completion/cancel ACK. Existing completing/cancel/native presentation behavior and actual completion-wins credential preservation remain. Main cancellation before create does not delete a different original or release an unsettled successor.

## 5. Exact additive connect-only public DTO

Declare this in EXISTING contracts/api.ts beside the connect API; contracts/types.ts is795LF and must not grow by adding an exception or compressed definitions. Its current public barrel already type-exports api.ts. Existing ProviderResponse stays unchanged.

    type RuntimeProviderOriginalOAuthCompletionDto = {
      kind:'completed-original';
      operationId:string;
      providerId:string;
      methodIndex:number;
      authOptionId:string;
    };

    type RuntimeProviderManagementConnectResponse =
      | (RuntimeProviderManagementProviderResponse & {completion?:never})
      | {
          schemaVersion:1;
          runtimeId:'opencode';
          completion:RuntimeProviderOriginalOAuthCompletionDto;
          provider?:never;
          error?:never;
        };

The completion object is strict: exactly its five keys. The enclosing completed branch has exactly schemaVersion/runtimeId/completion; no provider/error even as undefined own properties. Preserve operationId's actual syntax/bound, the V2 header provider/auth-option string bound, safe methodIndex0..10000, exact spelling and nonempty/NUL-free constraints. The original tuple's TI/profile/target fields and all secret metadata remain private.

This is a TYPE ADDITION to connectProvider only. connectWithApiKey, forgetCredential and other ProviderResponse methods remain unchanged. Existing legacy replies remain valid unchanged. Old consumers must be updated at the actual connect forwarding/reader sites listed below; do not rely on optional provider silently ignoring the new branch.

### 5.1. Crossing validation and exact submitted input

The actual Main producer builds the completed object explicitly from the confirmed private original. The renderer's pure existing runtimeProviderConnectionUi helper parses a COMPLETION-DISCRIMINATED branch. Presence of completion triggers strict validation; malformed/mixed/unknown values cannot fall through to ordinary provider success. The legacy response path remains its existing behavior.

Compare against the single actual submitted ConnectInput captured BEFORE await:

- runtimeId equals opencode;
- method equals oauth;
- completion.operationId equals submitted.oauthOperationId;
- providerId equals submitted.providerId exactly;
- methodIndex equals submitted.authMethodIndex exactly;
- authOptionId equals submitted.authOptionId ?? ('oauth:' + submitted.authMethodIndex).

No trim/lowercase/current-form reconstruction is permitted. Actual runtimeProviderConnectInput calls buildSetupAuthSelector, which preserves option.id/methodIndex. Main's exact nullish normalization is the only fallback. A changed option or current display label cannot retarget an in-flight response.

A malformed/conflicting completion is an invalid response, not a completed success or a connected provider. The UI must not clear an unrelated form or emit successful connection telemetry for it. Current-source tests must validate the actual parser/caller, not merely cast a DTO.

### 5.2. Actual transport/facade forwarding

Update connect-only annotations in these EXISTING paths:

- contracts/api.ts;
- core/application/runtimeProviderManagementUseCases.ts;
- preload/createRuntimeProviderManagementBridge.ts;
- main/adapters/input/registerRuntimeProviderManagementIpc.ts;
- main/composition/createRuntimeProviderManagementFeature.ts.

The base port derives its return type from RuntimeProviderManagementApi, so it needs no new semantic wrapper. AgentTeamsRuntimeProviderManagementCliClient may keep its narrower legacy ProviderResponse return; it does not produce C completion. The actual withCapturedClaudeAuthentication.connectProvider(input, scope) currently drops scope in its non-Claude forwarding call. Change that EXACT branch to original.connectProvider(input, scope), carrying the SAME incoming scope without reconstruction. Count main/adapters/output/withCapturedClaudeAuthentication.ts as an edited existing path. All Claude-side preparation, error, browser and original-control behavior stays unchanged. A C captured context cannot replace the missing caller fence with a fresh default scope.

withProviderSetupDiagnostics already returns the SAME response immediately when there is no error. Preserve that behavior for completion so it does not call readStatus or add diagnostics. The additive branch is not a failure. Any required type-only forwarding is included in the final manifest, not hidden behind an any cast.

## 6. Management hook: completed receipt versus current provider state

### 6.1. Existing owner and exact state

The SAME useRuntimeProviderManagement hook owns one optional UI-only state:

    completedConnection: {
      completion:RuntimeProviderOriginalOAuthCompletionDto;
      needsRefresh:boolean;
    } | null

It is a UI receipt marker, not connection/auth/readiness authority, a credential cache or a new persistent owner. It does not contain fields, secrets, TI, private paths or model evidence.

Add hook outcome status completed-needs-refresh with verifiedModelId:null. On the validated current completed branch, set the exact marker with needsRefresh:true; clear the completed OAuth form/secret inputs using the same existing local form-reset behavior; display:

    The original sign-in completed. Refresh provider settings to check the current connection and models.

Do not replace provider rows, mark connected, set a verified model, call onProviderChanged, refreshSharedDirectory, refreshRuntimeProviderConnection, view/directory/catalog, openModelPicker, Start or model verification automatically. Do not record failure telemetry or the existing connected-model success event. The original operation really completed, while current provider/model facts remain unobserved.

### 6.2. Exact currentness and finally ownership

The existing project-context guard alone is insufficient. It changes for project/runtime/unmount, not every disabled/new form/provider route/runtime revision.

Before awaiting connect, capture the actual submitted input, OAuth operation ID, setupFormRequestSeq epoch, selected runtime revision and original project context. Accept completion into UI only if all still match and activeOAuthOperationRef still owns that operation. A disabled, superseded or changed scope returns without updating forms, marker, provider data or telemetry.

Busy cleanup is a separate narrower ownership question. Capture SAME-operation ownership before clearing refs. Finally may release only that original busy owner in the still-current project, with no successor active operation. It must not require the old form epoch just to release an operation whose completing-cancel legitimately changed that epoch; otherwise saving can remain stuck. Conversely a new operation ID or a succeeding non-OAuth/API attempt prevents the old finally from clearing successor saving/form/marker state. Do not broaden this into an unrelated legacy concurrency rewrite.

Reset the UI marker on original scope/disable/new explicit Connect/provider selection/cancel as appropriate to the existing action. maskRuntimeProviderStateForScope must mask it along with the rest of stale state. A context reset must not leave a completed marker visible in another project or provider.

### 6.3. Explicit Refresh and no false refresh success

An explicit user Refresh captures the SAME completion marker and current scope/epoch. Only a current actual successful directory replacement containing the exact selected provider may set needsRefresh:false. Current loadDirectoryPage's true return is NOT sufficient: it can mean disabled/unsupported no-op or commit.action retain with an empty response and old rows.

Use the existing actual directory commit branch to establish this outcome, preserving its request sequence/runtime/context checks. Error, empty-retain, unsupported/disabled, missing selected provider or superseded reply preserves needsRefresh:true and displays its actual refresh failure without fabricating fresh data. No new directory cache/owner is introduced.

After real Refresh, retain the completion marker with needsRefresh:false until explicit Connect/Verify or scope change. Removing it immediately can either leave an empty-form spinner or cause an automatic setup retry. The marker only suppresses automatic follow-up; current actual provider rows control the displayed availability. User Refresh is an independently authorized fresh read and may perform its existing native/catalog work under C preparation.

## 7. Onboarding and panel behavior

Actual current onboarding counts any non-connected/non-cancelled result as a failure, then can automatically route to setup/model verification. Its View does not currently render management.warningMessage. Clearing the form can satisfy preparingProviderSetup indefinitely. All are counted consumers of the new branch.

In useRuntimeProviderOnboarding.submitConnect capture its actual UI frame BEFORE await: enabled/session mode+providerId, project, actual active plan/provider/route and OpenCode generation. activePlanRef's plan.id alone is insufficient because a route change may preserve the ID. Use a small same-hook render-lifetime ref/key, not a new authority/cache. Before clearing pending state, applying a C outcome or recording telemetry require that same frame; a stale C response returns false without updating the successor. Keep existing dialog-close -> cancelConnect ordering.

For the current frame handle completed-needs-refresh BEFORE connection_submit failure telemetry and BEFORE setting verificationRequestedPlanId. Clear only the current original pending/accepted verification proof/reconnect/verification/recommended/verified state, stay at stage connect and return false through the existing boolean adapter. No automatic verification or new Start is implied by that false result. The warning/marker in management state supplies the truthful outcome.

The automatic onboarding effect must return before routability/startConnect/openModelPicker/verifyModelCandidates when the matching completion marker exists and either needsRefresh is true or there is no explicit verificationRequestedPlanId for that active plan. Transient setup retry also excludes that marker. A marker for another provider does not grant any authority.

View behavior:

- While needsRefresh: show the completion notice, the EXISTING explicit Refresh action and actual refresh error; suppress preparing spinner/setup form/automatic progression.
- After a genuinely successful Refresh: if actual current selected directory data is routable, show the existing connected card and explicit Verify/Reconnect controls. Otherwise show an explicit Connect action. Do not display a spinner merely because the form was cleared.
- Explicit beginConnect clears the marker through the existing startConnection path. Explicit beginVerification is permitted only after needsRefresh is false and current selected catalog facts are routable; its existing verificationRequestedPlanId authorizes the normal next step.
- No marker or completed OAuth result itself supplies model readiness, accepted connection proof, new native authorization or changed group/action semantics.

RuntimeProviderManagementPanel already has warning and explicit Refresh presentation. Preserve that route and exact OpenCode compatibility gates. RuntimeProviderOnboardingView's boolean wrapper remains compatible: completed returns false, connected alone returns its connected outcome; the visible marker prevents false error/spinner interpretation.

## 8. Meaningful size factoring; no cap increase

All final production counts are normal formatted physical-line gates. No exception changes or formatting compression.

- useRuntimeProviderManagement.ts is frozen at2010. Consolidate its actual repeated setter-only form reset into one local callback, leaving sequence/cancel/op-ref/telemetry ordering at the real callsites. If necessary move its actual exported State/Actions/Outcome type declarations into EXISTING runtimeProviderManagementTypes.ts, retaining original-path type reexports. This is type ownership factoring, not a runtime wrapper or new file.
- useRuntimeProviderOnboarding.ts is796. Move its actual State/Actions/Options/Mode/PlanStatus types to EXISTING runtimeProviderOnboardingInternals.ts and preserve type reexports; remove the old reverse type import rather than creating a runtime cycle. This creates real space for the new guards.
- RuntimeProviderOnboardingView.tsx is785. Move its actual credentialPageHost/CredentialPageButtons component to EXISTING RuntimeProviderSupplementalStatus.tsx, and place the shared completed notice there. Import both normally. Preserve all existing credential URLs/actions and Radix/Button behavior.
- contracts/types.ts is795. Declare the new connect-only type in existing api.ts; do not expand types.ts or its cap.
- CapturedProviderOAuth remains below800 by PartB1's exact PURE helper movement into FileProviderOAuthIntentStore. Active lifecycle, result promises, native/browser/cleanup stay in the original owner.
- agentBackend.ts shell is792. The already-counted new Main composition owns provider-management wiring; preserve existing shell/public exports and current owner/context capture. Do not add a sixth factory module.

The final manifest must explicitly include each existing helper/type/mask/view changed by this factoring. The old 121 count is not recovered or reused.

## 9. Finite real-boundary verification

1. Legacy DIRECT APIs: immediate callback capture before original read, exact joined promise, synchronous throw/asynchronous reject precedence, cancellation/duplicate behavior and V1/Claude vectors unchanged. NEW adapter legacy cases explicitly cover metadata plus actual-read-before-callback, read/decode failure precedence, valid first-call absence/replay and no wrong-context adoption. A saved V2/current-legacy case restores only its exact original or conflicts with zero fresh callback/catalog; saved V1/current-C conflicts without migration.
2. C completed replay: actual saved V2 intent/Host completed snapshot; exact old tuple/TI, saved label and fields verification; zero fresh capture/source refresh/account preparation/catalog/browser/Start at BOTH callsites. One counted original intent KDF is not reported as zero KDF.
3. Original read pending, metadata identification pending and KDF pending: cancellation/timeout/disposal retires same token, no fresh effects, no unresolved deferred read, duplicate zero second job, successor immune to late finally. Include concrete deferred barriers where classification rejects before the ordinary read starts, cancellation starts the single original read while classification remains pending, and the read later resolves or rejects after the public result settled. Every created promise is observed/settled, duplicate read count remains one, no stale finally removes a successor, and no fresh catalog/start occurs. The exact wrapper-to-client control proves the original incoming scope is still enforced after its await.
4. Fresh C absence: exact captured sender/context and metadata classification then actual original absence then fresh catalog/option validation then fingerprint/create/readback/start. Mutation at each await and uncertain create refuses without replacing receipts or repeating once-only effects.
5. DTO: exact old reply accepted; exact completion accepted only for the submitted operation/provider/auth selector. Unknown/mixed/partial keys, wrong runtime/operation/provider/index/id, and absent own field distinctions refuse. No sensitive TI or model facts leak.
6. Real management hook: completed warning visible, secrets/form cleared, provider/models unchanged, no telemetry failure/connected success, no refresh or callback effects. Stale project/disabled/runtime revision/new form/provider/new operation/API successor cannot update or clear newer state.
7. Actual onboarding effect/view: no auto setup/verification/probe, no stuck spinner; explicit current Refresh updates only from actual successful replacement; empty-retain/no-op/error/missing provider does not. Both connected and disconnected refreshed data lead to explicit valid next actions.
8. Existing completing-cancel and original progress behavior preserved; no fake cleanup ACK or repeated native call. Use deferred real port/mock boundaries, not a global rejection suppressor or timeout increase.
9. Exact existing frontend suites are test/renderer/features/runtime-provider-management/useRuntimeProviderManagement.test.ts, useRuntimeProviderOnboarding.test.ts and RuntimeProviderOnboardingView.test.ts; keep the actual selector controls in src/features/runtime-provider-management/renderer/hooks/runtimeProviderManagementInternals.test.ts. Exercise the strict completion parser through the real management hook, without inventing an existing completion-codec test or a new test module.
10. Canonical frontend typing, existing hooks/onboarding/OAuth suites, strict Main intent codec tests, source-size ratchet and normal formatter/lint remain required. Add meaningful behavior cases only; no formatting tests or native rerun is implied.

## 10. Review and publication boundary

This completes the proposed OAuth branch with the latest frontend source findings, but it is not approval of an implementation. The exact final edit/read/new/test manifest, private issuer codec details and actual valid-max/timing gates remain attached to the full C foundation review. Publish the reviewed plan through the normal docs-only workflow before applying associated implementation. No direct Stage1/Goal merge, workflow control, settings change or external publication is authorized by this document itself.


---

## Embedded component 10: Exact probe/skills codec and actual issuer split

Source checkpoint: FOUNDATION-CODEC-AND-ROUTE-ADDENDUM-r1.md. SHA256 84c695aed01c2d58603cc82f828316b1f362a6892902d147ce18f2a8a49bfe00.

# Family C foundation — probe and management codec closure, new addendum r1

## Status and supersession

This is a NEW exact codec/issuer proposal, not a recovered historical literal. It supplements Part A's complete strict Ref/SlotMarker/TI/Body/Pending/Head/Artifact algebra, B3A-r3 and B3B-r4. It explicitly supersedes B2 sections11.2–11.3 wherever those paragraphs implied that every native/private probe could supply a full Main TargetIdentity or keep its stored envelope at version1. No implementation or schema/runtime result is claimed.

Actual source distinguishes public management.probe.start -> ModelProbeOwner.start from the private startNativeCoordination/startNativeReadiness/startPrepared callers. prepareTeamModelReadiness constructs a team-derived management profile and readiness scope without a Desktop descriptor or full Main authority A. Private startPrepared may have purpose undefined. Therefore purpose, nativeGeneration, an optional field's absence or a caller's claimed route cannot choose the identity family.

The exact Ref is217 canonical JSON ASCII bytes for Part A's four named fields;214 from the recovered bridge does not apply. SlotMarker and TI keep Part A's exact separate roles. Unpublished provisional initial values from B3A5.3 are not either kind of issued nominal.

## 1. Existing wire fields and strict aliases

All existing ID/model/limits/effort/context/expiry/phase validators and cross-field refinements remain the actual definitions in management/commandRecords.ts, management/ModelProbeOwner.ts and management/contracts.ts. The notation ExistingProbeFields below means these EXPLICIT named fields, not an arbitrary spread of decoded unknown data:

- commandId, profileId, configRevision, providerId, fingerprint, selectionDigest, resourceId, resourceHeld;
- kind:'model.probe';
- optional purpose, readiness, localModelReadinessOrigin, localModelReadinessPreparation, readinessScope, nativeFileKeyWitness, readinessRetired;
- modelId, optional effort, optional modelContext, optional context, optional limits;
- phase, expiresAt, ok.

The complete original refinements stay: running means held resource and !ok; completed releases resource; cancelled is !ok and released; readiness belongs only to the exact completed native-local-readiness original/context/selection and agrees with ok; selected-file witness requires its actual completed/released/native-purpose-or-native-scope conditions; origin/preparation/context/scope/count/byte relationships remain. C adds identity requirements, never an escape from those conditions.

The legacy StoredModelProbe schemaVersion:1 object and all exact legacy recipes stay unchanged, with no profileIdentity or managementTargetIdentity keys accepted. A record's actual independently retained original selects legacy versus C; a new known-C invocation cannot choose legacy by omission.

## 2. Exact C stored-probe codec

Both C variants contain exactly ExistingProbeFields, schemaVersion:2 and profileIdentity:SlotMarker. The only additional field allowed in the Main variant is managementTargetIdentity:TargetIdentity.

    type CPrivateStoredModelProbe = ExistingProbeFields & {
      schemaVersion:2;
      profileIdentity:SlotMarker;
      // managementTargetIdentity MUST be absent.
    };
    type CMainStoredModelProbe = ExistingProbeFields & {
      schemaVersion:2;
      profileIdentity:SlotMarker;
      managementTargetIdentity:TargetIdentity;
    };

These are two strict object alternatives; own undefined, null, partial TI, unknown fields and mixed identities refuse. The decoder can recognize structure, but cannot authorize the producer. The actual captured route below MUST require its variant; parsing the private alternative does not let a Main original omit managementTargetIdentity.

For Main, managementTargetIdentity.capture equals profileIdentity.capture as a complete Ref and managementTargetIdentity.slotKey equals profileIdentity.slotKey. A source-bearing TI retains its exact original sourceId/revision. The independently installed full-A commitment must match the TI. Neither parent Ref nor authorityDigest is derived from the claimed receipt. For private native/team probes, no Main A is fabricated and managementTargetIdentity is forbidden.

Keep actual schemaVersion:1 NativeLocalReadinessEvidence as the evidence shape. Its opaque configurationDigest/accountDigest does not select an algorithm. The actual C schemaVersion:2 probe original selects B3A's protected account/effective-configuration recipe; a genuine legacy probe selects its existing recipe, including its actual B proof if present.

## 3. Closed admission route and actual issuer

The existing ModelProbeOwner owns one bounded C preclaim frame and one eventual ActiveProbe. Its new startQualified entry accepts a PRIVATE CapturedCProbeAdmission value plus the existing parsed request, not a renderer-provided route. That value is issued only by the actual ProviderManagementCoordinator/composition branch and contains a closed kind:

- management: issued by createProviderManagementMethods for the actual public management.probe.start request under HostHandlerContext/current request budget and the independently captured C Main target. The strict raw request requires its full profileIdentity:TargetIdentity, which must equal that target before preparation. Only this route may produce CMainStoredModelProbe.
- private: issued by the existing prepareTeamModelReadiness, preflightNativeMemberModel, savedTeamModelProbe or launch/initial preparation path from its actual original member/base slot, existing scope/origin/parent and action lifetime. The public request parser cannot name this route. Its existing private model input retains its ordinary fields; C authority arrives through the prepared original admission, not a caller-created TI. Only this route may produce CPrivateStoredModelProbe.

The private captured admission has a runtime brand and closed constructor inside the counted Host composition. It records the actual original selector/parent observation and same request token/cutoff. It does NOT issue material authority before preparation. Its successful preparation returns the corresponding foundation-branded slot/material and exact target facts. A structural cast, fabricated kind, raw marker, purpose change or partial public input cannot obtain it. The same existing owner installs this route before the first await, retains retired work until actual settlement, then passes it to its own synchronous claim path only after the final original/currentness check.

No new owner, route registry, authority map or second probe journal is introduced. The legacy synchronous methods remain their legacy path. Calling startQualified is not permission to feed raw C fields into a legacy start parser or insert a speculative profile into the runnable map.

The actual C target passed privately to the probe owner is:

    {
      profileId, configRevision, selectionDigest, resourceId,
      profileIdentity:SlotMarker,
      ...(route is management
        ? {managementTargetIdentity:exactCapturedTI} : {})
    }

Each field comes from the successfully prepared original selection. selectionDigest uses the qualified closed management-role projection; resourceId retains the actual existing account/resource-lock recipe. Main's ManagementTarget remains the four old scalar fields plus full profileIdentity:TargetIdentity; converting it to this probe target is an explicit closed constructor, not object spread. The private readinessTarget path may return the C probe-target shape without Main A.

Add an exact probe-target comparator in the EXISTING ModelProbeOwner/commandRecords boundary. It compares all four scalars, complete SlotMarker and the required-or-forbidden managementTargetIdentity according to the captured issuer. Do not broaden assertManagementTarget so that a SlotMarker can satisfy a Main full-TI comparison. C active/current/readiness checks use this exact prepared probe target and current original guards; they do not fall back to options.select's legacy scalar-only target.

The actual native adapter still receives the existing strictly parsed ModelProbeInput fields only. Drop the Main wire identity by an explicit constructor AFTER matching it to the captured route; retain that identity separately in the private preclaim/record. Never forward arbitrary public identity data as native configuration.

## 4. C probe command fingerprint

The exact NEW C fingerprint constructor is:

    managementDigest({
      domain:'agent-teams/opencode-model-probe-command/v2',
      route:actualCapturedRouteKind, // 'management' or 'private', never public input
      request:{
        commandId, profileId, configRevision, providerId, modelId,
        ...(limits present ? {limits:exactParsedLimits} : {}),
        ...(effort present ? {effort} : {}),
        ...(modelContext present ? {modelContext} : {}),
        ...(context present ? {context} : {})
      },
      target:{
        profileId, configRevision, selectionDigest, resourceId,
        profileIdentity:exactSlotMarker,
        ...(management route ? {managementTargetIdentity:exactTI} : {})
      },
      ...(actualPurpose present ? {purpose:actualPurpose} : {}),
      ...(actualPreparation present
        ? {localModelReadinessPreparation:exactAnchor} : {}),
      ...(actualOrigin present ? {localModelReadinessOrigin:exactOrigin} : {}),
      ...(actualScope present ? {readinessScope:exactScope} : {})
    })

Optional means actual presence after the existing parser/issuer; absent is not replaced with null. The full actual original route/identities are committed even for purpose undefined. This is an ORIGINAL command fingerprint; Ref/commandId are legitimate integrity selectors here and are still excluded from semantic profile/material/native identity preimages. It contains no raw private profile/env/key.

The legacy fingerprint constructor is not edited. On C replay compare the actual whole original fingerprint, complete route/target/parent and scope, without a new preparation or native run. No same-semantic digest permits replay under another Ref or Main A.

## 5. Snapshot, read, cancellation and reference codecs

Public Main C probe requests for start/read/cancel require full profileIdentity:TargetIdentity alongside their existing exact request fields. Main CapturedProviderManagement injects its captured identity and rejects a payload which attempts to supply profileId/configRevision/profileIdentity itself. The Host compares the request to the actual CMain original, including its managementTargetIdentity, before returning or cancelling. A private native receipt with the same scalar labels cannot answer that public request.

The C Main snapshot is exactly the current ProviderModelProbeSnapshot field set plus schemaVersion:2 and profileIdentity:TargetIdentity. Its public field comes from saved.managementTargetIdentity, not the smaller saved SlotMarker. No native file witness, raw profile or caller-selected A is returned. Legacy snapshot bytes remain unchanged and have neither added key.

The private C snapshot used by actual native/team readiness is exactly that same ordinary snapshot field set plus schemaVersion:2 and profileIdentity:SlotMarker. The internal type is distinct from the Main snapshot. Actual callers can share a narrow base-fields type, but must not cast the private variant to a full-TI Main response. Private readNativeReadiness additionally returns its existing required readiness value from the complete released original, as today.

The C private ModelReadinessReference uses a strict version2 branch with every existing reference field (commandId,profileId,configRevision,context,fingerprint,selectionDigest,resourceId,purpose,expiresAt,preparationDigest,mechanismDigest), profileIdentity:SlotMarker and, ONLY for a reference to an actually Main-routed C probe, managementTargetIdentity:TargetIdentity. The exact legacy no-schemaVersion reference stays unchanged. Each required identity equals the complete actual stored original. Current readiness consumption still needs the prepared original/account/file proof and all existing conditions; reference decoding alone is not readiness.

Main CapturedModelProbe retains its actual captured request/target tuple in the SAME active entry so that start/read AND cancellation replies can be strictly decoded against commandId, profileId/configRevision, provider/model/limits and full TI before phase/ok is used. In particular, phase:'cancelled' alone is no longer a sufficient C cleanup ACK. Retain the original request-dispatch/unknown outcome semantics; an unconfirmed cancellation cannot become true merely because a foreign row is released.

Private cancelRetained/readRetained/contextual control uses its actually selected full original row and captured private parent/scope. It does not gain Main A or require a fresh KDF. Preserve all current cancelRetained guards: active-context refusal before side effects, retained same-owner debt guard, full original comparison before retirement, sticky loss even after identical bytes reappear, one actual close, exact final canonical acknowledgement and no foreign/missing overwrite. A no-active branch cannot bypass retained debt or manufacture a cancelled record.

## 6. Other management families and explicit exclusions

C Main credential and OAuth targets/requests/receipts/snapshots carry full TargetIdentity directly, never SlotMarker alone. Their stored C branch is schemaVersion:2 with the exact existing kind-specific fields and required profileIdentity:TargetIdentity. The legacy schemaVersion:1 strict branches and A/B/G1 secret/KDF recipes remain exact. Preserve their existing secret-fingerprint descriptor/preimage algorithms and add full TI equality at every original request/record/receipt join; do not call a new raw-profile digest to bind them. Already protected B witnesses remain independently verified. The C OAuth Main immutable intent stays B1's distinct13-field version2 record, not a Host receipt.

C source-publication records use the bridge plus B3A exact publication/TI/predecessor/appliedProfileIdentity projection, including index-before-admit and sticky original custody. They do not use the probe route split. Generic storedManagementCommandSchema must accept these explicit strict alternatives without relaxing the legacy branch. management/commandIdentity.ts may export separate C field builders; do not change the existing legacy common object in place or make identity optional for known C.

OpenCode skill operations are reachable through actual SkillCoordinator. Their C strict selection/mutation/read/lookup/receipt branch adds full profileIdentity:TargetIdentity; their stored C skill.mutation branch is version2 with that same full identity and otherwise the exact existing fields/refinements. Actual skill input/roots/private original map and native target must agree. New skill capture/mutation prepares the selected C original before using it; retained lookup/pending/trash completion uses its own complete original and no current profile selection. Existing skill content/tree/trash algorithms and resource locks remain unchanged.

captureExtensionRoots currently hashes the complete captured profile into outward targetId. For the actual OpenCode skills path, replace ONLY that profile component with the qualified closed management role, preserve exact selection, real roots/dev/ino/rootPath and physical containment checks, and use an explicit C domain. The exact C targetId is managementDigest({domain:'agent-teams/opencode-extension-roots/v1',profile:qualifiedManagementRole,selection:actualSelection,roots:actualOrderedRoots,rootPath}). Private raw profile equality/currentness stays private. The existing CapturedSkillRoots wrapper forwards the prepared original; no new physical root or path permission is introduced.

Actual NativeExtensionCoordinator accepts ClaudeManagementProfile only; its plugin/MCP mutation schemas and records are NOT made C just because the enclosing Host has C OpenCode slots. Keep extensions/extensionRecords, ExtensionMutationOwner and Claude profile recipes exact. D13 still gates any new broker allocation through that C-bound Host's original launcher, independently of provider-specific mutation identity. B2's generic extension wording is narrowed accordingly; no speculative C extension-record migration is included.

The catalog C request/response target join likewise uses its full captured Main TI, with actual fresh material preparation before a native catalog allocation. It does not add a durable catalog receipt or turn ordinary .read naming into a no-effect classification.

## 7. Integration and finite controls

Count actual edits in management/commandRecords.ts, commandIdentity.ts, contracts.ts, ModelProbeOwner.ts; composition/ProviderManagementCoordinator.ts, ProviderModelProbePreparation.ts, createProviderManagementMethods.ts, prepareTeamModelReadiness.ts, preflightNativeMemberModel.ts, savedTeamModelProbe.ts, openCodeProbeAccount.ts; existing SkillCoordinator/skillRecords/CapturedSkillRoots/captureExtensionRoots; and Main CapturedProviderManagement/CapturedModelProbe. All are finite existing paths in the final manifest. Type joins in already counted initial/launch/capture consumers keep exact public/private snapshot distinctions.

Required controls:
1. Public Main C start without TI, with only a SlotMarker, or with a mismatched full A/Ref/slot/source refuses before preclaim/native effect; no private-branch fallback.
2. A real private team/native start with purpose undefined succeeds through its exact issued private route and records only SlotMarker; supplying fabricated Main A or managementTargetIdentity refuses.
3. Same scalar target with a different complete identity conflicts for start, completed replay, read, cancel and readiness reference. Missing/foreign/held original cannot produce a cleanup ACK.
4. Snapshot Main/private codecs reject one another; actual Main cancellation decoder checks the full original before its phase.
5. Existing ordinary/native/selected-file/retired probe controls preserve exact resource and readiness semantics. Cancellation during preclaim and after native run keeps real settlement and sticky debt.
6. C skills target changes with private profile material only through the qualified role; physical roots/currentness stay exact. A cold original lookup does not silently select today's profile. Claude native-extension variants remain byte-exact.
7. A/B/G1 legacy vectors, unmarked retained legacy probe/reference/snapshot records and actual Main direct legacy APIs remain their original recipes. Mixed/partial C fields never fall through.
8. Run actual strict schemas/real owner callsites and canonical builds after normal plan publication. The documentary algebra alone is not a TypeScript or runtime PASS.

All changed/new production files must meet their normal physical-line ratchet. No new module, owner, durable table, timing allowance or source-size exception is introduced by this addendum.


---

## Embedded component 11: Protected readiness preparation / mixed legacy integrity

Source checkpoint: FOUNDATION-READINESS-INTEGRITY-ADDENDUM-r2.md. SHA256 80cf816dfc40c64d798d207a73d6da0223bc8b2f0ab03e01f6de4b3a42d9e225.

# Family C foundation — readiness preparation integrity amendment r2

## Status, exact finding and precedence

This is a NEW finite amendment to the codec/route addendum r1, B3A-r3 and B2. It closes the actual raw-origin/anchor path found during independent review; it is not recovered historical text or an implementation. The Main/private probe identity split remains unchanged. This amendment takes precedence over codec section4's two raw preparation/origin entries and over an unqualified reuse of the old reference preparationDigest constructor.

Actual OpenCodeReadinessOrigin reads opencode.json/jsonc and verifies source.digest against the named physical file plus SHA256(bytes). captureOpenCodeReadinessOrigin.digest and captureReadinessPreparation.anchor.originDigest are then managementDigest of those PRIVATE observations. ModelProbeOwner currently places the raw preparation/origin in its command fingerprint and in reference.preparationDigest at both captureReadinessReference and readReadinessProvenance. B3A's protected configuration-effective output covers a different sink.

The mixed-provider case is real: CreateTeamLaunchCoordinator passes the same prepared.anchor to every selected probe, including a non-OpenCode row, while it supplies an origin subset only to OpenCode. Therefore the preparation-integrity marker must not select the provider's account/native/profile algorithm. This preserves recovered3D's explicit distinction. Other inspected action/native/live preparation producers filter or require OpenCode; no additional generic mixed-provider producer is invented.

## 1. Private original values and the new strict companion

Keep actual LocalModelReadinessOrigin schemaVersion1, raw source references, private file observations, captureReadinessPreparation identity comparisons, originalReadinessSubset, raw anchor fields and physical source readers exact. Their raw digests remain PRIVATE equality/currentness facts. Main's CapturedReadinessOrigin and CapturedLocalModelReadiness carry this original private input and remaining action budget; they do not return a new public digest from the raw pair. This amendment does not add a new Main material resolver or rewrite that private input.

The new wire companion has exactly these fields:

    type CReadinessPreparationIdentity = {
      version:1;
      profileIdentity:SlotMarker;
      fingerprint:Hex64;
    };

No extra keys, own undefined, null or partial marker are accepted. It is stored under readinessPreparationIdentity in the actual probe receipt. It is not the probe's profileIdentity or managementTargetIdentity, and it is not a standalone readiness capability.

Presence is exact:
- Actual anchor absent: companion MUST be absent. An unknown/missing original is not an absent anchor.
- Actual anchor present and this preparation is C-derived: companion is REQUIRED, whether origin is present or actually absent.
- Origin present still requires its actual anchor and all existing origin/anchor/probe relationships.
- A genuine unmarked legacy preparation retains the exact old branch; no marker is synthesized on read, replay, cancellation or migration.

For a C schemaVersion2 probe the companion's SlotMarker MUST equal that probe's complete SlotMarker, including the full Ref. The existing Main-only managementTargetIdentity requirement remains independent and unchanged. Every new C probe with an anchor requires the companion even when that anchor originally came from a legacy-shaped Main preparation input.

For a mixed-provider legacy probe, the companion refers to the ACTUAL qualified C OpenCode selection which supplies this Create preparation's integrity, not to the non-OpenCode target. The exact issuer chooses the first C OpenCode selection in the already captured original Create selection order. It must prove that selection's membership, original slot/parent and original draft ordering; it cannot choose another available account after refusal. If no actual C OpenCode selection participates, the original legacy branch applies. If a known C selection is unavailable, preparation holds; absence of proof cannot switch to legacy.

## 2. Exact slow constructor and private issuer

The existing foundation preparation module owns a new closed purpose readiness-preparation. It receives a PreparedOpenCodeProfileSlot and the actual parsed anchor plus the actual parsed origin subset, or an explicitly observed absent origin. It accepts no supplied fingerprint, source digest, external policy, salt or arbitrary preimage callback.

The exact constructor is:

    (await deriveSecretFingerprint({
      domain:'agent-teams/opencode-external-observation/v1',
      accountDigest:originalAccountKey,
      providerId:actualIntegritySlotSelectedProvider,
      sourceKind:'readiness-preparation',
      observationDigest:managementDigest({
        anchor:exactActualPrivateAnchor,
        origin:actualOriginPresent ? exactActualPrivateOrigin : null
      })
    }, originalIntegritySlotExternalPolicy)).fingerprint

originalAccountKey, actualIntegritySlotSelectedProvider and originalIntegritySlotExternalPolicy come from the successfully prepared original integrity slot. The slow output becomes companion.fingerprint; its profileIdentity is that slot's exact issued SlotMarker. Null is used ONLY after the closed issuer has observed actual absence, including the real mixed non-OpenCode anchor-only case. A missing failed read never becomes null.

This is an ORIGINAL preparation-integrity observation, not the semantic material/profile/native recipe. It deliberately binds the actual anchor's owner/context/command/selection/originDigest/anchorCommandId/expiry and the exact subset when present. Those existing original selectors remain private inside this slow input. No raw originDigest, source.digest, policy digest or fast digest of the pair is published beside the protected fingerprint as an alternate C integrity value.

The private preparation API is owned by the counted prepareOpenCodeProfileIdentity module:

    prepareCReadinessPreparationIdentity({
      originalIntegritySlot,
      anchor,
      origin: {kind:'present',value:actualOrigin} | {kind:'absent'},
      budget,
      actualOriginalPreparation
    }): Promise<PreparedCReadinessPreparation>;

PreparedCReadinessPreparation is runtime branded and has no public constructor. actualOriginalPreparation is the closed original preparation capture from the already counted Host composition, not Ref plus an arbitrary callback. It proves the exact parent/raw anchor, original request, selected target or mixed Create membership/order, current deadline and actual original source observations. A parsed DTO alone cannot obtain it. The result retains only the protected DTO and private bounded equality observations; it cannot grant a different probe target or account algorithm.

Before and after the await, check the SAME preparation frame, request/cancel/seal token, original parent/receipt observation, integrity slot, complete raw anchor, complete raw subset-or-absence and actual source/currentness guards. Existing OpenCode policy source reads remain real physical reads. The pair's raw origin cap remains64KiB in a stored probe and the parent origin remains256KiB; existing schema/record/transport limits are not raised.

## 3. Placement before claim and mixed Create ownership

For an ordinary C target, the same ModelProbeOwner C preclaim prepares this companion after selected slot/account/material qualification and before its synchronous fence/claim/native prepare. It does not put KDF work in a synchronous callback. Anchor-only C preparation is valid only through its actual existing private issuer; origin absence is not a reason to skip the companion.

For mixed Create, use the SAME admitted Create preparation frame already specified by B2/3E and forwarded into the existing CreateTeamLaunchCoordinator; this amendment does not claim a second pre-existing map in that class. That frame captures the complete original selection and original anchor before its first new await. Before a new legacy probe can receive that C-derived anchor, this SAME flight prepares the fixed integrity slot and the anchor-only companion under its original action budget. It then calls the existing owner's private prepared admission with that branded companion. This may require C preparation before the first selected Claude/Codex probe: that is an explicit new cost of protecting the actual shared anchor, not an assertion that the other provider became C.

Extend the existing private startPrepared preparation argument with the branded C companion input as a strict private alternative; public start parsers cannot supply it. The existing owner synchronously rechecks the brand, raw pair, captured legacy target and original frame before claim. There is no second ModelProbeOwner, new preparation map or readiness journal. The new C target preclaim remains the existing owner path from codec section3. Mixed preparation remains in that same already planned Create frame.

AdmittedAt, anchor expiry, original remainingMs and selected native deadline stay monotonic. Queue wait and actual callback time count; no duration reset is allowed after this new step. Cancellation retains the same reservation/dependency until the real callback settles and cannot authorize a late claim. If slot/source/parent changes, or close/seal/cancel wins, publish no new probe/registry/native effect from the late result. Existing original cleanup and debt remain truthful.

Completed replay, original read/cancel and private readPreparation use the actual saved original and its stored companion without a fresh KDF. They still compare the whole actual record, selector and private parent. Fresh consumption as CURRENT readiness is different: selected-original preparation verifies this protected pair under the current same-original action, then the synchronous consumer compares the prepared nominal with the actual stored companion. It must not treat an unverified saved hexadecimal value as current source/material authority.

## 4. Exact stored variants and outward fingerprints

The existing unmarked StoredModelProbe schemaVersion1 branch remains byte-exact. Add a separate strict legacy-integrity alternative: exactly its existing named fields/refinements plus required readinessPreparationIdentity, with an actual localModelReadinessPreparation. It forbids outer C profileIdentity/managementTargetIdentity. Its actual closed mixed issuer is mandatory for new admission. It keeps the provider's original target, account, configuration evidence, selected-file semantics, purpose, snapshot and native algorithm. A nested C marker alone never upgrades those algorithms.

The schemaVersion2 Main/private variants from the codec addendum add readinessPreparationIdentity with the exact presence rule above. The actual independently retained original chooses these alternatives. Incoming marker omission, a claimed provider/purpose, a valid parse, or a legacy scalar label cannot select a less strict branch. Partial/mixed fields refuse.

For a C probe, keep codec section4's exact domain, captured route, request, target, optional purpose and optional actual scope. REMOVE its raw localModelReadinessPreparation and localModelReadinessOrigin entries. When the actual anchor exists, insert ONLY:

    readinessPreparationIdentity: exactPreparedCompanion

The complete raw pair remains in the private durable record for existing source verification and full-original equality. It is committed by the companion, not hashed again into the outward C fingerprint.

For the new legacy-integrity alternative, use this exact distinct original fingerprint:

    managementDigest({
      domain:'agent-teams/readiness-integrity-probe/v1',
      request:exactExistingParsedModelProbeInput,
      target:exactActualLegacyManagementTarget,
      ...(actualPurpose present ? {purpose:actualPurpose} : {}),
      readinessPreparationIdentity:exactPreparedCompanion,
      ...(actualScope present ? {readinessScope:exactActualScope} : {})
    })

The request is the existing explicit ModelProbeInput field set; target is the existing four-scalar legacy target, not a fabricated TI. This branch cannot accept arbitrary extra payload fields. Unmarked legacy fingerprints are unchanged.

## 5. Reference preparationDigest and original-only consumers

The strict C reference and full Main/private identities from codec section5 stay unchanged. For an actual C probe, preparationDigest becomes:

    managementDigest({
      domain:'agent-teams/opencode-readiness-reference/v2',
      scope:exactActualSavedReadinessScope,
      preparation:actualAnchorPresent ? exactSavedCompanion : null,
      ...(actualNativeFileKeyWitness present
        ? {nativeFileKeyWitness:managementDigest(exactActualSavedBFileWitness)} : {})
    })

For a genuinely legacy probe carrying the new nested companion, the same field constructor uses domain:'agent-teams/readiness-integrity-reference/v1'; its reference keeps its legacy outer field set and algorithm family. Existing prerequisites may make a non-OpenCode anchor-only row ineligible for a readiness reference; this formula does not waive those prerequisites or manufacture a scope. An actual unmarked legacy reference uses the old byte-exact formula.

Both captureReadinessReference and readReadinessProvenance must use the same explicit actual-original branch. assertReadinessReference compares that exact reconstructed original reference. No C-aware branch may fall back to hashing raw anchor/origin after marker mismatch. Existing scope fields remain their independently qualified original commitments, and the B file witness retains its existing protected codec/domain/currentness; it is not reinterpreted as C or replaced by a plain file hash.

At CURRENT readiness capture, require the prepared companion's exact SlotMarker/pair/current source relationship before comparing its DTO with the stored one. At original provenance/read/cancel, no new material work is added; preserve complete original equality and all existing phase, purpose, resource, scope, expiry, account, file-proof and authority checks. This amendment grants neither fresh readiness nor cancellation acknowledgement from a decoded companion.

## 6. Finite tests and path/cost accounting

Use the already counted preparation/owner/Create/readiness test paths. Add real-source controls:
1. C anchor+origin: the actual existing JSONC source contains a TEST API key; change only that source byte or its raw witness during the deferred KDF. The same original refuses before claim and leaves no late native effect. A valid unchanged pair succeeds and uses only the protected companion in both outward preimages.
2. C anchor-only and no-anchor cases: distinguish actual absent origin, absent anchor, unreadable/missing original and invalid origin-without-anchor. Require/forbid the companion exactly; no fabricated null or fallback.
3. Actual mixed Create with a non-OpenCode row first and an actual C OpenCode row later: qualify the fixed C integrity slot before the first legacy claim, keep the non-OpenCode outer record/account/native identity legacy, protect the anchor-only fingerprint, and prove first-slot unavailability does not choose another slot or legacy. Preserve the ordinary mixed legacy Create positive.
4. Same semantic pair with a different Ref/slot/account, substituted companion, reordered original Create or modified full raw pair refuses. A raw DTO/callback/cast cannot issue the private preparation nominal.
5. Current readiness and retained provenance compute the same explicit reference branch; actual scope and B witness still participate. Completed original replay/read/cancel cause zero new preparation jobs, and restoring old bytes after observed original loss cannot revive the old flight.
6. Deferred cancel/seal/source replacement and actual callback settlement preserve the same capacity reservation and original cleanup/debt. No new deadline or global cache is added.

Required existing source edits are ModelProbeOwner.ts, commandRecords.ts, composition/CreateTeamLaunchCoordinator.ts and the already counted C preparation/facade/composition consumers (prepareTeamModelReadiness, teamLaunchModelProbe, executeLiveRosterMembership and actual selected-origin/account joins). OpenCodeReadinessOrigin's physical read/parser/private raw digest algorithms remain exact; its private type/export join may be adjusted only if needed for the closed capture. Main CapturedReadinessOrigin/CapturedLocalModelReadiness are explicit READ dependencies, not automatic edit paths for this amendment.

This adds at least one real slow job for each distinct protected (integrity slot, actual anchor, actual subset-or-absence) needed by a new admission. Count the actual job calls in valid maximum/timing fixtures, including the mixed first-legacy-row case; no previous duration estimate is transferred. Exact same-frame reuse is permitted only under the already reviewed bounded original-observation rules, never across actions or as saved readiness. The final manifest/byte/timing gates remain open until reviewed; no schema, TypeScript, runtime or native PASS is claimed here.


---

## Embedded component 12: Final routing and Windows source joins

Source checkpoint: FOUNDATION-FINAL-ROUTING-WINDOWS-ADDENDUM-r2.md. SHA256 40a810ea699625af577358836b75523b6bba90c8c2d40cc2654c634ebb99c104.

# Family C foundation — final routing and Windows source joins r2

## Status and precedence

This is a NEW finite integration amendment to Part A, B1, B2-r2/addendum-r2, B3A-r3, B3B-r4, the codec/route addendum and readiness-integrity-r2. It closes concrete final-manifest review findings against Stage1 227b364284ae419788026ef8937d1ccb52d6cf0e and Goal 4b525710b16dd29f40756044b78b6a81f2493fe3. It is source/design only. No implementation, compiler, runtime, schema, native or timing qualification is claimed. The lost fd5/121 plan is not recovered.

The new manifest delta is THREE existing production edits (BackendOwnerRouter, capturedWindowsSourceAssociation and CapturedWindowsRuntimeSources) and ONE existing test fixture edit (RuntimeProviderManagementPanelView.test). All other paths below are already counted. No new module, owner, durable field, source-size exception or KDF job is added by this amendment. The final manifest records the exact paths and source blobs.

## 1. The synchronous Host entry cannot bypass an existing C namespace

Part B2's sentence that the legacy synchronous createTeamHost remains available is conditional on REAL legacy absence. The unmodified raw adopted profile deliberately has no inline C marker; marker absence is not a family discriminator.

Keep the actual teamHostProfileSchema parse and one existing acquired profile writer lease. Before entering the shared construction body, and therefore before createProcessCustody, provider management, Runtime, launch finalizers or any new native owner, the synchronous entry performs the same foundation store's bounded, read-only namespace classification under that lease. It does not prepare crypto, create a namespace, adopt an artifact, repair a head or construct a runnable C owner.

The explicit legacy programmatic lane may proceed only when there is no supplied reserved C startup selection, no actual inline C tag and the captured owner/profile namespace is genuinely absent/empty. A known C Head, immutable artifact, preparing state, temporary/orphan/unknown entry or partial reserved selection refuses with the existing held/invalid outcome. A missing/corrupt Head with retained files is not absence. A changed claimed scope cannot hide an existing nonempty C namespace under the same leased storage root: for this compatibility classification, encountering any incompatible entry is conservative refusal, not permission to scan/adopt another scope. The bounded probe stops at the first incompatible entry and does not enumerate/decode all historical artifacts.

The actual namespace observation is rechecked synchronously immediately before legacy construction; there is no intervening await. Lease assertion/release follows the same original ownership and failure path. This is not a filesystem-CAS promise against writers violating the lease.

The NEW async CLI/trusted Desktop bootstrap remains the route for fresh C admission, including OpenCode native V1. A missing Ref in that route cannot opt into legacy. Its originally admitted mode/budget, same lease, captured cancellation and exact bootstrap observations remain mandatory. An already known C raw profile passed to the old sync public API receives a truthful refusal directing the trusted composition to its async path; it does not perform an unavailable-first-call retry or silently manufacture a C selection.

Unchanged first-ever legacy programmatic callers/fixtures remain supported under the explicit empty-namespace rule. Existing exact legacy originals remain legacy only through their independently established original binding; this compatibility rule is not an RPC switch or current-family migration.

Finite controls belong to runtime-team-host.test.ts and the three foundation tests: genuine empty legacy positive; known C settled head with unmarked raw profile; preparing head; missing head plus orphan artifact; unknown/temporary entry; partial startup keys; actual inline tag; scope mismatch inside the same root. Refusals require zero C KDF, zero C writes, zero owner/native construction and no lease leak.

## 2. Startup mode and original budget traverse the SAME router

The current chain is DesktopBackendManagementTargets -> captureProviderManagement/captureRuntimeSources -> options.start() -> BackendOwnerRouter.startOwner(owner) -> the registered CapturedHostClient.start(). The router currently has no mode argument; it is now an EDIT, superseding B1's earlier read-only disposition.

The exact new private signature is:

    BackendOwnerRouter.startOwner(
      owner: BackendOwnerRef,
      startup?: CapturedHostStartupAdmission
    ): Promise<HostHandshake>;

CapturedHostStartupAdmission is the closed Main factory/client capability already required by B2, not a renderer/JSON DTO. It binds the actual captured owner/client, original bootstrap observation or genuine fresh-bootstrap admission, mode ('original-metadata' or 'prepared-current'), the SAME original monotonic cutoff and its action/currentness observation. There is no public constructor accepting an arbitrary mode, Ref or timeout. Its type may be named/exported from the already counted CapturedHostClientState module; issuance stays in the existing new Main factory/client, not in Router.

startOwner first preserves requireAdmission(), then resolves the SAME registered owner with requireOwner(ownerKey(owner)). When a startup is supplied, it checks its original owner/client relation through the closed capability and forwards THAT SAME object to registered.client.start(startup). No direct client.start bypass from DesktopBackendManagementTargets is introduced. A sealed/replaced owner cannot use an old startup capability. Router neither derives material nor renews a duration.

The private start callback in captureProviderManagement and captureRuntimeSources becomes start(startup?: CapturedHostStartupAdmission). DesktopBackendManagementTargets forwards the argument through both closures. Its eager capability handshake in captureSourceTarget uses the captured C original-metadata admission when C is selected; it cannot accidentally perform fresh preparation before the source operation is known. Later publish/recover/refreshConfiguration receives its independently admitted selected-action preclaim before native/effect dispatch. Actual original source lookup/current/retained metadata does not become runnable authority.

Management requests choose the exact B2 original-control or prepared-effect contract by the existing closed operation/actual original owner, not a method-name suffix. In particular catalog/claude.metadata/codex.metadata may cause real allocation, so a control-looking name does not waive Host selected preparation or D13. A legacy owner without a C startup capability keeps the original no-argument behavior. An ordinary C start without an explicit metadata request uses the client's captured trusted default prepared-current admission; caller omission never selects legacy.

The first actual start owns the original startPromise, mode, original selection and cutoff. A later caller cannot replace that frame, change its injected Ref/mode, or extend it by requesting another mode. An already running metadata Host stays the SAME physical Host; later fresh work must complete the selected Host preclaim and Main launcher gate, not relabel that old handshake as a prepared-current proof. Existing duplicate/join semantics do not create a new waiters map or queue. Each later action still checks its own earlier cutoff and cancellation; it cannot extend the original startup owner.

Add controls to the already counted capturedHostClient.test.ts, capturedProviderManagement.test.ts and capturedRuntimeSourceNativeAdmission.test.ts: exact capability forwarded once through the registered router; wrong/replaced/sealed owner refuses; source capability handshake starts metadata only; original cutoff is not reset; metadata first then fresh request preserves the physical client and requires its real preclaim; catalog's first broker allocation is still guarded. Existing recovery remains routed through the actual registered owner/nativeCustody relation.

## 3. One shared protected BASE source-recipe identity

The actual runtimeSourceProcessOrigin.ts producer hashes provider, accountBinding, executable, sorted environment, windowsBroker, nativeGeneration and configNamespace. RuntimeSourceIndex.processOrigin uses it. Main capturedWindowsSourceAssociation independently captures and compares the same identity; its two comparisons are reached by CapturedWindowsRuntimeSources.select and the returned assertCurrent.

For genuine legacy/Claude/Codex originals retain that exact existing literal, including code-unit environment sorting, null defaults and provider-specific generation/namespace rules. Do not rehash private sidecar equality/spec digests or change Family A/B algorithms.

For an ACTUAL C OpenCode member/template original, add this ONE closed projection to the existing profile-identity facade:

    projectOriginalRuntimeSourceRecipe(
      original: OriginalPublicRoleObservation
    ): string;

It accepts only the real runtime-branded structural observation from B2/B3A. The original reader establishes its actual immutable parent/slot and exact public BASE row first. The projection rereads/asserts that SAME original and accepts only a member/template role. It has no raw-profile/token/hash/callback overload. A decoded marker, arbitrary object, clone, final derived role or unqualified current-profile selection cannot issue this value.

Its exact literal is:

    runtimeDigest({
      domain: 'agent-teams/opencode-runtime-source-recipe/v1',
      provider: 'opencode',
      accountBinding: originalBase.accountBinding,
      executable: originalBase.executable,
      material: { version: 1, token: originalSlot.materialToken },
      windowsBroker: originalBase.windowsBroker ?? null,
      nativeGeneration: originalBase.nativeGeneration ?? 'v1',
      configNamespace: null,
    })

originalBase and originalSlot above are PRIVATE payloads selected by the actual observation, not caller arguments. The schema-valid complete executable/windowsBroker objects are copied explicitly through their existing declared public fields. Opaque environment is represented ONLY by the saved protected BASE material token. No raw environment hash or configuration-file digest appears. This is an ordinary projection over a previously protected commitment, not a new KDF or proof that current opaque bytes match it.

Use the ORIGINAL BASE token even after source/model/run/worktree derivation. Generated principal/session/configuration labels, requested member IDs from a template, current cwd, model/options, final effective material and final profileDigest do not enter this recipe identity. A source candidate's effective executable is also not substituted for the base executable. The actual sourceId/revision/grant/scope/project/member and final launch membership are still checked separately. Different opaque base material changes the token; changing model/run/worktree labels alone does not.

Host runtimeSourceProcessOrigin, RuntimeSourceIndex.processOrigin and captureRuntimeProcessOrigin use this SAME facade constructor for their actual C branch; Main uses it for both capture and comparison. Main imports the new closed operation/type through the already counted ./profile-identity facade and package.json subpath. The existing owned-process/index.ts named exports and legacy runtimeSourceRecipeIdentity export remain UNCHANGED; that barrel is not an implementation edit. No Main-only alternative digest is introduced. The actual original member/template/bootstrap relation selects C versus legacy. Missing C observation holds; passing no optional argument cannot choose the old hash. A retained genuine legacy parent retains its exact old identity, without treating a C current profile or missing C marker as that proof.

The template selection in runtimeRecipe must continue its already-counted C protected original projection and exact original locator. A matching association is selector/custody metadata only. Host fresh material/source qualification BEFORE its claim, exact final environment/executable membership and D13 before Main selectBroker/allocate are independent requirements. The metadata projection itself does not start those jobs or grant native authority.

## 4. Defer association to use; preserve the same physical custody owner

Current ordering is readMainWindowsCustodySource/captureMainWindowsCustody during DesktopBackendFeature.load, THEN CapturedHostClient creation/registration, THEN its first async start. Calling a new original reader eagerly during that constructor would prevent bootstrap from ever reaching the point that issues its observation. This amendment explicitly forbids that circular dependency.

At initialization readMainWindowsCustodySource still validates the SAME private file/hash and selects the same finite Windows native profiles (OpenCode V2 engine remains excluded). For a C-or-not-yet-classified OpenCode row it captures ONLY an immutable structural locator from that actual array position/row: management(profileId,configRevision), runtime-member(teamId,memberId), or runtime-template(provider:'opencode'). The locator uses the strict foundation spelling/bounds and must resolve uniquely to that SAME captured raw row; it is not a new source grant. No C projection, material preparation or deferred-reader invocation happens here. A known genuine legacy row may retain its current eager literal; a deferred legacy row eventually computes that SAME literal.

The SelectedWindowsProcessProfile DTO may carry this explicit associationLocator in place of its precomputed association. It contains no runtime brand. Existing native fields and whole physical input remain separately pinned. CapturedWindowsRuntimeSources continues structuredClone(profiles); it must not pretend that clone preserves an issued observation.

The SAME sidecar receives a SEPARATE immutable private original-source reader from the already counted createDesktopProviderManagementPort/desktop bootstrap factory. This is a constructor dependency, not another global map/cache/owner and not a field in cloned DTOs. It closes over the already captured Main source/bootstrap frame; it retains no new duplicate raw-profile cache. Its exact association operation is read(locator), with no Ref/profile/material/callback input. It returns the actual original association plus its immediate original-currentness assertion; a C result is built only from the facade's actual OriginalPublicRoleObservation. It cannot return runnable material. Before the original bootstrap observation is available it holds when CALLED, but construction does not call it.

The same actual Main original reader supplies this dependency to captureMainWindowsCustody. Explicit Host recovery retains that SAME sidecar/reader/nativeCustody identity and the original attachment; it does not bind a successor profile or current Head. B3A's private per-kind original readers and retained legacy anchor rules remain the issuers. Reading a raw locator/DTO alone cannot brand it.

At select(), resolve each deferred locator through that reader after assertOriginal and the exact selected source record. Use captureWindowsSourceAssociation/matchesWindowsSourceAssociation with that original result and the same closed C base constructor. In the returned assertCurrent, reread the exact SAME original/locator/record and repeat the same association relation; do not cache metadata availability as current native authority. Missing/replaced original, changed base public facts, wrong slot, unresolved family or a foreign same-semantic digest refuses.

The current sourceGrants.length condition for constructing CapturedWindowsRuntimeSources is amended precisely: construct the SAME sidecar when there are actual legacy grants OR a nonempty trusted captured source-locator inventory from the same Main factory. The absence of not-yet-issued protected C grants must not omit that sidecar or its sole-V2 physical broker. Never create placeholder grants to satisfy the old condition.

The pre-start versionBrokers call is a separate PHYSICAL inventory operation. Its C path uses the SAME captured descriptor/profile source locators and existing owner/revision/team-scope/project-path/native-broker membership checks, returning only already captured broker records. It does not call the late association reader, derive a C grant/target/recipe, issue material authority or run KDF. A sole V2 source must still contribute its original finite --version broker even though its V2 engine is excluded from selected member profiles. Reading that inventory cannot authorize run/service; the existing pending-version admission and D13 still gate the actual later allocation.

C protected source grants also cannot be manufactured during the early constructor. The same closed reader therefore has readGrant(locator) for the exact CAPTURED management-source locator and inventoryVersionBrokers() for the early physical projection. readGrant is called only after the original bootstrap observation exists; it returns the strict protected grant derived from the independently committed same full-A/slot/source binding, using original metadata projection where permitted. It never chooses a current/new source or treats a raw request grant as proof. The locator is selected from this sidecar's already captured descriptor inputs, not supplied as a new authority by RPC. inventoryVersionBrokers uses only those same trusted physical inputs and cannot call readGrant.

Keep the existing cloned legacy grants exact. For C, originalGrant, prepare/prepareRecovery/prepareConfiguration, version-selection history and their post-await/currentness checks obtain the exact original grant view from that SAME immutable reader when needed, then apply the actual strict grant/record equality. No mutable second grant map, fake placeholder targetId, delayed overwrite of the original cloned DTO or weaker grant comparison is allowed. Readiness of that view is not readiness of material. This explicitly accounts for both the early constructor and the late C source API, rather than making selectRuntimeSourceSeed secretly issue a C identity.

The private pending fingerprint/input hash, specDigest, recipes-key hash, seed equality and launch encoding hashes stay byte-for-byte private equality mechanisms. Their existing256-pending/8-reference/30s limits and request capability rules remain unchanged. The recipes map does not gain a C preparation cache. Management source association retains its explicit original profile/config/account/source equality; it does not use a fabricated member recipe or infer full Main A from an account name.

Existing test owners are capturedWindowsSelection.test.ts, capturedWindowsSourceHistory.test.ts, capturedWindowsSourcePending.test.ts and runtime-source-process-selections.test.ts. Add finite C member/template base identity parity; model/run/worktree invariance; altered actual base material/new token mismatch; forged/cloned original observation refusal; constructor completes before bootstrap without reading the late port; sole V2 physical broker remains; unissued C grant is never fabricated; unresolved first use holds; actual same original is reread in assertCurrent; old parent/current replacement cannot be adopted; legacy outputs/private hashes remain exact. These are source/custody controls, not Windows native execution claims.

## 5. Required state fixture and preservation

RuntimeProviderManagementPanelView.test.ts constructs a complete RuntimeProviderManagementState with a trailing Partial override. B3B's new required completedConnection field needs an explicit completedConnection:null default there. Count that existing TEST edit. This is typing/fixture maintenance; no additional behavioral test or Panel/PanelView production edit is required.

selectedOriginal in the final manifest is a REVIEW BASELINE, never whole-file overwrite authority. Preserve Stage1 physical OAuth reader, retained ModelProbe debt/full-original guards, secretFingerprint capacity/currentness and Taskboard joins alongside Goal monotonic readiness/TeamHost/Runtime/source behavior. The Goal-only six joins remain gated on the actual authorized normal Goal merge and integrated checks.

CreateTeamDialog and LaunchTeamDialog tests remain OUTSIDE C edits. Local227 is pre-6a; incoming/Goal4b's epoch-before-folder and post-await currentness corrections must be retained during normal integration. Do not claim those incoming bytes are already in local227. Existing800/other frozen source caps remain unchanged.

## 6. Freeze and execution boundary

Final manifest r4 and qualification r3 include these exact additions and finite controls. Named valid byte/job/timing gates remain mandatory and unexecuted; this metadata-only Windows projection adds zero KDF jobs to their accounting. No speculative allowance or bypass is introduced. Publish the complete independently reviewed plan first, then implement/test the exact finite paths with ordinary hooks and source caps. This amendment alone is not whole-C approval.


---

## Embedded component 13: Final qualification contract

Source checkpoint: QUALIFICATION-GATES-r3.md. SHA256 4337f279ecfdd8046931a8cb70d1ce78d33765630f9fc928b3b0cfe103607fb8.

# Family C foundation — finite bytes, jobs and qualification gates r3

## Status and relation to the manifest

This is a NEW qualification contract for the reviewed foundation A/B/codec/readiness-integrity components. It supplies named cases, exact job accounting and repository commands; it is not an executed benchmark, schema PASS, native result or recovered timing plan. The edited/new path set is IMPLEMENTATION-MANIFEST-r4.json and its readable Markdown sibling; its final routing/Windows amendment is normative. No timing allowance, profile capacity, KDF parameter or source-size exception is changed.

The exact source baseline is ed6 plus the explicitly preserved Stage1 corrections. Current metadata is pinned separately in the manifest. Goal joins are conditional on the actual authorized normal Goal merge and its integrated checks. The standalone Stage1 foundation/store/bootstrap work can be reviewed and qualified first; it must not import absent Goal modules or claim those Goal tests passed. The complete C feature remains incomplete until its Goal integration and the remaining qualification gates are satisfied.

Publish the consolidated source-reviewed plan through the normal checked docs-only workflow before adding the new tests or implementation. Then use actual meaningful regression controls and the ordinary toolchain. Source arithmetic below is documentation only.

## 1. Wire and byte accounting

Use the real strict decoder and actual serializer for every positive. No cast, arbitrary extra property, duplicated alias, fake native token, invalid timestamp or simultaneous independent maxima may stand in for a valid fixture. Reject malformed/over-limit input before the owning effect. New fields consume existing limits.

| Boundary | Exact retained limit or new Part A limit | Positive and refusal gate |
|---|---:|---|
| Original private TeamHost profile | 256KiB | Actual original bytes, including formatting where relevant; preserve adopted bytes |
| C Artifact and preparing Head | 2MiB each including canonical JSON + LF | All codec relationships and physical store rereads; no sidecar padding |
| C settled Head | 1KiB including canonical JSON + LF | Exact settled reference; no extra fields |
| Runtime capture / live seed / native capture | Existing512KiB checks at their owning capture/launch decoder | Early role and witness fields count inside the existing full object |
| Team launch record | Existing1MiB whole record check | Original action/readiness/roster additions count in the whole record |
| MCP recipe artifact | Existing2MiB actual serialized file check | Safe header, inputPolicy, both material/source witnesses, actual body and LF |
| Main OAuth intent | Existing16KiB JSON + LF | Entire thirteen-field V2 record, full source-bearing TI and original fields |
| Ordinary management receipt | Existing64KiB actual pretty JSON envelope | C2 or strict mixed-integrity V1 plus raw private pair, companion and stored digest |
| Runtime source receipt | Existing4MiB +64KiB envelope | Complete actual source record; no weakening to ordinary-size logic |
| Source index | Existing8MiB,1024 records and256 current tails | Actual valid original/alias/predecessor/current relationships |
| Main readiness origin / per-probe origin | Existing256KiB /64KiB raw object checks | The whole64KiB receipt limit also applies; a64KiB raw origin is not automatically storable |

Exact source arithmetic for the strict Part A shapes gives Ref217 ASCII JSON bytes, SlotMarker318, base TI403 and source-bearing TI570. These are constructor-size facts, not proof that a DTO is issued or validated.

A conservative structural bound for Part A's complete artifact can be computed independently of input representability. Use at most six JSON bytes per UTF-16 unit for each existing256-unit locator/scope ID, exact fixed hex lengths, sixteen management locators,256 member locators and one template,273 accounts,64 source-authority rows,256 aliases, a present predecessor and launcher. The complete upper-bound serialization including LF is1,490,332 bytes for Artifact,1,490,674 for preparing Head and347 for settled Head. Canonical key order has the same byte length. The accompanying SOURCE-ARITHMETIC record identifies the deliberately repeated/NUL-filled placeholders as INVALID fixtures used only to bound escaping; they MUST NOT be passed off as codec positives. The real implementation must still validate and measure its actual emitted objects, and this bound must be recalculated if any field set changes.

These upper bounds fit the proposed2MiB/1KiB store limits without enlarging them. They do not establish that all273 slots/accounts,64 authority rows and256 aliases can coexist in one256KiB private input or actual descriptor. The valid cases below determine representability through the actual producers/decoders.

A boundary-equal positive is required only when the real grammar and serializer admit it. If a canonical shape cannot reach a physical cap, use the actual largest representable construction in the named finite family plus the proven complete structural bound, and separately test an oversized physical file. Never add an invalid padding field merely to hit the cap.

## 2. Named valid byte fixtures

The following case names belong in the three new foundation TEST files or the exact existing files shown. They add no production module. The generator families are finite and deterministic.

| ID / case name | Exact test owner | Required construction |
|---|---|---|
| C-WIRE-01 strict codec families | opencode-profile-identity-codecs.test.ts | Valid Ref/SlotMarker/base/source TI; every Body/Pending/Head/Artifact alternative; exact optional-presence, hex length, terminal-newline, unknown-key and mixed-family negatives |
| C-WIRE-02 complete shared profile | opencode-profile-identity-codecs.test.ts | Actual parsed profile with16 unique management locators,256 unique members and one OpenCode template if that whole source is representable; one real shared account, valid reference and source relations; otherwise report exact limiting constructor |
| C-WIRE-03 distinct profile family | opencode-profile-identity-codecs.test.ts | Bounded generation for counts1..273 with valid unique account/material/reference observations; determine largest prefix fitting the real256KiB source and all real schema constraints, not an alleged global maximum |
| C-WIRE-04 authority and alias family | opencode-profile-identity-codecs.test.ts / runtime-source-selection.test.ts | Actual independently trusted sourceAuthorities and exact original legacy alias anchors; legal same-family logical tails; no unissued PI, unused account or ambiguous predecessor |
| C-STORE-01 canonical maxima | opencode-profile-identity-store.test.ts | Real temporary files for actual valid Artifact/preparing/settled serializations; LF and original raw-byte rules; cap+1 physical file refusal |
| C-STORE-02 original failure boundaries | opencode-profile-identity-store.test.ts | True empty namespace versus orphan; deletion/replacement/uncertain write/identical bytes after loss; no createNamespace on retained read and no stale recovery mutation |
| C-MCP-01 complete early/final roles | captured-runtime-mcp-recipes.test.ts / runtime-worktree-capture.test.ts | Actual original base role, changed argv/instructions, actual-cwd final role, safe inputPolicy/header and independent source/material witnesses under512KiB/1MiB/2MiB |
| C-INTENT-01 actual V2 intent | fileProviderOAuthIntentStore.test.ts / capturedProviderOAuth.test.ts | Thirteen fields, exact original source TI, code-unit ordering and real legal strings; actual serialized16KiB equality when attainable and limit+1 rejection before create |
| C-PROBE-01 full receipt and references | management-command-store.test.ts / management-model-probe.test.ts | Both C Main/private alternatives and mixed legacy-integrity V1; actual64KiB pretty envelope, full original refinements and exact protected reference literals |
| C-PROBE-02 mixed original preparation | team-create-launch.test.ts | Real first legacy row plus later C OpenCode row; anchor-only and subset cases, fixed integrity slot, zero native claim if it cannot qualify; legacy account/native algorithm preserved |
| C-SOURCE-01 bounded retained families | runtime-source-selection.test.ts / runtime-source-native-identity.test.ts | Existing1024/256/8MiB limits, C before-admit index, exact lost ACK, current held for unpublished tail, same-original recovery, full sticky receipt/index custody |
| C-REMOVAL-01 recorded removal | opencode-profile-identity-preparation.test.ts | No-OpenCode fresh not-applicable versus actual prior C head with zero-slot recorded removal; no downgrade of retained C originals |

C-WIRE-02 and03 must first pass the REAL private profile parser and the new complete artifact decoder before they can be used for timing. All original source aliases must be generated through the actual original record/publication rules or a finite real store fixture; arbitrary valid-looking hashes are not sufficient membership proof.

The ordinary64KiB management envelope is independently smaller than some input bounds. C-PROBE-01 measures the complete stored envelope, not merely origin length. Retain existing bounded refusal if the new protected companion makes a previously near-full candidate unrepresentable; do not silently publish an unreadable receipt or increase the limit. Any product acceptance implication is reported explicitly for review.

### 2.1. Final routing and Windows controls in existing files

The final routing/Windows addendum adds no byte codec field or KDF job. Its finite existing-file controls are: true-empty sync legacy versus known/orphan/partial C refusal under the same lease; same registered router/client forwarding of original mode/cutoff; protected BASE source-recipe Host/Main equality and model/run/worktree invariance; deferred association before bootstrap; preserved sole-V2 physical broker inventory without identity issuance; late exact original grant/association reread; no forged/cloned nominal or current-profile substitution. Use the exact existing tests named in that addendum. The required PanelView completedConnection:null default is type-fixture maintenance and adds no behavioral test.

These controls distinguish physical inventory/structural metadata from native admission. They do not imply Windows execution or allow a catalog/source helper to bypass Host preclaim or D13. The existing legacy private equality hashes remain exact.

## 3. Exact KDF job model

The existing deriveSecretFingerprint parameters remain scrypt N32768/r8/p3/maxmem64MiB/output32B. The process-wide implementation still permits one active and eight queued jobs and at most8MiB of retained serialized input, including its post-canonicalization reentrancy recheck. A retired callback continues to occupy its actual reservation until settlement.

Define:
- S: actual parsed C slots,0..273.
- M: distinct base-material observations under the SAME account descriptor within this ONE preparation frame;1..S for a nonempty frame.
- R: distinct present static configuration-reference observations under the SAME account descriptor,0..S.
- L:1 for a trusted Desktop launcher job in Main,0 for standalone/no-launcher.
- E: actual additional purpose-labelled observation jobs required by the selected action.
- B: actual existing selected-file/A/B/G1 jobs, counted independently; C does not rename or eliminate them.

For a full fresh frame, foundation work is exactly one whole-profile octet job +M base-material jobs +R present-static-reference jobs +L launcher job, before any action-specific external observations. AccountKey/slotKey/profileDigest/full-A/grant hashes, schema parsing and reference hashing are synchronous and are NOT KDF jobs. Random descriptor generation is not a KDF. If there is no exact same-frame reuse, M/R equal their actual calls; no reuse is assumed across processes, actions or originals.

For a complete Desktop fresh bootstrap, Main and Host are independent observations:
- Main:1 + M_Main + R_Main +1.
- Host:1 + M_Host + R_Host; Host cannot verify Main env by pretending its own launcher job is equivalent.
- Total:(2 + M_Main + R_Main) + (1 + M_Host + R_Host), plus any actual E/B work performed by this path.

The syntactic worst count S273 with all unique present references is548 Main +547 Host =1095 foundation jobs. This is a conservative cardinality bound, NOT a representable validated profile or duration. A complete validated shared-account/material/reference case can have4 Main +3 Host =7 foundation jobs; a shared case with no static reference has3+2=5. These counts apply only when the actual inputs and same-frame reuse predicates prove those equalities.

There is NO new constant called the C preparation timeout. The existing original startup/action cutoff may refuse a large syntactically valid input before all jobs finish. Such a refusal is an honest bounded result but is NOT a passing availability/timing qualification. A duration cannot be frozen or raised on the basis of the1095 bound or an average of small cases.

Selected-original work is counted separately:
- Metadata startup/original read/Stop/cancel/evidence carries zero material KDF jobs. Physical original checks, parsing and private equality still execute.
- Preparing one retained slot performs its actual base-material verification and, when present, its original static-reference verification: at most2 foundation jobs before derived/action observations. It does not rerun whole-profile verification or scan all registrations.
- Main's first new broker allocation after metadata startup adds one actual same-owner launcher verification job, under that NativeRequest's existing remaining cutoff. This is independent of any prior Host claim and does not fabricate a negative allocation ACK.
- A changed effective opaque recipe adds one recipe-material job; a changed derived configuration reference adds one configuration-source job. Unchanged slot witnesses use their explicit original branch.
- Actual selected configuration observation, initial-account, readiness-account, plain-present native-credential and final configuration-effective each add their own closed-purpose job when that branch is actually required. Absence and genuine B witnesses retain their specified distinct branches; no zero-cost equivalence is assumed.
- F13 adds one readiness-preparation job per distinct actual (integrity slot, complete raw anchor, subset-or-observed-absence) needed for admission. Mixed first-legacy-row Create is included. A C target uses its own slot; the mixed legacy target uses the fixed actual first C selection without changing the legacy account/native algorithm.
- Existing protected B initial selected-file preparation currently has key and files jobs, and an independently retained file-proof verification has its actual files job. Count actual calls if both phases occur; never label the later verification free or release a current live proof as a completed retained proof.
- A V2 completed OAuth replay may require its exact saved-intent fingerprint verification job. Its zero-fresh-target/account/catalog/native promise is not a zero-all-KDF promise.

The implementation test records every real helper call by purpose and process. The equation uses actual observed distinct inputs/descriptors and actual branch conditions; an estimated count cannot replace the instrumented total. Any unexplained extra helper call or omitted companion/currentness check is a failure to reconcile.

## 4. Finite timing and lifetime cases

Use actual pinned Host Node24.21.0 and the current normal Main toolchain/dependency ABI. Execute the real helper and owned Main/Host preparation, not a V8 mock or a synthetic sleep. These are scheduled only after the reviewed plan and source implementation and while root owns an available execution slot.

| ID | Timed path | Required evidence |
|---|---|---|
| C-TIME-01 | Complete small fresh Desktop startup | Same original cutoff across Main preparation, spawn, Host independent verification, handshake and actual readback; counts by process |
| C-TIME-02 | Largest valid shared-material fixture from C-WIRE-02 | Actual input/artifact bytes, slot/account/reference counts, expected5-or7 job equation only if predicates hold, completion or exact cutoff refusal |
| C-TIME-03 | Largest valid distinct fixture from C-WIRE-03 | Actual accepted prefix count, observed Main+Host jobs and full elapsed duration; no claim for impossible273 maxima |
| C-TIME-04 | Cold metadata then selected C first effect | Zero jobs on original metadata read; selected slot and first launcher jobs under original action/NativeRequest, no all-history work |
| C-TIME-05 | Mixed Create first legacy row with shared C anchor | F13 slot/material/reference plus anchor-only companion counted before that row's native claim; later C row's actual pair/count preserved |
| C-TIME-06 | Local readiness final effective configuration | Actual native run plus the final effective-output job inside the original running/close dependency; original deadline bounds every terminal branch |
| C-TIME-07 | Completed V2 OAuth replay and explicit later Refresh | Saved-intent job only where required; no fresh catalog at either replay site; later user Refresh is a separate newly admitted operation |
| C-LIFE-01 | Cancel while queued / active callback / before first claim | Same token, reservation and lease retained until real settlement; no late claim, no successor deletion |
| C-LIFE-02 | D13 cancelled/expired native request and shutdown | Zero selectBroker/allocate on refusal, but preserve any actual earlier Host claim; empty allocation map cannot acknowledge unsettled preparation |
| C-LIFE-03 | Source publish native close / canonical loss / lost ACK | One original close, retained sticky checks-map value, no foreign receipt/index write and no false released/published outcome |

Time each of C-TIME-01..07 twice at the exact same source/toolchain to expose obvious variability; two observations are not percentiles or an SLA. Report14 bounded timing observations individually, plus the three deferred lifetime classes. Do not concurrently run native/build/crypto cohorts unless root explicitly assigns separate resources. No benchmark result is inferred from a static equation.

For every timed case record: source/tree and dirty diff identity; runtime/toolchain/ABI; validated input and artifact byte lengths; complete original profile/slot/account/ref counts; cutoff captured before the first await; actual Main and Host helper jobs by purpose; queue wait and total elapsed duration; whether a claim/native allocation occurred; actual public result; cleanup settlement and retained debt. Redact private material; use fixed TEST fixtures and opaque IDs.

A successful timing gate requires the actual intended valid path to finish inside its ORIGINAL configured cutoff with required original checks/cleanup. Timeout/busy/held is reported truthfully and does not become PASS by counting zero effects. Do not increase Host startup, request, native, input, OAuth or cleanup deadlines to make a case pass. If a valid constructor family cannot be supported within the existing contract, report that exact conflict for design review before enabling that admission path; do not silently change the cap or call the whole C feature complete.

Long cardinality cases may terminate at their original cutoff, so all cases remain bounded by the actual owner/request. The timing runner also uses the ordinary test harness deadline; it cannot extend a production lifetime. Timing cases can be explicitly selected by their C-TIME names in the existing preparation TEST path; default short cohorts do not constitute timing qualification.

## 5. Actual command gates

Commands below are future execution instructions, not actions performed by this document. Run from the actual repository root with its pinned corepack/pnpm11.22 toolchain and the required Host Node first in PATH. Use the normal installed native dependencies/ABI; diagnose a real loading error rather than substituting a stub or skipping assertions.

1. Build the actual Host distribution:
   corepack pnpm --filter @agent-teams/legacy-agent-host build
2. Type the actual Host tests:
   corepack pnpm --filter @agent-teams/legacy-agent-host typecheck:test
3. Type the Main/frontend and actual Host script boundary through the existing scripts:
   corepack pnpm typecheck
   corepack pnpm typecheck:legacy-host-scripts
4. Run the three new foundation files against THAT fresh distribution, explicitly excluding the separately gated C-TIME cases:
   corepack pnpm exec node --test --test-concurrency=1 --test-name-pattern='^(?!.*C-TIME-0[1-7]).*$' packages/legacy-agent-host/tests/opencode-profile-identity-codecs.test.ts packages/legacy-agent-host/tests/opencode-profile-identity-store.test.ts packages/legacy-agent-host/tests/opencode-profile-identity-preparation.test.ts
5. Run the exact existing Host component edit cohort from the manifest with the same Node --test command and concurrency1. It includes23 Stage1 Host files. After actual Goal integration, run the five named Goal test files; its shared fixture is not passed as a standalone test entry. Keep actual original A/B/lease/queue controls as their separately named preserved cohort.
6. Run the exact Main/renderer edit cohort from the manifest under ordinary Vitest:
   corepack pnpm exec vitest run --maxWorkers=1 <the twenty-one exact Main/renderer test paths in the manifest>
   QUALIFICATION-COMMANDS-r2.txt expands this exact list and separates Stage1 from conditional Goal cohorts; no broad glob or invented suite is required.
7. Check the exact edited/new source and test paths with normal Prettier and typed ESLint. Keep production and test parser configurations; pure formatting creates no new behavior test. Use the existing lint:ci:files script with inherited rules. Host tests, including all THREE edited .native.ts files, use the parser-only binding projectService:false/project:./packages/legacy-agent-host/tsconfig.test.json because the root test override's project does not own them; native source is included by that actual test config. No rule is weakened and no invented Host lint script is used.
8. Run the unchanged actual source-size predicate:
   corepack pnpm guard:source-file-size
   Inspect all edited/new production physical counts after formatting, including the frozen2010 management hook and the near800 Host owners. Do not edit its policy file or print a new baseline to bypass it.
9. Only after the complete source/codec/type cases qualify, execute C-TIME-01..07 and the selected native fixtures through the normal pinned-runtime owners. Use the three actual existing native fixture files and their existing source/artifact/GO/receipt/deadline requirements. Missing runtime qualification is an open gate, not a skip promoted to PASS. The dedicated V1 diagnostic producer remains separate and unchanged.
10. Obtain independent final-source review of actual implementations and final cap/manifest diffs, then ordinary checked publication/hooks. Future combined Goal/source CI remains attached to the exact resulting source; historical successful jobs do not transfer automatically.

The manifests and commands distinguish TEST edits from runtime qualification. New fixture code that uses an API absent from the old baseline may have a truthful compile-stage baseline; it cannot be advertised as a meaningful product RED. Where an existing behavior defect is being fixed, first run the finite added assertion through the existing baseline API and preserve the actual failure. C is a new versioned identity design, so its positive/new-codec controls are not automatically bug regressions.

## 6. Phase dependency and completion rule

P0: close source review and publish the consolidated plan only. P1: the four foundation modules, existing export/raw-read/lease joins and three new tests, with no product activation before their codecs/store/lifetime gates. P2: same-owner Main/Host bootstrap, metadata observations and selected action preclaims; ordinary legacy behavior remains available. P3: role/MCP/source bridge, management/probe/readiness integrity, OAuth and outward custody/preview integration, with their exact bounded consumers and existing caps. P4: the six Goal production joins and their tests ONLY AFTER the authorized normal Goal merge and integrated checks; preserve its actual original authority/order and the sibling Stage1 fixes.

An earlier phase may be implemented and tested independently after plan publication without substituting absent Goal code. It does not qualify whole C or authorize silently enabling a partial C path whose necessary cold/effect/Goal consumer is still missing. Stage1 product activation requires its complete Stage1 consumer set and actual acceptance/timing gates. Whole C completion additionally requires P4 and the exact combined source verification. No fresh C path may claim a proof assembled from an unimplemented branch.

The final delivery reports separately: source/design decisions reviewed; source actually implemented; schemas/types/tests executed; valid-max emitted bytes; actual timing outcomes; native/platform evidence; and remaining concrete gates. No aggregate word PASS replaces those distinctions.


---

## Embedded component 14: Exact finite readable manifest

Source checkpoint: IMPLEMENTATION-MANIFEST-r4.md. SHA256 c24f7739d646c4c23056d5f06ca0fdc52cbcae93b9274adae5c689911dc5e875.

# Family C foundation — finite implementation manifest r4

This is a NEW source/design candidate, not recovery of lost fd5/121. Actual source blobs are fixed in the companion JSON. No source implementation or runtime qualification is claimed.

Review baselines: Stage1 227b364284ae419788026ef8937d1ccb52d6cf0e; Goal 4b525710b16dd29f40756044b78b6a81f2493fe3. selectedOriginal is not whole-file overwrite authority. Keep both actual branches on normal integration.

The six Goal production joins and their five tests/shared fixture apply only after actual authorized normal #1315 merge and integrated checks. Stage1 foundation may proceed independently after the plan publication, with no absent Goal imports and no whole-C completion claim.

Local227 is pre-6a. Incoming CreateTeamDialog and LaunchTeamDialog test changes stay outside C edits and must be preserved. Preserve Goal monotonic readiness and Stage1 full-original ModelProbe/OAuth/physical reader guards together.

## Counts computed from unique rows

| Disposition | Actual paths |
|---|---:|
| edit-config | 1 |
| edit-native-test | 3 |
| edit-production | 125 |
| edit-test | 50 |
| new-production | 5 |
| new-test | 3 |
| read-only | 64 |
| read-test | 13 |
| **Total unique paths** | **264** |

Exactly five NEW production paths and three NEW TEST paths are allowed. Existing source-size predicate and frozen maxima are unchanged. No duplicate, missing existing path or collision with a proposed new path was found in these fixed objects. This is a source metadata check, not a compiler result.

## Superseding final join decisions

Read FOUNDATION-FINAL-ROUTING-WINDOWS-ADDENDUM-r2.md for the sync C namespace guard, exact router forwarding, shared protected BASE source recipe, deferred Windows sidecar/physical inventory and required panel-state fixture. Read readiness-integrity-r2 for F13. Earlier inventory uncertainty is historical and is superseded by these NEW reviewed component decisions.

PhysicalLineCap is the real current source policy value where applicable. A near-cap original requires meaningful factoring through already counted existing modules; no compression, extra module or cap raise is authorized. Final formatted counts remain a gate.

## new-production

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/src/composition/openCodeProfileIdentity.ts | foundation | Stage1 new | — / 800 |
| packages/legacy-agent-host/src/composition/openCodeProfileIdentityContracts.ts | foundation | Stage1 new | — / 800 |
| packages/legacy-agent-host/src/composition/prepareOpenCodeProfileIdentity.ts | foundation | Stage1 new | — / 800 |
| packages/legacy-agent-host/src/adapters/profile/FileOpenCodeProfileIdentityStore.ts | foundation-store | Stage1 new | — / 800 |
| src/features/agent-backend/main/composition/createDesktopProviderManagementPort.ts | main-closed-issuer | Stage1 new | — / 800 |

## edit-production

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/src/composition/RuntimeTeamCaptures.ts | cold-and-constructors | Stage1 781639ee7c30 | 580 / 800 |
| packages/legacy-agent-host/src/composition/RuntimeTeamCoordinator.ts | cold-and-constructors | Stage1 9c14f3375081 | 799 / 800 |
| packages/legacy-agent-host/src/composition/TeamLaunchComposition.ts | cold-and-constructors | Stage1 c7c0b311ad46 | 128 / 800 |
| packages/legacy-agent-host/src/composition/restoreNativeRuntimeEntries.ts | cold-and-constructors | Stage1 c31e53c113fa | 85 / 800 |
| packages/legacy-agent-host/src/composition/teamRoster.ts | cold-and-constructors | Stage1 6a8d69a23085 | 156 / 800 |
| packages/legacy-agent-host/src/team-launch/TeamLaunchOwner.ts | cold-and-constructors | Stage1 c069249fdaef | 800 / 800 |
| packages/legacy-agent-host/src/team-launch/contracts.ts | cold-and-constructors | Stage1 d24b5d0f02da | 155 / 800 |
| packages/legacy-agent-host/src/team-launch/validateLaunchRecord.ts | cold-and-constructors | Stage1 45f70d56972c | 89 / 800 |
| packages/legacy-agent-host/src/composition/createProviderManagementMethods.ts | cold-and-selected-effects | Stage1 a658780b6e05 | 88 / 800 |
| packages/legacy-agent-host/src/composition/createRuntimeLifecyclePorts.ts | cold-and-selected-effects | Stage1 2353eb333b3c | 82 / 800 |
| packages/legacy-agent-host/src/composition/createRuntimeTeamReadViews.ts | cold-and-selected-effects | Stage1 24625e48f895 | 78 / 800 |
| packages/legacy-agent-host/src/composition/executeTeamLaunch.ts | cold-and-selected-effects | Stage1 a6c86130cee3 | 194 / 800 |
| packages/legacy-agent-host/src/composition/readLeadObservation.ts | cold-and-selected-effects | Stage1 9735190532f4 | 120 / 800 |
| packages/legacy-agent-host/src/composition/readTeamConversation.ts | cold-and-selected-effects | Stage1 53e3b3ad7efe | 78 / 800 |
| packages/legacy-agent-host/src/composition/runtimeActivitySources.ts | cold-and-selected-effects | Stage1 97967bbfea6b | 124 / 800 |
| packages/legacy-agent-host/src/composition/runtimeLaunchMembers.ts | cold-and-selected-effects | Stage1 62a7d1efb66c | 21 / 800 |
| packages/legacy-agent-host/src/composition/teamLaunchModelProbe.ts | cold-and-selected-effects | Stage1 7b6f82705de0 | 395 / 800 |
| packages/legacy-agent-host/src/composition/CapturedReviewWorkspaces.ts | goal-two-view-join | Goal e8d9928ade13 | 252 / 800 |
| packages/legacy-agent-host/src/composition/assertGoalWorkspaceIsolation.ts | goal-two-view-join | Goal 86a5032f2446 | 46 / 800 |
| packages/legacy-agent-host/src/composition/captureGoalCompletionEvidence.ts | goal-two-view-join | Goal 958fc2c71693 | 140 / 800 |
| packages/legacy-agent-host/src/composition/createGoalWorkSync.ts | goal-two-view-join | Goal ddcb8426c402 | 344 / 800 |
| packages/legacy-agent-host/src/composition/createNativeGoalConnection.ts | goal-two-view-join | Goal c024af3e852b | 75 / 800 |
| packages/legacy-agent-host/src/composition/readGoalProgressEvidence.ts | goal-two-view-join | Goal 7bc870069315 | 172 / 800 |
| packages/legacy-agent-host/src/composition/MemberEntry.ts | initial-and-entry-types | Stage1 ff5dc6f339e2 | 38 / 800 |
| packages/legacy-agent-host/src/composition/initialRuntimeModelAdmission.ts | initial-and-entry-types | Stage1 24ee5d151af9 | 375 / 800 |
| packages/legacy-agent-host/src/owned-process/RetainedWindowsCustody.ts | launcher-custody | Stage1 10e1a457bb65 | 522 / 800 |
| packages/legacy-agent-host/src/owned-process/hostCustody.ts | launcher-custody | Stage1 e05453f0bc10 | 497 / 800 |
| src/features/agent-backend/main/infrastructure/CapturedWindowsCustody.ts | launcher-custody | Stage1 acfd4ac1099e | 243 / 800 |
| src/features/agent-backend/main/infrastructure/CapturedHostClientState.ts | main-management-and-native | Stage1 615abb4715b9 | 36 / 800 |
| src/features/agent-backend/main/infrastructure/CapturedProviderManagement.ts | main-management-and-native | Stage1 f04c5643bebb | 168 / 800 |
| src/features/runtime-provider-management/main/adapters/output/CapturedModelProbe.ts | main-management-original | Stage1 18560db74a46 | 212 / 800 |
| src/features/runtime-provider-management/main/adapters/output/CapturedProviderOAuth.ts | main-management-original | Stage1 01f58d8357f1 | 757 / 800 |
| src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderManagementClient.ts | main-management-original | Stage1 59f5036e6eef | 700 / 800 |
| src/features/agent-backend/main/composition/recoverCapturedHost.ts | main-original-startup | Stage1 807b2b7cf564 | 114 / 800 |
| src/main/ipc/agentBackend.ts | main-shell | Stage1 40f90847ac4e | 792 / 800 |
| packages/legacy-agent-host/src/management/CredentialCommandOwner.ts | management-codecs | Stage1 9f8fe2ab55d5 | 303 / 800 |
| packages/legacy-agent-host/src/management/OAuthOperationOwner.ts | management-codecs | Stage1 9c668e4da511 | 735 / 800 |
| packages/legacy-agent-host/src/management/captureExtensionRoots.ts | management-codecs | Stage1 3254969675ca | 130 / 800 |
| packages/legacy-agent-host/src/management/commandIdentity.ts | management-codecs | Stage1 75c629011623 | 14 / 800 |
| packages/legacy-agent-host/src/management/contracts.ts | management-codecs | Stage1 e533b66ea059 | 191 / 800 |
| packages/legacy-agent-host/src/adapters/providers/MemberProvider.ts | native-protected-observations | Stage1 d411737a5cb4 | 82 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeCoordinationProbe.ts | native-protected-observations | Stage1 96a7bec05ae0 | 433 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeLocalModelReadiness.ts | native-protected-observations | Stage1 07883c05b4be | 399 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeMemberProvider.ts | native-protected-observations | Stage1 046fa413d990 | 516 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2CredentialScope.ts | native-protected-observations | Stage1 6e239e2a71b2 | 386 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2EmbeddedMemberProvider.ts | native-protected-observations | Stage1 88fdd63560c3 | 792 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2ManagementHost.ts | native-protected-observations | Stage1 46524159adf6 | 427 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2MemberProvider.ts | native-protected-observations | Stage1 90e199180092 | 798 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2ModelProbe.ts | native-protected-observations | Stage1 f7b77d952180 | 626 / 800 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2SessionCredential.ts | native-protected-observations | Stage1 133d09743c27 | 112 / 800 |
| src/features/runtime-provider-management/contracts/api.ts | oauth-completion | Stage1 66ba6ed94a49 | 112 / 800 |
| src/features/runtime-provider-management/core/application/runtimeProviderManagementUseCases.ts | oauth-completion | Stage1 e78be563e87c | 98 / 800 |
| src/features/runtime-provider-management/main/adapters/input/registerRuntimeProviderManagementIpc.ts | oauth-completion | Stage1 c6e1ec3ab16f | 750 / 800 |
| src/features/runtime-provider-management/main/adapters/output/withCapturedClaudeAuthentication.ts | oauth-completion | Stage1 0cb652f859af | 364 / 800 |
| src/features/runtime-provider-management/main/composition/createRuntimeProviderManagementFeature.ts | oauth-completion | Stage1 017399a48a4e | 219 / 800 |
| src/features/runtime-provider-management/preload/createRuntimeProviderManagementBridge.ts | oauth-completion | Stage1 90de36f60943 | 181 / 800 |
| src/features/runtime-provider-management/renderer/hooks/maskRuntimeProviderStateForScope.ts | oauth-completion | Stage1 06b49514afdf | 64 / 800 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderConnectionUi.ts | oauth-completion | Stage1 a02dffcdef16 | 42 / 800 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderManagementTypes.ts | oauth-completion | Stage1 bb49582fd7b3 | 29 / 800 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderOnboardingInternals.ts | oauth-completion | Stage1 03653b802263 | 151 / 800 |
| src/features/runtime-provider-management/renderer/hooks/useRuntimeProviderManagement.ts | oauth-completion | Stage1 11eb65c1083d | 2010 / 2010 |
| src/features/runtime-provider-management/renderer/hooks/useRuntimeProviderOnboarding.ts | oauth-completion | Stage1 f516a9d382d4 | 796 / 800 |
| src/features/runtime-provider-management/renderer/ui/RuntimeProviderOnboardingView.tsx | oauth-completion | Stage1 3a92ced96578 | 785 / 800 |
| src/features/runtime-provider-management/renderer/ui/RuntimeProviderSupplementalStatus.tsx | oauth-completion | Stage1 6bc391f5e775 | 80 / 800 |
| src/features/runtime-provider-management/main/infrastructure/FileProviderOAuthIntentStore.ts | oauth-intent | Stage1 a211bb3f8b14 | 162 / 800 |
| packages/legacy-agent-host/src/composition/CapturedInteractionPreview.ts | preview-outward | Stage1 5b5b48a87bc7 | 227 / 800 |
| packages/legacy-agent-host/src/composition/ProviderManagementCoordinator.ts | probe-and-management | Stage1 827a261688d6 | 765 / 800 |
| packages/legacy-agent-host/src/composition/ProviderModelProbePreparation.ts | probe-and-management | Stage1 e55795dcfd06 | 166 / 800 |
| packages/legacy-agent-host/src/composition/openCodeProbeAccount.ts | probe-and-management | Stage1 d8348b72bd58 | 220 / 800 |
| packages/legacy-agent-host/src/composition/preflightNativeMemberModel.ts | probe-and-management | Stage1 29976e488ccd | 140 / 800 |
| packages/legacy-agent-host/src/composition/prepareTeamModelReadiness.ts | probe-and-management | Stage1 180fd11f72f6 | 777 / 800 |
| packages/legacy-agent-host/src/composition/savedTeamModelProbe.ts | probe-and-management | Stage1 fb2cd6d64cdc | 265 / 800 |
| packages/legacy-agent-host/src/management/ModelProbeOwner.ts | probe-and-management | Stage1 a169104b6324 | 646 / 800 |
| packages/legacy-agent-host/src/management/commandRecords.ts | probe-and-management | Stage1 f7e6e99bebfb | 330 / 800 |
| packages/legacy-agent-host/src/management/profile.ts | probe-and-management | Stage1 ccefb500c16a | 129 / 800 |
| packages/legacy-agent-host/src/composition/CreateTeamLaunchCoordinator.ts | role-and-capture | Stage1 925d3293452f | 487 / 800 |
| packages/legacy-agent-host/src/composition/captureCreateTeamDraft.ts | role-and-capture | Stage1 0bb36b4d5333 | 159 / 800 |
| packages/legacy-agent-host/src/composition/captureLiveRosterMember.ts | role-and-capture | Stage1 89cf75a520df | 304 / 800 |
| packages/legacy-agent-host/src/composition/captureRuntimeProcessOrigin.ts | role-and-capture | Stage1 aa9e3dd69d55 | 78 / 800 |
| packages/legacy-agent-host/src/composition/capturedRuntimeMcpRecipes.ts | role-and-capture | Stage1 b3f03e346941 | 280 / 800 |
| packages/legacy-agent-host/src/composition/createMemberEntry.ts | role-and-capture | Stage1 48e6e6ca24e0 | 109 / 800 |
| packages/legacy-agent-host/src/composition/liveRuntimeCaptureSchema.ts | role-and-capture | Stage1 3ee5a8c31e40 | 27 / 800 |
| packages/legacy-agent-host/src/composition/nativeMemberRuntimeCapture.ts | role-and-capture | Stage1 4d32a46c04db | 148 / 800 |
| packages/legacy-agent-host/src/composition/runtimeCaptureSource.ts | role-and-capture | Stage1 46f65a4e1d2f | 548 / 800 |
| packages/legacy-agent-host/src/composition/runtimeProfile.ts | role-and-capture | Stage1 494b0e7ce5a6 | 262 / 800 |
| packages/legacy-agent-host/src/composition/runtimeRecipe.ts | role-and-capture | Stage1 01985ea2d040 | 59 / 800 |
| packages/legacy-agent-host/src/composition/runtimeSourceProcessOrigin.ts | role-and-capture | Stage1 5c72ca4a21c5 | 41 / 800 |
| packages/legacy-agent-host/src/composition/teamModelProbeRecipe.ts | role-and-capture | Stage1 0f0e487a78d1 | 192 / 800 |
| packages/legacy-agent-host/src/composition/createRuntimeMemberProviderFactory.ts | selected-effects | Stage1 6c7b658864ff | 488 / 800 |
| packages/legacy-agent-host/src/composition/createRuntimeNativeMemberCreation.ts | selected-effects | Stage1 335b5dbc03ef | 289 / 800 |
| packages/legacy-agent-host/src/composition/createRuntimeTeamLaunch.ts | selected-effects | Stage1 7159f5105bf5 | 196 / 800 |
| packages/legacy-agent-host/src/composition/executeCapturedRuntimeControl.ts | selected-effects | Stage1 6b7405fff6ee | 364 / 800 |
| packages/legacy-agent-host/src/composition/executeLiveRosterMembership.ts | selected-effects | Stage1 28448e28944f | 534 / 800 |
| packages/legacy-agent-host/src/composition/executeMemberAction.ts | selected-effects | Stage1 3a285d73785d | 348 / 800 |
| packages/legacy-agent-host/src/composition/executeNativeMemberAction.ts | selected-effects | Stage1 722a2c301359 | 236 / 800 |
| packages/legacy-agent-host/src/composition/executeRuntimeLaunch.ts | selected-effects | Stage1 ac32bebcf2c9 | 354 / 800 |
| packages/legacy-agent-host/src/skills/CapturedSkillRoots.ts | skills-codecs | Stage1 b94a49c6fdb9 | 92 / 800 |
| packages/legacy-agent-host/src/skills/SkillCoordinator.ts | skills-codecs | Stage1 5f3bf3e48ef6 | 426 / 800 |
| packages/legacy-agent-host/src/skills/contracts.ts | skills-codecs | Stage1 2559fa1a171f | 64 / 800 |
| packages/legacy-agent-host/src/skills/skillRecords.ts | skills-codecs | Stage1 5b45aa4e147a | 98 / 800 |
| src/main/services/extensions/skills/CapturedSkills.ts | skills-codecs | Stage1 541dee861054 | 373 / 800 |
| packages/legacy-agent-host/src/adapters/profile/FileRuntimeSourceIndex.ts | source-bridge | Stage1 fd7a855b7ece | 237 / 800 |
| packages/legacy-agent-host/src/composition/RuntimeSourceIndex.ts | source-bridge | Stage1 e9c733bd5873 | 754 / 800 |
| packages/legacy-agent-host/src/composition/createHostProviderManagementComposition.ts | source-bridge | Stage1 07a6ca89c88c | 101 / 800 |
| packages/legacy-agent-host/src/composition/createRuntimeSourceMethods.ts | source-bridge | Stage1 404d35f2cd9d | 54 / 800 |
| packages/legacy-agent-host/src/composition/runtimeSourceContracts.ts | source-bridge | Stage1 c50550eb815a | 186 / 800 |
| packages/legacy-agent-host/src/composition/runtimeSourceGrantAuthority.ts | source-bridge | Stage1 c330a28daea7 | 216 / 800 |
| packages/legacy-agent-host/src/composition/runtimeSourceQualification.ts | source-bridge | Stage1 fb25a317426e | 54 / 800 |
| packages/legacy-agent-host/src/composition/verifyRuntimeSourceCandidate.ts | source-bridge | Stage1 b08299f6d342 | 143 / 800 |
| src/features/agent-backend/main/composition/DesktopBackendManagementTargets.ts | source-bridge | Stage1 dd5d018042ea | 133 / 800 |
| src/features/agent-backend/main/infrastructure/CapturedRuntimeSources.ts | source-bridge | Stage1 1b4a0d621cdd | 179 / 800 |
| src/features/agent-backend/main/infrastructure/capturedRuntimeSourceGrant.ts | source-bridge | Stage1 cd7d60d2b555 | 47 / 800 |
| src/features/agent-backend/main/application/BackendOwnerRouter.ts | startup-mode-forwarding | Stage1 8bb3743b15cb | 693 / 800 |
| packages/legacy-agent-host/src/cli.ts | startup-originals | Stage1 b352c52560cb | 66 / 800 |
| packages/legacy-agent-host/src/composition/TeamHost.ts | startup-originals | Stage1 e8dc1da3e8cb | 701 / 800 |
| packages/legacy-agent-host/src/composition/readProfile.ts | startup-originals | Stage1 7fe16d5e9aef | 9 / 800 |
| packages/legacy-agent-host/src/composition/teamHostProfile.ts | startup-originals | Stage1 5a3339cc0e23 | 30 / 800 |
| src/features/agent-backend/main/composition/DesktopBackendFeature.ts | startup-originals | Stage1 c4e0f12ed8e4 | 764 / 800 |
| src/features/agent-backend/main/composition/createCapturedHostClient.ts | startup-originals | Stage1 b35e45241edd | 12 / 800 |
| src/features/agent-backend/main/infrastructure/CapturedHostClient.ts | startup-originals | Stage1 5f388bbd7019 | 800 / 800 |
| src/features/agent-backend/main/infrastructure/selectedHostProfile.ts | startup-originals | Stage1 d65d5ec76b7b | 149 / 800 |
| packages/legacy-agent-host/src/contracts.ts | startup-wire | Stage1 5d5743e8728f | 169 / 800 |
| packages/legacy-agent-host/src/index.ts | startup-wire | Stage1 755158699496 | 330 / 800 |
| src/features/agent-backend/main/infrastructure/CapturedWindowsRuntimeSources.ts | windows-original-source | Stage1 baf4771a1811 | 385 / 800 |
| src/features/agent-backend/main/infrastructure/capturedWindowsSourceAssociation.ts | windows-original-source | Stage1 9f9e49fe01a8 | 131 / 800 |

## edit-config

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/package.json | startup-originals | Stage1 97e1f6fba483 | 320 |

## new-test

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/tests/opencode-profile-identity-codecs.test.ts | foundation-finite-controls | Stage1 new | — |
| packages/legacy-agent-host/tests/opencode-profile-identity-preparation.test.ts | foundation-finite-controls | Stage1 new | — |
| packages/legacy-agent-host/tests/opencode-profile-identity-store.test.ts | foundation-finite-controls | Stage1 new | — |

## edit-test

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/tests/autonomous-goal-controls.test.ts | goal-two-view-controls | Goal b3ccbfaddbeb | 192 |
| packages/legacy-agent-host/tests/autonomous-goal-evidence.test.ts | goal-two-view-controls | Goal 592d4e07a537 | 143 |
| packages/legacy-agent-host/tests/autonomous-goal-intake.test.ts | goal-two-view-controls | Goal 52572875c592 | 18 |
| packages/legacy-agent-host/tests/autonomous-goal-isolation.test.ts | goal-two-view-controls | Goal 9428e249373f | 46 |
| packages/legacy-agent-host/tests/autonomous-goal-restore.test.ts | goal-two-view-controls | Goal 3d871045791f | 105 |
| packages/legacy-agent-host/tests/fixtures/autonomous-goal-host.ts | goal-two-view-controls | Goal 536702f10fe2 | 308 |
| packages/legacy-agent-host/tests/captured-runtime-mcp-recipes.test.ts | host-finite-controls | Stage1 24e865c060a2 | 567 |
| packages/legacy-agent-host/tests/management-command-store.test.ts | host-finite-controls | Stage1 938b09942e5e | 264 |
| packages/legacy-agent-host/tests/management-credentials.test.ts | host-finite-controls | Stage1 9aae9f724352 | 666 |
| packages/legacy-agent-host/tests/management-identity.test.ts | host-finite-controls | Stage1 7b76416e5d25 | 32 |
| packages/legacy-agent-host/tests/management-model-probe-original.test.ts | host-finite-controls | Stage1 b52dc9567357 | 560 |
| packages/legacy-agent-host/tests/management-model-probe.test.ts | host-finite-controls | Stage1 548c3f45a999 | 979 |
| packages/legacy-agent-host/tests/management-oauth-durable-cleanup.test.ts | host-finite-controls | Stage1 5d312a8e55db | 201 |
| packages/legacy-agent-host/tests/management-oauth.test.ts | host-finite-controls | Stage1 47e33783ba48 | 1371 |
| packages/legacy-agent-host/tests/opencode-local-readiness-currentness.test.ts | host-finite-controls | Stage1 130053793b44 | 244 |
| packages/legacy-agent-host/tests/opencode-model-probe.test.ts | host-finite-controls | Stage1 e71fc034dec2 | 170 |
| packages/legacy-agent-host/tests/opencode-probe-account-currentness.test.ts | host-finite-controls | Stage1 0fc009a9f45c | 159 |
| packages/legacy-agent-host/tests/opencode-v2-model-probe.test.ts | host-finite-controls | Stage1 b75d9ae16a31 | 548 |
| packages/legacy-agent-host/tests/runtime-source-native-identity.test.ts | host-finite-controls | Stage1 eaf21d42dc20 | 994 |
| packages/legacy-agent-host/tests/runtime-source-probe-origins.test.ts | host-finite-controls | Stage1 e757868741c2 | 212 |
| packages/legacy-agent-host/tests/runtime-source-process-selections.test.ts | host-finite-controls | Stage1 126e66a45224 | 294 |
| packages/legacy-agent-host/tests/runtime-source-selection.test.ts | host-finite-controls | Stage1 0671cc0b670a | 880 |
| packages/legacy-agent-host/tests/runtime-team-host.test.ts | host-finite-controls | Stage1 4233f02190fb | 5302 |
| packages/legacy-agent-host/tests/runtime-worktree-capture.test.ts | host-finite-controls | Stage1 11d964d1d12e | 704 |
| packages/legacy-agent-host/tests/saved-team-model-probe.test.ts | host-finite-controls | Stage1 b2460bfd7620 | 2153 |
| packages/legacy-agent-host/tests/team-create-launch.test.ts | host-finite-controls | Stage1 7ec8f5016a2d | 1080 |
| packages/legacy-agent-host/tests/team-launch.test.ts | host-finite-controls | Stage1 0f26bab09e48 | 991 |
| packages/legacy-agent-host/tests/windows-finite-process-routing.test.ts | host-finite-controls | Stage1 00eaa6c453a9 | 165 |
| packages/legacy-agent-host/tests/windows-provider-routing.test.ts | host-finite-controls | Stage1 7ec8646c9dd6 | 92 |
| test/features/agent-backend/capturedHostClient.test.ts | main-finite-controls | Stage1 80090abf4cd1 | 1255 |
| test/features/agent-backend/capturedHostCustodyDeadline.test.ts | main-finite-controls | Stage1 25f9508c704f | 182 |
| test/features/agent-backend/capturedOpenCodeLaunchTransfer.test.ts | main-finite-controls | Stage1 06bf002c5933 | 262 |
| test/features/agent-backend/capturedProviderManagement.test.ts | main-finite-controls | Stage1 b8658873848c | 172 |
| test/features/agent-backend/capturedRuntimeSourceNativeAdmission.test.ts | main-finite-controls | Stage1 7357dd45eedc | 154 |
| test/features/agent-backend/capturedWindowsSelection.test.ts | main-finite-controls | Stage1 336882d6e9ae | 478 |
| test/features/agent-backend/capturedWindowsSourceHistory.test.ts | main-finite-controls | Stage1 38de72f95a4e | 343 |
| test/features/agent-backend/capturedWindowsSourcePending.test.ts | main-finite-controls | Stage1 1ff48096cf52 | 86 |
| test/features/agent-backend/desktopTeamPreparation.test.ts | main-finite-controls | Stage1 b94c09db0674 | 265 |
| test/features/agent-backend/recoverCapturedHost.test.ts | main-finite-controls | Stage1 cd6e11fa414f | 255 |
| test/features/agent-backend/skillsManagementTransport.test.ts | main-finite-controls | Stage1 3ad6ef2a45d6 | 35 |
| test/features/runtime-provider-management/capturedManagementClient.test.ts | main-oauth-management-controls | Stage1 ac93f535de2b | 1112 |
| test/features/runtime-provider-management/capturedModelProbe.test.ts | main-oauth-management-controls | Stage1 abeab2da80ad | 220 |
| test/features/runtime-provider-management/capturedProviderCredentials.test.ts | main-oauth-management-controls | Stage1 fdb19cfad0e2 | 51 |
| test/features/runtime-provider-management/capturedProviderOAuth.test.ts | main-oauth-management-controls | Stage1 2397f7d4141c | 1581 |
| test/features/runtime-provider-management/fileProviderOAuthIntentStore.test.ts | main-oauth-management-controls | Stage1 47eef673778a | 408 |
| test/features/runtime-provider-management/nativeStatusIpcAuthority.test.ts | main-oauth-management-controls | Stage1 084e65857cee | 151 |
| test/renderer/features/runtime-provider-management/RuntimeProviderOnboardingView.test.ts | renderer-completion-controls | Stage1 03ed2663cee8 | 691 |
| test/renderer/features/runtime-provider-management/useRuntimeProviderManagement.test.ts | renderer-completion-controls | Stage1 3b385bb04a07 | 6249 |
| test/renderer/features/runtime-provider-management/useRuntimeProviderOnboarding.test.ts | renderer-completion-controls | Stage1 0412f0596f4f | 1215 |
| test/renderer/features/runtime-provider-management/RuntimeProviderManagementPanelView.test.ts | renderer-required-state-fixture | Stage1 da2e37eab244 | 5126 |

## edit-native-test

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/tests/native-mixed-host.native.ts | actual-inline-producers | Stage1 0ec6a27e6347 | 1010 |
| packages/legacy-agent-host/tests/native-opencode-host.native.ts | actual-inline-producers | Stage1 f071bccc2e51 | 1069 |
| packages/legacy-agent-host/tests/opencode-v2-embedded-host.native.ts | actual-inline-producers | Stage1 d565fcfd479f | 524 |

## read-only

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| docs/FEATURE_ARCHITECTURE_STANDARD.md | 00-policies | Stage1 3f436d13f988 | 499 |
| scripts/ci/check-source-file-size.mjs | 00-policies | Stage1 65775f788947 | 231 |
| scripts/ci/source-file-size-baseline.json | 00-policies | Stage1 fa084694601d | 144 |
| docs/plans/provider-migration/frontend-parity-audit-2026-11-27.md | 01-published-boundaries | Stage1 f71c5655106c | 1129 |
| docs/plans/provider-migration/native-file-witness-protection-plan.md | 01-published-boundaries | Stage1 588955fa9168 | 489 |
| docs/plans/provider-migration/oauth-original-handoff-supplement.md | 01-published-boundaries | Stage1 637f27022ec0 | 52 |
| docs/plans/provider-migration/oauth-start-fingerprint-plan.md | 01-published-boundaries | Stage1 2c58ba35a328 | 201 |
| docs/plans/provider-migration/opencode-auth-progress-fingerprint-plan.md | 01-published-boundaries | Stage1 95f8dd5d527d | 95 |
| packages/legacy-agent-host/src/management/identity.ts | 02-crypto-boundaries | Stage1 b255d1d644b8 | 28 |
| packages/legacy-agent-host/src/management/openCodeV2AuthWitness.ts | 02-crypto-boundaries | Stage1 a976a46da516 | 29 |
| packages/legacy-agent-host/src/management/openCodeV2CredentialRecord.ts | 02-crypto-boundaries | Stage1 acc0fb95a230 | 52 |
| packages/legacy-agent-host/src/management/secretFingerprint.ts | 02-crypto-boundaries | Stage1 812e591377a6 | 98 |
| packages/legacy-agent-host/src/runtime/identity.ts | 02-crypto-boundaries | Stage1 e2b5fc621663 | 35 |
| packages/legacy-agent-host/src/adapters/profile/ProfileWriterLease.ts | 03-bootstrap | Stage1 761cfba79bd4 | 72 |
| packages/legacy-agent-host/src/owned-process/readCapturedProfile.ts | 03-bootstrap | Stage1 170a541781c1 | 20 |
| src/features/agent-backend/main/infrastructure/loadDesktopBackendDescriptor.ts | 03-bootstrap | Stage1 ae6064b2439b | 321 |
| packages/legacy-agent-host/src/composition/applyOpenCodeRuntimeSource.ts | 04-source-bridge | Stage1 958e53a9d61c | 55 |
| packages/legacy-agent-host/src/composition/launchConfiguration.ts | 05-recipe-and-material | Stage1 65c84872770d | 151 |
| packages/legacy-agent-host/src/adapters/team/TeamOwnerStore.ts | 06-cold-restore | Stage1 181a1ac99ee5 | 254 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeConfigurationSource.ts | 09-native-consumers | Stage1 6cdfd79060e7 | 303 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeReadinessOrigin.ts | 09-native-consumers | Stage1 719d06ecda45 | 291 |
| packages/legacy-agent-host/src/adapters/providers/OpenCodeV2SelectedFileKey.ts | 09-native-consumers | Stage1 cc5c60873f3e | 551 |
| packages/legacy-agent-host/src/composition/HostInteractionControls.ts | 11-extra-outward-joins | Stage1 fe2fbac56aae | 94 |
| packages/legacy-agent-host/src/composition/scheduledRunCapture.ts | 12-excluded-current-branch | Stage1 87ba64ee70f3 | 132 |
| packages/legacy-agent-host/src/team-launch/launchPreparation.ts | byte-limit-owners | Stage1 ed8699388b8f | 191 |
| packages/legacy-agent-host/src/team-launch/launchReadiness.ts | byte-limit-owners | Stage1 41c00a77d21a | 442 |
| packages/legacy-agent-host/src/team-launch/liveRosterMembership.ts | byte-limit-owners | Stage1 6ad18f7477d1 | 431 |
| packages/legacy-agent-host/src/team-launch/memberActions.ts | byte-limit-owners | Stage1 6869f971fbf5 | 504 |
| packages/legacy-agent-host/src/team-launch/nativeLaunchAddition.ts | byte-limit-owners | Stage1 e3f7b62499ed | 150 |
| packages/legacy-agent-host/src/team-launch/worktreePreparation.ts | byte-limit-owners | Stage1 5024657d62f7 | 149 |
| src/main/index.ts | ipc-scope-issuer | Stage1 274205d40afa | 3651 |
| src/features/runtime-provider-management/contracts/index.ts | oauth-preserved-callers | Stage1 a20faaa7988e | 16 |
| src/features/runtime-provider-management/contracts/types.ts | oauth-preserved-callers | Stage1 5cb5e5f37263 | 795 |
| src/features/runtime-provider-management/core/application/RuntimeProviderManagementPort.ts | oauth-preserved-callers | Stage1 185ea59ff1a7 | 43 |
| src/features/runtime-provider-management/main/infrastructure/AgentTeamsRuntimeProviderManagementCliClient.ts | oauth-preserved-callers | Stage1 0633b1dd7300 | 2586 |
| src/features/runtime-provider-management/main/infrastructure/providerSetupDiagnostics.ts | oauth-preserved-callers | Stage1 94317a80d61e | 79 |
| src/features/runtime-provider-management/renderer/RuntimeProviderManagementPanel.tsx | oauth-preserved-callers | Stage1 d55282cf20ad | 308 |
| src/features/runtime-provider-management/renderer/RuntimeProviderOnboardingDialog.tsx | oauth-preserved-callers | Stage1 451b879472d7 | 119 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderConnectInput.ts | oauth-preserved-callers | Stage1 d1b5c32367d0 | 79 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderConnectionTelemetry.ts | oauth-preserved-callers | Stage1 c6cbbb42e62b | 61 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderDirectoryCatalogPolicy.ts | oauth-preserved-callers | Stage1 f6aa571b853b | 171 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderManagementInternals.ts | oauth-preserved-callers | Stage1 5024eda9ca51 | 109 |
| src/features/runtime-provider-management/renderer/hooks/useRuntimeProviderProjectContext.ts | oauth-preserved-callers | Stage1 33744a0abc54 | 35 |
| src/features/runtime-provider-management/renderer/hooks/useRuntimeProviderQuickConnect.ts | oauth-preserved-callers | Stage1 2b5307c204f1 | 303 |
| src/features/runtime-provider-management/renderer/ui/RuntimeProviderManagementPanelView.tsx | oauth-preserved-callers | Stage1 326bbe1ec2e8 | 2435 |
| packages/legacy-agent-host/src/adapters/providers/FileManagementCommandStore.ts | original-and-excluded | Stage1 5311cc377060 | 242 |
| packages/legacy-agent-host/src/adapters/providers/WindowsCapturedProcess.ts | original-and-excluded | Stage1 b63b0c2b97bc | 179 |
| packages/legacy-agent-host/src/adapters/providers/capturedNativeProcessFactory.ts | original-and-excluded | Stage1 6eed54e3253a | 26 |
| packages/legacy-agent-host/src/adapters/runtime/FileRuntimeStore.ts | original-and-excluded | Stage1 60873a7a750a | 325 |
| packages/legacy-agent-host/src/adapters/team-registry/FileTeamRegistryStore.ts | original-and-excluded | Stage1 10d3c80f150d | 129 |
| packages/legacy-agent-host/src/extensions/ExtensionMutationOwner.ts | original-and-excluded | Stage1 b8bdd3353aa4 | 216 |
| packages/legacy-agent-host/src/extensions/NativeExtensionCoordinator.ts | original-and-excluded | Stage1 4d74163d36cf | 247 |
| packages/legacy-agent-host/src/extensions/extensionRecords.ts | original-and-excluded | Stage1 3785a6a4940c | 32 |
| packages/legacy-agent-host/src/management/ManagementResourceFence.ts | original-and-excluded | Stage1 303cca9973a6 | 33 |
| packages/legacy-agent-host/src/owned-process/HostWindowsLaunch.ts | original-and-excluded | Stage1 febc16323b68 | 582 |
| packages/legacy-agent-host/src/runtime/RuntimeOwner.ts | original-and-excluded | Stage1 6cac6b1afecd | 780 |
| packages/legacy-agent-host/src/skills/SkillFilesystem.ts | original-and-excluded | Stage1 4873c4290c64 | 304 |
| packages/legacy-agent-host/src/skills/skillPolicy.ts | original-and-excluded | Stage1 241a083ee290 | 186 |
| package.json | qualification-configuration | Stage1 dd478ed90175 | 585 |
| packages/legacy-agent-host/tsconfig.json | qualification-configuration | Stage1 9fad9f8a73e1 | 19 |
| packages/legacy-agent-host/tsconfig.test.json | qualification-configuration | Stage1 65edbd94041b | 9 |
| tsconfig.legacy-agent-host-scripts.json | qualification-configuration | Stage1 555313dbd31e | 22 |
| src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness.ts | readiness-private-source | Stage1 981923f39111 | 758 |
| src/features/agent-backend/main/infrastructure/CapturedReadinessOrigin.ts | readiness-private-source | Stage1 09357319e927 | 561 |

## read-test

| Exact path | Owner / join | Review original | Lines / cap |
|---|---|---|---|
| packages/legacy-agent-host/tests/management-secret-fingerprint.test.ts | preserved-controls | Stage1 4348057f8b01 | 90 |
| packages/legacy-agent-host/tests/opencode-v1-version-host.native.ts | preserved-controls | Stage1 063b144d3e2c | 488 |
| packages/legacy-agent-host/tests/opencode-v2-captured-mcp.native.ts | preserved-controls | Stage1 f7495144a95d | 329 |
| packages/legacy-agent-host/tests/opencode-v2-credential-scope.test.ts | preserved-controls | Stage1 8b6e44ff0c05 | 680 |
| packages/legacy-agent-host/tests/opencode-v2-permission-lifecycle.native.ts | preserved-controls | Stage1 4779c051180f | 605 |
| packages/legacy-agent-host/tests/profile-writer.test.ts | preserved-controls | Stage1 9a9acaefdae4 | 87 |
| packages/legacy-agent-host/tests/runtime-open-diagnostic.test.ts | preserved-controls | Stage1 72ec14a748dd | 980 |
| packages/legacy-agent-host/tests/secret-fingerprint-capacity.test.ts | preserved-controls | Stage1 fe63a6f6a2b1 | 83 |
| test/features/agent-backend/capturedTeamPreparation.test.ts | readiness-private-controls | Stage1 a24a4fe81216 | 1132 |
| test/features/agent-backend/desktopOpenCodeReadinessEnvironment.test.ts | readiness-private-controls | Stage1 2076083d50f7 | 58 |
| test/features/agent-backend/draftModelProbeTransport.test.ts | readiness-private-controls | Stage1 347cc8e48d3e | 173 |
| test/features/agent-backend/hostProjectDefinitionReadiness.test.ts | readiness-private-controls | Stage1 484e7786e14e | 168 |
| src/features/runtime-provider-management/renderer/hooks/runtimeProviderManagementInternals.test.ts | selector-controls | Stage1 59c1a075a1e1 | 60 |

## Application and evidence order

Publish the complete source-reviewed plan through normal checked docs-only workflow before adding tests/implementation. Apply bounded phases from QUALIFICATION-GATES-r3.md. Before each phase re-read actual then-current blobs and reconcile concrete incoming hunks; do not replace a whole file from selectedOriginal. The JSON reason field names each owning contract.

QUALIFICATION-COMMANDS-r2.txt expands the exact finite component cohorts. Actual schema/type/unit/native/timing outcomes must be recorded separately against the resulting tree. Historical reviews or CI do not transfer runtime PASS.
