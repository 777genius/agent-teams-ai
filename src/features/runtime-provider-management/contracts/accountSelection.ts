/** Opaque transient choices. Original Host profile identifiers stay in Main. */
export interface RuntimeProviderAccountChoiceDto {
  label: string;
  connectionContextToken: string;
  connected: boolean;
  notice?: string;
  unavailable?: boolean;
  /** Main's default among several usable accounts (the one saved in Agent Teams). */
  preferred?: true;
}

export interface RuntimeProviderAccountContextInput {
  connectionContextToken?: string;
}

export interface RuntimeProviderAccountSelectionDto {
  accountChoices?: readonly RuntimeProviderAccountChoiceDto[];
  selectedConnectionContextToken?: string;
}
