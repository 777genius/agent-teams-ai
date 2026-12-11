import { CapturedRuntimeSourceError } from '@features/agent-backend/main';
import { createLogger } from '@shared/utils/logger';

import { validManagedModelLimits } from '../../../core/domain/managedProviderPreferences';
import { RuntimeProviderCatalogDiagnostics } from '../../infrastructure/runtimeProviderCatalogDiagnostics';

import {
  connection,
  directoryEntry,
  models,
  parseManagementCatalog,
} from './capturedManagementCatalog';
import {
  nativeDefaultModel,
  preferenceModelRows,
  selectedPreferences,
} from './capturedManagementPreferences';
import { CapturedModelProbe } from './CapturedModelProbe';
import {
  CapturedCredentialVerificationRejected,
  CapturedProviderCredentials,
} from './CapturedProviderCredentials';
import { CapturedProviderOAuth } from './CapturedProviderOAuth';
import { withCapturedClaudeAuthentication } from './withCapturedClaudeAuthentication';
import { withCapturedOpenCodeAccounts } from './withCapturedOpenCodeAccounts';

import type * as Dto from '../../../contracts';
import type { RuntimeProviderManagementPort } from '../../../core/application';
import type { CapturedOAuthRequestScope } from '../../infrastructure/FileProviderOAuthIntentStore';
import type { CatalogProvider } from './capturedManagementCatalog';
import type { CapturedProviderOAuthDependencies } from './CapturedProviderOAuth';
import type { CapturedProviderManagement } from '@features/agent-backend/main';

export interface CapturedRuntimeProviderManagementDependencies {
  /** Shell captures the active service context before awaiting backend initialization. */
  capture(
    projectPath: string | null,
    isCurrent?: () => boolean,
    connectionContextToken?: string
  ): Promise<CapturedProviderManagement>;
  listAccounts?(
    projectPath: string | null,
    isCurrent?: () => boolean
  ): Promise<Dto.RuntimeProviderAccountChoiceDto[]>;
  oauth?: CapturedProviderOAuthDependencies;
  captureOAuthScope?(
    projectPath: string | null,
    isCurrent?: () => boolean,
    connectionContextToken?: string
  ): CapturedOAuthRequestScope;
  captureClaude?: CapturedRuntimeProviderManagementDependencies['capture'];
}

type ViewStage = 'capture' | 'catalog' | 'preferences' | 'resolved' | 'rejected';
type ViewObservation = (stage: ViewStage) => void;

const unavailable = (error?: unknown) => ({
  schemaVersion: 1 as const,
  runtimeId: 'opencode' as const,
  error: {
    code:
      error instanceof CapturedRuntimeSourceError &&
      ['configuration-invalid', 'configuration-changed'].includes(error.reason)
        ? ('runtime-misconfigured' as const)
        : ('runtime-unhealthy' as const),
    message:
      error instanceof CapturedRuntimeSourceError && error.reason === 'configuration-invalid'
        ? 'OpenCode configuration could not be applied. Check the selected provider and model settings, then refresh.'
        : error instanceof CapturedRuntimeSourceError && error.reason === 'configuration-changed'
          ? 'OpenCode configuration changed during this action. Refresh provider settings and try again.'
          : 'Unable to confirm provider state. Refresh provider settings before repeating this action.',
    recoverable: true,
  },
});
const unsupported = async () => ({
  schemaVersion: 1 as const,
  runtimeId: 'opencode' as const,
  error: {
    code: 'unsupported-action' as const,
    message: 'This provider action is currently unavailable.',
    recoverable: true,
  },
});

