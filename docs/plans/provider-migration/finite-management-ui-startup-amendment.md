# Finite management UI Host startup amendment

Date: 9 December 2026. Status: scoped controls passed; actual Desktop qualification pending.

## Observed failure and bounded change

The original `emulated-management-ui` attempt on clean `fa4bbae108d931fb6da75ca30a6f6274a316d2b9`
ended during the mandatory Host prebuild with exit 137. Its receipt is
`INCOMPLETE`; the captured Host was not observed and no management UI control
qualified. The preserved `management-fa4bbae1-attempt2` app log and report identify
the prebuild failure. No pre-run memory-counter baseline exists, so exit 137 does
not establish an out-of-memory cause.

The existing explicit 4096 MiB TEST profile already admits this mode. Extend
only the fixed Host compiler resource projection introduced for `team-ui` to
`emulated-management-ui`. Both modes use `GOMAXPROCS=1`, `GOMEMLIMIT=1GiB`,
`GOGC=50` and `--checkers 1 --singleThreaded` before the original Host prebuild.
The production helper change is confined to its two-mode allowlist, fixed
projection and mode-specific receipt scope; no new selector is introduced.

Admission still requires Linux x64, both original TEST admission flags, the exact
4096 selector and exactly `NODE_OPTIONS=--max-old-space-size=4096`. The closed
fixture supplies the fixed Go values without inheriting ambient settings.
Startup validates those values before any compiler command and before and after
the original Node normalizer. A mode change across normalization is rejected,
even when the other mode shares the same resource values.

Original Host compilation, source maps, captured Node/source inputs, provider
fixtures, every deadline and every UI assertion remain required. Candidate and
legacy backend substitutions are refused for this profile. The other two 4096
UI modes receive no new Go resource projection; ordinary dev and native modes
retain their existing behavior. The receipt records the exact admitted mode and
only the fixed resource projection.

## Validation and remaining acceptance

Independent design review approved this bounded extension before implementation.
The original Node 24 helper runner passed all six selected admission, closed
environment, normalization, immutable resource receipt and original-main VM
controls, with zero failures, cancellations or skips. Controls cover both
admitted compiler modes, foreign modes, malformed or missing resources, extra
Node flags, candidate/legacy substitutions, source-map changes and mutation
across normalization. Evidence: `management-ui-resource-controls.log`.

A fresh capture on the final published source, the original management UI
journey, cleanup evidence and the original receipt verifier are still required.
These six controls do not qualify actual Electron/Main/Host interaction, native
provider inference, GetTok or another platform.
