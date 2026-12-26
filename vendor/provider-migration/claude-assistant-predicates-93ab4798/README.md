# Claude probe refusal diagnostics

Immutable provider artifact SHA-256: `b7a120dea569ddf206be624f0ac2b5cd4356dafdf3926e6fca20d4f3c21847ec`.

Rebuild in [standalone provider source](https://github.com/agent-teams-ai/old-provider-implementations) at `0ab3f0afaef9b1030cacba8a2ee2a552f428dab8`. Apply `producer-reason.patch`, then `assistant-predicate-producer.patch`; exact hashes are in `source-receipt.json`. Use Node 24.21.0/pnpm 11.18.0, install with the frozen lockfile, run `pnpm check`, then run `pnpm pack --pack-destination <output>` in `packages/provider-implementations`. No emitted JavaScript was edited.

The patches add optional finite refusal observations without changing probe acceptance or cleanup. Both builds/types, all 612 source tests and both packed-consumer fixtures passed. Standalone qualification does not establish selected account/model access or complete Desktop E2E.
