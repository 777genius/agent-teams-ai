// TEST-only: this preload runs in the selected Host, never its descendants.
import { Session } from 'node:inspector';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

delete process.env.NODE_OPTIONS;
delete process.env.TEST_HOST_CPU_PROFILE_LOADER;
const output = dirname(fileURLToPath(import.meta.url));
if (!/^\/private\/tmp\/TEST-host-cpu-profile\.[A-Za-z0-9]+$/.test(output))
  throw new Error('Invalid TEST-only Host CPU output');
const session = new Session();
session.connect();
const post = (method, params = {}) => new Promise((resolve, reject) =>
  session.post(method, params, (error, result) => error ? reject(error) : resolve(result)));
await post('Profiler.enable');
await post('Profiler.setSamplingInterval', { interval: 10000 });
await post('Profiler.start');
let active = false, sequence = 0;
setInterval(async () => {
  if (active) return;
  active = true;
  try {
    const { profile } = await post('Profiler.stop');
    writeFileSync(join(output, `CPU-${process.pid}-${sequence++}.cpuprofile`), JSON.stringify(profile),
      { mode: 0o600, flag: 'wx' });
    await post('Profiler.start');
  } catch {
    process.stderr.write('TEST Host CPU sampler failed\n');
  } finally { active = false; }
}, 20000).unref();
