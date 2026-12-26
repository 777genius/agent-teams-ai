export function requireDebugNode(version = process.versions.node) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const [major, minor, patch] = match ? match.slice(1).map(Number) : [NaN, NaN, NaN];
  if (major !== 26 || minor < 15 || (minor === 15 && patch < 1)) {
    throw new Error(
      'Agent debug tools require Node >=26.15.1 <27. The app itself also supports Node 24.'
    );
  }
}
