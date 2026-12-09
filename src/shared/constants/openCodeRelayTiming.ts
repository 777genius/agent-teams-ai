/** Relay callers time out after two minutes; keep ownership for one additional caller timeout. */
export const INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS = 2 * 60_000;
export const INBOX_RELAY_IN_FLIGHT_LEASE_MS = INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS * 2;
