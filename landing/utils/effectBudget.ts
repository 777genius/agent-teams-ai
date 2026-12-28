type DeviceHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
};

export function isLowEffectBudget(device: DeviceHints): boolean {
  return device.connection?.saveData === true ||
    (typeof device.deviceMemory === "number" && device.deviceMemory <= 2) ||
    (typeof device.hardwareConcurrency === "number" && device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 2);
}

// Browser hints are approximate (and may be privacy-clamped), so mid-range
// reports reduce the rendering budget rather than disabling motion entirely.
export function isConstrainedEffectBudget(device: DeviceHints): boolean {
  return isLowEffectBudget(device) ||
    (typeof device.deviceMemory === "number" && device.deviceMemory <= 4) ||
    (typeof device.hardwareConcurrency === "number" && device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 4);
}
