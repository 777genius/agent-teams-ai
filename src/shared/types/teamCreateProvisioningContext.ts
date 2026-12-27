import type { TeamCreateDraft } from './team';

/** The selected connection is a transient preflight envelope, outside the product draft. */
export interface TeamCreateProvisioningContext {
  kind: 'create';
  preparationId?: string;
  draft?: TeamCreateDraft;
  connectionContextToken?: string;
}
