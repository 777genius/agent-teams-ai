/** Exact passive queries made by the app shell plus the one validated no-op Windows startup-cleanup fixture. */
const passiveCommands: readonly (readonly string[])[] = [
  ['--version'],
  // Exact no-op response from the Windows-only startup-cleanup fixture; no agent process runs.
  ['__fixture_opencode_startup_cleanup_drained__'],
  ['auth', 'status'],
  ...['anthropic', 'codex'].map((provider) => ['auth', 'status', '--json', '--provider', provider]),
  ...['anthropic', 'codex', 'opencode'].map((provider) => [
    'model',
    'list',
    '--json',
    '--provider',
    provider,
  ]),
  ...['anthropic', 'codex', 'gemini', 'opencode'].flatMap((provider) => [
    ['runtime', 'status', '--json', '--provider', provider],
    ['runtime', 'status', '--json', '--provider', provider, '--summary'],
    // Team provider diagnostics/preflight order for the same read-only summary.
    ['runtime', 'status', '--json', '--summary', '--provider', provider],
  ]),
  ...['all', 'connected'].map((filter) => [
    'runtime',
    'providers',
    'directory',
    '--runtime',
    'opencode',
    '--json',
    '--summary',
    '--filter',
    filter,
    '--limit',
    '100',
  ]),
];

export function isPassiveRuntimeProbe(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const args: readonly unknown[] = value;
  return passiveCommands.some(
    (command) => command.length === args.length && command.every((part, i) => part === args[i])
  );
}

function diagnosticArguments(value: unknown): unknown {
  if (!Array.isArray(value)) return '<invalid argv>';
  const args: readonly unknown[] = value;
  return args
    .slice(0, 12)
    .map((part) =>
      typeof part === 'string' &&
      part.length <= 80 &&
      /^(?:--?[a-z-]+|runtime|status|auth|providers|directory|model|list|team|start|launch|login|logout|anthropic|opencode|codex|gemini|all|connected|100)$/.test(
        part
      )
        ? part
        : '<redacted>'
    );
}

/** No prefix matching: extra flags, prompts, login and arbitrary bridge commands fail. */
export function assertNoAgentRuntimeLaunch(invocations: readonly unknown[]): void {
  const unexpected = invocations.filter((args) => !isPassiveRuntimeProbe(args));
  if (unexpected.length > 0) {
    const diagnostic = unexpected.slice(0, 5).map(diagnosticArguments);
    throw new Error(
      `Unexpected runtime invocations (${unexpected.length}): ${JSON.stringify(diagnostic)}`
    );
  }
}
