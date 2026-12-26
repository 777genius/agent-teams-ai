import { mdiAccountGroupOutline, mdiViewDashboardOutline, mdiCodeBracesBox, mdiMessageTextOutline, mdiAccountOutline, mdiConsoleLine, mdiChartDonut, mdiSitemapOutline, mdiServerOutline, mdiCalendarClockOutline, mdiBellOutline, mdiContentCopy } from '@mdi/js'

export const features = [
  { id: "agentTeams", icon: mdiAccountGroupOutline, key: "agentTeams", accent: "#00f0ff" },
  { id: "organizations", icon: mdiSitemapOutline, key: "organizations", accent: "#ffd700" },
  { id: "crossTeam", icon: mdiMessageTextOutline, key: "crossTeam", accent: "#ffd700" },
  { id: "kanban", icon: mdiViewDashboardOutline, key: "kanban", accent: "#ff00ff" },
  { id: "tokenUsage", icon: mdiChartDonut, key: "tokenUsage", accent: "#39ff14" },
  { id: "soloMode", icon: mdiAccountOutline, key: "soloMode", accent: "#00f0ff" },
  { id: "liveProcesses", icon: mdiConsoleLine, key: "liveProcesses", accent: "#ff00ff" },
  { id: "codeReview", icon: mdiCodeBracesBox, key: "codeReview", accent: "#39ff14" },
  { id: "localModels", icon: mdiServerOutline, key: "localModels", accent: "#00f0ff" },
  { id: "scheduled", icon: mdiCalendarClockOutline, key: "scheduled", accent: "#ff00ff" },
  { id: "attention", icon: mdiBellOutline, key: "attention", accent: "#ffd700" },
  { id: "templates", icon: mdiContentCopy, key: "templates", accent: "#39ff14" }
] as const;
