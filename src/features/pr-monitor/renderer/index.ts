import { createElement, lazy } from 'react';

import type { ComponentProps } from 'react';

export { PrMonitorAction } from './PrMonitorAction';

// Team headers use this entry without loading the board's UI and package graph.
const DeferredPrMonitorTab = lazy(() =>
  import('./PrMonitorTab').then((module) => ({ default: module.PrMonitorTab }))
);

// The host's lazy loader must resolve a component function, not another lazy object.
export function PrMonitorTab(
  props: ComponentProps<typeof DeferredPrMonitorTab>
): React.JSX.Element {
  return createElement(DeferredPrMonitorTab, props);
}
