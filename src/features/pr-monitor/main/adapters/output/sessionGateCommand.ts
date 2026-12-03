/**
 * Recognize a quality-gate invocation by executable and command position, not by
 * keywords in arbitrary arguments. Unknown or informational forms are withheld.
 */
export function classifyGateCommand(
  executable: string,
  argv: readonly string[]
): 'tests' | 'quality check' | null {
  const args = [...argv];
  const managers = ['pnpm', 'npm', 'yarn', 'bun'];
  if (executable === 'corepack') {
    const manager = args.shift();
    if (manager === undefined || !managers.includes(manager)) return null;
    executable = manager;
  }
  // These forms may exit successfully without running a gate.
  if (
    args.some(
      (arg) =>
        /^(?:-h|-V|--(?:help|version|dry-run|list(?:Tests)?|showConfig|collect-only|co|fixtures(?:-per-test)?|markers|setup-plan|setup-only|no-run|clearCache|init|if-present))(?:=|$)/.test(
          arg
        ) ||
        /^-list(?:=|$)/.test(arg) ||
        arg === '--help-config'
    )
  )
    return null;
  if (managers.includes(executable) && args.includes('-v')) return null;
  if (executable === 'pnpm') {
    while (args.length > 0) {
      if (args[0] === '--filter' || args[0] === '-F') {
        if (args.length < 2 || args[1].startsWith('-')) return null;
        args.splice(0, 2);
      } else if (/^--filter=.+$/.test(args[0]) || ['-r', '--recursive'].includes(args[0])) {
        args.shift();
      } else break;
    }
  }
  let command = args.shift();
  if (
    executable === 'npx' ||
    (executable === 'bun' && command === 'x') ||
    (managers.includes(executable) && command === 'exec')
  ) {
    if (executable === 'npx') {
      while (command !== undefined && ['-y', '--yes', '--'].includes(command))
        command = args.shift();
    } else {
      if (args[0] === '--') args.shift();
      command = args.shift();
    }
    if (command === undefined || !['pytest', 'vitest', 'jest'].includes(command)) return null;
    executable = command;
    command = args.shift();
  }
  if (executable === 'vitest') {
    return command === undefined ||
      command.startsWith('-') ||
      ['run', 'watch', 'dev', 'related'].includes(command)
      ? 'tests'
      : null;
  }
  if (executable === 'pytest' || executable === 'jest') return 'tests';
  if (managers.includes(executable)) {
    if (command === 'run' || command === 'run-script') command = args.shift();
    else if (executable === 'npm' && command !== 'test') return null;
  } else if (executable === 'mise') {
    if (command !== 'run') return null;
    command = args.shift();
  } else if (!['just', 'cargo', 'go'].includes(executable)) return null;
  if (command === undefined) return null;
  if (/^(?:test|tests|mutation)(?::[\w.-]+)*$/.test(command)) return 'tests';
  if (/^(?:lint|typecheck|type-check|check|build|ci|pre-commit)(?::[\w.-]+)*$/.test(command)) {
    return 'quality check';
  }
  return null;
}
