import { randomUUID } from 'node:crypto';

import { createFetchTransport } from '@pr-monitor/github';

import { monitorFailure } from '../../contracts';
import {
  createDeviceAuthorization,
  GitHubAuthorizationError,
} from '../../core/application/deviceAuthorization';
import { readRepositoryIdentity } from '../adapters/output/repositoryIdentity';
import { authenticatedGhAccount } from '../infrastructure/ghAccount';
import { createGhTransport } from '../infrastructure/ghTransport';
import { createGitHubDeviceIssuer } from '../infrastructure/githubOAuth';

import type { MonitorResult } from '../../contracts';
import type {
  DeviceIssuer,
  GitHubLoginConfiguration,
  OAuthCredential,
} from '../../core/application/deviceAuthorization';
import type { MonitorAccount } from '../../core/application/projectMonitor';
import type { createGitHubReaders } from './githubReaders';
import type { GitHubTransport } from '@pr-monitor/github';

export interface GitHubCredentialStore {
  read(): Promise<OAuthCredential | null>;
  save(credential: OAuthCredential, signal?: AbortSignal): Promise<void>;
  clear(): Promise<void>;
  available?(): Promise<boolean>;
}

/** The application owns one native account connection, separate from repository grants. */
export function createGitHubAccounts(options: {
  readers: ReturnType<typeof createGitHubReaders>;
  store: GitHubCredentialStore;
  configuration: GitHubLoginConfiguration | null;
  issuer?: DeviceIssuer;
  cliAccount?: typeof authenticatedGhAccount;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const issuer = options.issuer ?? createGitHubDeviceIssuer();
  const cliAccount = options.cliAccount ?? authenticatedGhAccount;
  let authority = new AbortController();
  let saved: OAuthCredential | null | undefined;
  let refreshing: Promise<OAuthCredential> | undefined;
  const flow = createDeviceAuthorization({
    configuration: options.configuration,
    issuer,
    now,
    newId: randomUUID,
    async save(credential, signal) {
      if (signal.aborted) throw new Error('Sign-in cancelled.');
      const connection = authority;
      await options.store.save(credential, signal);
      // A fulfilled store write has committed. Later cancellation cannot undo it,
      // and an older completion must not revive a retired account authority.
      if (connection !== authority || connection.signal.aborted) return;
      if (saved && saved.accountId !== credential.accountId) retireConnection();
      saved = credential;
    },
  });

  async function token(connection: AbortController, accountId?: string): Promise<OAuthCredential> {
    if (connection !== authority || connection.signal.aborted)
      throw new Error('GitHub disconnected.');
    if (saved === undefined) {
      const loaded = await options.store.read();
      if (connection !== authority || connection.signal.aborted)
        throw new Error('GitHub disconnected.');
      if (saved === undefined) saved = loaded;
    }
    if (!saved || saved.clientId !== options.configuration?.clientId)
      throw new GitHubAuthorizationError('Sign in again.');
    if (accountId !== undefined && saved.accountId !== accountId)
      throw new GitHubAuthorizationError('GitHub account changed.');
    if (saved.expiresAt !== undefined && saved.expiresAt <= now() + 60_000) {
      if (!refreshing) {
        const pending = flow
          .refresh(saved, AbortSignal.any([connection.signal, AbortSignal.timeout(30_000)]))
          .catch((error: unknown) => {
            if (error instanceof GitHubAuthorizationError && connection === authority) {
              flow.reset();
              retireConnection();
            }
            throw error;
          })
          .finally(() => {
            if (refreshing === pending) refreshing = undefined;
          });
        refreshing = pending;
      }
      const renewed = await refreshing;
      if (connection !== authority || connection.signal.aborted)
        throw new Error('GitHub disconnected.');
      saved = renewed;
    }
    return saved;
  }

  function retireConnection() {
    authority.abort();
    authority = new AbortController();
    saved = null;
    refreshing = undefined;
  }
  return {
    flow,
    async beginLogin() {
      flow.cancel();
      // A new sign-in retires readers, but cancellation does not sign out the
      // previously stored account. A prior explicit/terminal retirement stays null.
      const previous = saved;
      retireConnection();
      saved = previous;
      const connection = authority;
      if (!flow.configured) return flow.begin();
      const available = !options.store.available || (await options.store.available());
      if (connection !== authority || connection.signal.aborted)
        return monitorFailure('aborted', 'GitHub sign-in was cancelled.');
      if (!available)
        return monitorFailure(
          'unsupported',
          'Unlock your system keychain to sign in to GitHub, then try again.'
        );
      return flow.begin();
    },
    async connect(signal: AbortSignal): Promise<MonitorResult<MonitorAccount>> {
      const connection = authority;
      const identity = await cliAccount(signal);
      if (signal.aborted || connection !== authority || connection.signal.aborted)
        return monitorFailure('aborted', 'GitHub connection was cancelled.');
      if (identity)
        return {
          ok: true,
          value: {
            kind: 'cli',
            accountId: identity,
            readRepositoryIdentity: (repository, checkSignal) =>
              readRepositoryIdentity(
                createGhTransport(repository, identity),
                repository,
                checkSignal
              ),
            createReader: (repository, expectedRepositoryId, history) =>
              options.readers.get(
                createGhTransport(repository, identity),
                expectedRepositoryId,
                history
              ),
            isCurrent: async (checkSignal) =>
              !checkSignal.aborted && (await cliAccount(checkSignal)) === identity,
          },
        };
      if (!options.configuration)
        return monitorFailure(
          'not_configured',
          'GitHub sign-in is not configured in this build. Use a signed-in GitHub CLI account.'
        );
      try {
        const credential = await token(connection);
        if ((await issuer.identity(credential.accessToken, signal)) !== credential.accountId)
          throw new GitHubAuthorizationError('GitHub account changed.');
        if (signal.aborted || connection !== authority || connection.signal.aborted)
          throw new Error('GitHub disconnected.');
        const baseTransport = createFetchTransport({
          getToken: async () => (await token(connection, credential.accountId)).accessToken,
        });
        // The shared App intentionally has no Contents permission. Do not issue
        // private workflow-definition reads through Device Flow; the board can
        // still show the run using its Actions metadata.
        const transport: GitHubTransport = Object.assign(
          async (request: Parameters<GitHubTransport>[0]) => {
            if (/\/contents\/\.github\/workflows(?:\/|$)/.test(request.path))
              return { status: 404, headers: {}, body: null };
            return baseTransport(request);
          },
          {
            graphql: async (request: Parameters<NonNullable<GitHubTransport['graphql']>>[0]) => {
              // The shared App has no Contents permission. Do not send the
              // executed-workflow-file GraphQL operation to GitHub either.
              // Null nodes preserve Actions metadata without requesting source.
              if (request.operation === 'repository-board-workflow-files') {
                const ids = request.variables.ids;
                if (
                  !Array.isArray(ids) ||
                  ids.length > 2 ||
                  ids.some((id) => typeof id !== 'string')
                )
                  return { status: 400, headers: {}, body: null };
                return {
                  status: 200,
                  headers: {},
                  body: { data: { nodes: ids.map(() => null) } },
                };
              }
              return baseTransport.graphql!(request);
            },
          }
        );
        return {
          ok: true,
          value: {
            kind: 'device',
            accountId: credential.accountId,
            readRepositoryIdentity: (repository, checkSignal) =>
              readRepositoryIdentity(transport, repository, checkSignal),
            createReader: (_repository, expectedRepositoryId, history) =>
              options.readers.get(transport, expectedRepositoryId, history, false),
            isCurrent: async (checkSignal) =>
              !checkSignal.aborted &&
              connection === authority &&
              !connection.signal.aborted &&
              saved?.accountId === credential.accountId,
          },
        };
      } catch (error) {
        if (signal.aborted) return monitorFailure('aborted', 'GitHub connection was cancelled.');
        if (error instanceof GitHubAuthorizationError) {
          if (connection === authority) {
            flow.reset();
            retireConnection();
          }
          return monitorFailure(
            'sign_in_required',
            'No signed-in GitHub CLI account was found. Sign in to GitHub to continue.'
          );
        }
        if (connection !== authority || connection.signal.aborted)
          return monitorFailure('aborted', 'GitHub connection was cancelled.');
        return monitorFailure(
          'offline',
          'GitHub access could not be verified. Check your connection and system keychain, then try again.'
        );
      }
    },
    async signOut() {
      flow.reset();
      retireConnection();
      saved = null;
      await options.store.clear();
    },
    dispose() {
      flow.reset();
      authority.abort();
      saved = null;
    },
  };
}
