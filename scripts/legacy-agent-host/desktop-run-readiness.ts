import { desktopJsLiteral } from './desktop-ui-controls.ts';

const readyText = '/Team is ready\\.|Team launched/';

/**
 * Launch hands over to the Team page once accepted, and the logical Team page does not always render the
 * per-project run banner. Accept the banner, or the ready progress of exactly this launch run (`host-run:` tuple).
 */
export function desktopExactRunReadyExpression(launchId: string): string {
  return `(()=>{if(${readyText}.test(document.body.innerText))return true;` +
    'const runs=Object.values(window.__agentTeamsDevStore?.getState()?.provisioningRuns??{});' +
    `return runs.some(p=>{if(p?.state!=="ready"||!${readyText}.test(String(p.message??""))||` +
    '!String(p.runId).startsWith("host-run:"))return false;try{return JSON.parse(decodeURIComponent(' +
    `String(p.runId).slice(9)))[1]===${desktopJsLiteral(launchId)}}catch{return false}})})()`;
}
