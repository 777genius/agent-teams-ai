/** Explicit readiness waits for the original OpenCode Settings dialog scope. */
import { desktopJsLiteral } from './desktop-ui-controls.ts';
import type { createDesktopUiControls } from './desktop-ui-controls.ts';

type ReadControls = Pick<ReturnType<typeof createDesktopUiControls>, 'waitRead'>;

const dialog = '[role="dialog"]';
/**
 * Opening Settings or selecting a project masks the panel until OpenCode accounts and the
 * scoped view load; the first scoped load also publishes a runtime source (35-40s observed
 * on Linux runners). Waiting for that explicitly keeps the next control's 30s read budget
 * for the control itself instead of the masked panel. On a loaded runner the lazily loaded
 * dev dialog alone has started its first management capture 126 s after the Manage click.
 */
export const OPENCODE_SETTINGS_SCOPE_READY_MS = 270_000;
export const OPENCODE_SETTINGS_MODELS_TAB = `${dialog} [role="tab"][id$="-trigger-models"]`;
const accountsPending = `[...document.querySelectorAll('${dialog} [role="status"]')]
  .some(status => status.textContent?.trim() === 'Checking OpenCode accounts...')`;

/** The dialog is ready when the given tab is enabled and no account check is pending. */
export async function waitOpenCodeSettingsReady(ui: ReadControls, tab: string, label: string) {
  await ui.waitRead(`(() => { const tab = document.querySelector(${desktopJsLiteral(tab)});
    return Boolean(tab) && !tab.matches(':disabled') && !${accountsPending};
  })()`, label, OPENCODE_SETTINGS_SCOPE_READY_MS);
}

/** A selected project scope is ready when its single inheritance card has both default controls enabled. */
export async function waitOpenCodeProjectScopeReady(ui: ReadControls, project: string) {
  await ui.waitRead(`(() => {
    if (${accountsPending}) return false;
    const cards = document.querySelectorAll('${dialog} [data-testid="opencode-default-inheritance"]');
    if (cards.length !== 1 || document.querySelector('${dialog} button.mb-1 .animate-spin')) return false;
    const labels = ${desktopJsLiteral(['Change: Default model',
      'Use another model: This project: ' + project, 'Change: This project: ' + project])};
    const controls = [...cards[0].querySelectorAll('button')].filter(control => labels.includes(control.getAttribute('aria-label')));
    return controls.length === 2 && controls.every(control => !control.matches(':disabled'));
  })()`, 'selected project scope ready', OPENCODE_SETTINGS_SCOPE_READY_MS);
}
