/**
 * Durable teammate roster for the live lead. Names and roles only: no workflow,
 * paths or credentials. Returns null for a solo team.
 */
function buildLeadRosterContextBlock(teamName, leadName, teammates) {
  if (!Array.isArray(teammates) || teammates.length === 0) return null;

  const summary = teammates
    .map((member) => (member.role ? `${member.name} (${member.role})` : member.name))
    .join(', ');

  return [
    `Current durable team context:`,
    `- Team name: ${teamName}`,
    `- You are the live team lead "${leadName}"`,
    `- Persistent teammates currently configured: ${summary}`,
    `- This team is NOT in solo mode`,
    `- If the user asks who is on the team, answer from this durable roster unless newer durable state explicitly says otherwise.`,
  ].join('\n');
}

module.exports = { buildLeadRosterContextBlock };
