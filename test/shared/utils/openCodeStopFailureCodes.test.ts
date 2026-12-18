import { openCodeStopFailureCodes } from '@shared/utils/openCodeStopFailureCodes';
import { describe, expect, it } from 'vitest';

const custodyCases = [
  ['native_custody_unavailable', 'opencode_stop_native_custody_unavailable'],
  ['native_custody_cancelled', 'opencode_stop_native_custody_cancelled'],
  ['native_custody_reconnect_refused', 'opencode_stop_native_custody_reconnect_refused'],
  ['native_custody_response_failed', 'opencode_stop_native_custody_response_failed'],
] as const;

describe('openCodeStopFailureCodes', () => {
  it.each([
    'opencode_stop_session_read_failed',
    'opencode_stop_observer_connect_failed',
    'opencode_stop_abort_failed',
    'opencode_stop_status_read_failed',
    'opencode_stop_idle_wait_failed',
    'opencode_stop_lease_release_failed',
    'opencode_stop_terminal_cas_failed',
    'opencode_stop_observer_dispose_failed',
  ])('preserves the runtime phase %s without publishing its exception', (code) => {
    const codes = openCodeStopFailureCodes([
      `error:${code}: TEST_PRIVATE_PATH Authorization: Bearer TEST_PRIVATE_TOKEN`,
      code,
      `stop_failure_code:${code}`,
      `error:${code}_TEST_PRIVATE_SUFFIX: TEST_PRIVATE_MESSAGE`,
    ]);
    expect(codes).toEqual([code]);
    expect(JSON.stringify(codes)).not.toMatch(/TEST_PRIVATE|Authorization|Bearer/);
  });

  it('preserves known bare and formatted codes in first-seen order without duplicates', () => {
    expect(
      openCodeStopFailureCodes([
        'opencode_stop_status_unconfirmed',
        'warning:opencode_stop_abort_rejected:TEST_PRIVATE_DETAIL',
        'error:provider_error:TEST_PRIVATE_PATH',
        'stop_failure_code:secondary_lane_stop_unconfirmed',
        'info:opencode_stop_status_unconfirmed',
        'provider_error',
      ])
    ).toEqual([
      'opencode_stop_status_unconfirmed',
      'opencode_stop_abort_rejected',
      'provider_error',
      'secondary_lane_stop_unconfirmed',
    ]);
  });

  it.each(custodyCases)('projects the exact native error %s', (message, code) => {
    expect(openCodeStopFailureCodes([message])).toEqual([code]);
  });

  it.each(custodyCases)('retains the exact nested custody cause %s', (message, code) => {
    expect(
      openCodeStopFailureCodes(['OpenCode SSE failed to connect to /event - ' + message])
    ).toEqual(['opencode_stop_event_connect_failed', code]);
  });

  it.each([
    ['OpenCode request failed (503)', 'opencode_stop_request_failed'],
    ['OpenCode request failed (401)', 'opencode_stop_request_failed'],
    [
      'OpenCode request timed out after 3000ms for /session/TEST_PRIVATE_SESSION/abort',
      'opencode_stop_abort_request_timeout',
    ],
    [
      'OpenCode request timed out after 0ms for /session/status',
      'opencode_stop_status_request_timeout',
    ],
    [
      'OpenCode SSE endpoint /event returned 503 Service Unavailable',
      'opencode_stop_event_http_error',
    ],
    ['OpenCode SSE endpoint /event returned 500 ', 'opencode_stop_event_http_error'],
    [
      'OpenCode SSE endpoint /event returned no stream body',
      'opencode_stop_event_stream_unavailable',
    ],
    [
      'OpenCode SSE endpoint /event did not return text/event-stream',
      'opencode_stop_event_stream_unavailable',
    ],
    ['OpenCode cleanup session ownership changed', 'opencode_stop_session_ownership_changed'],
    [
      'OpenCode cleanup requires persistent host ownership',
      'opencode_stop_host_ownership_unavailable',
    ],
    ['OpenCode cleanup host ownership is unavailable', 'opencode_stop_host_ownership_unavailable'],
    [
      'OpenCode cleanup host process ownership is unavailable',
      'opencode_stop_host_process_ownership_unavailable',
    ],
    [
      'OpenCode cleanup host ownership changed during process inspection',
      'opencode_stop_host_ownership_changed',
    ],
    [
      'OpenCode OAuth stop session identity changed before lease release',
      'opencode_stop_session_ownership_changed',
    ],
    [
      'OpenCode confirmed stop requires persistent lease release',
      'opencode_stop_lease_release_unavailable',
    ],
    [
      'OpenCode confirmed stop could not prove persistent lease release',
      'opencode_stop_lease_release_unconfirmed',
    ],
  ])('projects the pinned native template %s', (message, code) => {
    expect(openCodeStopFailureCodes([message])).toEqual([code]);
  });

  it('never publishes private path, prompt, status text or transport headers', () => {
    const codes = openCodeStopFailureCodes([
      'OpenCode request timed out after 20ms for /session/TEST_PRIVATE_PROMPT/abort',
      'OpenCode SSE endpoint /event returned 503 TEST_PRIVATE_STATUS',
      'OpenCode SSE failed to connect to /event - Authorization: Bearer TEST_PRIVATE_SECRET /home/PRIVATE_PATH',
      'OpenCode SSE failed to connect to /event - native_custody_unavailable TEST_PRIVATE_SUFFIX',
    ]);
    expect(codes).toEqual([
      'opencode_stop_abort_request_timeout',
      'opencode_stop_event_http_error',
      'opencode_stop_event_connect_failed',
    ]);
    expect(JSON.stringify(codes)).not.toMatch(/TEST_PRIVATE|Authorization|Bearer|PRIVATE_PATH/);
  });

  it('preserves a known finite prefix even when its private message is multiline or oversized', () => {
    expect(
      openCodeStopFailureCodes([
        'error:provider_error:TEST_PRIVATE\nAuthorization: Bearer TEST_PRIVATE_SECRET',
        'warning:provider_error:' + 'TEST_PRIVATE'.repeat(4096),
      ])
    ).toEqual(['provider_error']);
  });

  it('ignores unknown, malformed, multiline and oversized inputs', () => {
    expect(
      openCodeStopFailureCodes([
        null,
        1,
        {},
        new Error('native_custody_unavailable'),
        'not_a_known_stop_code',
        'error:unknown_code:TEST_PRIVATE_DETAIL',
        'opencode_stop_status_unconfirmed:TEST_PRIVATE_DETAIL',
        'native_custody_unavailable:TEST_PRIVATE_DETAIL',
        'prefix native_custody_unavailable',
        'OpenCode request failed (50)',
        'OpenCode request failed (5000)',
        'OpenCode request failed (000)',
        'OpenCode request failed (999)',
        'OpenCode request failed (503): TEST_PRIVATE_DETAIL',
        'OpenCode request timed out after NaNms for /session/status',
        'OpenCode request timed out after 1ms for /session/id/message',
        'OpenCode request timed out after 1ms for /session/id/abort?token=TEST_PRIVATE_SECRET',
        'OpenCode SSE endpoint /private returned 503 Service Unavailable',
        'OpenCode SSE endpoint /event returned 000 TEST_PRIVATE_DETAIL',
        'OpenCode SSE endpoint /event returned 999 TEST_PRIVATE_DETAIL',
        'OpenCode SSE failed to connect to /global/event - native_custody_unavailable',
        'OpenCode SSE failed to connect to /event - ',
        'OpenCode cleanup session ownership changed: TEST_PRIVATE_DETAIL',
        'OpenCode SSE failed to connect to /event - native_custody_unavailable\rTEST_PRIVATE',
        'OpenCode SSE endpoint /event returned 503 TEST_PRIVATE\u2028HEADER',
        'OpenCode SSE failed to connect to /event - ' + 'x'.repeat(4096),
      ])
    ).toEqual([]);
    expect(openCodeStopFailureCodes('native_custody_unavailable')).toEqual([]);
    expect(openCodeStopFailureCodes(null)).toEqual([]);
  });
});
