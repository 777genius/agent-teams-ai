import { useState } from 'react';

import { Button } from '@renderer/components/ui/button';

import { parseProductionTarget } from '../../contracts';
import type { ProductionTargetConfig, ProductionTargetSummary } from '../../contracts';

export function ProductionTargetSettings({ target, busy, onApply }: {
  target?: ProductionTargetSummary;
  busy: boolean;
  onApply: (value: ProductionTargetConfig | null) => Promise<void>;
}) {
  const [environment, setEnvironment] = useState(target?.environment ?? '');
  const [image, setImage] = useState(target?.image ?? '');
  const [tagMode, setTagMode] = useState<'full-sha' | 'release-date-short-sha'>('full-sha');
  const [url, setUrl] = useState('');
  const [commitField, setCommitField] = useState('commit');
  const [healthyField, setHealthyField] = useState('healthy');
  const [error, setError] = useState('');
  const input = 'rounded border border-border bg-surface px-2 py-1 text-sm text-text';
  return (
    <details className="rounded border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">Production target · {target?.environment ?? 'Not configured'}</summary>
      <p className="my-2 text-xs text-text-secondary">Optional, for this project connection only. Apply explicitly to read a public GHCR image and/or a public HTTPS health endpoint. No credentials or image layers are sent or downloaded. A registry tag alone does not establish live production.</p>
      {target && <p role="status" className="text-xs">Active: {target.environment}{target.image ? ' · ghcr.io/' + target.image : ''}{target.hasHealth ? ' · health configured' : ''}</p>}
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        const config = parseProductionTarget({ version: 1, environment: environment.trim(),
          registry: image.trim() ? { image: image.trim(), tagMode } : null,
          health: url.trim() ? { url: url.trim(), commitField: commitField.trim(), healthyField: healthyField.trim() } : null,
        });
        if (!config) { setError('Use a valid environment, GHCR image name and HTTPS health settings.'); return; }
        setError('');
        void onApply(config);
      }}>
        <label className="grid gap-1 text-xs">GitHub environment<input name="production-environment" className={input} value={environment} maxLength={128} onChange={(e) => setEnvironment(e.target.value)} required disabled={busy} /></label>
        <label className="grid gap-1 text-xs">GHCR image (optional)<input name="production-image" className={input} placeholder="owner/image" value={image} maxLength={255} onChange={(e) => setImage(e.target.value)} disabled={busy} /></label>
        <label className="grid gap-1 text-xs">Tag mapping<select className={input} value={tagMode} onChange={(e) => setTagMode(e.target.value === 'release-date-short-sha' ? 'release-date-short-sha' : 'full-sha')} disabled={busy}><option value="full-sha">Full commit SHA</option><option value="release-date-short-sha">YYMM.DD.sha7</option></select></label>
        <label className="grid gap-1 text-xs">Public health URL (optional)<input name="production-health" className={input} type="url" value={url} maxLength={2048} onChange={(e) => setUrl(e.target.value)} disabled={busy} /></label>
        {url && <><label className="grid gap-1 text-xs">Commit field<input className={input} value={commitField} onChange={(e) => setCommitField(e.target.value)} disabled={busy} /></label><label className="grid gap-1 text-xs">Healthy boolean field<input className={input} value={healthyField} onChange={(e) => setHealthyField(e.target.value)} disabled={busy} /></label></>}
        <Button type="submit" variant="outline" disabled={busy}>Apply production target</Button>
        {target && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setError(''); void onApply(null); }}>Clear production target</Button>}
      </form>
      {error && <p role="alert" className="mt-2 text-xs">{error}</p>}
    </details>
  );
}
