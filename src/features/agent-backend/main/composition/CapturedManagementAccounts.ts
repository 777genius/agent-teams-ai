import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { teamHostProfileSchema } from '@agent-teams/legacy-agent-host/team-host';

import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import { readRetainedDesktopOwnerOriginal } from '../infrastructure/loadDesktopBackendDescriptor';

import type { BackendRequestGuard } from '../application/backendBinding';
import type { DesktopBackendDescriptor } from '../infrastructure/loadDesktopBackendDescriptor';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';
import type { RuntimeProviderAccountChoiceDto } from '@features/runtime-provider-management/contracts';

type Row = NonNullable<DesktopBackendDescriptor['management']>[number];
interface Selection {
  descriptor: DesktopBackendDescriptor;
  contextId: string;
  projectPath: string | null;
  row: Row;
  guard: BackendRequestGuard;
}

/** Transient original selections; tokens never choose paths or replace saved recipes. */
export class CapturedManagementAccounts {
  private readonly selections = new Map<string, Selection>();
  constructor(private readonly context: DesktopBackendCompositionContext) {}

  isBlocked(row: Row): boolean {
    return (
      this.context.options?.accountSettingsChanged?.some(
        (change) => change.profileId === row.profileId && change.blocked
      ) === true
    );
  }

  private rows(contextId: string, projectPath: string | null): Row[] {
    const rows =
      this.context.descriptor?.management?.filter(
        (row) => row.runtimeId === 'opencode' && row.contextId === contextId
      ) ?? [];
    const exact = rows.filter((row) => row.projectPath === projectPath);
    return exact.length
      ? exact
      : rows.some((row) => row.projectPath !== null)
        ? []
        : rows.filter((row) => row.projectPath === null);
  }

  async list(
    contextId: string,
    projectPath: string | null,
    guard: BackendRequestGuard
  ): Promise<RuntimeProviderAccountChoiceDto[]> {
    assertBackendRequestGuard(guard);
    await this.context.initialize();
    assertBackendRequestGuard(guard);
    const descriptor = this.context.descriptor;
    if (!descriptor || this.context.sealed || this.context.state !== 'ready')
      throw new BackendRoutingError('unavailable');
    const path = projectPath === null ? null : resolve(projectPath);
    const choices = this.rows(contextId, path).map((row) => {
      let token = [...this.selections].find(
        ([, value]) =>
          value.descriptor === descriptor &&
          value.contextId === contextId &&
          value.projectPath === path &&
          value.row === row &&
          value.guard.isCurrent()
      )?.[0];
      if (!token) {
        token = randomUUID();
        if (this.selections.size >= 64)
          this.selections.delete(this.selections.keys().next().value!);
        this.selections.set(token, { descriptor, contextId, projectPath: path, row, guard });
      }
      const change = this.context.options?.accountSettingsChanged?.find(
        (entry) => entry.profileId === row.profileId
      );
      return {
        label: row.accountLabel ?? 'OpenCode on this computer',
        connectionContextToken: token,
        connected: !change?.blocked && (row.hasSavedConnections ?? true),
        ...(change
          ? {
              unavailable: change.blocked,
              notice: change.blocked
                ? change.reason === 'runtime-support'
                  ? 'OpenCode V2 support is missing or damaged. Use the OpenCode support Install or Repair action, then restart the app. Saved teams remain unchanged.'
                  : change.reason === 'runtime-unavailable'
                    ? 'The saved OpenCode runtime is not currently available. Restore the supported CLI installation to use this account for new teams. Saved teams remain unchanged.'
                    : 'This saved OpenCode account points to different settings. Restore its previous account folder or provider address to use it for new teams. Other accounts and saved teams remain available.'
                : 'New provider connections are not available in this saved OpenCode setup yet. Its original providers remain available. Restore the previous provider connections to remove this notice.',
            }
          : {}),
      };
    });
    const preferred = this.candidates(choices).length > 1 ? this.preferred(choices) : undefined;
    return choices.map((choice) => (choice === preferred ? { ...choice, preferred: true } : choice));
  }

