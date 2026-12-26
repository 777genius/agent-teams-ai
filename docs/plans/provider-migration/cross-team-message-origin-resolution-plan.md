# Cross-Team message origin resolution

Baseline: PR #982, `b49eb4bf00bc7f6d3b06b26d60843dafee37dd7c`.
Status: R1 and independent R2 approved. The original 19-case transport suite now
passes with the approved 256 MiB V8 old-space limit after reproducing eight
targeted baseline failures. The companion attempt was interrupted before case
results; complete Desktop E2E remains a separate, unresolved gate.

## Consumer boundary and intended behavior

At baseline, `remapHostCrossTeamMessages` selected the first connection matching a
resource reference, or a supplied handle alone. It did not independently bind
that endpoint to the currently selected Team's owner and original resource.
An inconsistent or ambiguous descriptor snapshot can therefore create a live
navigation key and Reply destination from an origin that should remain inert.

Current Main producers also protect this boundary: Team resource references
derive from the owner fingerprint and scope, and handle registration refuses
owner/scope rebinding. The negative descriptor cases below are consumer boundary
regressions, not proof of a supported handle-rebinding flow or an authorization
bypass. Cross-Team mutation keeps its independent original-pair admission.

Require exactly one selected binding with a nonempty owner reference. Resolve
each retained message endpoint only among bindings of that owner whose resource
reference matches the retained origin. When the origin includes a handle, that
handle must also match. Publish a navigation key only for one matching binding;
do not fall back from a contradictory explicit handle to another resource match.

Preserve canonical names, conversation identity, original message bytes apart
from existing task-reference qualification, and the ordinary unresolved-reference
representation. Missing, foreign or ambiguous origins have no active Reply or
cross-Team navigation target. No legacy lookup or new dispatch is introduced.

## Project contexts and ambiguity

`DesktopBackendFeature.listBindings` already restricts descriptors to the current
context and derives the resource reference from the complete captured scope.
Different project scopes therefore remain distinct even when display names
match. Multiple handles may describe the same original scope: a retained explicit
handle can disambiguate those aliases, while a resource-only ambiguous origin
must not select whichever descriptor happens to be first. The correction does
not choose a project, logical Team, successor or replacement owner.

## Scope, tests and review

Owned files are the existing remapper, `hostCrossTeamTransport.test.ts`, and this
plan. The separate #1318 owner retains `createHostCrossTeamApi.ts` and its routing
fixtures. No Goal/DO, Mac, Host protocol or lifecycle change is included.

Extend the existing transport suite with finite descriptor cases: valid
resource-only and explicit handles, another project scope, an explicit alias,
missing/ambiguous selection, missing owner, foreign owner, mismatched resource,
missing endpoint, unmatched explicit handle, and ambiguous endpoint bindings.
Assert navigation, task URLs, encoded summary references and structured task refs,
plus the actual `capturedCrossTeamReply` consumer. Preserve message identity and
content provenance. Existing positive and empty-binding controls remain intact.

Root runs the actual baseline before the production edit, then the full original
suite after the minimal correction. Use pinned Node 24.21.0, original Vitest
configuration/fork/deadlines and serialized heavy jobs. Independent R2 reviews
the final source/test diff; typing and publication remain root-owned. No native
execution or Desktop E2E claim follows from these pure transport cases.

## Executed baseline and size

The original full transport file ran with unchanged production: 19 cases,
11 PASS / 8 targeted FAIL, zero skips, 4.768 seconds. Failures were exactly the
missing/ambiguous selection, missing/foreign owner, mismatched resource and
ambiguous endpoint cases. The original code, input hashes and deadlines stayed
unchanged. Two initial post-fix attempts were interrupted as recorded below;
the later approved smaller-heap attempt passed all 19 cases.

The formatted production correction adds six net lines to the original 56-line
file. The existing test file gains 152 lines, including imports and the fourteen
table cases. Complexity 2/10; expected reliability 9/10; confidence in the consumer
boundary correction 9/10. Complete E2E and current-source qualification remain
separate gates.

## Earlier interrupted execution attempts

Both early attempts used pinned Node 24.21.0, the original Vitest configuration,
default fork and unchanged deadlines, with one worker and serialized execution.
The five-file cohort comprised transport, project routing, reply routing,
reply/send and outbox paging. The narrower attempt kept only the unchanged
19-case transport file. Neither attempt produced test-case results or an
assertion failure; pnpm exited 1 after reporting that Vitest was killed by
SIGKILL. Neither reached GREEN.

| Attempt | Duration | Global OOM counter | Measured single-child high-water RSS | Result |
| --- | ---: | --- | ---: | --- |
| Five-file cohort | 36.493 s | 253 to 254 | 149,364 KiB | SIGKILL before test-case results |
| Transport file only | 14.429 s | 256 to 257 | 138,464 KiB | SIGKILL before test-case results |

