# OpenCode V1 socket read recovery

Artifact SHA-256: `b87cb705a216566cadcd55fdb63d6678c73c4d833856a2f1dfdbd829a576c905`.

The existing bounded read recovery also recognizes Node fetch `TypeError` with cause code `UND_ERR_SOCKET`. It retries one failed GET before response headers. Prompt and permission POSTs are never replayed; body failures, cancellation, repeated read failure and other transport codes retain their existing outcomes. Session and approval validation stay active.

Rebuild the canonical source at the base in `source-receipt.json`. Apply its four patches in order, use Node 24.21.0/pnpm 11.18.0 and the frozen lockfile, then run `pnpm check`. Set `AGENT_TEAMS_PROVIDER_PACK_TEST_RETAIN_DIR` to retain the exact normal-packed artifact installed by the consumer test. `source-manifest.json` records all source bytes.

The producer passed 627 source tests and both packed-consumer fixtures. An isolated real OpenCode 1.19.5 test dropped one message-read socket after the target prompt was accepted. The original artifact returned an unknown outcome; this artifact recovered, retained a pending approval for ten seconds, accepted one approval and returned the actual file marker. Both submitted the target prompt once. Model responses came from a local fixture. Full joined Desktop qualification is separate.
