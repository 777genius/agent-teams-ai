/** Opaque transient choices. Original Host profile identifiers stay in Main. */
export interface RuntimeProviderAccountChoiceDto {
  label: string;
  connectionContextToken: string;
  connected: boolean;
  notice?: string;
  unavailable?: boolean;
}

export interface RuntimeProviderAccountContextInput {
  connectionContextToken?: string;
}

export interface RuntimeProviderAccountSelectionDto {
  accountChoices?: readonly RuntimeProviderAccountChoiceDto[];
  selectedConnectionContextToken?: string;
}
