const literalEscapes: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '\b': '\\b',
  '\f': '\\f',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\0': '\\u0000',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/** Serialize values embedded in TEST CDP expressions as inert JavaScript literals. */
export function desktopJsLiteral(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string') throw new TypeError('TEST CDP value is not JSON-serializable');
  return serialized.replace(/[<>\\b\\f\\n\\r\\t\\0\\u2028\\u2029]/g, (char) => literalEscapes[char]!);
}
