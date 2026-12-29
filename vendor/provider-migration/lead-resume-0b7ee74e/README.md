# Resume after a model change and provider refusal reasons

Artifact SHA-256: `0b7ee74e327fe41618c4e800c6554fed4842b7362beda94b053326b3349231bd`.

Built from commit `dbc16e966b3b7ad944df62359f39ea067e47a347` of old-provider-implementations, [PR #14](https://github.com/agent-teams-ai/old-provider-implementations/pull/14). The eight patches of the superseded `v1-catalog-budget-6fc6cf32` archive are part of that history, so no patches are kept here.

- `restoreSelection` resumes a Claude or Codex session on another model or effort. Codex also needs `launchBinding`, Claude needs `runtimeMcpServer`.
- `observeFailure` and `openCodeFailureReason` report why a provider refused.

The Host contract is in `packages/provider-implementations/CHANGELOG.md` at that commit. The session contracts archive is unchanged.

Rebuild with Node 24.21.0/pnpm 11.18.0 and the frozen lockfile, then run `pnpm check` with `AGENT_TEAMS_PROVIDER_PACK_TEST_RETAIN_DIR` set to an existing directory. It keeps the exact archive that the packed consumer installed. The producer passed 667 source tests and both packed consumers. Real OpenCode and joined Desktop qualification are separate.
