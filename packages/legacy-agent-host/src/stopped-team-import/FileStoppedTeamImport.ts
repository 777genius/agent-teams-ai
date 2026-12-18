import { createImportPublication } from './importPublication.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, parse, sep } from 'node:path';
import { TeamOwnerError } from '../team/contracts.js';
import { digest } from '../team/identity.js';
import { MAX_HOST_TEAMS } from '../team-registry/contracts.js';
import type { ImportIntent } from './prepareStoppedImport.js';
import { prepareImportedProjectFamily, importedProducts, sameImportedProducts } from '../team-project-context/importedProjectFamily.js';
import { createFilesystemTeamOwner } from '../adapters/team/createFilesystemTeamOwner.js';
import { withTeamFileFence, writeTeamJson } from '../adapters/team/ControllerAdapter.js';
import { admitRegistryTeamNamespace } from '../adapters/team-registry/admitRegistryTeamNamespace.js';
import { importedReferenceTeam, qualifyImportReferences } from './references.js';
import { importRequestSchema, snapshotHeaderSchema } from './contracts.js';
import {
  readImportedTaskAttachment,
  readImportedMessageAttachment,
} from '../attachments/readImportedTaskAttachment.js';
import {
  plainImportAncestors,
  readImportBytes,
  relativeImportPath,
  safeImportPath,
  validateStoppedSnapshot,
} from './snapshot.js';
import type {
  StoppedTeamSnapshot,
  StoppedTeamImportRequest,
  StoppedImportContext,
} from './contracts.js';
import type { HostedTeamDefinition } from '../team-registry/definition.js';
import type { TeamRegistryRecord } from '../team-registry/contracts.js';

