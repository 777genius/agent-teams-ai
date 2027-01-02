export function useEditTeamErrorReset(
  setError: (value: string | null) => void,
  setSaveOutcomeError: (value: string | null) => void,
  setProjectContextRefused: (value: boolean) => void
): () => void {
  return () => {
    setError(null);
    setSaveOutcomeError(null);
    setProjectContextRefused(false);
  };
}
