/** Agent-facing note sent to a running team's lead after teammates were removed, as Main does. */
export function buildTeammateRemovedNotice(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`).join(', ');
  return names.length === 1
    ? `Teammate ${quoted} has been removed from the team. ` +
        `They will no longer participate in team activities. Please reassign their tasks if needed.`
    : `Teammates ${quoted} have been removed from the team. ` +
        `They will no longer participate in team activities. Please reassign their tasks if needed.`;
}
