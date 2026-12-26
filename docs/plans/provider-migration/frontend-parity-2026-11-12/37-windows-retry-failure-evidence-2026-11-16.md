# P08 packaged Windows Retry: retain original failure evidence

## Original observation

The B852 Windows ARM64 [job 133295289524](https://github.com/777genius/agent-teams-ai/actions/runs/43856040242/job/133295289524) passed its separate packaged V2 Host proof, then exhausted the original 10-second same-Main Retry phase. Its artifact `14230030725` (426,682 bytes, SHA-256 `74d3e6f211bc678bb9e2e8772a77830710de8805b5a2a2c111e706a8da88f5c7`) contains no final same-Main UI receipt. The outer controller reported emergency termination before the driver's final receipt write. Emergency draining is not successful product cleanup.

The exact failing Retry operation cannot be recovered from the phase-only log. Existing in-memory Retry stages and census timings were lost. Repeated CLIXML diagnostics and an untimestamped app-log error do not identify a causal operation and are not used to justify a behavior change.

## Selected narrow change

Content base: `6e4e724a719651fe2f4724f533bb5c3478e00b83` (tree `70efd93b76cfc42c4e7cfca4e5a8f6d3215dfa0e`). Change only `tools/owned-process-broker/nativeWindowsAppGate.mjs`, blob `034d2253e0649bdeb5db0b12244656446150c31c` → `a7b953e61935f6de4b1f29b534b33baaa64a9215`.

The existing synchronous failure record includes a bounded projection of already-retained Retry stages and same-phase census counts/durations. Only fixed labels and numeric counters are serialized. No process identity, path, renderer text, new clock read, snapshot, CDP operation, action, retry or timeout is added. The original failure remains authoritative and all ownership/cleanup paths stay unchanged.

Keep the original 1,024-byte UTF-8 line bound including newline. Malformed optional data or an oversized projection falls back to the original kind/phase/error record, so diagnostics cannot suppress that existing evidence. The same existing Team scoped lint already names this gate; no workflow edit is required.

Estimated change: 51 net lines in one existing file, resulting in 648 physical lines. Complexity 2/10; source confidence 9/10. Author review and independent exact-diff review accepted the bounded projection and preservation of original flow.

## Verification and remaining requirement

Syntax and forward/inverse patch checks passed. Independent supplemental checks extracted the actual pure formatter with only assert/Buffer dependencies under Node 24.22.1: 8 PASS, 0 FAIL. They cover same-phase accounting and noninterference, pre-Retry state, malformed optional data, census validation, numeric overflow, UTF-8 size fallback, exclusion of unselected identity/text, and preservation of the original record when projection throws. This is not a project, native, packaged or original pinned-run qualification.

The unchanged packaged Windows scenario still owes actual same-Main Retry, retained process identity, original Stop/neighbor behavior and product Quit on the resulting source, with its original deadlines and cleanup requirements. This change preserves evidence for that verification; it does not fix or declare the Retry scenario successful.

## PRE — original Windows runtime-open refusal, 2026-12-15

P08 baseline `1370afcff8f9983339d7a3b6ee849e60cc383f25`: packaged x64
[job 152346753449](https://github.com/777genius/agent-teams-ai/actions/runs/49485390709/job/152346753449)
returned `{ok:false,code:"hold",outcome:"unknown"}` at its first public
`runtime.open`, before peer connection or Retry. Artifact `16855789878`
(SHA-256 `3e6254dca1fd97a06524716d27723d25fe561385f86bdb8df204bae5fcb029bb`)
retains only console output and the gate receipt. Existing Host runtime-open,
Windows-launch and preparation records go to the original isolated profile's
durable `app-errors.ndjson` sink, which the gate did not retain.

Nearest fix: after original cleanup, read only that TEST profile's current and
rotated durable logs with finite byte, row, record and existing-deadline bounds;
reuse the existing closed Host decoders and add their safe projection to the
existing JSON receipt. Preserve the original failure, cleanup assertions,
actions, pins and deadlines. No provider/runtime behavior changes. Add the
helper to the existing source-freeze list. Focused existing broker Vitest tests
will verify both original log sources, rejection of unrelated/private fields,
bounded/malformed/unavailable input and diagnostic failure neutrality; run the
owning compiler, scoped lint and source-size guard. Actual packaged Windows
qualification remains required and is not replaced by these fixture checks.

The existing broker compiler's `noUncheckedIndexedAccess` additionally exposed
three existing array-index types in `decodeHostPreparationTiming.ts`. After its
unchanged array/length-three/numeric guard, narrow only those erased casts to a
three-number tuple. No decoder validation or emitted behavior changes. Include
the helper's directly executed decoder dependencies in the source-freeze list.

### POST — local diagnostic collector verification

Node 24.24.0: the existing broker test file passed **12/12** (8 added collector
cases and 4 unchanged controls); the existing preparation-decoder file passed
**12/12**. The unchanged broker compiler graph passed with
`noUncheckedIndexedAccess` still enabled. Scoped CI fast lint passed; full typed
lint of the helper and narrowed decoder passed with 0 errors (two dynamic TEST
file-path warnings and one existing decoder shadow warning). Syntax, diff check
and the source-size guard passed. The first local typed-lint attempt exhausted
the default 2 GiB heap; the bounded 4 GiB attempt completed. No lint rules,
compiler configuration, product assertions or scenario timeouts were changed.

The collector reads at most 2 MiB from each of the two fixed regular files,
checks the existing deadline and its one-second observation allowance between
bounded reads and rows, scans at most 4096 final complete rows per file, and
retains the last 128 validated observations. Truncation, missing files and
unavailability remain explicit; malformed or unrelated content and raw errors
are omitted. Existing file descriptors are closed before returning. These
checks qualify only evidence retention, not the unresolved original Windows
`runtime.open` or the subsequent Retry/Stop/Quit journey.
