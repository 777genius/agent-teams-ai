export interface RecentProjectsPreferencesRepository {
  loadShowDeleted(): boolean;
  saveShowDeleted(value: boolean): void;
}