function page<T>(
  rows: T[],
  input: { query?: string | null; limit?: number | null; cursor?: string | null },
  label: (row: T) => string
) {
  const query = input.query?.trim().toLowerCase() ?? '';
  const limit = input.limit ?? 100;
  const offset = input.cursor ? Number(input.cursor) : 0;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (input.cursor && String(offset) !== input.cursor)
  )
    throw new Error('Invalid management page');
  const matched = rows.filter((entry) => label(entry).toLowerCase().includes(query));
  return {
    entries: matched.slice(offset, offset + limit),
    total: matched.length,
    limit,
    next: offset + limit < matched.length ? String(offset + limit) : null,
  };
}

/** Existing UI port over a captured Host. Selected-backend failures never invoke the fork. */
export function createCapturedRuntimeProviderManagementClient(
  deps: CapturedRuntimeProviderManagementDependencies
): RuntimeProviderManagementPort {
  const oauth = deps.oauth ? new CapturedProviderOAuth(deps.oauth) : undefined;
  const credentials = new CapturedProviderCredentials();
  const createProbe = (selectedCapture: CapturedRuntimeProviderManagementDependencies['capture']) =>
    // Ordinary probes consume the Host's immutable selected preferences. Only an
    // explicit limits-editor test sends proposed values before they are saved.
    new CapturedModelProbe(selectedCapture, undefined, deps.captureClaude);
  const probes = createProbe(deps.capture);
  const directoryReads = new Set<{
    origin: CapturedProviderManagement;
    fields: readonly unknown[];
    promise: Promise<Dto.RuntimeProviderManagementDirectoryResponse>;
  }>();
  const modelCatalogReads = new Map<
    string,
    {
      origin: CapturedProviderManagement;
      promise: ReturnType<CapturedProviderManagement['request']>;
    }
  >();
  const readModelCatalog = async (target: CapturedProviderManagement, providerId: string) => {
    if (!target.isCurrent()) throw new Error('Provider catalog context changed');
    // Separate UI subscribers may share only this still-pending, fully bound native read.
    // Their cancellation, preferences and response projection remain independent.
    const key = JSON.stringify([
      target.targetId,
      target.profileId,
      target.configRevision,
      providerId,
    ]);
    let pending = modelCatalogReads.get(key);
    // A descriptor can return after navigation while its original capture remains retired.
    if (!pending || !pending.origin.isCurrent()) {
      pending = { origin: target, promise: target.request('catalog', { providerId }) };
      modelCatalogReads.set(key, pending);
    }
    try {
      const raw = await pending.promise;
      if (!target.isCurrent()) throw new Error('Provider catalog context changed');
      return raw;
    } finally {
      if (modelCatalogReads.get(key) === pending) modelCatalogReads.delete(key);
    }
  };
  let observedViews = 0;
  const observeView = (projectPath: string | null | undefined): ViewObservation | undefined => {
    if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' || observedViews >= 32)
      return undefined;
    const view = ++observedViews;
    const scope = projectPath === null || projectPath === undefined ? 'global' : 'project';
    return (stage) => {
      try {
        createLogger('Host:ProviderView').diagnostic('Runtime provider view stage', {
          kind: 'runtime-provider-view-stage-v1',
          view,
          stage,
          scope,
        });
      } catch {
        /* Passive observations cannot change the original view outcome. */
      }
    };
  };
  const capture = (input: Dto.RuntimeProviderManagementLoadViewInput) => {
    if (input?.runtimeId !== 'opencode') throw new Error('Unsupported runtime');
    return deps.capture(input.projectPath ?? null, undefined, input.connectionContextToken);
  };
  const catalog = async (target: CapturedProviderManagement, providerId?: string) =>
    parseManagementCatalog(
      await target.request('catalog', providerId === undefined ? {} : { providerId }),
      target
    );
  const selected = (providers: CatalogProvider[], providerId: string) => {
    const provider = providers.find((entry) => entry.providerId === providerId);
    if (!provider) throw new Error('Provider unavailable');
    return provider;
  };
  const readCatalog = async (target: CapturedProviderManagement, observe?: ViewObservation) => {
    observe?.('catalog');
    const raw = await target.request('catalog', {});
    return {
      providers: parseManagementCatalog(raw, target),
      nativeDefault: nativeDefaultModel(raw),
    };
  };
  const view = async (
    target: CapturedProviderManagement,
    projectPath: string | null,
    previous?: Awaited<ReturnType<typeof readCatalog>>,
    refreshConfiguration = false,
    observe?: ViewObservation
  ): Promise<Dto.RuntimeProviderManagementViewResponse> => {
    let current: Awaited<ReturnType<typeof readCatalog>>;
    let degraded = false;
    try {
      if (refreshConfiguration && target.refreshConfiguration)
        target = await target.refreshConfiguration();
      current = await readCatalog(target, observe);
    } catch (error) {
      if (!previous || !target.isCurrent()) throw error;
      current = previous;
      degraded = true;
    }
    observe?.('preferences');
    const preferences = await selectedPreferences(target, current.nativeDefault);
    const resolved = preferences.resolved;
    if (!target.isCurrent()) throw new Error('Provider preferences context changed');
    return {
      schemaVersion: 1,
      runtimeId: 'opencode',
      view: {
        runtimeId: 'opencode',
        title: 'OpenCode providers',
        runtime: {
          state: degraded ? 'degraded' : 'ready',
          cliPath: null,
          version: null,
          managedProfile: 'active',
          localAuth: 'disabled',
        },
        providers: current.providers.map((provider) => ({
          ...connection(provider),
          defaultModelId: resolved.defaultModel?.startsWith(provider.providerId + '/')
            ? resolved.defaultModel
            : null,
        })),
        projectPath,
        defaultModel: resolved.defaultModel,
        fallbackModel: resolved.fallbackModel,
        ...(preferences.store
          ? {
              configuredModels: preferenceModelRows(
                current.providers
                  .filter((provider) => provider.configured || provider.connected)
                  .flatMap(models),
                resolved
              ),
              projectDefaultModel: resolved.projectDefaultModel,
              allProjectsDefaultModel: resolved.allProjectsDefaultModel,
              defaultModelSource: resolved.defaultModelSource,
            }
          : {}),
        diagnostics: degraded
          ? [
              'Model preferences were saved, but provider status could not be refreshed. Refresh before launching.',
            ]
          : preferences.store
            ? []
            : ['Saved model preferences are unavailable for this scope.'],
      },
    };
  };
  const modelLoads = new Map<string, Set<AbortController>>();
  const credential = async (
    input: Dto.RuntimeProviderManagementForgetInput,
    key?: string,
    metadata?: Record<string, string> | null,
    selection: Pick<
      Dto.RuntimeProviderManagementConnectInput,
      'authMethodIndex' | 'authOptionId'
    > = {}
  ): Promise<Dto.RuntimeProviderManagementProviderResponse> => {
    // Copy before any await: caller mutation must not change an already captured intent.
    const captured = { ...input };
    const capturedMetadata = metadata ? { ...metadata } : undefined;
    const capturedSelection = { ...selection };
    try {
      if (
        !captured.providerId ||
        captured.providerId.length > 256 ||
        (key !== undefined && (!key.trim() || key.length > 8192 || /[\0\r\n]/.test(key)))
      )
        throw new Error('Invalid credential');
      const target = await capture(captured);
      await credentials.execute(
        target,
        {
          kind: key === undefined ? 'credential.forget' : 'credential.set',
          providerId: captured.providerId,
          ...(key === undefined ? {} : { key }),
          ...(capturedMetadata ? { metadata: capturedMetadata } : {}),
        },
        capturedSelection
      );
      // Refresh against the same capture, never a new default/current context.
      return {
        schemaVersion: 1,
        runtimeId: 'opencode',
        provider: connection(
          selected(await catalog(target, captured.providerId), captured.providerId)
        ),
      };
    } catch (error) {
      if (error instanceof CapturedCredentialVerificationRejected)
        return {
          schemaVersion: 1,
          runtimeId: 'opencode',
          error: {
            code: 'auth-failed',
            message:
              'The key was saved, but the model check failed. Check the key and connect again.',
            recoverable: true,
          },
        };
      return unavailable(error);
    }
  };
  const port: RuntimeProviderManagementPort = {
    async loadView(input) {
      const captured = { ...input };
      const observe = observeView(captured.projectPath);
      try {
        observe?.('capture');
        const result = await view(
          await capture(captured),
          captured.projectPath ?? null,
          undefined,
          false,
          observe
        );
        observe?.('resolved');
        return result;
      } catch (error) {
        observe?.('rejected');
        return unavailable(error);
      }
    },
    async loadProviderDirectory(input) {
      const captured = { ...input };
      const attempt = new RuntimeProviderCatalogDiagnostics(
        'provider_directory',
        captured.projectPath ?? null,
        null,
        'native'
      );
      try {
        const target = await capture(captured);
        if (!target.isCurrent()) throw new Error('Provider directory context changed');
        const fields = [
          target.targetId,
          target.profileId,
          target.configRevision,
          captured.projectPath ?? null,
          captured.connectionContextToken ?? null,
          captured.summary === true,
          captured.filter ?? null,
          captured.query ?? null,
          captured.limit ?? null,
          captured.cursor ?? null,
          captured.refresh === true,
        ];
        let pending = [...directoryReads].find(
          (entry) =>
            entry.fields.every((value, index) => Object.is(value, fields[index])) &&
            entry.origin.isCurrent()
        );
        if (!pending) {
          const promise = (async (): Promise<Dto.RuntimeProviderManagementDirectoryResponse> => {
            const providers = await catalog(target);
            const filter = captured.filter ?? 'all';
            if (
              !['all', 'connected', 'configured', 'connectable', 'manual', 'has-models'].includes(
                filter
              )
            )
              throw new Error('Invalid filter');
            const filtered = providers.filter(
              (provider) =>
                filter === 'all' ||
                (filter === 'connected' && provider.connected) ||
                (filter === 'configured' && provider.configured) ||
                (filter === 'connectable' && provider.authMethods.length > 0) ||
                (filter === 'manual' && !provider.authMethods.length) ||
                (filter === 'has-models' && provider.modelCount > 0)
            );
            const result = page(filtered, captured, (p) => `${p.providerId} ${p.displayName}`);
            return {
              schemaVersion: 1,
              runtimeId: 'opencode',
              directory: {
                runtimeId: 'opencode',
                entries: result.entries.map(directoryEntry),
                totalCount: result.total,
                returnedCount: result.entries.length,
                filter,
                query: captured.query ?? null,
                limit: result.limit,
                cursor: captured.cursor ?? null,
                nextCursor: result.next,
                diagnostics: [],
                fetchedAt: new Date().toISOString(),
              },
            };
          })();
          pending = { origin: target, fields, promise };
          directoryReads.add(pending);
        }
        try {
          const response = await pending.promise;
          if (!target.isCurrent() || !pending.origin.isCurrent())
            throw new Error('Provider directory context changed');
          return response;
        } finally {
          directoryReads.delete(pending);
        }
      } catch (error) {
        return attempt.finish(unavailable(error));
      }
    },
    async loadModels(input) {
      const captured = { ...input };
      const attempt = new RuntimeProviderCatalogDiagnostics(
        'provider_models',
        captured.projectPath ?? null,
        captured.providerId,
        'native'
      );
      const controller = new AbortController();
      const group = captured.requestGroupId;
      if (group) {
        const entries = modelLoads.get(group) ?? new Set<AbortController>();
        entries.add(controller);
        modelLoads.set(group, entries);
      }
      try {
        const target = await capture(captured);
        controller.signal.throwIfAborted();
        const raw = await readModelCatalog(target, captured.providerId);
        const provider = selected(parseManagementCatalog(raw, target), captured.providerId);
        const preferences = await selectedPreferences(target, nativeDefaultModel(raw));
        controller.signal.throwIfAborted();
        const result = page(
          preferenceModelRows(models(provider), preferences.resolved),
          captured,
          (row) => `${row.modelId} ${row.displayName}`
        );
        return {
          schemaVersion: 1,
          runtimeId: 'opencode',
          models: {
            runtimeId: 'opencode',
            providerId: provider.providerId,
            models: result.entries,
            defaultModelId: preferences.resolved.defaultModel?.startsWith(provider.providerId + '/')
              ? preferences.resolved.defaultModel
              : null,
            diagnostics: [],
            catalogState: 'fresh',
            totalCount: result.total,
            returnedCount: result.entries.length,
            limit: result.limit,
            cursor: captured.cursor ?? null,
            nextCursor: result.next,
          },
        };
      } catch (error) {
        const result = unavailable(error);
        return controller.signal.aborted ? result : attempt.finish(result);
      } finally {
        if (group) {
          const entries = modelLoads.get(group);
          entries?.delete(controller);
          if (!entries?.size) modelLoads.delete(group);
        }
      }
    },
    connectWithApiKey: (input) =>
      typeof input?.apiKey === 'string'
        ? credential(input, input.apiKey)
        : Promise.resolve(unavailable()),
    forgetCredential: (input) => credential(input),
    async connectProvider(input, scope) {
      const captured = {
        ...input,
        metadata: input.metadata ? { ...input.metadata } : input.metadata,
      };
      if (captured.method === 'api' && typeof captured.apiKey === 'string')
        return credential(captured, captured.apiKey, captured.metadata, {
          ...(captured.authMethodIndex === undefined
            ? {}
            : { authMethodIndex: captured.authMethodIndex }),
          ...(captured.authOptionId === undefined ? {} : { authOptionId: captured.authOptionId }),
        });
      if (captured.method !== 'oauth' || !oauth || !captured.oauthOperationId) return unsupported();
      try {
        const operationId = captured.oauthOperationId;
        const prepare = async (original: CapturedProviderManagement, assertCurrent: () => void) => {
          assertCurrent();
          const catalogValue = await catalog(original, captured.providerId);
          assertCurrent();
          const provider = selected(catalogValue, captured.providerId);
          const option = provider.authOptions?.find(
            (option) => option.methodIndex === captured.authMethodIndex && option.type === 'oauth'
          );
          if (
            !option?.supported ||
            (captured.authOptionId != null &&
              captured.authOptionId !== `oauth:${option.methodIndex}`)
          )
            return null;
          return {
            target: original,
            input: {
              operationId,
              providerId: captured.providerId,
              methodIndex: option.methodIndex,
              authOptionId: captured.authOptionId ?? `oauth:${option.methodIndex}`,
              displayName: provider.displayName,
              ...(captured.metadata ? { fields: captured.metadata } : {}),
            },
          };
        };
        const finalize = async (
          target: CapturedProviderManagement,
          assertCurrent: () => void
        ): Promise<Dto.RuntimeProviderManagementConnectResponse> => {
          assertCurrent();
          const value = await catalog(target, captured.providerId);
          assertCurrent();
          return {
            schemaVersion: 1,
            runtimeId: 'opencode',
            provider: connection(selected(value, captured.providerId)),
          };
        };
        if (deps.captureOAuthScope)
          return await oauth.connectCaptured(
            captured,
            () =>
              deps.captureOAuthScope!(
                captured.projectPath ?? null,
                scope?.isCurrent,
                captured.connectionContextToken
              ),
            async (route, current) => {
              current();
              const target = await route.capture();
              current();
              return prepare(target, current);
            },
            finalize
          );
        const target = await oauth.connectPrepared(captured, async (current) => {
          current();
          const original = await capture(captured);
          current();
          return prepare(original, current);
        });
        if (!target) return unsupported();
        return finalize(target, () => {
          if (!target.isCurrent()) throw new Error('Provider context changed');
        });
      } catch (error) {
        return unavailable(error);
      }
    },
    async loadSetupForm(input) {
      const captured = { ...input };
      try {
        const target = await capture(captured);
        const provider = selected(await catalog(target, captured.providerId), captured.providerId);
        const options: Dto.RuntimeProviderSetupAuthOptionDto[] = (provider.authOptions ?? []).map(
          (method) => ({
            id: `${method.type}:${method.methodIndex}`,
            method: method.type,
            methodIndex: method.methodIndex,
            label: method.label,
            supported: method.supported && (method.type === 'api' || !!oauth),
            disabledReason:
              method.supported && (method.type === 'api' || oauth)
                ? null
                : 'This sign-in method is unavailable.',
            secret:
              method.type === 'api'
                ? { key: 'key', label: 'API key', placeholder: null, required: true }
                : null,
            prompts: method.prompts.map((prompt) => ({
              ...prompt,
              required: true,
              secret: prompt.type === 'text' && /key|token|password|secret/i.test(prompt.key),
            })),
          })
        );
        const first = options.find((option) => option.supported);
        const api = first
          ? first.method === 'api'
          : provider.authOptions === undefined && provider.authMethods.includes('api');
        return {
          schemaVersion: 1,
          runtimeId: 'opencode',
          setupForm: {
            runtimeId: 'opencode',
            providerId: provider.providerId,
            displayName: provider.displayName,
            method: first?.method ?? (api ? 'api' : 'manual'),
            supported: !!first || api,
            title: `Connect ${provider.displayName}`,
            description:
              provider.runtimeGeneration === 'v2' && api
                ? 'Connect this key and verify the selected provider with one model request.'
                : null,
            submitLabel:
              first?.method === 'oauth'
                ? 'Sign in with browser'
                : provider.runtimeGeneration === 'v2' && api
                  ? 'Connect'
                  : 'Save API key',
            disabledReason: first || api ? null : 'Browser sign-in is currently unavailable.',
            source: 'opencode-auth',
            secret: api
              ? { key: 'key', label: 'API key', placeholder: null, required: true }
              : null,
            prompts: first?.prompts ?? [],
            authOptions: options,
            defaultAuthOptionId: first?.id ?? null,
            verification:
              provider.runtimeGeneration === 'v2' && api
                ? { kind: 'model-request', freeModelPreferred: false, mayUseQuotaOrBalance: true }
                : null,
          },
        };
      } catch (error) {
        return unavailable(error);
      }
    },
    testModel: (input) => probes.test(input),
    async setDefaultModel(input) {
      const captured = { ...input };
      const scope = captured.scope ?? 'project';
      if (
        !['project', 'all_projects'].includes(scope) ||
        (scope === 'project' && !captured.projectPath)
      )
        return unsupported();
      const projectPath = scope === 'all_projects' ? null : captured.projectPath!;
      try {
        // The account token is bound to the currently selected project. Capture that
        // original scope, then apply the all-projects preference independently.
        const target = await capture({ ...captured, projectPath: captured.projectPath ?? null });
        if (!target.preferences || (scope === 'project' && !target.preferences.projectRoot))
          return unsupported();
        const preferences = await selectedPreferences(target, null);
        const previous = await readCatalog(target);
        const provider = selected(await catalog(target, captured.providerId), captured.providerId);
        const model = models(provider).find((model) => model.modelId === captured.modelId);
        if (!model)
          return {
            schemaVersion: 1,
            runtimeId: 'opencode',
            error: {
              code: 'model-missing',
              message: 'The selected model was not found in the current catalog.',
              recoverable: true,
            },
          };
        if (captured.probe !== false || provider.configuredAuthless) {
          const result = await createProbe(async () => target).test({
            runtimeId: 'opencode',
            providerId: captured.providerId,
            modelId: captured.modelId,
            projectPath,
          });
          if (!result.result?.ok)
            return {
              schemaVersion: 1,
              runtimeId: 'opencode',
              error: result.error ?? {
                code: 'model-test-failed',
                message: 'The selected model did not confirm access. No default was saved.',
                recoverable: true,
              },
            };
        } else if (!provider.connected && !model.free) {
          return {
            schemaVersion: 1,
            runtimeId: 'opencode',
            error: {
              code: 'auth-required',
              message: 'Connect or test the selected model before saving it as default.',
              recoverable: true,
            },
          };
        }
        await preferences.store!.setDefault(scope, captured.modelId);
        return await view(target, projectPath, previous, true);
      } catch (error) {
        return unavailable(error);
      }
    },
    async clearProjectDefaultModel(input) {
      const captured = { ...input };
      if (!captured.projectPath) return unsupported();
      try {
        const target = await capture(captured);
        if (!target.preferences?.projectRoot) return unsupported();
        const preferences = await selectedPreferences(target, null);
        const previous = await readCatalog(target);
        await preferences.store!.setDefault('project', null);
        return await view(target, captured.projectPath, previous, true);
      } catch (error) {
        return unavailable(error);
      }
    },
    async configureModelLimits(input) {
      const captured = { ...input };
      if (
        !captured.projectPath ||
        !validManagedModelLimits(captured.contextTokens, captured.outputTokens)
      )
        return unsupported();
      try {
        const target = await capture(captured);
        if (!target.preferences?.projectRoot) return unsupported();
        const preferences = await selectedPreferences(target, null);
        const provider = selected(await catalog(target, captured.providerId), captured.providerId);
        const model = models(provider).find((row) => row.modelId === captured.modelId);
        if (!model || model.routeKind !== 'configured_local') return unsupported();
        const result = await createProbe(async () => target).test(captured, {
          contextTokens: captured.contextTokens,
          outputTokens: captured.outputTokens,
        });
        if (!result.result?.ok)
          return {
            schemaVersion: 1,
            runtimeId: 'opencode',
            error: result.error ?? {
              code: 'model-test-failed',
              message:
                'The native model did not confirm the requested limits. No limits were saved.',
              recoverable: true,
            },
          };
        await preferences.store!.setLimits(
          captured.modelId,
          captured.contextTokens,
          captured.outputTokens
        );
        let refreshed = true;
        try {
          await target.refreshConfiguration?.();
        } catch {
          refreshed = false;
        }
        return {
          schemaVersion: 1,
          runtimeId: 'opencode',
          result: {
            providerId: captured.providerId,
            modelId: captured.modelId,
            contextTokens: captured.contextTokens,
            outputTokens: captured.outputTokens,
            saved: true,
            verified: true,
            message: 'Model limits were applied, tested and saved for this project.',
            diagnostics: refreshed
              ? []
              : [
                  'Model preferences were saved, but provider status could not be refreshed. Refresh before launching.',
                ],
          },
        };
      } catch (error) {
        return unavailable(error);
      }
    },
    cancelModelLoad: async ({ requestGroupId }) => {
      for (const controller of modelLoads.get(requestGroupId) ?? []) controller.abort();
      modelLoads.delete(requestGroupId);
      return { ok: true };
    },
    cancelModelTest: (input) => probes.cancel(input),
    submitOAuthCode: (input) =>
      oauth
        ? oauth.submitCode(input)
        : Promise.resolve({ ok: false, error: 'Sign-in operation unavailable.' }),
    cancelOAuth: (input) =>
      oauth
        ? oauth.cancel(input)
        : Promise.resolve({ ok: false, error: 'Sign-in operation unavailable.' }),
    onOAuthProgress: (listener) => oauth?.subscribe(listener) ?? (() => {}),
  };
  return withCapturedClaudeAuthentication(
    withCapturedOpenCodeAccounts(port, deps.listAccounts),
    deps.captureClaude,
    oauth
  );
}
