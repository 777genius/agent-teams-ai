/**
 * The Claude SDK catalog names models by family only ("Sonnet", "Sonnet (1M context)") while its
 * launch model carries the version. Returns the versioned name when both describe the same family.
 */
export function withAnthropicModelVersion(
  displayName: string | undefined,
  launchModelLabel: string | undefined
): string | undefined {
  const bareName = /^([a-z]+)(\s*\([^)]*\))?$/i.exec(displayName ?? '');
  const versionedName = /^([a-z]+) \d+(?:\.\d+)?( \(1M\))?$/i.exec(launchModelLabel ?? '');
  if (!bareName || bareName[1].toLowerCase() !== versionedName?.[1].toLowerCase()) {
    return displayName;
  }
  return versionedName[2] ? launchModelLabel : `${launchModelLabel}${bareName[2] ?? ''}`;
}
