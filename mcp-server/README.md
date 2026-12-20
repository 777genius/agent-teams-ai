# Desktop-bound MCP

The app-owned child receives `AGENT_TEAMS_BOUND_CONTROL_URL`,
`AGENT_TEAMS_BOUND_CONTEXT_JSON`, and `AGENT_TEAMS_MCP_CLAUDE_DIR` at startup.
The controller captures this binding once, rejects different URL/root overrides,
attaches `x-agent-teams-app-context` to every runtime/work-sync HTTP request, and
rejects redirects. Bound requests never use legacy state-file or environment URL
fallback, and work-sync failures cannot queue filesystem reports. Standalone
stdio keeps its existing lookup behavior.

`app_get_connection_info` takes no arguments and reads `/api/app/connection`.
`team_create` with `runtimeSelectionVersion: 1` requires `expectedContext` with
the app instance, root fingerprint, and connection generation. It must match the
child binding; the app independently validates it before admitting the mutation.

## HTTP transport admission

Pinned FastMCP 3.35.0 delegates to mcp-proxy 6.4.1. Their default HTTP transport
does not validate Host/Origin and enables wildcard CORS. The tracked dependency
patches expose a request gate before CORS, OPTIONS, and session processing. The
desktop-bound server accepts the exact listener Host and either absent Origin
(native clients) or the exact listener origin; other values receive HTTP 403.
With this gate enabled, CORS headers are disabled. This is browser/rebinding
protection by itself, not authentication of local processes. The Host-owned HTTP
child also requires its captured registration bearer on every MCP request,
including reuse of an existing session; missing/wrong authorization returns 401
before CORS or session lookup. Its nonsecret `/health` identity remains available
to the existing supervisor. Unbound standalone transports keep their existing
explicit-owner behavior.

The dedicated child's `AGENT_TEAMS_MCP_BACKEND_OWNER` comes from the original
Main selection and is captured once with its controller binding. Bound HTTP
without this expectation is refused. `host` requires both private grants and
never falls back to legacy file tools; explicit `legacy` receives neither grant
and preserves its existing native HTTP consumers. Bound STDIO keeps its original
behavior. Public request fields or missing credentials cannot select an owner.

The trusted desktop Copy action supplies client registration settings. The
registration survives an ordinary same-root app restart but is replaced on a
root/context switch. A separate temporary child bridge authorizes the existing
Host board routes in Main; client actor/target arguments cannot grant authority.
These boundaries do not change the separate trusted-local HTTP API's scope.

Both dependency patches must be installed before building the self-contained
MCP bundle. After updating either dependency, revalidate the patch and run the
real HTTP contract in `test/http.e2e.test.ts` against the rebuilt bundle.
