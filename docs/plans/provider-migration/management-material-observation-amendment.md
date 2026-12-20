# Finite management material observation

## Goal and boundary

The unchanged 60,000 ms Main → standalone Host → TEST native management journey currently times out. The recorded CPU trace and management timings under `evidence/management-cpu-summary.json` and `evidence/management-perf-summary.json` identify repeated original source-history traversal as a large synchronous cost. This amendment removes repeated traversal only inside the existing completed protected material identity calculation. It does not qualify the full journey until that original test passes.

The scope is `captureManagementRuntimeSourceLauncherSelection`, extracted into `captureManagementRuntimeSource.ts` and re-exported from its original module. Preparation, operation tracking, crypto parameters and queues, native checks, deadlines, published identities and historical algorithms remain unchanged. No global cache, cross-await observation, caller callback API, new authority token or ownership store is introduced.

## Exact observation

A protected receipt with its original `sourceIdentity` uses one fixed, zero-argument private material read. Full `stable()` runs before entry and in `finally` after the private flag is restored. Each full guard retains its existing physical order: history, Header, raw original comparison, closing history. The closing history is essential: a Header callback can change a receipt before a later callback restores it. Each successful protected call therefore performs four fresh history observations and two Header observations. Public original and prepared checks always enter a full guard, including reentry during the fixed material computation. Legacy completed reads keep their original full nested guard path.

Within the private synchronous scope, only the captured material owner's internal guard omits duplicate physical traversal. It first validates plain data and then compares the exact original aliases. The existing `OriginalProofRead.assertData` algorithm moves unchanged into a stateless `runtimeSourcePlainData.ts` helper; every previous invocation remains. The management owner also captures the actual Host profile reference, validates the `ports.profile` own data descriptor without reading an accessor, and checks coordinates, supplied profile, Host profile, seed, record and receipt before comparison. The final closing physical guard is followed by the same plain/raw/sticky checks.

Original raw, history, Header and guard failures remain sticky. Returned profile/process-origin DTO mismatch stays outside this shared original-loss boundary. The physical guard order is preserved; this is not a claim of atomicity against arbitrary changes after the final external observation.

## Finite files and evidence

Production: `captureRuntimeProcessOrigin.ts` (cohesive extraction and re-export), new `captureManagementRuntimeSource.ts`, `PreparedRuntimeSourceSeed.ts` (unchanged validator extraction), new `runtimeSourcePlainData.ts`. Tests: `runtime-source-fingerprints.test.ts`. This plan is the only additional documentation. Production files remain below the existing 800-line cap; frozen exceptions are not changed.

Required evidence: exact four physical history reads per independent protected check, fresh checks across an await, no crypto derivation during completed reads, unchanged legacy guard path, physical Header replacement and receipt drift before/after the tuple, guard exceptions, retained cross-guard observations, reentrant public reads during the actual selection hash, post-guard getters/Proxies with zero effects, caller DTO independence, and the existing selected-original/cutoff/seal controls. Run the canonical Host build and meaningful focused tests, then the original 60,000 ms management journey. Queueing or incomplete tests cannot be recorded as PASS.

The first expanded original-control run passed 20 of 22 cases and exposed an existing ordering defect: `captureOriginalRuntimeSourceMaterial.assertCapturedInputs` could invoke a post-guard getter or Proxy before the pure validator. That boundary was byte-identical before and after extraction. The finite amendment therefore also adds the same plain-data validation immediately before this existing raw equality/JSON comparison. Valid legacy values and their exact algorithm remain unchanged; malformed aliases fail before effects. The two failures and the complete focused original-control cohort must pass after this correction.
