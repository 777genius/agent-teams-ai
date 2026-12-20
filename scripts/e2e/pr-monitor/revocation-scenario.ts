import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { boardRoot, hostButton } from './scenario.ts';
import { isRecord, pause, VisualBoard } from './visual-driver.ts';

import type { FixtureCdp } from './cdp.ts';
import type { NativeScenario } from './scenario.ts';

/** Fixed fixture probe: no selector or user data is interpolated into code. */
export function cachedDetailDiagnostics(cdp: Pick<FixtureCdp, 'evaluate'>): Promise<unknown> {
  return cdp.evaluate(`(()=>{
    const section=Array.from(document.querySelectorAll('section[aria-label="Pull Requests"]'))
      .find(e=>e.getBoundingClientRect().width>0&&e.querySelector('header p')?.textContent?.toLowerCase()==='test/fixture');
    const root=section?.querySelector('.inflight-board');
    const row=root?.querySelector('[data-pr="3"]');
    const refresh=Array.from(section?.querySelectorAll('button')??[]).find(e=>e.textContent?.trim()==='Refresh');
    return {board:Boolean(root),row:Boolean(row),selected:row?.getAttribute('aria-pressed')??null,detail:Boolean(root?.querySelector('[aria-label="PR 3"]')),refreshDisabled:refresh?.disabled??null};
  })()`);
}

/** Observe the real feature promise beyond the coordinator's early abort reply.
 * This test-bundle transform changes neither the request, signal nor result.
 * It records identity and result shape only, never private source payloads.
 */
export function nativeReadReceiptPlugin(auditPath: string): string {
  const marker = 'createBoardReadCoordinator((request, signal) => feature.read(request, signal))';
  const callback = `createBoardReadCoordinator(async (request, signal) => {
    const trace = (event, result) => prMonitorRecordRead(
      ${JSON.stringify(auditPath)},
      JSON.stringify({
        provider: event === 'aborted' ? 'native-board-abort' : 'native-board-read', event,
        ...(event === 'aborted' ? { abortReason: signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled' } : {}),
        requestId: request.requestId,
        contextId: request.contextId,
        projectId: request.projectId,
        monotonicNs: process.hrtime.bigint().toString(),
        ...(result === undefined ? {} : {
          ok: result.ok,
          hasValue: Object.hasOwn(result, 'value'),
          errorKind: result.ok ? null : result.error.kind,
        }),
      }) + '\\n'
    );
    const onAbort = () => trace('aborted');
    trace('started');
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await feature.read(request, signal);
      trace('completed', result);
      return result;
    } catch (error) {
      trace('threw');
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  })`;
  return `{name:'pr-monitor-native-read-receipt',enforce:'pre',transform(source,id){
    if(!id.replaceAll('\\\\','/').endsWith('/features/pr-monitor/main/adapters/input/ipc.ts'))return;
    const marker=${JSON.stringify(marker)};
    if(source.split(marker).length!==2)throw new Error('Native board read receipt boundary changed');
    return "import {appendFileSync as prMonitorRecordRead} from 'node:fs';\\n"+source.replace(marker,${JSON.stringify(callback)});
  }}`;
}

async function waitForAudit(
  scenario: NativeScenario,
  from: number,
  predicate: (event: Record<string, unknown>) => boolean,
  label: string
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 30_000;
  do {
    const match = (await scenario.audit()).slice(from).filter(isRecord).find(predicate);
    if (match) return match;
    await pause(20);
  } while (Date.now() < deadline);
  throw new Error('Timed out: ' + label);
}

function monotonic(event: Record<string, unknown>): bigint {
  assert(typeof event.monotonicNs === 'string' && /^\d+$/.test(event.monotonicNs));
  return BigInt(event.monotonicNs);
}

