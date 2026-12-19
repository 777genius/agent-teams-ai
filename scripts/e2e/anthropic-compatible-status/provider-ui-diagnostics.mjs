// Read-only DOM history around endpoint Save. Never capture the token input value.
export const startProviderUiDiagnostics = `(() => {
  const frames = [];
  const identities = new WeakMap();
  let nextIdentity = 0;
  let previous = '';
  let droppedFrames = 0;
  const capture = () => {
    const dialog = document.querySelector('[role=dialog]');
    if (dialog && !identities.has(dialog)) identities.set(dialog, ++nextIdentity);
    const cards = [...(dialog?.querySelectorAll('[data-testid^="connection-method-"]') ?? [])];
    const endpoint = dialog?.querySelector('#anthropic-compatible-base-url');
    const token = dialog?.querySelector('#anthropic-compatible-auth-token');
    const frame = {
      dialogIdentity: dialog ? identities.get(dialog) : null,
      selectedTab: dialog?.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim() ?? null,
      cards: cards.map(card => ({
        id: card.getAttribute('data-testid'),
        checked: card.getAttribute('aria-checked'),
        disabled: card.disabled,
      })),
      endpointInputPresent: Boolean(endpoint),
      endpointUrl: endpoint?.value ?? null,
      tokenInputPresent: Boolean(token),
      tokenInputHasValue: Boolean(token?.value),
      summary: dialog?.querySelector('[data-testid=provider-runtime-summary]')?.textContent?.trim() ?? null,
    };
    const serialized = JSON.stringify(frame);
    if (serialized === previous) return;
    previous = serialized;
    frames.push({ at: new Date().toISOString(), ...frame });
    if (frames.length > 64) { frames.shift(); droppedFrames += 1; }
  };
  const observer = new MutationObserver(capture);
  observer.observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ['aria-checked', 'aria-selected', 'disabled'],
  });
  capture();
  globalThis.__issue684_providerUiDiagnostics = () => {
    capture();
    observer.disconnect();
    return { frames, droppedFrames, dialogInstances: nextIdentity };
  };
})()`;

export const readProviderUiDiagnostics = `globalThis.__issue684_providerUiDiagnostics?.() ?? null`;

// Native status may omit connection details: authentication and backend are separate UI labels.
export const verifiedCompatibleProviderSummary = `(() => {
  const dialogs = document.querySelectorAll('[role=dialog]');
  if (dialogs.length !== 1) return null;
  const dialog = dialogs[0];
  const summaries = dialog.querySelectorAll('[data-testid=provider-runtime-summary]');
  if (summaries.length !== 1) return null;
  const cards = [...dialog.querySelectorAll('[data-testid^="connection-method-"]')];
  const checked = cards.filter(card => card.getAttribute('aria-checked') === 'true');
  if (cards.length !== 4 || checked.length !== 1 ||
      checked[0].getAttribute('data-testid') !== 'connection-method-compatible') return null;
  const labels = [...summaries[0].querySelectorAll('span')];
  const authenticated = labels.filter(label =>
    ['Using API key', 'Using compatible endpoint'].includes(label.textContent?.trim()));
  const backend = labels.filter(label =>
    label.textContent?.trim() === 'Runtime: Anthropic-compatible');
  return authenticated.length === 1 && backend.length === 1 &&
    getComputedStyle(authenticated[0]).color === 'rgb(74, 222, 128)'
    ? authenticated[0].textContent.trim() : null;
})()`;

import { projectClaudeLaunchCodes } from '../opencode-diagnostics/real-runtime-diagnostics.mjs';

const packagedStatusPhases = [
  'mock-listening', 'startup-status', 'startup-ready', 'packaged-runtime-resolved',
  'settings-fields-entered', 'connection-method-radio-invariant', 'settings-saved',
  'passive-status-verified', 'create-team-opened', 'test-project-selected',
  'model-selector-expanded', 'create-team-model-selected', 'selected-model-preflight-complete',
];
const packagedCleanupPhases = ['owned-processes-stopped', 'test-profile-removed'];
const packagedFailureSites = new Map([
  ['app preload', 'app-preload'], ['app services ready', 'app-services'],
  ['discovery', 'runtime-discovery'], ['hostHealth', 'host-health'], ['testProject', 'project-stage'],
  ['Dashboard Manage Providers action', 'dashboard-providers'],
  ['Providers settings page', 'provider-settings'], ['Anthropic Manage button', 'anthropic-manage'],
  ['endpoint persisted', 'endpoint-persistence'], ['connectionMethodCards', 'method-cards'],
  ['saved token input cleared', 'token-cleared'], ['Settings verified status', 'settings-status'],
  ['anthropicStatus', 'provider-status'], ['Create Team page', 'create-page'],
  ['Create Team model selector', 'model-selector'], ['compatible model option', 'model-option'],
  ['selected compatible model', 'model-selection'],
  ['settled Create Team preflight for selected compatible model', 'selected-model-preflight'],
  ['The existing direct-credential diagnostic did not finish', 'credential-diagnostic'],
  ['Packaged app exited during startup', 'startup-exit'],
  ['Packaged renderer did not start', 'startup-renderer'],
  ['Pinned packaged runtime did not resolve', 'runtime-resolution'],
]);
/** Project existing evidence only; never echo private errors, DOM, endpoints, or step details. */
export function projectPackagedStatusFailure(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const phases = Array.isArray(value.steps) && value.steps.length <= 32 &&
    value.steps.every(row => row && typeof row === 'object' &&
      [...packagedStatusPhases, ...packagedCleanupPhases].includes(row.step))
    ? value.steps.filter(row => !packagedCleanupPhases.includes(row.step)) : null;
  const lastPhase = phases ? phases.at(-1)?.step ?? 'unobserved' : 'unknown';
  const error = typeof value.error === 'string' && Buffer.byteLength(value.error, 'utf8') <= 32768
    ? value.error.split(/\r?\n/, 1)[0] : null;
  const message = error?.replace(/^(?:Error|AssertionError(?: \[ERR_ASSERTION\])?): /, '');
  const timeout = message?.startsWith('Timed out: ') === true;
  const site = message === undefined ? undefined : timeout ? message.slice(11) : message;
  const errorKind = error === null ? (Object.hasOwn(value, 'error') ? 'other' : 'unobserved')
    : timeout ? 'timeout' : message.startsWith('CDP timeout: ') ? 'cdp'
    : error.startsWith('AssertionError') ? 'assertion'
    : message.startsWith('Packaged app exited during startup') ||
      message.startsWith('App startup failed: ') ? 'startup' : 'other';
  const claudeLaunch = projectClaudeLaunchCodes(value.createCheckDiagnostics);
  return { diagnosticOnly: true, lastPhase, errorKind,
    failureSite: site === undefined && !Object.hasOwn(value, 'error') ? 'unobserved'
      : packagedFailureSites.get(site) ?? 'unknown',
    cleanupError: Object.hasOwn(value, 'cleanupError'),
    ...(claudeLaunch.length > 0 ? { claudeLaunch } : {}) };
}
