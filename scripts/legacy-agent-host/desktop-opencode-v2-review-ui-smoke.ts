import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TaskChangeLedgerReader } from '@agent-teams/task-change-ledger';
import { digest } from '../../packages/legacy-agent-host/dist/team/identity.js';
import { fileDigest } from './desktop-backend-fixture.ts';
import { captureReadiness } from './desktop-launch-ui-smoke.ts';
import { readNativeReviewSeed } from './desktop-native-review-fixture.ts';
import { readDesktopNativeHostProcesses, readDesktopNativeStopSessions, observeDesktopOpenCodeMetadata, captureDesktopOpenCodeGlobalMetadata, captureDesktopOpenCodeProjectMetadata } from './desktop-native-stop-fixture.ts';
import { createDesktopUiControls, desktopJsLiteral } from './desktop-ui-controls.ts';
import { expandOriginalReviewLaunchSettings } from './desktop-review-launch-settings.ts';
import { createDesktopReviewHunkControls, readDesktopReviewDecisions } from './desktop-review-hunk-controls.ts';
import { V2_REVIEW_BOOTSTRAP, V2_REVIEW_SUBJECT, V2_REVIEW_TOOL_PREFIX } from './desktop-opencode-v2-review-model.ts';
import type { startOpenCodeV2ReviewModel } from './desktop-opencode-v2-review-model.ts';
import type { prepareDesktopBackendFixture } from './desktop-backend-fixture.ts';
import type { UiCdpPort } from './desktop-ui-controls.ts';