Evidence: `cross-team-final-green.json` and `.log`, plus
`cross-team-transport-final-green.json` and `.log`. The historical filenames do
not denote successful execution. Both receipts report unchanged inputs; all
eight frozen code/test files in the publication batch still match the captured
inputs of both runs. The RSS values describe the measured child high-water
mark, not the total shared environment's memory usage.

The final remapper blob is `7726a8c2532da6d57372071c8d1559f56fcae2be`; its test
blob is `47b21a5e054af5e745c4e9502fb6da427054b7e1`. R1 and independent R2 approval
remain valid, with no remaining source-review blocker. Those interrupted runs
did not qualify the correction or establish an assertion regression. The later
resource-adjusted result is recorded below; no unchanged retry was made.
Scoped typing and publication remain root-owned.

## Focused current production typing

The remapper production graph passed native TypeScript 7.0.2 with the original
root strict/noEmit options, all transitive imports and six original ambient
roots: 1,229 files, exit 0, 3.454 seconds, measured child high-water RSS
163,424 KiB. Input hashes were unchanged and the global OOM counter stayed at
264. Evidence: `cross-team-remapper-current-types-repo.json` and `.log`.

An initial config outside the project failed with TS2688 resolving `node` and
`vitest` types before checking. Placing the temporary config in the project
corrected resolution without changing its graph or options. Root owns archival
and removal of that temporary config. This qualifies only the current remapper
production import graph, not full-repository typing, test typing or runtime.

## Approved single attempt with a smaller V8 heap

R1 recommended one finite resource-adjusted attempt of the same exact 19-case
transport file. Root R2 approved the installed environment propagation and
bounded scope before execution. Keep pinned Node 24.21.0, the
original config, default isolated fork, one worker, assertions and 15-second
test deadlines. Keep the existing Go resource settings and source/test bytes.
Add only an inner `env NODE_OPTIONS=--max-old-space-size=256` wrapper around the
existing Vitest command, after the measurement runner clears outer
`NODE_OPTIONS`. Record that wrapper explicitly in the command receipt.

Installed Vitest 3.2.6 defaults to `forks`; its pool copies `process.env` into the
worker environment, and Tinypool 2.2.0 forwards that environment to
`child_process.fork`. Vitest filters ordinary `process.execArgv`, so setting
only a parent CLI heap flag would not establish the same worker limit. Neither
the original config nor this test or its setup overrides `NODE_OPTIONS` or
uses it as an assertion input. The inner environment therefore carries the
256 MiB old-space limit to both Vitest and its original fork without changing
test semantics, the import graph, pool or mocks.

This is a material heap/GC scheduling change rather than an identical retry.
It may reduce peak V8 growth but is not a total RSS cap and cannot prevent an
unrelated shared-environment OOM or limit native esbuild memory. The smaller
heap can itself exhaust or increase GC time; retain the original deadlines and
record that outcome without weakening assertions, changing pools or escalating
the limit automatically. No Desktop, native/provider invocation, extra test
execution or qualification claim follows from this recommendation.

## Executed transport qualification with the smaller heap

The approved attempt passed all 19 tests in the original transport file, with
zero failures, skips or todos: exit 0, 4.316 seconds wall time, measured child
high-water RSS 194,404 KiB. The global OOM counter stayed at 268 and all captured
inputs were unchanged. The receipt records the inner
`NODE_OPTIONS=--max-old-space-size=256` wrapper, pinned Node 24.21.0, one worker,
the original config/default fork and unchanged 15-second test deadlines.

Evidence: `cross-team-transport-heap256.json`, `.log` and `-vitest.json`.
This is an actual PASS for the fixed transport suite under that resource
profile; the two historical SIGKILL attempts remain recorded above. It does
not qualify a default-heap run, full-repository typing or complete Desktop E2E.

The five unchanged companion files for reply/send, reply routing, project
routing, outbox paging and message-page transport ran under the same resource
profile, without repeating these 19 tests. That attempt exited 1 after
7.658 seconds with Tinypool `ERR_IPC_CHANNEL_CLOSED`, before any test-case
results or Vitest results JSON. Measured child high-water RSS was 225,364 KiB;
all captured inputs were unchanged. Evidence:
`cross-team-companion-heap256.json` and `.log`.

The global OOM counter increased concurrently from 270 to 271, but that counter
and a closed IPC channel do not prove that this attempt's worker was the OOM
victim. This is an incomplete companion qualification, not an assertion
regression or a PASS. The independent 19/19 transport PASS stands. No further
companion retries are planned. Source and tests remain frozen; publication and
the separate full Host build remain root-owned.
