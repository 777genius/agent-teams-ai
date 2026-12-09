/** Non-secret choices for a transient selection, never a persisted team setting. */
export interface RuntimeProviderAccountChoiceDto {
  profileId: string;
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
