import { createHash } from 'node:crypto';

const exceptionHeader = /^(?:--->[ \t]+)?((?:[A-Za-z_][A-Za-z0-9_]{0,63}\.){1,8}[A-Za-z_][A-Za-z0-9_]{0,63})(?:[ \t]+\((0x[0-9a-fA-F]{8})\))?:/;
const explicitHResult = /\bHRESULT:[ \t]*0x([0-9a-fA-F]{8})(?![0-9A-Za-z_])/g;

/** The caller supplies only the original final-CXX MSB4018 events, never another read. */
export function projectWindowsBuildExceptions(failures) {
  const exceptionTypeHashes = [], exceptionHResults = [];
  let overflow = false;
  const retain = (values, value) => {
    if (values.includes(value)) return;
    if (values.length === 4) { overflow = true; return; }
    values.push(value);
  };
  const text = typeof failures === 'string' && Buffer.byteLength(failures, 'utf8') <= 2 * 1024 * 1024
    ? failures : '';
  for (const line of text.split(/\r?\n/)) {
    const payload = /\berror MSB4018:[ \t]*(.*)$/.exec(line)?.[1];
    if (payload === undefined) continue;
    // CLR inner-exception markers continue a header; arbitrary references and frames do not.
    for (const part of payload.split(/[ \t]+--->[ \t]+/)) {
      const header = exceptionHeader.exec(part);
      if (!header || header[1].length > 256 || !header[1].endsWith('Exception')) break;
      retain(exceptionTypeHashes, createHash('sha256').update(header[1]).digest('hex'));
      if (header[2]) retain(exceptionHResults, Number.parseInt(header[2].slice(2), 16));
      for (const match of part.slice(header[0].length).matchAll(explicitHResult))
        retain(exceptionHResults, Number.parseInt(match[1], 16));
    }
  }
  return { exceptionTypeHashes, exceptionHResults, overflow };
}

/** Empty arrays are observed absence; missing or malformed retained fields stay unknown. */
export function storedWindowsBuildExceptions(value) {
  const array = (items, valid) => Array.isArray(items) && items.length <= 4 &&
    [...items].every(valid) && new Set(items).size === items.length ? [...items] : null;
  return {
    exceptionTypeHashes: array(value?.exceptionTypeHashes,
      hash => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)),
    exceptionHResults: array(value?.exceptionHResults,
      code => Number.isInteger(code) && code >= 0 && code <= 0xffffffff),
  };
}
