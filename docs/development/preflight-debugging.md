# Debugging the launch preflight (dev:mcp / CDP)

The provider list in the create/launch dialog marks every provider row with stable attributes:
`[data-testid="preflight-provider-<id>"]` with `data-preflight-state` (pending|checking|ready|failed),
`data-preflight-code` (none|catalog-unavailable|catalog-refreshing|host-verification-incomplete|
host-verification-timed-out|status-unverified|auth-required|failed-other), `data-preflight-since`
(epoch ms of the last state change), `data-preflight-check-ms` (length of the previous checking phase)
and `data-preflight-refreshing`. The codes do not depend on the UI language.

```js
[...document.querySelectorAll('[data-preflight-provider]')].map((e) => ({ ...e.dataset }))
```

Main logs one line per Host probe phase change and per refusal (counts and times only, no ids or paths):
`[Preflight] phase=running:1,not-started:1 ready=false ms=1200` and
`[Preflight] code=host-verification-incomplete phase=held:1 ms=12034`.
Find them with `grep '\[Preflight\]'` in the dev:mcp Main output. A refused IPC sender is a separate line:
`Captured backend sender refused` (namespace `IPC:AgentBackend`).
