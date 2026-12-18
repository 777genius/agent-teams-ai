import { formatCostUsd } from '../../src/shared/utils/costFormatting.ts';
import { formatTokensCompact } from '../../src/shared/utils/tokenFormatting.ts';
import { desktopJsLiteral } from './desktop-ui-controls.ts';

/**
 * Host headers carry member and generation as data attributes, not visible text.
 * `log` is a member activity log header; `task` is a Task Activity input row header.
 */
export function hostLogHeaderSelector(
  scope: string,
  memberName: string,
  generation?: string | null,
  kind: 'log' | 'task' = 'log'
): string {
  return (
    scope +
    ' button[aria-expanded][data-host-' +
    kind +
    '-member=' +
    desktopJsLiteral(memberName) +
    ']' +
    (generation == null || generation === ''
      ? ''
      : '[data-host-' + kind + '-generation=' + desktopJsLiteral(generation) + ']')
  );
}

export interface HostStatsExpectation {
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  observedMessages: number;
}

/** Each Host stat card exposes its exact raw value and the formatted value the user sees. */
export function hostStatCardChecks(
  stats: HostStatsExpectation
): [key: string, raw: number | null, display: string][] {
  const tokens = (value: number | null) => (value === null ? '—' : formatTokensCompact(value));
  return [
    ['inputTokens', stats.inputTokens, tokens(stats.inputTokens)],
    ['outputTokens', stats.outputTokens, tokens(stats.outputTokens)],
    ['costUsd', stats.costUsd, stats.costUsd === null ? '—' : formatCostUsd(stats.costUsd)],
    ['observedMessages', stats.observedMessages, stats.observedMessages.toLocaleString()],
  ];
}

export function hostStatCardExpression(
  panel: string,
  key: string,
  raw: number | null,
  display: string
): string {
  return `(()=>{const e=document.querySelector(${desktopJsLiteral(panel + ' [data-host-stat=' + desktopJsLiteral(key) + ']')});
    return Boolean(e)&&e.dataset.hostStatValue===${raw === null ? 'undefined' : desktopJsLiteral(String(raw))}&&
      e.firstElementChild?.textContent===${desktopJsLiteral(display)}})()`;
}
