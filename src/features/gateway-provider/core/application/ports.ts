import type { GatewayHostCreationReceipt, GatewayProviderState } from '../domain';

export interface GatewaySavedModelReadOptions {
  requireModel?: boolean;
  ownershipSelection?: string;
  observeCommittedRoster?: boolean;
  hostCreation?: GatewayHostCreationReceipt;
}

export interface GatewaySavedMemberModel {
  saved: boolean;
  model?: string;
  providerId?: string;
  /** Set only for evidence read from the explicitly requested owner's saved roster. */
  ownershipSelection?: string;
}

export interface GatewayProviderStorePort {
  read(): Promise<GatewayProviderState>;
  /** Serialized read-modify-write. The mutator may mutate the draft in place. */
  mutate<T>(
    mutator: (draft: GatewayProviderState) => T | Promise<T>,
    assertCurrent?: () => void
  ): Promise<T>;
}

/** The exact new snapshot is visible, but its durability is still unconfirmed. */
export class GatewayStorePublicationError<T = unknown> extends Error {
  constructor(
    readonly publishedResult: T,
    cause: unknown
  ) {
    super(
      'The gateway change is visible, but storage could not be confirmed. Check local storage and refresh before retrying.',
      { cause }
    );
    this.name = 'GatewayStorePublicationError';
  }
}

export interface GatewayClockPort {
  now(): Date;
}
