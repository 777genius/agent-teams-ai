/**
 * Recognize a quality-gate invocation by executable and command position, not by
 * keywords in arbitrary arguments. Unknown or informational forms are withheld.
 */
export type GateLabel = 'tests' | 'quality check';

const NON_RUNNING_OPTIONS = new Set([
  '-h',
  '-list',
  '--help',
  '--version',
  '--dry-run',
  '--list',
  '--listTests',
  '--list-tests',
  '--showConfig',
  '--show-config',
  '--collect-only',
  '--collectonly',
  '--co',
  '--fixtures',
  '--fixtures-per-test',
  '--markers',
  '--setup-plan',
  '--setup-only',
  '--no-run',
  '--clearCache',
  '--clear-cache',
  '--init',
  '--if-present',
]);

function isInformationalGateOption(arg: string): boolean {
  const option = arg.split('=', 1)[0];
  return NON_RUNNING_OPTIONS.has(option) || /^-V+$/.test(option) || arg === '--help-config';
}

/** Consume only workspace selection, never a change of project directory. */
function skipNpmWorkspaceOptions(args: string[]): boolean {
  for (let option = args[0]; option !== undefined; option = args[0]) {
    if (option === '--workspace' || option === '-w') {
      const value = args[1];
      if (!value || value.startsWith('-')) return false;
      args.splice(0, 2);
    } else if (/^(?:--workspace|-w)=.+$/.test(option)) {
      args.shift();
    } else if (
      [
        '--workspaces',
        '--no-workspaces',
        '--include-workspace-root',
        '--no-include-workspace-root',
      ].includes(option)
    ) {
      args.shift();
      if (args[0] === 'true' || args[0] === 'false') args.shift();
    } else if (/^--(?:workspaces|include-workspace-root)=(?:true|false)$/.test(option)) {
      args.shift();
    } else break;
  }
  return true;
}

export function classifyGateCommand(tokens: readonly string[]): GateLabel | null {
  const [program, ...args] = tokens;
  let executable = (program ?? '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .toLowerCase();
  const managers = ['pnpm', 'npm', 'yarn', 'bun'];
  if (executable === 'corepack') {
    const manager = args.shift();
    if (manager === undefined || !managers.includes(manager)) return null;
    executable = manager;
  }
  // These forms may exit successfully without running a gate.
  if (args.some(isInformationalGateOption)) return null;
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
  // The session branch cannot prove a different working directory belongs to
  // the registered worktree. Keep explicit directory switches unclassified.
  if (executable === 'cargo' && args[0]?.startsWith('+')) args.shift();
  if (executable === 'yarn' && args[0] === 'workspace') {
    const workspace = args[1];
    if (!workspace || workspace.startsWith('-')) return null;
    args.splice(0, 2);
  }
  if (executable === 'npm') {
    const separator = args.indexOf('--');
    const managerArgs = separator < 0 ? args : args.slice(0, separator);
    if (managerArgs.some((arg) => /^--prefix(?:=|$)/.test(arg))) return null;
    if (!skipNpmWorkspaceOptions(args)) return null;
  }
  let command = args.shift();
  if (
    executable === 'npx' ||
    executable === 'bunx' ||
    (executable === 'bun' && command === 'x') ||
    (managers.includes(executable) && ['exec', 'dlx'].includes(command ?? ''))
  ) {
    if (executable === 'npx' || executable === 'bunx') {
      while (command !== undefined && command.startsWith('-')) {
        if (command === '--') {
          command = args.shift();
          break;
        }
        if (['-p', '--package'].includes(command)) {
          const value = args.shift();
          if (!value || value.startsWith('-')) return null;
        } else if (!['-y', '--yes'].includes(command) && !/^--package=.+$/.test(command)) {
          return null;
        }
        command = args.shift();
      }
    } else {
      if (args[0] === '--') args.shift();
      command = args.shift();
    }
    if (command === undefined || !['pytest', 'vitest', 'jest'].includes(command)) return null;
    executable = command;
    command = args.shift();
  }
  // Resolve wrapper commands first: -v is informational for Jest and Vitest,
  // but pytest uses it to increase verbosity while running tests. pnpm forwards
  // arguments after the script name, whereas npm needs its -- separator.
  const separator = args.indexOf('--');
  const versionArgs =
    managers.includes(executable) && separator >= 0 ? args.slice(0, separator) : args;
  if (
    (managers.includes(executable) || executable === 'vitest' || executable === 'jest') &&
    (command === '-v' || (executable !== 'pnpm' && versionArgs.includes('-v')))
  )
    return null;
  if (executable === 'vitest') {
    // A leading option may precede a non-running subcommand. Consume only known
    // option shapes; withhold ambiguous forms rather than invent test evidence.
    while (command?.startsWith('-')) {
      if (
        /^(?:-c|-r|-t|--(?:config|root|dir|project|mode|environment|reporter|testNamePattern))$/.test(
          command
        )
      ) {
        const value = args.shift();
        if (value === undefined || value.startsWith('-')) return null;
      } else if (command === '--coverage' || command === '--coverage.enabled') {
        // Coverage enables a real run, but an explicit boolean is not a subcommand.
        if (args[0] === 'true' || args[0] === 'false') args.shift();
      } else if (command === '--silent') {
        // Vitest accepts an optional value; never mistake it for a file filter.
        const value = args[0];
        if (value !== undefined && !value.startsWith('-')) {
          if (!['true', 'false', 'yes', 'no', 'passed-only'].includes(value)) return null;
          args.shift();
        }
      } else if (
        !/^--(?:config|root|dir|project|mode|environment|reporter|testNamePattern)=.+$/.test(
          command
        ) &&
        !/^--silent=(?:true|false|yes|no|passed-only)$/.test(command) &&
        !/^--coverage(?:\.enabled)?=(?:true|false)$/.test(command) &&
        !['--run', '--watch', '--no-watch', '--passWithNoTests'].includes(command)
      ) {
        return null;
      }
      command = args.shift();
    }
    // Vitest's default command also accepts a positional test-file filter.
    return command !== undefined && ['list', 'init', 'bench'].includes(command) ? null : 'tests';
  }
  if (executable === 'pytest') {
    // Older pytest versions also exit on combined short version/help flags.
    // Only recognize known valueless prefixes; e.g. -kV is a keyword filter.
    if (
      [command, ...args].some(
        (arg) =>
          arg !== undefined &&
          (/^-[vqslx]*[Vh]/.test(arg) || /^--(?:cache-show|funcargs)(?:=|$)/.test(arg))
      )
    ) {
      return null;
    }
    return 'tests';
  }
  if (executable === 'jest') return 'tests';
  if (managers.includes(executable)) {
    if (command === 'run' || command === 'run-script') {
      if (executable === 'npm' && !skipNpmWorkspaceOptions(args)) return null;
      command = args.shift();
    } else if (executable === 'npm' && command !== 'test') return null;
  } else if (executable === 'mise') {
    if (command !== 'run') return null;
    command = args.shift();
  } else if (!['just', 'cargo', 'go'].includes(executable)) return null;
  if (command === undefined) return null;
  if (executable === 'go' && args.some((arg) => /^--?n(?:=|$)/.test(arg))) return null;
  if (/^(?:test|tests|mutation)(?::[\w.-]+)*$/.test(command)) return 'tests';
  if (/^(?:lint|typecheck|type-check|check|build|ci|pre-commit)(?::[\w.-]+)*$/.test(command)) {
    return 'quality check';
  }
  return null;
}
