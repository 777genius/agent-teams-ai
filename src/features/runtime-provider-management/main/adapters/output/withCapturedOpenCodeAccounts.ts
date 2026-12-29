import type { RuntimeProviderAccountChoiceDto } from '../../../contracts';
import type { RuntimeProviderManagementPort } from '../../../core/application';

type ListAccounts = (projectPath: string | null) => Promise<RuntimeProviderAccountChoiceDto[]>;

/** Account discovery may return choices without borrowing any account's catalog or credentials. */
export function withCapturedOpenCodeAccounts(
  port: RuntimeProviderManagementPort,
  list?: ListAccounts
): RuntimeProviderManagementPort {
  if (!list) return port;
  const selected = async (input: {
    projectPath?: string | null;
    connectionContextToken?: string;
  }) => {
    const accountChoices = await list(input.projectPath ?? null);
    if (accountChoices.length === 0) throw new Error('Original OpenCode account is unavailable');
    const selectable = accountChoices.filter((choice) => !choice.unavailable);
    const connected = selectable.filter((choice) => choice.connected);
    const available = connected.length ? connected : selectable;
    const token =
      input.connectionContextToken ??
      (available.length === 1
        ? available[0].connectionContextToken
        : available.find((choice) => choice.preferred)?.connectionContextToken);
    if (
      token &&
      !accountChoices.some(
        (choice) => choice.connectionContextToken === token && !choice.unavailable
      )
    )
      throw new Error('Original OpenCode account is unavailable');
    return { accountChoices, ...(token ? { selectedConnectionContextToken: token } : {}) };
  };
  return {
    ...port,
    async loadView(input) {
      if (input.runtimeId !== 'opencode') return port.loadView(input);
      const accounts = await selected(input);
      if (!accounts.selectedConnectionContextToken)
        return {
          schemaVersion: 1,
          runtimeId: 'opencode',
          view: {
            runtimeId: 'opencode',
            title: 'OpenCode',
            runtime: {
              state: 'needs-setup',
              cliPath: null,
              version: null,
              managedProfile: 'active',
              localAuth: 'disabled',
            },
            providers: [],
            defaultModel: null,
            fallbackModel: null,
            diagnostics: [],
            projectPath: input.projectPath ?? null,
            ...accounts,
          },
        };
      const result = await port.loadView({
        ...input,
        connectionContextToken: accounts.selectedConnectionContextToken,
      });
      const view = result.view ?? {
        runtimeId: 'opencode' as const,
        title: 'OpenCode',
        runtime: {
          state: 'needs-setup' as const,
          cliPath: null,
          version: null,
          managedProfile: 'active' as const,
          localAuth: 'disabled' as const,
        },
        providers: [],
        defaultModel: null,
        fallbackModel: null,
        diagnostics: [],
        projectPath: input.projectPath ?? null,
      };
      return { ...result, view: { ...view, ...accounts } };
    },
    async loadProviderDirectory(input) {
      if (input.runtimeId !== 'opencode') return port.loadProviderDirectory(input);
      const accounts = await selected(input);
      if (!accounts.selectedConnectionContextToken)
        return {
          schemaVersion: 1,
          runtimeId: 'opencode',
          directory: {
            runtimeId: 'opencode',
            entries: [],
            totalCount: 0,
            returnedCount: 0,
            query: input.query ?? null,
            filter: input.filter ?? 'all',
            limit: input.limit ?? 50,
            cursor: null,
            nextCursor: null,
            diagnostics: [],
            fetchedAt: new Date().toISOString(),
            ...accounts,
          },
        };
      const result = await port.loadProviderDirectory({
        ...input,
        connectionContextToken: accounts.selectedConnectionContextToken,
      });
      const directory = result.directory ?? {
        runtimeId: 'opencode' as const,
        entries: [],
        totalCount: 0,
        returnedCount: 0,
        query: input.query ?? null,
        filter: input.filter ?? 'all',
        limit: input.limit ?? 50,
        cursor: null,
        nextCursor: null,
        diagnostics: [],
        fetchedAt: new Date().toISOString(),
      };
      return { ...result, directory: { ...directory, ...accounts } };
    },
  };
}
