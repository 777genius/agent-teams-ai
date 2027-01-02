export interface HostEmulatedLane {
  lane: string;
  runner?: string;
  platform?: string;
  'candidate-build'?: string;
  v2Journeys?: { lane: string; mode: string; readback: string }[];
}

export const HOST_EMULATED_LINUX_LANES: string[];
export const HOST_EMULATED_DARWIN_INCLUDE: HostEmulatedLane[];
export function hostEmulatedMatrix(input: {
  eventName: string;
  labels?: string[];
}): { lane: string[]; include: HostEmulatedLane[] };
