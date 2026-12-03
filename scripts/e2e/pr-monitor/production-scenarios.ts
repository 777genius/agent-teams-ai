import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';

import { ENVIRONMENT, IMAGE, PRODUCTION_SHA, SECONDARY_IMAGE } from './production-fixture.ts';
import { boardRoot, readBoard, refresh } from './scenario.ts';
import { VisualBoard } from './visual-driver.ts';

import type { NativeScenario } from './scenario.ts';
import type { RepositoryBoardProductionObservation } from '@pr-monitor/core';

type Registry = NonNullable<RepositoryBoardProductionObservation['registry']>;
function imageObservations(source: RepositoryBoardProductionObservation | undefined): Registry[] {
  assert(source?.registry, 'Primary configured image is missing');
  const additional = source.registries;
  assert(
    Array.isArray(additional) && additional.length > 0,
    'Additional image observations are missing'
  );
  return [source.registry, ...additional];
}

/** One target/grant, two real registry exchanges, and independent partial failure. */
export async function qualifyMultipleImages(s: NativeScenario, panel: string): Promise<string[]> {
  const initial = await readBoard(s, 'two-production-images');
  const images = imageObservations(initial.production);
  assert.equal(initial.production?.environment, ENVIRONMENT);
  assert.deepEqual(
    images.map((image) => image.image),
    [IMAGE, SECONDARY_IMAGE]
  );
  assert(
    images.every(
      (image) =>
        image.candidate?.revision === PRODUCTION_SHA && image.commitMatch === 'revision-matched'
    )
  );
  assert.notEqual(
    images[0]!.candidate!.digest,
    images[1]!.candidate!.digest,
    'The two images reused one fixture digest'
  );
  const projected = projectRepositoryBoardToInflight(initial);
  assert.deepEqual(
    projected.registry.builds[PRODUCTION_SHA]?.map((image) => image.label),
    [IMAGE, SECONDARY_IMAGE]
  );
  await s
    .client()
    .waitFor(
      `${panel}?.innerText.includes(${JSON.stringify(SECONDARY_IMAGE)})`,
      'both configured images appear in the original production detail'
    );
  await s.client().screenshot(path.join(s.output, 'e13-two-production-images.png'));

  await s.phase('production', { secondaryRegistryUnavailable: true });
  await refresh(s);
  const partial = await readBoard(s, 'secondary-image-unavailable');
  const failedImages = imageObservations(partial.production);
  assert(
    failedImages[0]?.candidate && failedImages[0].latest,
    'Secondary failure discarded the successful primary image'
  );
  const failed = failedImages[1];
  assert(failed && failed.image === SECONDARY_IMAGE);
  assert.equal(failed.candidate, null);
  assert.equal(failed.latest, null);
  assert.equal(failed.commitMatch, 'unknown');
  assert.equal(failed.relation, 'unknown');
  assert.equal(
    partial.production?.health?.healthy,
    true,
    'Image failure discarded independent environment health'
  );
  const partialView = projectRepositoryBoardToInflight(partial);
  assert.deepEqual(
    partialView.registry.builds[PRODUCTION_SHA]?.map((image) => image.label),
    [IMAGE]
  );
  const unknown = partialView.registry.live.find((image) => image.label === SECONDARY_IMAGE);
  assert(
    unknown && /unknown|unavailable/i.test(unknown.status ?? ''),
    'Failed image was not explicitly marked unknown/unavailable'
  );
  assert.equal(
    unknown.healthy,
    null,
    'Shared environment health falsely verified an unreadable image'
  );
  assert.equal(unknown.commit, null, 'An unreadable image inherited an unverified commit');
  assert(!JSON.stringify(partial).includes('TEST_SECRET_PROVIDER_PAYLOAD'));
  const board = new VisualBoard(s.client(), boardRoot());
  await board.point(board.element('.tb-landed'), 'hover');
  await s
    .client()
    .waitFor(
      `(()=>{const text=${boardRoot()}?.querySelector('[role="tooltip"]')?.innerText??'';return text.includes(${JSON.stringify(SECONDARY_IMAGE)})&&/unknown|unavailable/i.test(text);})()`,
      'unknown secondary image is visible in the original registry tooltip'
    );
  await s.client().screenshot(path.join(s.output, 'e13-partial-production-images.png'));
  await board.neutralPointer();

  await s.phase('production', { secondaryRegistryUnavailable: false });
  await refresh(s, `${panel}?.innerText.includes(${JSON.stringify(SECONDARY_IMAGE)})`);
  const recovered = imageObservations((await readBoard(s, 'secondary-image-recovered')).production);
  assert(
    recovered.every(
      (image) => image.candidate && image.latest && image.commitMatch === 'revision-matched'
    )
  );
  await writeFile(
    path.join(s.output, 'e13-multiple-images.json'),
    JSON.stringify(
      {
        environment: ENVIRONMENT,
        images,
        partial: failedImages,
        failedProjection: unknown,
        recovery: recovered.map((image) => image.image),
        sameGrant: true,
      },
      null,
      2
    )
  );
  return [
    'E13/F17: one native target/grant observes two distinct images; one registry HTTP500 retains its successful sibling and independent health, exposes unknown image identity without a false live claim, redacts provider diagnostics, and recovers',
  ];
}
