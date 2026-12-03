import { useState } from 'react';

import { Button } from '@renderer/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@renderer/components/ui/collapsible';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select';
import { ChevronRight } from 'lucide-react';

import { parseProductionTarget } from '../../contracts';

import type { ProductionTargetConfig, ProductionTargetSummary } from '../../contracts';

export const ProductionTargetSettings = ({
  target,
  busy,
  onApply,
}: {
  target?: ProductionTargetSummary;
  busy: boolean;
  onApply: (value: ProductionTargetConfig | null) => Promise<void>;
}) => {
  const [environment, setEnvironment] = useState(target?.environment ?? '');
  const [image, setImage] = useState(target?.image ?? '');
  const [additionalImages, setAdditionalImages] = useState(
    target?.additionalImages?.join('\n') ?? ''
  );
  const [tagMode, setTagMode] = useState<'full-sha' | 'release-date-short-sha'>(
    target?.tagMode ?? 'full-sha'
  );
  const [url, setUrl] = useState(target?.health?.url ?? '');
  const [commitField, setCommitField] = useState(target?.health?.commitField ?? 'commit');
  const [healthyField, setHealthyField] = useState(target?.health?.healthyField ?? 'healthy');
  const [workflowId, setWorkflowId] = useState(target?.deployment?.workflowId.toString() ?? '');
  const [jobNames, setJobNames] = useState(target?.deployment?.jobNames.join('\n') ?? '');
  const [error, setError] = useState('');
  const input = 'rounded border border-border bg-surface px-2 py-1 text-sm text-text';
  return (
    <Collapsible className="rounded border border-border p-3">
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="group h-auto w-full justify-start gap-1 whitespace-normal p-0 text-left text-sm font-medium"
        >
          <ChevronRight
            className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90"
            aria-hidden="true"
          />
          Production target · {target?.environment ?? 'Not configured'}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="my-2 text-xs text-text-secondary">
          Optional, for this project connection only. Apply explicitly to read up to four public
          GHCR images and/or a public HTTPS health endpoint. No account credentials are sent, and no
          image layers are downloaded. A registry tag alone does not establish live production.
        </p>
        {target && (
          <p role="status" className="text-xs">
            Active: {target.environment}
            {target.image ? ' · ghcr.io/' + target.image : ''}
            {target.additionalImages?.map((value) => ' · ghcr.io/' + value).join('')}
            {target.hasHealth ? ' · health configured' : ''}
          </p>
        )}
        <form
          className="mt-3 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const extraImages = additionalImages
              .split('\n')
              .map((value) => value.trim())
              .filter(Boolean);
            const config = parseProductionTarget({
              version: 1,
              environment: environment.trim(),
              registry:
                image.trim() || extraImages.length
                  ? {
                      image: image.trim(),
                      tagMode,
                      ...(extraImages.length ? { additionalImages: extraImages } : {}),
                    }
                  : null,
              health: url.trim()
                ? {
                    url: url.trim(),
                    commitField: commitField.trim(),
                    healthyField: healthyField.trim(),
                  }
                : null,
              deployment:
                workflowId.trim() || jobNames.trim()
                  ? {
                      workflowId: Number(workflowId),
                      jobNames: jobNames
                        .split('\n')
                        .map((name) => name.trim())
                        .filter(Boolean),
                    }
                  : null,
            });
            if (!config) {
              setError(
                'Check the environment, images and health settings. Use up to four distinct GHCR images. Deployment timing needs a positive workflow ID and one to 25 distinct job names.'
              );
              return;
            }
            setError('');
            void onApply(config);
          }}
        >
          <label className="grid gap-1 text-xs">
            GitHub environment
            <input
              name="production-environment"
              className={input}
              value={environment}
              maxLength={128}
              onChange={(e) => setEnvironment(e.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label className="grid gap-1 text-xs">
            GHCR image (optional)
            <input
              name="production-image"
              className={input}
              placeholder="owner/image"
              value={image}
              maxLength={255}
              onChange={(e) => setImage(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="grid gap-1 text-xs text-text">
            Additional GHCR images, one per line (up to three)
            <textarea
              name="production-additional-images"
              className={input}
              placeholder="owner/worker"
              value={additionalImages}
              maxLength={767}
              rows={2}
              onChange={(e) => setAdditionalImages(e.target.value)}
              disabled={busy}
            />
          </label>
          <div className="grid gap-1 text-xs">
            <span>Tag mapping for all images</span>
            <Select
              value={tagMode}
              onValueChange={(value) =>
                setTagMode(
                  value === 'release-date-short-sha' ? 'release-date-short-sha' : 'full-sha'
                )
              }
              disabled={busy}
            >
              <SelectTrigger aria-label="Tag mapping">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="full-sha">Full commit SHA</SelectItem>
                <SelectItem value="release-date-short-sha">YYMM.DD.sha7</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label className="grid gap-1 text-xs">
            Public health URL (optional)
            <input
              name="production-health"
              className={input}
              type="url"
              value={url}
              maxLength={2048}
              onChange={(e) => setUrl(e.target.value)}
              disabled={busy}
            />
          </label>
          {url && (
            <>
              <label className="grid gap-1 text-xs">
                Commit field
                <input
                  className={input}
                  value={commitField}
                  onChange={(e) => setCommitField(e.target.value)}
                  disabled={busy}
                />
              </label>
              <label className="grid gap-1 text-xs">
                Healthy boolean field
                <input
                  className={input}
                  value={healthyField}
                  onChange={(e) => setHealthyField(e.target.value)}
                  disabled={busy}
                />
              </label>
            </>
          )}
          <label className="grid gap-1 text-xs">
            Deployment workflow ID (optional)
            <input
              name="production-workflow"
              className={input}
              inputMode="numeric"
              value={workflowId}
              maxLength={16}
              onChange={(e) => setWorkflowId(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Deployment jobs, one exact name per line
            <textarea
              name="production-jobs"
              className={input}
              value={jobNames}
              maxLength={5025}
              rows={2}
              onChange={(e) => setJobNames(e.target.value)}
              disabled={busy}
            />
          </label>
          <Button type="submit" variant="outline" disabled={busy}>
            Apply production target
          </Button>
          {target && (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setError('');
                void onApply(null);
              }}
            >
              Clear production target
            </Button>
          )}
        </form>
        {error && (
          <p role="alert" className="mt-2 text-xs">
            {error}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
};
