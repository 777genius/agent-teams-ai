type DeviceHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean };
};

export function isLowEffectBudget(device: DeviceHints): boolean {
  return device.connection?.saveData === true ||
    (typeof device.deviceMemory === "number" && device.deviceMemory <= 4) ||
    (typeof device.hardwareConcurrency === "number" && device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 4);
}
