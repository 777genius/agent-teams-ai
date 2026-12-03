/**
 * Classify one already-parsed simple shell invocation as a local quality gate.
 * The decision follows the executable, its subcommand and the script or binary it
 * runs, never keywords that merely appear in an argument. Configuration queries,
 * installs and help output therefore never become test or lint evidence.
 */

export type GateLabel = 'tests' | 'quality check';

const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const RUN_SUBCOMMANDS = new Set(['run', 'run-script']);
const EXEC_SUBCOMMANDS = new Set(['exec', 'x', 'dlx']);
const TEST_BINARIES = new Set(['vitest', 'jest', 'pytest']);
const GATE_SCRIPT =
  /^(?:test|tests|lint|typecheck|type-check|check|build|ci|pre-commit|mutation)(?::[\w.:-]+)?$/i;
const TEST_SCRIPT = /^(?:test|tests|mutation)(?::|$)/i;
const HELP_OR_VERSION = new Set(['--help', '-h', '--version', '-V']);

/** Options that consume the following token, per tool. */
const VALUED_OPTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  pnpm: new Set(['--filter', '-F', '--dir', '-C']),
  npm: new Set(['--prefix', '-w', '--workspace', '--userconfig', '--cache']),
  yarn: new Set(['--cwd', '--cache-folder']),
  bun: new Set(['--cwd', '--filter', '-F']),
  npx: new Set(['-p', '--package']),
  bunx: new Set(['-p', '--package']),
  cargo: new Set(['-C', '--manifest-path', '-Z', '--config']),
  go: new Set(['-C']),
  just: new Set(['--justfile', '-f', '--working-directory', '-d']),
  mise: new Set(['-C', '--cd', '-E', '--env']),
};
const NO_VALUED_OPTIONS: ReadonlySet<string> = new Set();

function baseName(word: string | undefined): string {
  return (word ?? '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .toLowerCase();
}

/** Index of the first operand at or after `from`, or -1 at `--` or the end. */
function firstOperand(tokens: readonly string[], from: number, tool: string): number {
  const valued = VALUED_OPTIONS[tool] ?? NO_VALUED_OPTIONS;
  for (let cursor = from; cursor < tokens.length; cursor++) {
    const token = tokens[cursor];
    if (token === '--') return -1;
    if (valued.has(token)) cursor++;
    else if (!token.startsWith('-') && !token.startsWith('+')) return cursor;
  }
  return -1;
}

function fromScript(name: string | undefined): GateLabel | null {
  if (!name || !GATE_SCRIPT.test(name)) return null;
  return TEST_SCRIPT.test(name) ? 'tests' : 'quality check';
}

function fromBinary(name: string | undefined): GateLabel | null {
  return TEST_BINARIES.has(baseName(name)) ? 'tests' : null;
}

function requestsHelpOrVersion(tokens: readonly string[]): boolean {
  const end = tokens.indexOf('--');
  return tokens.slice(0, end < 0 ? tokens.length : end).some((token) => HELP_OR_VERSION.has(token));
}

function fromPackageManager(tool: string, tokens: readonly string[]): GateLabel | null {
  const sub = firstOperand(tokens, 1, tool);
  if (sub < 0 || tokens[sub] === 'help') return null;
  const subcommand = tokens[sub];
  if (RUN_SUBCOMMANDS.has(subcommand)) {
    return fromScript(tokens[firstOperand(tokens, sub + 1, tool)]);
  }
  if (EXEC_SUBCOMMANDS.has(subcommand)) {
    return fromBinary(tokens[firstOperand(tokens, sub + 1, tool)]);
  }
  if (tool === 'yarn' && subcommand === 'workspace') return fromScript(tokens[sub + 2]);
  return fromScript(subcommand);
}

/** Label for one parsed invocation, or null when it does not run a local gate. */
export function classifyGateCommand(tokens: readonly string[]): GateLabel | null {
  if (tokens.length === 0 || requestsHelpOrVersion(tokens)) return null;
  const tool = baseName(tokens[0]);
  if (PACKAGE_MANAGERS.has(tool)) return fromPackageManager(tool, tokens);
  if (TEST_BINARIES.has(tool)) return 'tests';
  if (tool === 'corepack') return classifyGateCommand(tokens.slice(1));
  if (tool === 'npx' || tool === 'bunx') {
    return fromBinary(tokens[firstOperand(tokens, 1, tool)]);
  }
  if (tool === 'cargo' || tool === 'go') {
    const sub = tokens[firstOperand(tokens, 1, tool)];
    if (sub === 'test') return 'tests';
    return sub === 'check' || sub === 'build' ? 'quality check' : null;
  }
  if (tool === 'just' || tool === 'mise') {
    let sub = firstOperand(tokens, 1, tool);
    if (tool === 'mise' && tokens[sub] === 'run') sub = firstOperand(tokens, sub + 1, tool);
    return fromScript(tokens[sub]);
  }
  return null;
}