type Row = Record<string, unknown>;
const record = (value: unknown): Row => { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value as Row; };
const json = async (path: string) => record(JSON.parse(await readFile(path, 'utf8')));
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
async function rows(path: string): Promise<Row[]> {
  try { return (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean).map(line => record(JSON.parse(line))); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}
async function files(path: string): Promise<Row[]> {
  const names = (await readdir(path)).filter(name => /^[A-Za-z0-9_-]+\.json$/.test(name));
  assert.ok(names.length <= 128); return Promise.all(names.map(name => json(join(path, name))));
}

/** Original UI + native V2 edits + existing Host journal and Review writer; no synthetic events. */
export async function runDesktopOpenCodeV2ReviewUiSmoke(cdp: UiCdpPort, options: {
  fixture: Awaited<ReturnType<typeof prepareDesktopBackendFixture>>;
  model: Awaited<ReturnType<typeof startOpenCodeV2ReviewModel>>;
  evidence: Row;
  group: number;
  observeOwnedHost(): void;
  assertOwnedRenderer(): void;
}) {
  const { fixture, model } = options; assert.ok(fixture.uiSeed);
  const seed = await readNativeReviewSeed(fixture.root);
  assert.equal(seed.partialCoverage, undefined, 'V2 does not claim Claude hook evidence');
  const steps: Row[] = [], step = (value: Row) => { steps.push(value); };
  const proof: Row = { status: 'INCOMPLETE', provider: 'opencode-v2', version: '2.1.4', steps,
    scope: 'Original Launch and Task Start, exact native read/two edits, targeted Stop, Changes Keep/Reject/Undo/Redo/history and renderer reload',
    seedSha256: await fileDigest(join(fixture.root, 'native-review-ui-seed.json')),
    sourceSha256: await fileDigest(import.meta.filename),
    modelSourceSha256: await fileDigest(join(import.meta.dirname, 'desktop-opencode-v2-review-model.ts')),
    intervalCoverage: 'partial; only the exact native edit byte chain is qualified' };
  options.evidence.nativeReviewUiProof = proof;
  const ui = createDesktopUiControls(cdp, { assertOwnedRenderer: options.assertOwnedRenderer, step });
  const poll = async <T>(read: () => Promise<T>, accept: (value: T) => boolean, label: string, ms = 60_000): Promise<T> => {
    const end = Date.now() + ms; let value = await read();
    while (!accept(value) && Date.now() < end) {
      assert.deepEqual(model.failures, []); await new Promise<void>(done => setTimeout(done, 100)); value = await read();
    }
    assert.ok(accept(value), label); return value;
  };
  const team = join(fixture.root, 'hoststore/teams/test-desktop-backend');
  const owner = () => json(join(team, '.host-owner/state.json'));
  const globalMetadata = await captureDesktopOpenCodeGlobalMetadata(cdp, fixture, options.group, options.assertOwnedRenderer);
  proof.originalGlobalMetadata = globalMetadata;
  await ui.observeInput(); await ui.clickSidebar(fixture.uiSeed.subject);
  await ui.click('button', 'original saved V2 Team Launch', 'Launch'); options.observeOwnedHost();
  const optional = record(await ui.waitRead(`(() => {
    const buttons=[...document.querySelectorAll('[role="dialog"] button[aria-controls]')].filter(node=>node.textContent.includes('Optional launch settings'));
    return buttons.length===1?{id:buttons[0].getAttribute('aria-controls'),expanded:buttons[0].getAttribute('aria-expanded')}:null;
  })()`, 'original optional launch settings'));
  if (optional.expanded !== 'true') {
    assert.ok(typeof optional.id === 'string');
    const selector = `[role="dialog"] button[aria-controls=${desktopJsLiteral(optional.id)}]`;
    await ui.scrollTo(selector, 'original optional launch settings');
    await expandOriginalReviewLaunchSettings(cdp, { controlId: optional.id, assertOwnedRenderer: options.assertOwnedRenderer, step });
  }
  await ui.waitRead(`document.querySelector('[role="dialog"] #dialog-prompt')?.value===''&&!document.querySelector('[role="dialog"] #dialog-prompt')?.disabled`,
    'original saved prompt hydration');
  // The original button includes a brand monogram in textContent. Its accessible
  // name carries the exact provider/model label without that decorative text.
  await ui.waitRead(`Boolean(document.querySelector('[role="dialog"] button[aria-label="OpenCode provider, TEST-model"]'))`,
    'exact captured V2 model displayed');
  await ui.scrollTo('[role="dialog"] #dialog-prompt', 'original V2 review prompt');
  await ui.click('[role="dialog"] #dialog-prompt', 'focus original V2 review bootstrap');
  await cdp.send('Input.insertText', { text: V2_REVIEW_BOOTSTRAP });
  await ui.waitRead(`document.querySelector('[role="dialog"] #dialog-prompt')?.value===${desktopJsLiteral(V2_REVIEW_BOOTSTRAP)}`,
    'one deliberate original bootstrap');
  const preflightDeadline = Date.now() + 120_000;
  const remainingPreflightMs = () => {
    options.assertOwnedRenderer();
    const remaining = preflightDeadline - Date.now();
    assert.ok(remaining > 0, 'Original V2 preflight observation deadline expired');
    return remaining;
  };
  const observePreflight = () => ui.waitRead(`[...document.querySelectorAll('[role="dialog"] button')].some(node=>node.textContent.trim()==='Launch team'&&!node.disabled)`,
    'original captured V2 readiness permits Launch', remainingPreflightMs(), Boolean, { deadline: preflightDeadline });
  await observePreflight();
  // Launch is enabled while provider status still loads and model checks start automatically
  // (providerStatusLoading), so the probe may reach the model only after this point.
  await poll(async () => model.probes, rows => rows.length > 0, 'original preflight model probe', remainingPreflightMs());
  assert.ok(model.probes.every(row => row.tools === 0));
  assert.equal(model.observations.length, 0, 'preflight never dispatches the business prompt');
  // The model request arrives while the original probe still holds its native child; metadata
  // correlation requires every probe/verification receipt to have finished its close.
  await poll(() => files(join(fixture.root, 'hoststore/management-commands')),
    receipts => receipts.every(receipt => receipt.resourceHeld === false),
    'original preflight probe releases its native child', remainingPreflightMs());
  const selected = await captureDesktopOpenCodeProjectMetadata(fixture, options.group, globalMetadata,
    { remainingMs: remainingPreflightMs, assertOwnedRenderer: options.assertOwnedRenderer, beforePhysical: observePreflight });
  let metadata = selected.captured; proof.metadataSources = selected.metadataSources;
  proof.originalMetadataBeforeLaunch = metadata;
  await captureReadiness(cdp, fixture.handleId, proof, options.assertOwnedRenderer, 'before-original-submit');
  await ui.scrollTo('[role="dialog"] button', 'original V2 Launch team ready', 'Launch team');
  await ui.click('[role="dialog"] button', 'original V2 Launch team once', 'Launch team');
  const launchObservedAt = Date.now();
  const dialogDeadline = launchObservedAt + 180_000;
  const dispatchDeadline = dialogDeadline + 60_000;
  const bootstrapDeadline = dispatchDeadline + 60_000;
  await ui.waitRead(`!document.querySelector('[role="dialog"] #dialog-prompt')`, 'Launch dialog closes',
    dialogDeadline - Date.now(), Boolean, { deadline: dialogDeadline });
  const initial = await poll(owner, state => Array.isArray(state.runtimeCaptures) && state.runtimeCaptures.length === 1,
    'one original runtime capture', Math.min(60_000, dispatchDeadline - Date.now()));
  const capture = record((initial.runtimeCaptures as unknown[])[0]);
  assert.equal(record(initial.savedSettings).model, 'test-local/TEST-model');
  assert.equal(record(initial.savedSettings).skipPermissions, true);
  const sessions = () => readDesktopNativeStopSessions(fixture.root).then(values => values.filter(row => record(row.binding).runId === capture.launchId));
  const timing: Row = {};
  proof.bootstrapLaunchTiming = timing;
  const bootstrapOutboxes = await poll(async () => {
    const outboxes = await files(join(team, '.host-owner/outbox')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const original = outboxes.filter(row => record(row.binding).runId === capture.launchId &&
      row.content === V2_REVIEW_BOOTSTRAP);
    assert.ok(original.length <= 1, 'no repeated original V2 Review bootstrap');
    return original;
  }, values => values.length === 1, 'one original V2 Review bootstrap outbox', dispatchDeadline - Date.now());
  const bootstrapOutbox = bootstrapOutboxes[0]!;
  assert.equal(bootstrapOutbox.principalId, 'TEST-human');
  assert.equal(typeof bootstrapOutbox.inputId, 'string');
  assert.equal(bootstrapOutbox.inputId, bootstrapOutbox.deliveryId);
  timing.outboxObservedMs = Date.now() - launchObservedAt;
  // Capturing the run can precede native open and dispatch. Only the original
  // runtime's durable submit claim starts the MCP result window.
  const dispatched = await poll(sessions, values => {
    if (values.length !== 1) return false;
    const runtime = values[0]!;
    if (runtime.phase !== 'allocated' || runtime.custody !== 'owned' ||
      runtime.nativeReady !== true || runtime.sealed !== false) return false;
    assert.deepEqual(runtime.binding, bootstrapOutbox.binding);
    const inputs = (runtime.inputs as unknown[]).map(record);
    if (inputs.length === 0) return false;
    assert.equal(inputs.length, 1, 'only the original V2 Review bootstrap before Task Start');
    const input = inputs[0]!;
    assert.equal(record(input.intent).inputId, bootstrapOutbox.inputId);
    return input.phase === 'claimed' || input.phase === 'consumed' || input.phase === 'terminal';
  }, 'original V2 Review bootstrap claimed by its ready runtime', dispatchDeadline - Date.now());
  options.assertOwnedRenderer();
  const dispatchedAt = Date.now();
  assert.ok(dispatchedAt < dispatchDeadline, 'original V2 Review bootstrap dispatch deadline expired');
  timing.dispatchObservedMs = dispatchedAt - launchObservedAt;
  timing.dispatchPhase = record((dispatched[0]!.inputs as unknown[])[0]).phase;
  const taskDeadline = Math.min(dispatchedAt + 60_000, bootstrapDeadline);
  const taskId = await poll(async () => model.taskId(), id => id.length > 0,
    'actual native MCP Task', taskDeadline - Date.now());
  assert.ok(Date.now() < taskDeadline, 'original V2 Review MCP Task deadline expired');
  timing.taskObservedMs = Date.now() - launchObservedAt;
  assert.match(taskId, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/, 'canonical Host task UUID');
  const boot = await poll(sessions, values => values.length === 1 && (values[0]!.inputs as unknown[]).map(record).some(input => input.phase === 'terminal'), 'bootstrap terminal');
  const originalRuntimeInput = (boot[0]!.inputs as unknown[]).map(record)[0]!;
  assert.equal(record(originalRuntimeInput.intent).inputId, bootstrapOutbox.inputId);
  assert.equal(originalRuntimeInput.terminal, 'succeeded');
  const eventPath = join(team, '.host-evidence/.board-task-changes/events', taskId + '.jsonl');
  assert.deepEqual(await rows(eventPath), []); assert.equal(await readFile(seed.filePath, 'utf8'), seed.before);
  const selector = `.kanban-task-card[data-task-id="${taskId}"]`;
  await ui.scrollTo(selector, 'actual native Task card');
  const point = record(await ui.waitRead(`(() => {const e=document.querySelector(${desktopJsLiteral(selector)});if(!e)return null;const r=e.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null;})()`, 'native Task geometry'));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await ui.click('.kanban-task-card-toolbar button[aria-label="Start"]', 'original user Task Start once');
  await poll(async () => model.observations, values => values.some(row => row.turn === 'work' && row.step === 3), 'actual two native edits and terminal response', 180_000);
  const starts = (await files(join(team, '.host-owner/commands'))).filter(row => row.principalId === 'TEST-human' &&
    record(row.command).operation === 'task.start' && record(record(row.command).payload).taskId === taskId);
  assert.equal(starts.length, 1); const start = starts[0]!; assert.equal(start.phase, 'completed');
  assert.equal(record(record(start.command).payload).notification, 'user');
  const outboxes = (await files(join(team, '.host-owner/outbox'))).filter(row => row.commandId === start.commandId && row.messageId === record(start.effects).messageId);
  assert.equal(outboxes.length, 1); const outbox = outboxes[0]!; assert.equal(outbox.inputId, outbox.deliveryId);
  const completed = await poll(sessions, values => values.length === 1 && (values[0]!.inputs as unknown[]).map(record)
    .some(input => record(input.intent).inputId === outbox.inputId && input.phase === 'terminal'), 'Task Start durable terminal');
  const runtime = completed[0]!, input = (runtime.inputs as unknown[]).map(record).find(row => record(row.intent).inputId === outbox.inputId)!;
  assert.equal(input.terminal, 'succeeded'); assert.equal(await readFile(seed.filePath, 'utf8'), seed.after);
  const events = await rows(eventPath); assert.equal(events.length, 1, 'one exact native input byte chain');
  const event = events[0]!, cause = record(event.causalBinding), native = record(event.nativeCaptureProof);
  assert.equal(event.filePath, seed.filePath); assert.equal(event.toolStatus, 'succeeded');
  assert.equal(event.toolUseId, V2_REVIEW_TOOL_PREFIX + '2');
  for (const [key, expected] of Object.entries({ taskId, taskStartCommandId: start.commandId,
    inputId: outbox.inputId, operationRef: input.operationRef, sessionRef: runtime.sessionRef, hostIncarnation: runtime.hostIncarnation })) assert.equal(cause[key], expected);
  assert.deepEqual(cause.binding, runtime.binding); assert.equal(event.evidenceProof, digest(cause));
  assert.equal(record(cause.provenance).reviewableComplete, false);
  assert.equal(native.kind, 'opencode-update-patch-v2'); assert.equal(native.protocolRevision, '2.1.4');
  assert.equal(native.beforeSha256, sha(seed.before)); assert.equal(native.afterSha256, sha(seed.after));
  assert.ok(Array.isArray(native.tools) && native.tools.length === 2);
  assert.deepEqual(native.tools.map(record).map(tool => tool.callId), [V2_REVIEW_TOOL_PREFIX + '1', V2_REVIEW_TOOL_PREFIX + '2']);
  for (const [side, expected] of [['before', seed.before], ['after', seed.after]] as const) {
    const ref = record(event[side]); assert.equal(ref.sha256, sha(expected));
    assert.equal(await readFile(join(team, '.host-evidence/.board-task-changes/blobs', String(ref.blobRef)), 'utf8'), expected);
  }
  const changes = await new TaskChangeLedgerReader().readTaskChanges({ teamName: 'test-desktop-backend', taskId,
    projectDir: join(team, '.host-evidence'), projectPath: join(fixture.root, 'workspace'), includeDetails: true });
  assert.ok(changes && changes.warnings.length > 0);
  const changed = changes.files.find(row => row.filePath === seed.filePath); assert.ok(changed && changed.snippets.length > 0);
  assert.ok(changed.snippets.every(snippet => snippet.ledger?.nativeCapture === 'qualified'));
  const observation = await observeDesktopOpenCodeMetadata(fixture, options.group, metadata, 1);
  metadata = observation.captured; proof.metadataAtRuntimeObservation = metadata;
  const children = observation.runtime;
  await ui.scrollTo('button[aria-label="Stop"]', 'original targeted Stop before Review');
  await ui.click('button[aria-label="Stop"]', 'original V2 Stop once', 'Stop');
  const stopped = await poll(sessions, values => values.length === 1 && values[0]!.phase === 'closed' && values[0]!.custody === 'released', 'original native Runtime released');
  await poll(async () => readDesktopNativeHostProcesses(fixture, options.group), state => !state.children.some(row => row.pid === children[0]!.pid), 'original runtime physically absent');
  const remaining = (await observeDesktopOpenCodeMetadata(fixture, options.group, metadata, 0)).captured;
  proof.metadataAfterStop = remaining;
  Object.assign(proof, { taskId, capture, runtime: stopped[0], originalRuntimeInput, events,
    stop: { children, metadata: remaining.children, releasedBeforeReview: true } });
  const review = createDesktopReviewHunkControls(cdp, { taskId, subject: V2_REVIEW_SUBJECT,
    fileLabel: 'native-review.ts', assertOwnedRenderer: options.assertOwnedRenderer, step });
  await review.openChanges(); await review.hoverLine('const first = 2;');
  await ui.click('[data-review-floating-toolbar="true"] button[title^="Accept change"]', 'Keep first actual V2 hunk');
  await review.waitHistory(1, 0); await review.hoverLine('const last = 2;');
  await ui.click('[data-review-floating-toolbar="true"] button[title^="Reject change"]', 'Reject second actual V2 hunk');
  await review.waitHistory(2, 0); assert.equal(await readFile(seed.filePath, 'utf8'), seed.mixed);
  await ui.click('button', 'Undo original V2 hunk rejection', 'Undo'); await review.waitHistory(1, 1);
  assert.equal(await readFile(seed.filePath, 'utf8'), seed.after);
  // The saved Undo journal can precede the restored hunk and its pending-action
  // toolbar. Their refresh moves Redo; qualify them inside the original click
  // deadline, then frame-gate the same target before its single physical click.
  await ui.clickExpression(`(() => {
    const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;};
    const headings=[...document.querySelectorAll('h2')].filter(e=>visible(e)&&e.textContent.includes(${desktopJsLiteral(V2_REVIEW_SUBJECT)}));
    const history=[...document.querySelectorAll(${desktopJsLiteral(review.historySelector)})];
    const stats=[...document.querySelectorAll('[data-testid="review-change-stats"]')];
    if(headings.length!==1||history.length!==1||stats.length!==1||
      history[0].getAttribute('aria-label')!=='Review history: 1 undo, 1 redo; saved')return null;
    const toolbar=stats[0].parentElement;
    if(!toolbar||!toolbar.contains(history[0])||document.fonts.status!=='loaded')return null;
    const restored=[...document.querySelectorAll('.cm-line')].filter(e=>visible(e)&&e.textContent==='const last = 2;');
    const removed=[...document.querySelectorAll('.cm-deletedChunk > .cm-deletedLine')].filter(e=>visible(e)&&e.textContent==='const last = 1;');
    if(restored.length!==1||removed.length!==1||!restored[0].closest('.cm-editor')||
      restored[0].closest('.cm-editor')!==removed[0].closest('.cm-editor'))return null;
    const pending=[...toolbar.querySelectorAll('span')].filter(e=>visible(e)&&e.textContent.trim()==='1 pending');
    const buttons=[...toolbar.querySelectorAll('button')].filter(visible);
    if(pending.length!==1||!['Accept All','Reject All','Redo'].every(text=>{
      const rows=buttons.filter(e=>e.textContent.trim()===text);return rows.length===1&&!rows[0].disabled;
    })||toolbar.getAnimations({subtree:true}).some(a=>a.playState==='running'||a.pending))return null;
    const e=buttons.find(e=>e.textContent.trim()==='Redo'),r=e.getBoundingClientRect();
    const x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
    if(!hit||!(hit===e||e.contains(hit)))return null;
    return {x,y,text:'Redo',tag:e.tagName,geometry:{targetRect:[r.x,r.y,r.width,r.height],
      targetAnimations:0,fonts:document.fonts.status}};
  })()`, 'Redo original V2 hunk rejection', 'button', 'Redo',
  { waitForFinalReadiness: true, waitForRenderFrames: true });
  await review.waitHistory(2, 0);
  assert.equal(await readFile(seed.filePath, 'utf8'), seed.mixed);
  await ui.click(review.historySelector, 'open original V2 Review History');
  await ui.waitRead(`/undo stack/i.test(document.body.innerText)`, 'original V2 History visible');
  const image = record(await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }));
  const imagePath = join(fixture.root, 'ui-native-v2-review-history.png');
  await writeFile(imagePath, Buffer.from(String(image.data), 'base64'), { mode: 0o600, flag: 'wx' });
  proof.screenshot = { path: imagePath, sha256: await fileDigest(imagePath) };
  await ui.click('button[aria-label="Close review history"]', 'close original V2 History');
  await ui.click('button[aria-label="Close Changes"]', 'close and flush V2 Review');
  await ui.waitRead(`!document.querySelector('button[aria-label="Close Changes"]')`, 'Changes closed');
  const timeOrigin = await cdp.evaluate('performance.timeOrigin'); await cdp.send('Page.reload', { ignoreCache: false });
  await ui.waitRead(`performance.timeOrigin!==${desktopJsLiteral(timeOrigin)}&&Boolean(window.electronAPI)&&!document.getElementById('splash')`, 'new renderer document');
  await ui.observeInput(); await review.openChanges(); await review.waitHistory(2, 0);
  assert.equal(await readFile(seed.filePath, 'utf8'), seed.mixed); assert.deepEqual(await rows(eventPath), events);
  assert.equal(await fileDigest(join(fixture.root, 'workspace/.git/index')), seed.gitIndexSha256);
  assert.equal(await readFile(join(fixture.root, 'workspace/pre-existing-untracked.txt'), 'utf8'), 'TEST unrelated dirty file\n');
  assert.deepEqual(model.failures, []); assert.equal(model.observations.length, 6, 'two original inputs, no tool replay');
  await ui.click('button[aria-label="Close Changes"]', 'close reloaded V2 Changes');
  await ui.waitRead(`!document.querySelector('button[aria-label="Close Changes"]')`, 'reloaded Changes closed');
  Object.assign(proof, { persistence: await readDesktopReviewDecisions(fixture.root), fileSha256: await fileDigest(seed.filePath),
    originalEventsUnchanged: true, nativeModelObservations: model.observations, status: 'PASS' });
}
