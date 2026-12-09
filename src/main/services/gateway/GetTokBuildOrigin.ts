// eslint-disable-next-line @typescript-eslint/naming-convention -- Vite injects this Main-only build value.
declare const __GETTOK_ORIGIN__: string;

/** Packaged Main keeps its release origin; isolated native fixtures may override it at launch. */
export function resolveGetTokOrigin(
  runtimeOrigin: string | undefined = process.env.AGENT_TEAMS_GETTOK_ORIGIN
): string | undefined {
  const buildOrigin = typeof __GETTOK_ORIGIN__ === 'string' ? __GETTOK_ORIGIN__ : '';
  return runtimeOrigin?.trim() || buildOrigin.trim() || undefined;
}
