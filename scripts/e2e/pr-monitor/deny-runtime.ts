import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';

const audit = process.env.PR_MONITOR_E2E_RUNTIME_AUDIT;
const version = process.env.PR_MONITOR_E2E_RUNTIME_VERSION;
assert(audit && version, 'Owned runtime fixture configuration is required.');
const args = process.argv.slice(2);
appendFileSync(audit, JSON.stringify(args) + '\n');
if (args.length === 1 && args[0] === '--version') process.stdout.write(version + '\n');
else process.exitCode = 77;
