export function getCommandOutputSummary(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);

  if (!firstLine) return '';
  return firstLine.length > 120 ? `${firstLine.slice(0, 120)}…` : firstLine;
}

/**
 * A header preview that only repeats the expanded body (a short lead reply such as "OK")
 * reads as a second message. Hide it then; a real summary or a shortened preview stays.
 */
export function previewRepeatsExpandedBody(
  expanded: boolean,
  preview: string,
  body: string | null | undefined
): boolean {
  if (!expanded || !body) return false;
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
  const visible = normalize(preview);
  return visible.length > 0 && visible === normalize(body);
}
