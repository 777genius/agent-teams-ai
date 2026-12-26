const CROSSING_RETRY_DELAY_MS = 400;
const CROSSING_RETRY_DELAY_MAX_MS = 1_200;
/** A launch restores its members one by one, so one read may be crossed many times in a row. */
const CROSSING_RETRIES = 20;

const CROSSING_MESSAGES = [
  'Host read crossed a mutation boundary',
  'Stale Host launch read',
  'Stale Host product snapshot',
] as const;

/** A Host read overtaken by a mutation or a newer read (for example Launch) is refused by design; it is not a failure. */
export function isHostReadCrossing(error: unknown): boolean {
  return error instanceof Error && CROSSING_MESSAGES.some((text) => error.message.includes(text));
}

/** Repeats the same read after the mutation settles; any other error, or a persistent crossing, surfaces. */
export async function retryHostReadCrossing<T>(
  read: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (!isHostReadCrossing(error) || attempt >= CROSSING_RETRIES) throw error;
      await wait(Math.min(CROSSING_RETRY_DELAY_MS * (attempt + 1), CROSSING_RETRY_DELAY_MAX_MS));
    }
  }
}
