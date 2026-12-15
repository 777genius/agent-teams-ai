export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0) {
    const ch = value.charCodeAt(end - 1);
    if (ch === 47 || ch === 92) {
      end -= 1;
      continue;
    }
    break;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function normalizeProjectPathCandidate(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimTrailingSlashes(trimmed);
}

export function buildRepairedProjectPathHistory(
  currentProjectPath: unknown,
  rawProjectPathHistory: unknown,
  nextProjectPath: string
): string[] {
  const normalizedNextPath = normalizeProjectPathCandidate(nextProjectPath);
  const history: string[] = [];
  const seen = new Set<string>();
  const pushHistory = (value: unknown): void => {
    const normalized = normalizeProjectPathCandidate(value);
    if (!normalized || normalized === normalizedNextPath || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    history.push(normalized);
  };

  if (Array.isArray(rawProjectPathHistory)) {
    for (const value of rawProjectPathHistory) {
      pushHistory(value);
    }
  }
  pushHistory(currentProjectPath);

  return history.slice(-500);
}
