Temporary backports for unpublished security fixes. Package versions remain
`braces@3.0.3` and `http-cache-semantics@4.2.0`. Neither advisory has a published
fixed npm version as of 2026-10-03. Remove each patch, manifest entry and audit
exception together when adopting a fixed release.

- `braces` (MIT): cumulative runtime changes from
  [micromatch/braces#72](https://github.com/micromatch/braces/pull/72), exact head
  `28d440b5dd449dbf1fe6f3506cf94ecca4d02660`. Only the five depth-guard runtime
  files are backported; unrelated unreleased quote parsing changes are excluded.
- `http-cache-semantics` (BSD-2-Clause): cumulative runtime changes from
  [kornelski/http-cache-semantics#60](https://github.com/kornelski/http-cache-semantics/pull/60),
  exact head `11fb104275349bbd84bf21eafd40b18220c29c46`, including its merged Vary
  prerequisite `9fb520be70eff3ff502fe965d9c3265ca2c64e26`. This covers max-stale,
  stale extensions, retention and request/revalidation constraints. The narrower
  PR #58 leaves stale extension and request-matching bypasses.

Original and patched SHA-256 values cover every package runtime file in
`scripts/ci/transitive-security-manifest.json`. The audit gate grants exceptions
only for the exact advisory and package after checking every installed copy,
its real upstream version, these hashes, and fresh-process behavioral probes.
Other HIGH/CRITICAL findings and unrecognized code fail closed. Both pnpm native
patching and npm postinstall use the same shipped source diffs; package licenses
remain present in installed upstream packages.

Standalone landing npm installs also apply the exact
`@mapbox/node-pre-gyp@2.0.3` tar 8 compatibility diff used by the pnpm workspace.
Its separate compatibility manifest pins original and patched bytes for
`install`, `package`, and `testpackage`; it grants no advisory exception. The
adaptation was reviewed against upstream
[tar 8 support #1032](https://github.com/mapbox/node-pre-gyp/pull/1032), head
`1531bad827a4a74ff4c16ade48b383ba903dda09`. It retains the stable npm package
version and license. The tar 8.1 `onEntry` adaptation retains the original
transport's completion and error handling by draining it after the archive
terminator, and completes each install/package callback once. The node-gyp
adapter likewise hashes all downloaded bytes through transport EOF. A fresh-process probe checks local, loopback HTTP,
synthetic S3, archive creation, and package validation without loading native
binaries or contacting a provider. Remove this compatibility patch after
adopting a stable upstream release with these APIs.
