const HOST_DELIVERY_READ_CONCURRENCY = 8;
let activeHostDeliveryReads = 0;
const queuedHostDeliveryReads: (() => void)[] = [];

export async function withHostDeliveryReadSlot<T>(
  read: () => Promise<T>,
  active: () => boolean
): Promise<T> {
  if (!active()) throw new Error('Host delivery observer disposed');
  if (activeHostDeliveryReads >= HOST_DELIVERY_READ_CONCURRENCY)
    await new Promise<void>((resolve) => queuedHostDeliveryReads.push(resolve));
  else activeHostDeliveryReads += 1;
  try {
    if (!active()) throw new Error('Host delivery observer disposed');
    return await read();
  } finally {
    // Transfer the reserved slot before a newly arriving observer can acquire it.
    const next = queuedHostDeliveryReads.shift();
    if (next) next();
    else activeHostDeliveryReads -= 1;
  }
}
