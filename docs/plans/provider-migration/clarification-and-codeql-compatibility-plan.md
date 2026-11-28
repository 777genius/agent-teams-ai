# Clarification identity and CodeQL source-root compatibility

Baseline: PR #982, `6a25c950293ddd33b50fd1580b1b4ca98987755c`.
Status: both narrow corrections implemented and independently reviewed; local
regression suites pass. Full current-source/native/security qualification remains open.

## Problems and intended behavior

### Deferred clarification resolution

`useTaskDetailSession.resolveClarification` may retain a click while a full task
read is loading. It currently remembers only `needsClarification`. A successor
read can replace clarification request A with request B while both still need
the user. The old click then clears B, although the user clicked for A.

Capture the original `clarificationRequestId` as well as the existing target and
require both to match before the deferred intent submits. An added, removed or
changed request identifier retires the old intent. Unchanged legacy tasks without
an identifier retain their behavior. Preserve original owner/context/read-token
checks, cancellation, the single permitted read successor, and the immediate path.

Scope: the existing hook and its integration test file. No protocol, backend,
clarification generation, Cross-Team or Goal/DO change.

### CodeQL's configured source-root identifier

The pinned CodeQL action's official SARIF fixtures use `%SRCROOT%` with relative
artifact URIs and no `originalUriBaseIds`. The collector currently rejects that
shape because it requires an explicit absolute base. SARIF permits consumers to
configure a source-root mapping; the original action invocation binds
`--source-root` to the same checkout used for the collector's Git provenance.

Accept only the exact `%SRCROOT%` identifier when the entire
`originalUriBaseIds` property is absent. Resolve it against the existing checkout
and tracked regular-Git-blob allowlist. If a map is supplied, keep the existing
strict behavior, including refusal of absent keys, malformed maps, foreign or
chained bases and inconsistent indexed/explicit references. Do not add arbitrary
base identifiers, absolute artifact URIs or driver aliases.

Scope: the existing collector and its test file. Preserve output schema, limits,
regions, source provenance, private-text exclusion and original creation flags.
No workflow, CodeQL query, finding suppression or credential identity changes.

This establishes a producer compatibility defect. Without the actual current
SARIF it does not prove the cause of all 351 attempted location omissions, nor
does it qualify or close security alert #628.

## Verification and independent review

1. Reproduce both defects through the actual hook/collector before source edits.
2. Resolve regression: same target and new, added or removed request identity must
   not submit; unchanged identity, supported read successor, cancellation and
   legacy identity absence must retain their original behavior.
3. Collector regression: project only URI/index/region fields from the pinned
   producer fixture into the existing selected-rule fixture. Check exact primary,
   related and flow coordinates and exclusion of private text/absolute paths.
   Retain strict explicit-base, unsafe/untracked-path and contradictory-reference
   controls. Run the complete existing collector test file.
4. Run the full existing task-detail session integration file using pinned Node
   24.21.0, the original Vitest configuration/fork and unchanged test deadlines.
5. Independently review the narrow diff, then use the pinned native TypeScript
   7.0.2 and applicable static checks. A focused graph check is not a full root
   gate. Local component checks are not Desktop/native E2E acceptance.
6. Publish one reviewed batch to the existing PR using the current remote parent;
   preserve other executors' source and Goal/DO ownership. Do not manually rerun
   workflows or repeat unchanged resource-failing Desktop attempts.

R1: separate frontend and collector reviewers traced their production callsites
and existing tests. Root independently inspected the deferred Resolve comparison,
collector path resolution and the pinned official SARIF URI shape.
R2: root and a separate reviewer approved each exact source/test diff. The
frontend reviewer also reviewed the collector; the collector reviewer independently
reviewed the Resolve correction. This is source review, not a formal GitHub approval.

## Executed local results

- Resolve: unchanged production reproduced two passing controls and three failing
  identity-change cases. After the five-line correction, the full original
  integration file passed **22/22**, with no skips, in 8.19 seconds. The original
  read/owner/cancellation/successor cases and deadlines remained unchanged. The
  hook is exactly 800 physical lines after repository formatting.
- CodeQL: the producer-shape baseline had **14 PASS / 1 targeted FAIL**. The full
  collector suite after the correction passed **100/100**, with no skips, in
  1.35 seconds. The source correction adds six net lines.
- Native Oxc correctness checks on the four changed code/test files, Node syntax,
  whitespace and the production source-size guard passed. No cap was raised.
- Focused strict native TypeScript 7.0.2 was attempted with the two changed
  TypeScript roots, six original ambient declaration roots and all transitive
  imports. It was killed with exit 137 after 14.398 seconds, with no diagnostics;
  the global OOM counter increased from 145 to 146. Inputs were unchanged. This
  is **not** a typecheck pass. No compiler option or imported graph was relaxed.

The new Resolve tests cover the original pending physical read, including
duplicate clicks and non-revival after cancellation. Existing full-file tests
retain successor-read coverage. Ready-state dispatch and downstream
`task.clarification` protocol/CAS semantics are outside this narrow correction.

Estimated source change: 10–20 lines across two existing files, plus focused
regressions and this plan. Complexity 2/10; expected reliability 9/10; confidence
in the two narrow corrections 9/10. Full native/security qualification remains
separate and incomplete until the original current-source runs establish it.

## Primary references

- [Pinned CodeQL action fixture](https://github.com/github/codeql-action/blob/915412ff23e8b7659517e607487dbeae018f2934/src/testdata/fingerprinting.input.sarif)
- [Pinned producer URI/self-index fixture](https://github.com/github/codeql-action/blob/915412ff23e8b7659517e607487dbeae018f2934/src/testdata/valid-sarif.sarif)
- [SARIF 2.1.0, sections 3.4.4 and 3.14.14](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html)
