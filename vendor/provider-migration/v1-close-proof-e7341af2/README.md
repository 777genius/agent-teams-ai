# OpenCode close terminal proof

Artifact SHA-256: `e7341af295ab55008ac8d16a8dfbfd09697f1e1d6dd11a81af71b2bf844afe77`.

Close retires new inputs, interrupts only the captured handed-off original once, and lets its existing observer publish a qualified native terminal before physical cleanup. An earlier explicit interrupt is reused. Queued inputs remain known not sent. Missing or failed terminal proof retains an unknown outcome. Controls, terminal observation and observer shutdown share the existing original-work close deadline; no retry count, operation deadline or evidence lifetime increases.

Rebuild the canonical source at the base in `source-receipt.json`, applying its five patches in order. Use Node 24.21.0/pnpm 11.18.0 and the frozen lockfile, then run `pnpm check`. Set `AGENT_TEAMS_PROVIDER_PACK_TEST_RETAIN_DIR` for the provider packed-consumer to retain the exact normal-packed archive it installs. The source manifest contains 277 files, including the new close regression tests.

The producer passed 631 source tests and both packed consumers. A real OpenCode 1.19.5 test held one local fixture inference, then invoked public Close. The original SDK emitted unknown despite confirmed physical cleanup. This artifact emitted the native cancelled terminal and confirmed cleanup, with one prompt and one abort. Model inference uses a local fixture. Runtime release checks are unchanged; full joined Desktop qualification is separate.
