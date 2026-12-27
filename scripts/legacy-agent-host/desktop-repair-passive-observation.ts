/** TEST-only expression inside an existing target read; no new CDP request or raw identity leaves the renderer. */
export function repairPassiveExpression(expectedRevision: string): string {
  if (!/^[a-f0-9]{64}$/.test(expectedRevision)) throw new TypeError('Invalid TEST source revision');
  return `try {
    const own=(o,k)=>o!==null&&(typeof o==='object'||typeof o==='function')?Object.getOwnPropertyDescriptor(o,k)?.value:undefined;
    const store=own(window,'__agentTeamsDevStore'), getState=own(store,'getState');
    const state=typeof getState==='function'?getState.call(store):undefined, s=own(state,'openCodeRuntimeStatus');
    const loading=own(state,'openCodeRuntimeStatusLoading'), inFlight=own(state,'openCodeRuntimeInstallInFlight'), status=own(s,'state'), source=own(s,'source');
    const installed=own(s,'installed'), updateAvailable=own(s,'updateAvailable'), latestVersion=own(s,'latestVersion');
    const version=own(s,'version'), compatible=own(s,'compatibleV2Version'), support=own(s,'v2Support'), revision=own(s,'sourceRevision');
    const allowed=(v,values)=>typeof v==='string'&&values.includes(v)?v:null;
    const ver=v=>typeof v==='string'&&/^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$/.test(v)?v:null;
    const present=s!==null&&typeof s==='object'&&!Array.isArray(s);
    facts.repair={present,loading:typeof loading==='boolean'?loading:null,
      inFlight:typeof inFlight==='boolean'?inFlight:null, installed:typeof installed==='boolean'?installed:null,
      updateAvailable:typeof updateAvailable==='boolean'?updateAvailable:null, latestVersion:ver(latestVersion),
      state:allowed(status,['idle','checking','downloading','installing','ready','failed']),
      source:allowed(source,['missing','path','override','app-managed','captured-host']),
      version:ver(version),compatibleV2Version:ver(compatible), support:allowed(support,['ready','required']),
      revisionPresent:typeof revision==='string'&&revision.length>0,
      revisionMatches:typeof revision==='string'&&revision===${JSON.stringify(expectedRevision)}};
  } catch { facts.repair=null; }`;
}

/** Only the predefined primitive fields survive an untrusted CDP result. */
export function projectRepairPassiveObservation(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const get = (object: object, key: string): unknown => Object.getOwnPropertyDescriptor(object, key)?.value;
  const raw = get(value, 'repair');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const boolean = (key: string) => { const v = get(raw, key); return typeof v === 'boolean' ? v : null; };
  const choice = (key: string, values: string[]) => { const v = get(raw, key); return typeof v === 'string' && values.includes(v) ? v : null; };
  const version = (key: string) => { const v = get(raw, key); return typeof v === 'string' && /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/.test(v) ? v : null; };
  const matches = get(value, 'matches');
  return { matches: Number.isSafeInteger(matches) && Number(matches) >= 0 && Number(matches) <= 256 ? matches : null,
    present: boolean('present'), loading: boolean('loading'), inFlight: boolean('inFlight'),
    installed: boolean('installed'), updateAvailable: boolean('updateAvailable'), latestVersion: version('latestVersion'),
    state: choice('state', ['idle','checking','downloading','installing','ready','failed']),
    source: choice('source', ['missing','path','override','app-managed','captured-host']),
    version: version('version'), compatibleV2Version: version('compatibleV2Version'),
    support: choice('support', ['ready','required']), revisionPresent: boolean('revisionPresent'),
    revisionMatches: boolean('revisionMatches') };
}
