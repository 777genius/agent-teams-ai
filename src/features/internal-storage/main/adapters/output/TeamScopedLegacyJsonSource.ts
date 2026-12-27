import * as fs from 'node:fs';
import * as path from 'node:path';

import type { LegacyJsonStoreSource } from '../../../core/application/ports';

export const PRE_SQLITE_ARCHIVE_SUFFIX = '.pre-sqlite';
const MAX_ARCHIVE_ATTEMPTS = 100;

export interface TeamScopedLegacyJsonSourceOptions<TRecord> {
  getFilePath(teamName: string): string;
  /**
   * Turns the raw file contents into wire records. Corrupt-file policy is the
   * store's own: the stall journal treats it as empty, the comment journal
   * rethrows (an emptied comment journal would re-notify the lead about every
   * historical comment).
   */
  parse(raw: string, teamName: string): TRecord[];
}

/**
 * Shared read/archive behavior for per-team legacy JSON stores. Archives are
 * never overwritten: repeated migrations (e.g. after a downgrade or a JSON
 * fallback session recreated the JSON file) get numbered suffixes so every
 * distinct generation stays recoverable.
 */
export class TeamScopedLegacyJsonSource<TRecord> implements LegacyJsonStoreSource<TRecord> {
  constructor(private readonly options: TeamScopedLegacyJsonSourceOptions<TRecord>) {}

  async read(teamName: string): Promise<TRecord[] | null> {
    const filePath = this.options.getFilePath(teamName);
    let raw: string;
    try {
      raw = await fs.promises.readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }

    return this.options.parse(raw, teamName);
  }

  async readArchives(teamName: string): Promise<TRecord[] | null> {
    const archives = await listPreSqliteArchiveGenerations(this.options.getFilePath(teamName));
    if (archives.length === 0) {
      return null;
    }

    const records: TRecord[] = [];
    for (const archive of archives) {
      const raw = await fs.promises.readFile(archive.filePath, 'utf8');
      records.push(...this.options.parse(raw, teamName));
    }
    return records;
  }

  async archive(teamName: string): Promise<void> {
    await archiveFileWithGenerations(this.options.getFilePath(teamName));
  }
}

/**
 * Renames a legacy file to its *.pre-sqlite archive. Repeated migrations get
 * numbered suffixes so every distinct generation stays recoverable. A file
 * recreated with exactly the newest archive's bytes (a JSON fallback session
 * republishes the same state) adds no recoverable data, so that just-captured
 * duplicate is dropped instead of growing the archive set on every session.
 * A missing file is a no-op.
 */
export async function archiveFileWithGenerations(filePath: string): Promise<void> {
  const existing = await listPreSqliteArchiveGenerations(filePath);
  const archivePath = await pickFreeArchivePath(filePath, existing);
  try {
    // Rename first: the comparison only ever sees bytes no writer can still change.
    await fs.promises.rename(filePath, archivePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw error;
  }
  const newest = existing.at(-1);
  if (newest && (await haveSameBytes(newest.filePath, archivePath))) {
    await fs.promises.rm(archivePath, { force: true });
  }
}

/** Any read failure keeps the new generation: only proven duplicates are dropped. */
async function haveSameBytes(left: string, right: string): Promise<boolean> {
  try {
    const [a, b] = await Promise.all([fs.promises.readFile(left), fs.promises.readFile(right)]);
    return a.equals(b);
  } catch {
    return false;
  }
}

export interface PreSqliteArchiveGeneration {
  filePath: string;
  generation: number;
}

/** Lists exact archive siblings in numeric generation order. */
export async function listPreSqliteArchiveGenerations(
  filePath: string
): Promise<PreSqliteArchiveGeneration[]> {
  const directory = path.dirname(filePath);
  const archiveName = `${path.basename(filePath)}${PRE_SQLITE_ARCHIVE_SUFFIX}`;
  let names: string[];
  try {
    names = await fs.promises.readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const generations: PreSqliteArchiveGeneration[] = [];
  for (const name of names) {
    if (name === archiveName) {
      generations.push({ filePath: path.join(directory, name), generation: 1 });
      continue;
    }
    const prefix = `${archiveName}-`;
    if (!name.startsWith(prefix)) {
      continue;
    }
    const generationText = name.slice(prefix.length);
    if (!/^\d+$/.test(generationText)) {
      continue;
    }
    const generation = Number(generationText);
    if (Number.isSafeInteger(generation) && generation >= 2) {
      generations.push({ filePath: path.join(directory, name), generation });
    }
  }
  return generations.sort((left, right) => left.generation - right.generation);
}

async function pickFreeArchivePath(
  filePath: string,
  existing: readonly PreSqliteArchiveGeneration[]
): Promise<string> {
  const base = `${filePath}${PRE_SQLITE_ARCHIVE_SUFFIX}`;
  const firstGeneration = (existing.at(-1)?.generation ?? 0) + 1;
  for (let generation = firstGeneration; generation <= MAX_ARCHIVE_ATTEMPTS; generation += 1) {
    const candidate = generation === 1 ? base : `${base}-${generation}`;
    try {
      await fs.promises.access(candidate);
    } catch {
      return candidate;
    }
  }
  throw new Error(`No free archive slot for ${base} after ${MAX_ARCHIVE_ATTEMPTS} attempts`);
}