export interface StoppedImportReceipt {
  commandId: string;
  phase: 'held' | 'published';
  record: TeamRegistryRecord;
  source: { sourceId: string; snapshotDigest: string; sourceTeamName?: string };
  family?: { record: TeamRegistryRecord; source: { sourceId: string; snapshotDigest: string; sourceTeamName?: string } }[];
}
export interface StoppedImportOptions {
  root: string;
  ownerId: string;
  profileId: string;
  principalId: string;
  contextIds: readonly string[];
  assertWriter(): void;
  /** Trusted final lifecycle storage maintenance only; never import/read/tool admission. */
  assertLifecycleWriter?(): void;
  /** Registry create and import share this authority fence and collision inventory. */
  existingRecords(): readonly Pick<TeamRegistryRecord, 'teamId' | 'teamName'>[];
  /** Required: bind exact internal/archive/gap navigation before imported handle discovery. */
  bindOrigin(record: TeamRegistryRecord, context: StoppedImportContext): void;
  /** Pure save-only admission: exact supported product shape, target scope and no delivery.
   * Recipe/account/native availability belongs to a later explicit Launch, not data transfer. */
  validateConfiguration(definition: HostedTeamDefinition): void;
  attach(definition: HostedTeamDefinition): void;
  isRetired?(definition: HostedTeamDefinition): boolean;
}
const hold = (): never => {
  throw new TeamOwnerError('hold');
};
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Detached import only. Original immutable intent includes every byte/map before destination writes. */
export class FileStoppedTeamImport {
  private readonly directory: string;
  constructor(private readonly options: StoppedImportOptions) {
    plainImportAncestors(options.root);
    this.directory = join(options.root, '.host-team-registry', 'imports');
  }
  private authorize(contextId: string, retained = false): void {
    if (retained && this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
    else this.options.assertWriter();
    if (!this.options.contextIds.includes(contextId)) throw new TeamOwnerError('forbidden');
  }
  private ensure(directory: string): void {
    let part = parse(directory).root;
    for (const name of directory.slice(part.length).split(sep).filter(Boolean)) {
      part = join(part, name);
      try {
        const stat = lstatSync(part);
        if (!stat.isDirectory() || stat.isSymbolicLink()) hold();
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== 'ENOENT' ||
          !part.startsWith(`${this.options.root}${sep}`)
        )
          throw error;
        this.options.assertWriter();
        mkdirSync(part, { mode: 0o700 });
      }
    }
    plainImportAncestors(directory);
  }
  private fenced<T>(action: () => T): T {
    this.options.assertWriter();
    this.ensure(this.directory);
    return withTeamFileFence(join(this.options.root, '.host-team-registry', 'authority'), () => {
      this.options.assertWriter();
      plainImportAncestors(this.directory);
      return action();
    });
  }
  private path(commandId: string): string {
    if (!commandId || commandId.length > 256 || commandId.includes('\0'))
      throw new TeamOwnerError('invalid');
    return join(this.directory, `${digest(commandId)}.json`);
  }
  private read(commandId: string, retained = false): ImportIntent | undefined {
    const path = this.path(commandId);
    try {
      plainImportAncestors(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    let info;
    try {
      info = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 192 * 1024 * 1024) hold();
    const value = JSON.parse(
      readImportBytes(path, 192 * 1024 * 1024).toString('utf8')
    ) as ImportIntent;
    if (
      value.commandId !== commandId ||
      (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3) ||
      value.ownerId !== this.options.ownerId ||
      value.profileId !== this.options.profileId ||
      value.principalId !== this.options.principalId ||
      !['prepared', 'installed', 'published'].includes(value.phase)
    )
      hold();
    this.authorize(value.request.contextId, retained);
    if (value.children !== undefined && (!Array.isArray(value.children) || value.children.length > 128)) hold();
    const expected = prepareImportedProjectFamily(this.options,
      commandId,
      value.request,
      validateStoppedSnapshot(value.snapshot),
      value.children?.map(child => validateStoppedSnapshot(child.snapshot))
    );
    if (value.familyCommandId || (value.schemaVersion === 3) !== (expected.schemaVersion === 3) ||
        value.schemaVersion === 3 && !sameImportedProducts(value, expected)) hold();
    if (
      value.fingerprint !== expected.fingerprint ||
      digest(value.definition) !== digest(expected.definition) ||
      digest(value.record) !== digest(expected.record) ||
      (digest(value.files) !== digest(expected.files) &&
        // Schema 1 existed both before and after inbox projections were introduced.
        // Accept only either complete census; retain the original intent and bytes.
        (value.schemaVersion !== 1 ||
          digest(value.files) !==
            digest(
              expected.files.filter(
                (file) => !file.path.startsWith(`teams/${value.request.teamName}/inboxes/`)
              )
            )))
    )
      hold();
    return value;
  }
  private receipt(intent: ImportIntent, held = false): StoppedImportReceipt {
    return structuredClone({
      commandId: intent.commandId,
      phase: held ? 'held' : 'published',
      record: intent.record,
      source: { sourceId: intent.request.sourceId, snapshotDigest: intent.request.snapshotDigest,
        sourceTeamName: intent.snapshot.header.sourceTeamName },
      ...(intent.children ? { family: intent.children.map(child => ({ record: child.record,
        source: { sourceId: child.request.sourceId, snapshotDigest: child.request.snapshotDigest,
          sourceTeamName: child.snapshot.header.sourceTeamName } })) } : {}),
    });
  }
  private bindOrigin(intent: ImportIntent): void {
    const { header, references, digest: snapshotDigest } = intent.snapshot;
    this.options.bindOrigin(
      structuredClone(intent.record),
      structuredClone({
        sourceOwnerId: header.sourceOwnerId,
        sourceId: header.sourceId,
        sourceTeamName: header.sourceTeamName,
        snapshotDigest,
        ...(header.reviewFlowSettings === undefined ? {} : { reviewFlowSettings: header.reviewFlowSettings }),
        references: references.map((ref) => ({
          ...ref,
          canonicalTeamName: importedReferenceTeam(intent.snapshot, ref, intent.record.teamName),
        })),
        gaps: header.gaps,
      })
    );
  }
  /** Post-publication state may evolve, but loss/replacement never authorizes recreation. */
  private verifyPublished(intent: ImportIntent): void {
    const team = join(this.options.root, 'teams', intent.record.teamName);
    plainImportAncestors(join(team, '.host-owner', 'import'));
    const state = JSON.parse(
      readImportBytes(join(team, '.host-owner/state.json'), 1024 * 1024).toString('utf8')
    ) as { binding?: unknown; ready?: unknown };
    if (state.ready !== true || digest(state.binding) !== digest(intent.definition.binding)) hold();
    const origin =
      intent.files.find((file) => file.path.endsWith('/.host-owner/import/source.json')) ?? hold();
    if (
      sha(readImportBytes(join(this.options.root, origin.path), 20 * 1024 * 1024)) !== origin.sha256
    )
      hold();
  }
  private isPublished(intent: ImportIntent): boolean {
    try {
      if (!intent.children && !intent.familyCommandId) {
        if (intent.phase !== 'published') return false;
        this.verifyPublished(intent);
        return true;
      }
      const original = intent.familyCommandId ? this.read(intent.familyCommandId) : intent;
      if (!original || importedProducts(original).some(product => product.phase !== 'published')) return false;
      for (const product of importedProducts(original))
        if (!this.options.isRetired?.(product.definition)) this.verifyPublished(product);
      return true;
    } catch {
      return false;
    }
  }
  private install(intent: ImportIntent): void {
    if (intent.familyCommandId) hold();
    const persist = () => {
      this.options.assertWriter();
      writeTeamJson(this.path(intent.commandId), intent);
    };
    for (const product of importedProducts(intent)) {
      // Existing family purge retires children first. Reconnect survivors without recreating a deleted child.
      if (intent.phase === 'published' && product.familyCommandId && product.phase === 'published' &&
          this.options.isRetired?.(product.definition)) continue;
      this.installProduct(product, persist);
    }
  }
  private installProduct(intent: ImportIntent, persist: () => void): void {
    if (this.options.isRetired?.(intent.definition)) hold();
    const root = this.options.root,
      definition = intent.definition,
      removedMembers =
        intent.snapshot.header.removedMembers === undefined
          ? undefined
          : snapshotHeaderSchema.shape.removedMembers.parse(
              qualifyImportReferences(
                intent.snapshot.header.removedMembers,
                intent.snapshot,
                intent.record.teamName
              )
            );
    const marker = join(root, 'teams', definition.binding.teamName, '.host-owner/state.json');
    if (intent.phase === 'published') {
      this.verifyPublished(intent);
      this.bindOrigin(intent);
      this.options.attach(structuredClone(definition));
      return;
    }
    admitRegistryTeamNamespace(root, definition.binding, false, false);
    createFilesystemTeamOwner({
      root,
      binding: definition.binding,
      members: definition.members.map(({ memberId, name, role, settings }) => ({
        memberId,
        name,
        role,
        ...(settings === undefined ? {} : { settings }),
      })),
      savedSettings: definition.savedSettings!,
      ...(removedMembers === undefined ? {} : { removedMembers }),
      grants: definition.grants.map(({ principalId, memberName, permissions }) => ({
        principalId,
        memberName,
        permissions,
      })),
    });
    for (const file of intent.files) {
      this.options.assertWriter();
      const path = join(root, file.path),
        parent = dirname(path);
      this.ensure(parent);
      try {
        const existing = lstatSync(path);
        if (
          !existing.isFile() ||
          existing.isSymbolicLink() ||
          sha(readImportBytes(path, 20 * 1024 * 1024)) !== file.sha256
        )
          hold();
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      // Complete private candidate precedes no-overwrite hard-link publication; crash remnants stay retained.
      const candidate = join(this.directory, `.candidate-${randomUUID()}`),
        fd = openSync(candidate, 'wx', 0o600);
      try {
        writeFileSync(fd, Buffer.from(file.base64, 'base64'));
      } finally {
        closeSync(fd);
      }
      linkSync(candidate, path);
      unlinkSync(candidate);
    }
    for (const file of intent.files)
      if (sha(readImportBytes(join(root, file.path), 20 * 1024 * 1024)) !== file.sha256) hold();
    const expected = new Set([
      ...intent.files.map((file) => file.path),
      `teams/${definition.binding.teamName}/config.json`,
      `teams/${definition.binding.teamName}/.host-owner/state.json`,
    ]);
    const census = (directory: string): void => {
      const info = lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) hold();
      for (const name of readdirSync(directory)) {
        const path = join(directory, name),
          relative = safeImportPath(relativeImportPath(root, path)),
          stat = lstatSync(path);
        if (stat.isSymbolicLink()) hold();
        if (stat.isDirectory()) {
          if (![...expected].some((file) => file.startsWith(`${relative}/`))) hold();
          census(path);
        } else if (!stat.isFile() || !expected.has(relative)) hold();
      }
    };
    census(join(root, 'teams', definition.binding.teamName));
    if (intent.files.some((file) => file.path.startsWith(`tasks/${definition.binding.teamName}/`)))
      census(join(root, 'tasks', definition.binding.teamName));
    const state = JSON.parse(readImportBytes(marker, 1024 * 1024).toString('utf8')) as unknown;
    const expectedState = {
      schemaVersion: 1,
      binding: definition.binding,
      members: definition.members,
      ...(removedMembers === undefined ? {} : { removedMembers }),
      grants: definition.grants.map((grant) => ({ ...grant, revision: 1 })),
      ready: true,
      // This destination is a new product-only owner, never the imported source Runtime.
      runtimeNeverLaunched: true,
      savedSettings: definition.savedSettings,
    };
    if (digest(state) !== digest(expectedState)) hold();
    const config = JSON.parse(
      readImportBytes(
        join(root, 'teams', definition.binding.teamName, 'config.json'),
        1024 * 1024
      ).toString('utf8')
    ) as unknown;
    if (
      digest(config) !==
      digest({
        name: definition.binding.teamName,
        savedSettings: definition.savedSettings,
        members: definition.members.map((member) => ({
          ...member.settings,
          name: member.name,
          ...(member.settings === undefined ? {} : { role: member.role }),
          agentType: member.role === 'lead' ? 'team-lead' : 'general-purpose',
        })),
      })
    )
      hold();
    intent.phase = 'installed';
    this.options.assertWriter();
    persist();
    this.bindOrigin(intent);
    this.options.attach(structuredClone(definition)); // Still unpublished: attaches only the same initialized owner, never a Runtime.
    intent.phase = 'published';
    this.options.assertWriter();
    persist();
  }
  import(commandId: string, raw: unknown, detached: StoppedTeamSnapshot, family: readonly StoppedTeamSnapshot[] = []): StoppedImportReceipt {
    const request = importRequestSchema.parse(raw),
      snapshot = validateStoppedSnapshot(detached);
    this.authorize(request.contextId);
    return this.fenced(() => {
      const existing = this.read(commandId),
        prepared = prepareImportedProjectFamily(this.options, commandId, request, snapshot, family);
      if (existing && existing.fingerprint !== prepared.fingerprint)
        throw new TeamOwnerError('conflict');
      const intent = existing ?? prepared;
      if (!existing) {
        const products = importedProducts(intent);
        for (const product of products) this.options.validateConfiguration(structuredClone(product.definition));
        const existingRecords = this.options.existingRecords(),
          imports = this.readAll();
        if (existingRecords.length + imports.length + products.length > MAX_HOST_TEAMS) hold();
        for (const product of products) {
          if (existingRecords.some(row => row.teamName.toLowerCase() === product.record.teamName.toLowerCase() ||
                row.teamId === product.record.teamId) ||
              imports.some(row => row.record.teamName.toLowerCase() === product.record.teamName.toLowerCase()))
            throw new TeamOwnerError('conflict');
          admitRegistryTeamNamespace(this.options.root, product.definition.binding, true, false);
        }
        if (Buffer.byteLength(JSON.stringify(intent)) > 192 * 1024 * 1024) hold();
        this.options.assertWriter();
        writeTeamJson(this.path(commandId), intent);
      }
      try {
        this.install(intent);
        return this.receipt(intent);
      } catch {
        const observed = this.read(commandId)!;
        return this.receipt(observed, !this.isPublished(observed));
      }
    });
  }
  retry(commandId: string, contextId: string): StoppedImportReceipt | null {
    this.authorize(contextId);
    return this.fenced(() => {
      const intent = this.read(commandId);
      if (!intent) return null;
      if (intent.request.contextId !== contextId) throw new TeamOwnerError('forbidden');
      try {
        this.install(intent);
        return this.receipt(intent);
      } catch {
        const observed = this.read(commandId)!;
        return this.receipt(observed, !this.isPublished(observed));
      }
    });
  }
  /** Reconnects committed products only. Incomplete imports require the original explicit retry. */
  attachPublished(): void {
    for (const intent of this.readAll())
      if (!intent.familyCommandId && this.isPublished(intent)) {
        try {
          this.install(intent);
        } catch {
          /* Retain debt; catalog reports held without recreation. */
        }
      }
  }
  readOrigin(teamId: string, contextId: string): StoppedImportContext | null {
    this.authorize(contextId);
    const intent = this.readAll().find(
      (row) => row.record.teamId === teamId && row.request.contextId === contextId
    );
    if (!intent) return null;
    if (!this.isPublished(intent)) hold();
    const { header, references, digest: snapshotDigest } = intent.snapshot;
    return structuredClone({
      sourceOwnerId: header.sourceOwnerId,
      sourceId: header.sourceId,
      sourceTeamName: header.sourceTeamName,
      snapshotDigest,
      ...(header.reviewFlowSettings === undefined ? {} : { reviewFlowSettings: header.reviewFlowSettings }),
      references: references.map((ref) => ({
        ...ref,
        canonicalTeamName: importedReferenceTeam(intent.snapshot, ref, intent.record.teamName),
      })),
      gaps: header.gaps,
    });
  }
  /** Trusted lifecycle composition only; caller supplies the original exact Team owner fence. */
  publication(teamId: string, withTeamFence: <T>(operation: () => T) => T) {
    const found = this.readAll(true).filter((intent) => intent.record.teamId === teamId);
    if (!found.length) return undefined;
    if (found.length !== 1 || found[0]!.phase !== 'published') return hold();
    const intent = found[0]!;
    return createImportPublication({
      root: this.options.root,
      binding: intent.definition.binding,
      commandId: intent.commandId,
      sourceId: intent.request.sourceId,
      snapshotDigest: intent.request.snapshotDigest,
      files: intent.files,
      withTeamFence,
      assertCurrent: () => {
        if (this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
        else this.options.assertWriter();
        const root = this.read(intent.familyCommandId ?? intent.commandId, true);
        const retained = root && importedProducts(root).find(product => product.commandId === intent.commandId);
        if (
          !retained ||
          retained.phase !== 'published' ||
          retained.fingerprint !== intent.fingerprint
        )
          hold();
        const state = JSON.parse(
          readImportBytes(
            join(this.options.root, 'teams', intent.record.teamName, '.host-owner/state.json'),
            1024 * 1024
          ).toString('utf8')
        ) as { ready?: unknown; binding?: unknown };
        if (state.ready !== true || digest(state.binding) !== digest(intent.definition.binding))
          hold();
      },
    });
  }
  readTaskAttachment(teamId: string, currentTask: unknown, payload: unknown) {
    const found = this.readAll().filter((intent) => intent.record.teamId === teamId);
    if (found.length !== 1) return hold();
    const intent = found[0]!;
    const assertCurrent = () => {
      this.authorize(intent.request.contextId);
      if (!this.isPublished(intent)) hold();
    };
    assertCurrent();
    const authority = {
      root: this.options.root,
      teamName: intent.record.teamName,
      task: currentTask,
      files: intent.files,
      gaps: intent.snapshot.header.gaps,
      assertCurrent,
    };
    if (payload && typeof payload === 'object' && 'messageMode' in payload) {
      const { messageMode, ...input } = payload as Record<string, unknown>;
      return readImportedMessageAttachment(authority, input, messageMode === 'list');
    }
    return readImportedTaskAttachment(authority, payload);
  }
  listImports(contextId: string): StoppedImportReceipt[] {
    this.authorize(contextId);
    return this.readAll()
      .filter((row) => row.request.contextId === contextId)
      .map((row) => this.receipt(row, !this.isPublished(row)));
  }
  catalog() {
    const intents = this.readAll();
    return {
      teams: intents
        .filter((row) => this.options.isRetired?.(row.definition) || this.isPublished(row))
        .map((row) => structuredClone(row.record)),
      held: intents
        .filter((row) => !this.options.isRetired?.(row.definition) && !this.isPublished(row))
        .map((row) => ({
          commandId: row.commandId,
          phase: 'held' as const,
          record: structuredClone(row.record),
        })),
    };
  }
  private readAll(retained = false): ImportIntent[] {
    if (retained && this.options.assertLifecycleWriter) this.options.assertLifecycleWriter();
    else this.options.assertWriter();
    plainImportAncestors(this.options.root);
    let names: string[];
    try {
      plainImportAncestors(this.directory);
      names = readdirSync(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    plainImportAncestors(this.directory);
    for (const name of names) {
      const info = lstatSync(join(this.directory, name));
      if (!info.isFile() || info.isSymbolicLink()) hold();
    }
    const records = names.filter(
      (name) => !name.startsWith('.candidate-') && !name.startsWith('.tmp.')
    );
    if (records.length > MAX_HOST_TEAMS || names.length > 2 * MAX_HOST_TEAMS) hold();
    const products = records.flatMap((name) => {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) return hold();
      const record = JSON.parse(
        readImportBytes(join(this.directory, name), 192 * 1024 * 1024).toString('utf8')
      ) as ImportIntent;
      if (`${digest(record.commandId)}.json` !== name) return hold();
      return importedProducts(this.read(record.commandId, retained)!);
    });
    if (products.length > MAX_HOST_TEAMS) hold();
    return products;
  }
  lookup(
    commandId: string,
    contextId: string,
    expected?: StoppedTeamImportRequest
  ): StoppedImportReceipt | null {
    this.authorize(contextId);
    const intent = this.read(commandId);
    if (!intent) return null;
    if (intent.request.contextId !== contextId) throw new TeamOwnerError('forbidden');
    if (
      expected !== undefined &&
      digest(importRequestSchema.parse(expected)) !== digest(intent.request)
    )
      throw new TeamOwnerError('conflict');
    return this.receipt(intent, !this.isPublished(intent));
  }
  records(contextId?: string): TeamRegistryRecord[] {
    if (contextId !== undefined) this.authorize(contextId);
    return this.readAll()
      .filter(
        (row) =>
          this.isPublished(row) && (contextId === undefined || row.request.contextId === contextId)
      )
      .map((row) => structuredClone(row.record));
  }
}
