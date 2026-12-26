import { Console } from 'node:console';

/** Write one newline-terminated Host diagnostic line to stderr. */
export function writeHostDiagnosticLine(line: string): void {
  // A private Console owns this write's error handling; no lasting stderr policy is installed.
  const sink = new Console({
    stdout: process.stderr, stderr: process.stderr, ignoreErrors: true, colorMode: false,
  });
  sink.error(line.slice(0, -1));
}