  async select(
    contextId: string,
    projectPath: string | null,
    guard: BackendRequestGuard,
    token?: string
  ): Promise<{ row: Row; guard: BackendRequestGuard }> {
    const choices = await this.list(contextId, projectPath, guard);
    const path = projectPath === null ? null : resolve(projectPath);
    if (!token) {
      // Binding paths (Create, install, provider changes) use the sole usable account or, with
      // several, the one saved in Agent Teams. Any other ambiguity is still refused.
      token = this.preferred(choices)?.connectionContextToken;
      if (!token) throw new BackendRoutingError('binding-conflict');
    }
    const original = this.selections.get(token);
    if (
      !original ||
      original.descriptor !== this.context.descriptor ||
      original.contextId !== contextId ||
      original.projectPath !== path ||
      !this.rows(contextId, path).includes(original.row)
    )
      throw new BackendRoutingError('forbidden');
    const captured = {
      isCurrent: () =>
        !this.context.sealed &&
        this.context.state === 'ready' &&
        this.context.descriptor === original.descriptor &&
        original.guard.isCurrent() &&
        guard.isCurrent(),
    };
    assertBackendRequestGuard(captured);
    if (this.isBlocked(original.row)) throw new BackendRoutingError('hold');
    return { row: original.row, guard: captured };
  }

  /**
   * Account for tokenless read-only status and catalog reads: the sole usable account; with
   * several, the one saved in Agent Teams (the data home the legacy runtime used), else the
   * profile's default. Undefined keeps the strict tokenless refusal of `select`. Skills keep the
   * profile default: their user roots follow that account's real HOME.
   */
  async readToken(
    contextId: string,
    projectPath: string | null,
    guard: BackendRequestGuard
  ): Promise<string | undefined> {
    const choices = await this.list(contextId, projectPath, guard);
    const preferred = this.preferred(choices);
    if (preferred) return preferred.connectionContextToken;
    const rows = this.candidates(choices).flatMap((choice) => {
      const row = this.selections.get(choice.connectionContextToken)?.row;
      return row ? [{ token: choice.connectionContextToken, row }] : [];
    });
    const fallback = this.defaultRow(rows.map((entry) => entry.row));
    return rows.find((entry) => entry.row === fallback)?.token;
  }

  /** The OpenCode account the default owner's profile launches by default, among `rows`. */
  defaultRow(rows: readonly Row[]): Row | undefined {
    const descriptor = this.context.descriptor;
    const retained = this.context.retainedDescriptor;
    if (!descriptor || !retained) return undefined;
    const owner = descriptor.owners.find(
      (candidate) => ownerKey(candidate) === ownerKey(descriptor.defaultOwner)
    );
    const original = owner && readRetainedDesktopOwnerOriginal(retained, owner);
    if (!original) return undefined;
    const profile = teamHostProfileSchema.parse(original.profile.value);
    const template = profile.runtime?.providerTemplates?.find((row) => row.provider === 'opencode');
    if (!template) return undefined;
    const seed = profile.management?.find(
      (row) => row.provider === 'opencode' && row.accountBinding === template.accountBinding
    );
    return seed ? rows.find((row) => row.profileId === seed.profileId) : undefined;
  }

  /**
   * The account used when the user did not choose one: the sole usable account, or with several
   * the single one saved in Agent Teams (the data home the legacy runtime used). Undefined means a
   * real ambiguity that callers must not resolve by guessing.
   */
  private preferred(
    choices: RuntimeProviderAccountChoiceDto[]
  ): RuntimeProviderAccountChoiceDto | undefined {
    const candidates = this.candidates(choices);
    if (candidates.length < 2) return candidates[0];
    const saved = candidates.filter(
      (choice) => this.selections.get(choice.connectionContextToken)?.row.accountScoped === true
    );
    return saved.length === 1 ? saved[0] : undefined;
  }

  private candidates(
    choices: RuntimeProviderAccountChoiceDto[]
  ): RuntimeProviderAccountChoiceDto[] {
    const available = choices.filter((choice) => !choice.unavailable);
    const connected = available.filter((choice) => choice.connected);
    return connected.length ? connected : available;
  }
}
