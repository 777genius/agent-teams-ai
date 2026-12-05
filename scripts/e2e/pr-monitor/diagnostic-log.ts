/** Sanitize the same isolated-app log before either receipt or log-file persistence. */
export function redactDiagnosticLog(log: string, root: string): string {
  return (
    log
      .replaceAll(root, '<TEST_ROOT>')
      // Drop the rest of credential-bearing lines, including JSON/header dumps.
      // Keeping arbitrary request/response payloads is not useful failure evidence.
      .replace(
        /\b((?:proxy-)?authorization|(?:set-)?cookie)(["']?\s*[:=]\s*)[^\r\n]*/gi,
        '$1$2<redacted>'
      )
      .replace(
        /\b((?:[a-z0-9_-]*[_-])?(?:token|secret|password|api[_-]?key)|accessToken|refreshToken|authToken|device[_-]?code|clientSecret)(["']?\s*[:=]\s*)[^\r\n]*/gi,
        '$1$2<redacted>'
      )
      .replace(/\b((?:Bearer|Basic)\s+)[^\s"',;]+/gi, '$1<redacted>')
      .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '<redacted-token>')
      .replace(/\b(?:sk-|xox[baprs]-)[A-Za-z0-9_-]{12,}/g, '<redacted-token>')
      .replace(/\b(https?:\/\/)[^\s/@]+@/gi, '$1<redacted>@')
      .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1<redacted-query>')
      .replace(/TEST_(?:PRIVATE|SECRET)_[A-Z0-9_]+/g, '<redacted-fixture-secret>')
  );
}

/** Preserve separate, useful diagnostic lines without copying the entire app log. */
export function applicationFailureDiagnostics(log: string, root: string): string[] {
  return redactDiagnosticLog(log, root)
    .split(/\r?\n/)
    .filter((line) =>
      /pr-monitor|github|graphql|fetch|electron|renderer|error|failed|offline|timeout/i.test(line)
    )
    .slice(-60);
}
