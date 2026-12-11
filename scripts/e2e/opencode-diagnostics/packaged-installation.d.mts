interface InstalledFilePin {
  path: string;
  sha256: string;
  device: string;
  inode: string;
  size: string;
}

export function captureV1InstalledFiles(
  opencode: Pick<InstalledFilePin, 'path' | 'sha256'>,
  manifest: Pick<InstalledFilePin, 'path' | 'sha256'>
): Promise<{ native: InstalledFilePin; manifest: InstalledFilePin }>;
