const PREFIX = 'legacy-agent-host: unexpected-hold ';
// Mirrors the Host writer: a dotted operation name, an error class name and an optional
// letters-and-spaces phrase, so no path, id or number can cross into Main's log.
const LINE =
  /^legacy-agent-host: unexpected-hold ([A-Za-z.]{1,48}) ([A-Za-z]{1,40})(?: ([A-Za-z ]{1,80}))?$/;

export interface UnexpectedHostHoldDiagnostic {
  operation: string;
  error: string;
  message: string | null;
}

/** Validate one Host stderr line naming an otherwise silent hold; anything else is discarded. */
export function decodeUnexpectedHostHold(text: string): UnexpectedHostHoldDiagnostic | undefined {
  if (!text.startsWith(PREFIX) || text.length > 256) return;
  const [, operation, error, message] = LINE.exec(text.replace(/\r?\n$/, '')) ?? [];
  if (!operation || !error) return;
  return { operation, error, message: message ?? null };
}

/** True when the line was an unexpected-hold record; a valid record is handed to `retain`. */
export function createUnexpectedHostHoldDecoder(
  retain?: (value: UnexpectedHostHoldDiagnostic) => void | Promise<void>
): (text: string) => boolean {
  return (text) => {
    if (!text.startsWith(PREFIX)) return false;
    const value = decodeUnexpectedHostHold(text);
    if (value && retain)
      void Promise.resolve()
        .then(() => retain(Object.freeze(value)))
        .catch(() => {
          /* Never reject transport. */
        });
    return true;
  };
}
