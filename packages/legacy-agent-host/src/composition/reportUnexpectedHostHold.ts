const prefix = 'legacy-agent-host: unexpected-hold ';
const NAME = /^[A-Za-z]{1,40}$/;
// Letters and spaces only: a phrase cannot carry a path, an id or any other number.
const PHRASE = /^[A-Za-z ]{1,80}$/;
const MAX_LINES = 32;
let written = 0;

/** An unexpected failure still answers `hold`; this only names it so the hold is not silent. */
export function reportUnexpectedHostHold(operation: string, error: unknown): void {
  if (written >= MAX_LINES) return;
  written += 1;
  const name = error instanceof Error && NAME.test(error.name) ? error.name : 'unknown';
  const phrase = error instanceof Error && PHRASE.test(error.message) ? ` ${error.message}` : '';
  const op = NAME.test(operation.replace(/\./g, '')) ? operation : 'unknown';
  try {
    process.stderr.write(`${prefix}${op} ${name}${phrase}\n`, () => {
      /* Diagnostic only. */
    });
  } catch {
    /* A closed stderr must not change the hold answer. */
  }
}
