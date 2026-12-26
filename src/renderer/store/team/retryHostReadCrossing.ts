const CROSSING_RETRY_DELAY_MS = 400;
const CROSSING_RETRIES = 3;

/** A Host read that overlapped a mutation (for example Launch) is refused by design; it is not a failure. */
export function isHostReadCrossing(error: unknown): boolean {
  return error instanceof Error && error.message.includes('Host read crossed a mutation boundary');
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
      await wait(CROSSING_RETRY_DELAY_MS * (attempt + 1));
    }
  }
}