/** Real refresh -> held raw provider response -> native context revocation -> late result. */
export async function qualifyPendingRevocation(
  scenario: NativeScenario,
  contextId: string
): Promise<string[]> {
  const cdp = scenario.client();
  const id = 'TEST-e16-context-revocation';
  const primaryTitle = 'TEST deterministic pull request';
  const secondaryTitle = 'TEST secondary project pull request';
  const privatePresent = `Boolean(document.querySelector('.inflight-board,[aria-label="PR 3"]'))||[${JSON.stringify(primaryTitle)},${JSON.stringify(secondaryTitle)}].some(text=>document.body.innerText.includes(text))`;
  const board = new VisualBoard(cdp, boardRoot());
  // A prior pane change can still be refreshing this board. Let that real
  // refresh finish before selecting the cached detail used by this scenario.
  await cdp.waitFor(
    `Boolean(${boardRoot()})&&(${hostButton('Refresh')})?.disabled===false`,
    'cached private board ready before selecting its detail',
    90_000
  );
  // Move the real pointer first, as in the split-pane checks, then let the
  // normal click helper revalidate stable geometry after hover effects.
  const title = `${boardRoot()}?.querySelector('[data-pr="3"] .gutter .title')`;
  await cdp.waitFor(`Boolean(${title})`, 'cached private board row before pointer movement');
  await cdp.evaluate(
    `(${title}).scrollIntoView({behavior:'instant',block:'center',inline:'nearest'})`
  );
  await board.point(title, 'hover');
  await board.settle();
  await scenario.click(title);
  try {
    await cdp.waitFor(
      `${boardRoot()}?.querySelector('[aria-label="PR 3"]')&&(${hostButton('Refresh')})?.disabled===false`,
      'cached private board and detail before the pending refresh'
    );
  } catch (error) {
    // Preserve the failed condition without recording private board content.
    const state = await cachedDetailDiagnostics(cdp).catch(() => null);
    throw new Error(
      `Cached detail was not ready: ${String(error)}; state=${JSON.stringify(state)}`,
      {
        cause: error,
      }
    );
  }
  const before = (await scenario.audit()).length;
  await scenario.phase('passed', { holdOpenInventory: id, releaseOpenInventory: undefined });
  let released = false;
  try {
    await board.click(board.button('Refresh'));
    const started = await waitForAudit(
      scenario,
      before,
      (event) =>
        event.provider === 'held-inventory' && event.id === id && event.event === 'started',
      'renderer refresh reaches its held raw GitHub inventory'
    );
    const reads = (await scenario.audit())
      .slice(before)
      .filter(isRecord)
      .filter(
        (event) =>
          event.provider === 'native-board-read' &&
          event.event === 'started' &&
          event.contextId === scenario.request.contextId &&
          event.projectId === scenario.request.projectId
      );
    assert.equal(reads.length, 1, 'The pending fixture must belong to one actual native refresh');
    const nativeRead = reads[0]!;
    assert(typeof nativeRead.requestId === 'string' && nativeRead.requestId.length > 0);
    assert(monotonic(nativeRead) < monotonic(started));
    assert.equal(
      await cdp.evaluate(`(${hostButton('Refresh')})?.disabled`),
      true,
      'Raw inventory was held without an active native refresh'
    );
    assert.equal(await cdp.evaluate(`Boolean(${boardRoot()})`), true);
    await cdp.waitFor(
      `${boardRoot()}?.querySelector('.refresh-tip .tip-title')?.textContent==='Refreshing from GitHub'&&${boardRoot()}?.querySelector('.refresh-step.s-running .refresh-name')?.textContent==='Read repository board'`,
      'cached board exposes the real running provider progress before revocation'
    );
    assert.equal(
      (await scenario.audit())
        .slice(before)
        .filter(isRecord)
        .some(
          (event) =>
            event.provider === 'native-board-read' &&
            event.requestId === nativeRead.requestId &&
            event.event === 'completed'
        ),
      false,
      'The actual feature read completed before its raw response was released'
    );

    await cdp.evaluate(
      `window.__agentTeamsDevStore.getState().switchContext(${JSON.stringify(contextId)})`
    );
    await cdp.waitFor(
      `window.__agentTeamsDevStore.getState().activeContextId===${JSON.stringify(contextId)}&&!window.__agentTeamsDevStore.getState().isContextSwitching`,
      'actual native context switch while the provider read remains held'
    );
    assert.equal(
      await cdp.evaluate(`Boolean(${privatePresent})`),
      false,
      'Native context switch retained private board/detail before raw response release'
    );
    const aborted = await waitForAudit(
      scenario,
      before,
      (event) =>
        event.provider === 'held-inventory' && event.id === id && event.event === 'aborted',
      'native context revocation reaches the actual provider AbortSignal'
    );
    assert.equal(aborted.abortName, 'AbortError', 'A deadline cannot qualify context revocation');
    assert(monotonic(started) < monotonic(aborted));
    assert.equal(
      (await scenario.audit())
        .slice(before)
        .filter(isRecord)
        .some(
          (event) =>
            (event.provider === 'held-inventory' &&
              event.id === id &&
              event.event === 'released') ||
            (event.provider === 'native-board-read' &&
              event.requestId === nativeRead.requestId &&
              event.event === 'completed')
        ),
      false,
      'An early coordinator abort reply was mistaken for the actual feature completion'
    );
    await cdp.evaluate(`(()=>{
      const words=[${JSON.stringify(primaryTitle)},${JSON.stringify(secondaryTitle)}];
      const state={violations:[],observations:0};
      const privateText=text=>words.some(word=>text?.includes(word));
      const privateNode=node=>privateText(node.textContent)||(node instanceof Element&&(
        node.matches('.inflight-board,[aria-label="PR 3"]')||
        Boolean(node.querySelector('.inflight-board,[aria-label="PR 3"]'))
      ));
      const inspect=records=>{
        state.observations++;
        if((${privatePresent})||records.some(record=>
          privateText(record.oldValue)||Array.from(record.addedNodes).some(privateNode)
        ))
          state.violations.push(performance.now());
      };
      const observer=new MutationObserver(inspect);
      observer.observe(document.body,{childList:true,subtree:true,characterData:true,characterDataOldValue:true});
      globalThis.__prMonitorE16Visibility={state,observer,inspect};
      inspect([]);
    })()`);
    await scenario.phase('passed', { releaseOpenInventory: id });
    released = true;
    const rawRelease = await waitForAudit(
      scenario,
      before,
      (event) =>
        event.provider === 'held-inventory' && event.id === id && event.event === 'released',
      'the cancelled raw provider response is explicitly delivered late'
    );
    assert.equal(rawRelease.aborted, true);
    assert.equal(rawRelease.abortName, 'AbortError');
    assert(monotonic(aborted) < monotonic(rawRelease));
    const completed = await waitForAudit(
      scenario,
      before,
      (event) =>
        event.provider === 'native-board-read' &&
        event.requestId === nativeRead.requestId &&
        event.event === 'completed',
      'the real feature.read promise settles after the late raw provider response'
    );
    assert(monotonic(rawRelease) < monotonic(completed));
    assert.equal(completed.ok, false);
    assert.equal(completed.hasValue, false, 'A retired feature read returned private payload');
    assert(
      completed.errorKind === 'aborted' || completed.errorKind === 'invalid_request',
      'The actual feature completion did not reject the retired scope'
    );
    const visibility =
      await cdp.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const witness=globalThis.__prMonitorE16Visibility;
      witness.inspect(witness.observer.takeRecords());
      witness.observer.disconnect();
      resolve(witness.state);
    })))`);
    assert(isRecord(visibility) && Array.isArray(visibility.violations));
    assert.equal(
      visibility.violations.length,
      0,
      'Late private UI appeared in the revoked context'
    );
    assert.equal(await cdp.evaluate(`Boolean(${privatePresent})`), false);
    await cdp.screenshot(path.join(scenario.output, 'e16-late-response-masked.png'));
    await writeFile(
      path.join(scenario.output, 'e16-pending-revocation.json'),
      JSON.stringify(
        {
          source:
            'actual native renderer refresh and feature.read, raw GitHub response held externally',
          requestId: nativeRead.requestId,
          nativeRead,
          started,
          aborted,
          rawRelease,
          completed,
          maskedBeforeRelease: true,
          featureCompletionAfterRawRelease: true,
          visibility,
          transport:
            'GraphQL uses the native scoped fetch signal for CLI and device credentials; this is not a REST subprocess-cancellation claim.',
        },
        null,
        2
      )
    );
    await scenario.phase('passed', {
      holdOpenInventory: undefined,
      releaseOpenInventory: undefined,
    });
    return [
      'E16: actual refresh held at raw GitHub OPEN inventory, native context switch masks cached board/detail and aborts the source before release; the real feature promise then rejects without payload and no late UI appears through two render frames',
    ];
  } finally {
    if (!released) await scenario.phase('passed', { releaseOpenInventory: id });
    await cdp
      .evaluate('globalThis.__prMonitorE16Visibility?.observer.disconnect()')
      .catch(() => undefined);
  }
}
