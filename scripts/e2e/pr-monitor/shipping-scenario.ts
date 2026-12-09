import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  projectRepositoryBoardToInflight,
  repositoryBoardProductionCommit,
} from '@pr-monitor/core';

import {
  ENVIRONMENT,
  IMAGE,
  PRODUCTION_SHA,
  SECONDARY_IMAGE,
  SHIPPING_PARENT_SHA,
  SHIPPING_REPLACEMENT_SHA,
} from './production-fixture.ts';
import { REPLACEMENT_RUN, SHIPPING_RUN } from './provider-shipping-fixture.ts';
import {
  assertHostLink,
  boardRoot,
  readBoardWithAudit,
  refresh,
  setPhaseAfterBoardReadsSettle,
} from './scenario.ts';

import type { FixtureState } from './fixture-state.ts';
import type { NativeScenario } from './scenario.ts';

const panel = `${boardRoot()}?.querySelector('[aria-label="PR 4"]')`;

/** The native board consumes raw inclusion proof, never a fixture-supplied shippedBy. */
export async function qualifySharedShipping(
  s: NativeScenario,
  options: { observeDeployments: boolean }
): Promise<string[]> {
  const observations = [];
  for (const mode of [
    'unproven',
    'shared',
    'replacement-unproven',
    'replacement',
  ] as const satisfies readonly NonNullable<FixtureState['shippingEvidence']>[]) {
    await setPhaseAfterBoardReadsSettle(s, 'production', { shippingEvidence: mode });
    await refresh(s);
    const { source, calls } = await readBoardWithAudit(s, 'shipping-' + mode);
    assert(
      source.shipping && source.shipping.repositoryId === source.repositoryId,
      'Shipping proof is missing its bound repository'
    );
    assert.equal(source.shipping.coverage, 'complete');
    const view = projectRepositoryBoardToInflight(source);
    const first = view.prs.find((pr) => pr.number === 4);
    const companion = view.prs.find((pr) => pr.number === 5);
    assert(first && companion);
    const proofs = calls.filter((event) => event.operation === 'RepositoryBoardShipping');
    assert(proofs.length > 0, 'Native source skipped the real shipping GraphQL adapter');
    assert(
      proofs.every(
        (event) => typeof event.nodes === 'number' && event.nodes > 0 && event.nodes <= 4
      )
    );
    assert(
      proofs.every((event) => event.includeDeployments === options.observeDeployments),
      'Shipping requested deployment evidence outside the current account capability'
    );
    if (!options.observeDeployments) {
      assert(source.pullRequests.every((pr) => pr.ci?.deployments === undefined));
      assert(source.shipping.runs.every((entry) => entry.deployments.length === 0));
      for (const pr of [first, companion]) {
        assert.deepEqual(pr.deploymentReports, []);
        assert(!pr.spans.some((span) => span.kind === 'deploy'));
        assert(!pr.markers.some((marker) => marker.kind === 'deployed'));
      }
      assert.equal(
        await s.client().evaluate(`${panel}?.innerText.includes('Reported GitHub deployments')`),
        false,
        'Device Flow fabricated a GitHub deployment report'
      );
    }
    assert(
      calls.some(
        (event) =>
          typeof event.query === 'string' &&
          new URLSearchParams(event.query).get('event') === 'push'
      ),
      'Native source skipped the default-branch push inventory'
    );
    if (mode === 'unproven') {
      assert.equal(first.shippedBy?.runId, SHIPPING_RUN);
      assert.deepEqual(first.shippedBy.withPrs, []);
      assert.equal(
        companion.shippedBy,
        null,
        'Nearby merge time fabricated shared shipping without ancestry'
      );
      assert.notEqual(companion.productionEvidence?.state, 'observed-live');
      await s
        .client()
        .waitFor(
          `!${panel}?.innerText.includes('Deployed with')`,
          'unproven companion is absent from shared-shipping facts'
        );
    } else {
      const selected = mode === 'replacement' ? REPLACEMENT_RUN : SHIPPING_RUN;
      for (const pr of [first, companion]) {
        assert.equal(pr.shippedBy?.runId, selected);
        assert.deepEqual(pr.shippedBy.withPrs, [pr.number === 4 ? 5 : 4]);
      }
      if (mode === 'replacement-unproven') {
        assert.equal(first.shippedBy?.outcome, 'cancelled');
        assert(
          ![first, companion].some((pr) =>
            pr.spans.some((span) => span.current && span.url?.includes('/runs/' + REPLACEMENT_RUN))
          ),
          'An unrelated newer push replaced the proven cancelled build'
        );
        assert.equal(repositoryBoardProductionCommit(source, ENVIRONMENT), PRODUCTION_SHA);
      } else {
        const commit = mode === 'replacement' ? SHIPPING_REPLACEMENT_SHA : PRODUCTION_SHA;
        assert.equal(repositoryBoardProductionCommit(source, ENVIRONMENT), commit);
        for (const pr of [first, companion]) {
          assert.equal(pr.shippedBy?.sha, commit);
          if (options.observeDeployments)
            assert(
              pr.spans.some(
                (span) =>
                  span.current === true && span.kind === 'deploy' && span.outcome === 'success'
              ),
              'Joined provider deployment was not rendered as its own stage'
            );
          assert.equal(pr.productionEvidence?.state, 'observed-live');
          if (mode === 'replacement')
            assert(
              pr.spans.some(
                (span) =>
                  span.current === false &&
                  span.outcome === 'cancelled' &&
                  span.url?.includes('/runs/' + SHIPPING_RUN)
              ),
              'Replacement discarded the cancelled known execution'
            );
        }
        assert.deepEqual(
          view.registry.builds[commit]?.map((image) => image.label),
          [IMAGE, SECONDARY_IMAGE]
        );
        await s
          .client()
          .waitFor(
            `${panel}?.innerText.includes('Deployed with') && ${panel}.innerText.includes('#5') && ${panel}.innerText.includes('observed live')`,
            'native shared-shipping and health facts for both included PRs'
          );
        if (mode === 'shared') {
          await assertHostLink(
            s,
            'shipped-with companion PR',
            `Array.from(${panel}?.querySelectorAll('.fact-row')??[]).find(e=>e.querySelector('dt')?.textContent==='Deployed with')?.querySelector('a.pr-link')`,
            'https://github.com/test/fixture/pull/5'
          );
        }
        if (mode === 'replacement') {
          await s
            .client()
            .waitFor(
              `${panel}?.innerText.includes('TEST replacement production build')`,
              'native replacement build is selected'
            );
          assert.equal(
            await s
              .client()
              .evaluate(`Boolean(${boardRoot()}?.querySelector('[data-pr="4"] .seg-cancelled'))`),
            true,
            'Cancelled historical interval disappeared from the native timeline'
          );
        }
      }
    }
    assert(!JSON.stringify(source).includes('TEST_SECRET_PROVIDER_PAYLOAD'));
    await s.client().screenshot(path.join(s.output, 'e13-shipping-' + mode + '.png'));
    observations.push({
      mode,
      shipping: source.shipping,
      rows: [first, companion].map((pr) => ({
        number: pr.number,
        shippedBy: pr.shippedBy,
        spans: pr.spans,
        production: pr.productionEvidence,
      })),
      proofBatches: proofs.map((event) => event.nodes),
    });
  }
  await writeFile(
    path.join(s.output, 'e13-shared-shipping.json'),
    JSON.stringify(
      {
        repository: 'TEST/fixture',
        mergedCommits: [PRODUCTION_SHA, SHIPPING_PARENT_SHA],
        replacementCommit: SHIPPING_REPLACEMENT_SHA,
        deploymentObservationsAvailable: options.observeDeployments,
        observations,
      },
      null,
      2
    )
  );
  await setPhaseAfterBoardReadsSettle(s, 'production', { shippingEvidence: undefined });
  await refresh(
    s,
    `${panel}?.innerText.includes('observed live') && !${panel}.innerText.includes('Deployed with')`
  );
  return [
    'E13/F16: raw default-branch inventory, exact run/attempt/job joins and immutable ancestry prove two PRs shipped by one build; a newer run without inclusion stays unselected, the proven replacement preserves cancelled history, and both configured images follow the selected shared commit; the shipped-with link reaches the exact companion PR through the native host callback',
    options.observeDeployments
      ? 'CLI shipping: joined GitHub deployment evidence appears as its own observed stage'
      : 'Device shipping: ancestry, configured health and registry evidence remain available without requesting or fabricating GitHub deployment reports or stages',
  ];
}
