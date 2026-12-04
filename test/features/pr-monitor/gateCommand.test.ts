import { describe, expect, it } from 'vitest';

import { classifyGateCommand } from '../../../src/features/pr-monitor/main/adapters/output/gateCommand';

const argv = (command: string): string[] => command.split(' ');

describe('classifyGateCommand', () => {
  it.each([
    ['pnpm test', 'tests'],
    ['npm test', 'tests'],
    ['yarn test', 'tests'],
    ['pnpm --filter app test:e2e', 'tests'],
    ['pnpm -C packages/app test', 'tests'],
    ['npm run test', 'tests'],
    ['npm --prefix web run test:unit', 'tests'],
    ['pnpm exec vitest run src/a.test.ts', 'tests'],
    ['npx vitest run', 'tests'],
    ['corepack pnpm test', 'tests'],
    ['vitest run', 'tests'],
    ['pytest -q', 'tests'],
    ['cargo test', 'tests'],
    ['go test ./...', 'tests'],
    ['just test', 'tests'],
    ['mise run test', 'tests'],
    ['pnpm lint -- --secret=do-not-expose', 'quality check'],
    ['pnpm run typecheck', 'quality check'],
    ['npm run build', 'quality check'],
    ['npm ci', 'quality check'],
    ['yarn workspace app lint', 'quality check'],
    ['cargo +nightly check', 'quality check'],
  ])('classifies %s as %s', (command, label) => {
    expect(classifyGateCommand(argv(command))).toBe(label);
  });

  it.each([
    'npm pkg get scripts.test',
    'pnpm pkg get scripts.build',
    'npm config get test',
    'npm view vitest version',
    'pnpm add -D vitest',
    'pnpm install test-utils',
    'npm run',
    'npm test --help',
    'pnpm help test',
    'pnpm exec vitest --version',
    'pnpm exec eslint test',
    'cat test.ts',
    'git log --grep=test',
  ])('does not treat %s as running a gate', (command) => {
    expect(classifyGateCommand(argv(command))).toBeNull();
  });
});
