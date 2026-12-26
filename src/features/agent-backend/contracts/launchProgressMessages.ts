/** Every message a Host launch progress carries; the renderer translates them where they are shown. */
export const HOST_LAUNCH_PROGRESS_MESSAGES = {
  unobservable: 'Some team members have unavailable runtime observations.',
  stopped: 'Team launch stopped.',
  partialStop: 'Some team members were stopped.',
  partialFailure: 'Some team members failed; other members are still starting.',
  failed: 'Some team members failed to start.',
  ready: 'Team is ready.',
  awaitingDecision: 'Waiting for a tool permission or answer.',
  awaitingReadiness: 'Waiting for native readiness and team context.',
} as const;
