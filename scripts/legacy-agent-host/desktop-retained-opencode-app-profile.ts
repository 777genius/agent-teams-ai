import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { fileHash } from '../../packages/legacy-agent-host/tests/fixtures/native-host.ts';

/** Only this retained launcher joins the disposable desktop session to its isolated app. */
export function retainedOpenCodeAppEnvironment(
  input: Readonly<Record<string, string>>,
  session: Readonly<NodeJS.ProcessEnv> = process.env
): Record<string, string> {
  const environment: Record<string, string> = { ...input, AGENT_TEAMS_DISABLE_SOURCEMAPS: '1' };
  for (const key of [
    'DBUS_SESSION_BUS_ADDRESS',
    'XDG_CURRENT_DESKTOP',
    'DESKTOP_SESSION',
    'DISPLAY',
    'XAUTHORITY',
  ]) {
    const value = session[key];
    if (value) environment[key] = value;
  }
  return environment;
}

/** Prepare the original executable identities before any process is allocated. */
export async function prepareRetainedOpenCodeAppProfile(input: {
  repo: string;
  node: string;
  env: Record<string, string>;
}) {
  const executable = await realpath(join(input.repo, 'node_modules/electron/dist/electron'));
  const profile = {
    provider: 'opencode' as const,
    cwd: input.repo,
    executable: { path: input.node, sha256: await fileHash(input.node) },
    environment: retainedOpenCodeAppEnvironment(input.env),
  };
  return { executable, profile };
}
