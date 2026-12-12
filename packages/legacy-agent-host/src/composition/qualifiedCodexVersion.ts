export type QualifiedCodexVersion = '0.162.0' | '0.169.0';

/** Native protocol qualification is platform-specific, never npm's latest tag. */
export function getPreferredQualifiedCodexVersion(
  platform: string = process.platform,
  arch: string = process.arch
): QualifiedCodexVersion {
  return platform === 'darwin' && arch === 'arm64' ? '0.169.0' : '0.162.0';
}

export function isQualifiedCodexVersion(
  version: string,
  platform: string = process.platform,
  arch: string = process.arch
): version is QualifiedCodexVersion {
  return version === '0.162.0' || version === getPreferredQualifiedCodexVersion(platform, arch);
}
