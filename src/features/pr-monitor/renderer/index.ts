import { lazy } from 'react';

export { PrMonitorAction } from './PrMonitorAction';

// Team headers use this entry without loading the board's UI and package graph.
export const PrMonitorTab = lazy(() =>
  import('./PrMonitorTab').then((module) => ({ default: module.PrMonitorTab }))
);
