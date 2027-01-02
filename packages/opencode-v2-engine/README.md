# OpenCode V2 engine support

This standalone Bun package builds the OpenCode V2 engine support archive the
desktop app installs. It stages the official `@opencode/server` and
`@opencode/client` release graph together with the pinned Effect, schema, MCP
SDK and PTY packages, seals one manifest over every file and writes a
descriptor the app pins in `opencode-v2.lock.json`.

The package is outside the pnpm workspace on purpose: it pins its own exact
`@opencode/*` release and runs with Bun directly.

```bash
cd packages/opencode-v2-engine
bun install --frozen-lockfile --linker hoisted --backend=copyfile
bun run ./scripts/build-support.ts darwin-arm64
```

`scripts/build-support.ts <platform>-<arch>` writes
`dist/agent-teams-opencode-v2-support-<platform>-<arch>-v<version>.zip`,
`dist/opencode-v2-delivery.json` and stages the same tree under
`dist/opencode-v2-support/`. The source commit comes from
`ENGINE_SOURCE_COMMIT` or `git rev-parse HEAD`.

A release is a tag named `opencode-v2-v<package version>`. The
`OpenCode V2 engine support release` workflow builds every qualified platform
and uploads the archives plus one `opencode-v2-delivery-<platform>.json`
descriptor to that GitHub release. After it finishes, refresh the app pin:

```bash
node scripts/opencode-v2/update-lock.mjs
```

The script downloads the published descriptors, checks them against the tag,
the package version and the engine qualification contract, and rewrites
`opencode-v2.lock.json`. Bun executor pins stay unchanged because those
executables come from official Bun releases.

Changing the qualified engine version means editing
`src/services/opencode/compatibility/opencode-v2-qualifications.json`, the
`@opencode/*` dependency pins in `package.json`, and then `bun install` to
refresh `bun.lock`.
