# OpenCode V1 payment refusal

Immutable provider artifact SHA-256: `a25dfb26d09f375df59585542b94e92bf42baa075395a7e28f33e3a14af7e42e`.

The current input becomes failed when its bound, completed original assistant reports numeric HTTP 402 with `isRetryable: false`. Both original transcript reads, exact prompt and provider bindings, settled interactions and native idle remain required. HTTP 400/422 retain their unsupported outcome. The patch sends no replacement input and preserves the previous Claude probe diagnostics.

Rebuild in [standalone provider source](https://github.com/agent-teams-ai/old-provider-implementations) at `0ab3f0afaef9b1030cacba8a2ee2a552f428dab8`. Apply `producer-reason.patch`, `assistant-predicate-producer.patch`, then `provider-v1-payment-refusal.patch`; exact hashes are in `source-receipt.json`. Use Node 24.21.0/pnpm 11.18.0 and the frozen lockfile. Set `AGENT_TEAMS_PROVIDER_PACK_TEST_RETAIN_DIR` to the output directory and run `pnpm check` to retain the normal-packed archive installed by its consumer test. The equivalent standalone packaging command is `pnpm pack --pack-destination <output>` in `packages/provider-implementations`. Emitted JavaScript is produced by the source build.

Both builds and typechecks, 615 source tests and both packed-consumer fixtures passed. The archive differs from the preceding artifact in only the two OpenCode V1 JavaScript modules and the terminal-proof declaration. The source manifest and three patches reproduce the reviewed source. Desktop native qualification is separate.
