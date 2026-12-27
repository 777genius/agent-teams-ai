<script setup lang="ts">
import { mdiArrowExpand, mdiClose } from "@mdi/js";
import { comparisonDialogLabels } from "~/data/comparisonDialogLabels";
import { isGuideLocale, localizedComparisonPages } from "~/data/guidePages";
import { defaultLocale, getLocaleMeta, getLocalizedPagePath, type LocaleCode } from "~/data/i18n";
import { comparisonRuNotes as ruNotes } from "~/data/comparisonNotes";
import { createComparisonRows, type CellValue, type ComparisonRow } from "~/data/comparisonRows";
import robotAvatarCyan from "~/assets/images/hero/robots/robot-avatar-cyan-v1.webp";

const { t, locale } = useI18n()
const comparisonRobotRef = ref<HTMLElement | null>(null)
const showComparisonRobotBubble = ref(false)
let comparisonRobotObserver: IntersectionObserver | null = null
const dialogOpen = ref(false)
const dialogLabels = computed(() => comparisonDialogLabels(locale.value))
const dialogDirection = computed(() => {
  const meta = getLocaleMeta(locale.value as LocaleCode)
  return 'dir' in meta ? meta.dir : 'ltr'
})

function note(text: string): string {
  return locale.value === 'ru' ? (ruNotes[text] ?? text) : text
}

const sourcesPrefix = computed(() => (
  locale.value === 'ru'
    ? 'Исследование обновлено 6 ноября 2026: Agent Teams v2.18.6, Gas Town v1.2.1, Paperclip v2026.1023.0, OpenRig v0.7.8; Cursor и Claude Code — официальная документация. Grok Build Projects и OpenRig Studio сверены по более свежей документации. Экспериментальные функции отмечены отдельно. Источники:'
    : 'Research refreshed November 6, 2026: Agent Teams v2.18.6, Gas Town v1.2.1, Paperclip v2026.1023.0, OpenRig v0.7.8; Cursor and Claude Code official docs. Grok Build Projects and OpenRig Studio reflect newer documentation. Experimental features are marked separately. Sources:'
))

const autonomyRatingNote = computed(() => (
  locale.value === 'ru'
    ? 'Это качественная редакционная оценка документированных возможностей общения, владения задачами, зависимостей, завершения работы и ревью, а не результат бенчмарка.'
    : 'Live collaboration scores are qualitative editorial assessments of documented communication, task ownership and dependencies, completion, and review capabilities, not benchmark results.'
))

const ruSourceLabels: Record<string, string> = {
  'Agent Teams v2.18.6 release': 'релиз Agent Teams v2.18.6',
  'Gas Town v1.2.1 release and desktop binaries': 'релиз Gas Town v1.2.1 и бинарники для десктопных ОС',
  'Paperclip v2026.1023.0 release': 'релиз Paperclip v2026.1023.0',
  'OpenRig v0.7.8 release': 'релиз OpenRig v0.7.8',
  'OpenRig supported platforms': 'поддерживаемые платформы OpenRig',
  'Cursor desktop downloads': 'десктопные версии Cursor',
  'Claude Code supported platforms': 'поддерживаемые платформы Claude Code',
  'Updated research November 6, 2026': 'исследование от 6 ноября 2026',
  'OpenRig v0.6.5 README (historical baseline)': 'OpenRig v0.6.5 README (историческая база)',
  'OpenRig v0.6.5 comparison evidence (historical)': 'историческое сравнение OpenRig v0.6.5',
  'Agent Teams organizations feature': 'фича организаций Agent Teams',
  'Agent Teams mixed-provider team lanes': 'mixed-provider команды Agent Teams',
  'Agent Teams cross-team messaging': 'межкомандные сообщения Agent Teams',
  'Agent Teams Kanban board': 'Kanban-доска Agent Teams',
  'Agent Teams terminal workspace': 'терминальный workspace Agent Teams',
  'Agent Teams token usage budgets': 'бюджеты расхода токенов Agent Teams',
  'Agent Teams budget alerts': 'бюджетные уведомления Agent Teams',
  'Agent Teams scheduled budget cap': 'лимит бюджета scheduled runs Agent Teams',
  'Agent Teams runtime/provider readiness detection': 'проверка готовности runtime и провайдеров Agent Teams',
  'Agent Teams local provider autodetection': 'автодетект локальных провайдеров Agent Teams',
  'Agent Teams Solo Mode': 'соло-режим Agent Teams',
  'Agent Teams Changes viewer': 'Changes viewer Agent Teams',
  'historical research notes (June 25, 2026)': 'исторические заметки исследования от 25 июня 2026',
  'Gastown provider guide': 'гайд по провайдерам Gastown',
  'Gastown scheduler': 'планировщик Gastown',
  'Gastown dashboard source': 'исходники dashboard Gastown',
  'Gastown release': 'релиз Gastown',
  'Paperclip adapters': 'адаптеры Paperclip',
  'Paperclip heartbeat protocol': 'heartbeat-протокол Paperclip',
  'Paperclip org chart': 'оргструктура Paperclip',
  'Paperclip OrgChart source': 'исходники OrgChart Paperclip',
  'Paperclip budgets': 'бюджеты Paperclip',
  'Paperclip runtime services': 'runtime services Paperclip',
  'Paperclip Kanban source': 'исходники Kanban Paperclip',
  'Paperclip work products': 'work products Paperclip',
  'Paperclip release': 'релиз Paperclip',
  'Cursor terminal': 'терминал Cursor',
  'Cursor Cloud Agents': 'cloud agents Cursor',
  'Cursor Agent Review': 'agent review Cursor',
  'Cursor worktrees': 'worktrees Cursor',
  'Cursor Agents Window': 'Agents Window Cursor',
  'Cursor subagents': 'субагенты Cursor',
  'Cursor Models & Pricing': 'модели и цены Cursor',
  'Cursor Team Pricing': 'team pricing Cursor',
  'Cursor pricing': 'тарифы Cursor',
  'Claude Code CLI': 'Claude Code CLI',
  'Claude Code agent teams': 'команды агентов Claude Code',
  'Claude Code cross-session messaging': 'cross-session messaging Claude Code',
  'Claude Code worktrees': 'worktrees Claude Code',
  'Claude Code subagents': 'сабагенты Claude Code',
  'Claude Code workflows': 'workflows Claude Code',
  'Claude Code costs': 'стоимость Claude Code',
  'Claude pricing': 'цены Claude',
  'Claude Code release': 'релиз Claude Code',
}

function sourceLabel(label: string): string {
  return locale.value === 'ru' ? (ruSourceLabels[label] ?? label) : label
}


const rows = computed<ComparisonRow[]>(() => createComparisonRows(t, note))

const competitors = [
  { key: 'us', name: 'Agent Teams', highlight: true },
  { key: 'gastown', name: 'Gas Town' },
  { key: 'paperclip', name: 'Paperclip' },
  { key: 'cursor', name: 'Grok Build (formerly Cursor)' },
  { key: 'claudeCli', name: 'Claude Code CLI' },
  { key: 'openrig', name: 'OpenRig' },
]

const comparisonLocale = computed(() => isGuideLocale(locale.value) ? locale.value : defaultLocale)
const comparisonPaths = computed(() => new Map<string, string>(
  localizedComparisonPages.map(({ tableKey, path }) => [tableKey, getLocalizedPagePath(path, comparisonLocale.value)]),
))

const comparisonLinks = computed(() => competitors.flatMap(({ key, name }) => {
  const path = comparisonPaths.value.get(key)
  return path ? [{ path, name }] : []
}))

const sourceLinks = [
  { label: 'OpenRig v0.8.4 Studio documentation', href: 'https://github.com/mvschwarz/openrig/blob/v0.8.4/README.md' },
  { label: 'Grok Build agent documentation', href: 'https://docs.grok.com/build/agents-window/agent/overview' },
  { label: 'Updated research November 6, 2026', href: 'https://github.com/777genius/agent-teams-ai/blob/main/docs/research/desktop-comparison-2026-11-06.md' },
  { label: 'Agent Teams v2.18.6 release', href: 'https://github.com/777genius/agent-teams-ai/releases/tag/v2.18.6' },
  { label: 'Gas Town v1.2.1 release and desktop binaries', href: 'https://github.com/gastownhall/gastown/releases/tag/v1.2.1' },
  { label: 'Paperclip v2026.1023.0 release', href: 'https://github.com/paperclipai/paperclip/releases/tag/v2026.1023.0' },
  { label: 'OpenRig v0.7.8 release', href: 'https://github.com/mvschwarz/openrig/releases/tag/v0.7.8' },
  { label: 'OpenRig supported platforms', href: 'https://github.com/mvschwarz/openrig/blob/main/docs/reference/getting-started.md' },
  { label: 'Cursor desktop downloads', href: 'https://cursor.com/download' },
  { label: 'Claude Code supported platforms', href: 'https://code.claude.com/docs/en/setup' },
  { label: 'OpenRig v0.6.5 README (historical baseline)', href: 'https://github.com/mvschwarz/openrig/blob/5ea35e93bca9460db94da0fc31afbc3716ea14ba/README.md' },
  { label: 'OpenRig coordination and queue', href: 'https://github.com/mvschwarz/openrig/blob/5ea35e93bca9460db94da0fc31afbc3716ea14ba/docs/as-built/architecture/coordination-primitive.md' },
  { label: 'OpenRig snapshot and restore', href: 'https://github.com/mvschwarz/openrig/blob/5ea35e93bca9460db94da0fc31afbc3716ea14ba/docs/as-built/architecture/lifecycle-snapshot-restore.md' },
  { label: 'OpenRig workspace model', href: 'https://github.com/mvschwarz/openrig/blob/5ea35e93bca9460db94da0fc31afbc3716ea14ba/docs/as-built/architecture/workspace-primitive.md' },
  { label: 'OpenRig basic web editor', href: 'https://github.com/mvschwarz/openrig/blob/5ea35e93bca9460db94da0fc31afbc3716ea14ba/packages/ui/src/components/files/FilesWorkspace.tsx' },
  { label: 'OpenRig v0.6.5 comparison evidence (historical)', href: 'https://github.com/777genius/agent-teams-ai/blob/main/docs/research/openrig-comparison-2026-10-06.md' },

  { label: 'Agent Teams organizations feature', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/features/organizations/README.md' },
  { label: 'Agent Teams mixed-provider team lanes', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/features/team-runtime-lanes/core/domain/planTeamRuntimeLanes.ts' },
  { label: 'Agent Teams cross-team messaging', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/main/services/team/CrossTeamService.ts' },
  { label: 'Agent Teams Kanban board', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/renderer/components/team/kanban/KanbanBoard.tsx' },
  { label: 'Agent Teams terminal workspace', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/features/terminal-workspace/renderer/ui/TerminalWorkspacePanel.tsx' },
  { label: 'Agent Teams token usage budgets', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/features/token-usage/contracts/dto.ts' },
  { label: 'Agent Teams budget alerts', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/features/token-usage/core/application/TokenUsageBudgetNotificationEvaluator.ts' },
  { label: 'Agent Teams scheduled budget cap', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/main/services/schedule/ScheduledTaskExecutor.ts' },
  { label: 'Agent Teams runtime/provider readiness detection', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/main/services/infrastructure/CliInstallerService.ts' },
  { label: 'Agent Teams local provider autodetection', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/features/runtime-provider-management/main/infrastructure/OpenCodeLocalProviderConnector.ts' },
  { label: 'Agent Teams Solo Mode', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/renderer/components/team/dialogs/CreateTeamDialog.tsx' },
  { label: 'Agent Teams Changes viewer', href: 'https://github.com/777genius/agent-teams-ai/blob/main/src/renderer/components/team/review/ChangeReviewDialog.tsx' },
  { label: 'historical research notes (June 25, 2026)', href: 'https://github.com/777genius/agent-teams-ai/blob/main/docs/research/gastown-paperclip-comparison-2026-06-25.md' },
  { label: 'Gastown README', href: 'https://github.com/gastownhall/gastown' },
  { label: 'Gastown provider guide', href: 'https://github.com/gastownhall/gastown/blob/main/docs/agent-provider-integration.md' },
  { label: 'Gastown scheduler', href: 'https://github.com/gastownhall/gastown/blob/main/docs/design/scheduler.md' },
  {
    label: 'Gastown dashboard source',
    href: 'https://github.com/gastownhall/gastown/blob/main/internal/web/templates/convoy.html',
  },
  { label: 'Gastown release', href: 'https://github.com/gastownhall/gastown/releases/tag/v1.2.1' },
  { label: 'Paperclip README', href: 'https://github.com/paperclipai/paperclip' },
  {
    label: 'Paperclip adapters',
    href: 'https://github.com/paperclipai/paperclip/blob/master/docs/adapters/overview.md',
  },
  {
    label: 'Paperclip heartbeat protocol',
    href: 'https://github.com/paperclipai/paperclip/blob/master/docs/guides/agent-developer/heartbeat-protocol.md',
  },
  { label: 'Paperclip org chart', href: 'https://github.com/paperclipai/paperclip#the-systems' },
  {
    label: 'Paperclip OrgChart source',
    href: 'https://github.com/paperclipai/paperclip/blob/master/ui/src/pages/OrgChart.tsx',
  },
  {
    label: 'Paperclip budgets',
    href: 'https://github.com/paperclipai/paperclip/blob/master/docs/guides/board-operator/costs-and-budgets.md',
  },
  {
    label: 'Paperclip runtime services',
    href: 'https://github.com/paperclipai/paperclip/blob/master/docs/guides/board-operator/execution-workspaces-and-runtime-services.md',
  },
  {
    label: 'Paperclip Kanban source',
    href: 'https://github.com/paperclipai/paperclip/blob/master/ui/src/components/KanbanBoard.tsx',
  },
  {
    label: 'Paperclip work products',
    href: 'https://github.com/paperclipai/paperclip/blob/master/packages/shared/src/validators/work-product.ts',
  },
  { label: 'Paperclip release', href: 'https://github.com/paperclipai/paperclip/releases/tag/v2026.1023.0' },
  { label: 'Cursor terminal', href: 'https://cursor.com/docs/agent/tools/terminal' },
  { label: 'Cursor Cloud Agents', href: 'https://cursor.com/docs/cloud-agent' },
  { label: 'Cursor Agent Review', href: 'https://cursor.com/docs/agent/agent-review' },
  { label: 'Cursor Bugbot', href: 'https://cursor.com/docs/bugbot' },
  { label: 'Cursor worktrees', href: 'https://cursor.com/docs/configuration/worktrees' },
  { label: 'Cursor Agents Window', href: 'https://cursor.com/docs/agent/agents-window' },
  { label: 'Cursor subagents', href: 'https://cursor.com/docs/subagents' },
  { label: 'Cursor Models & Pricing', href: 'https://cursor.com/docs/models-and-pricing' },
  { label: 'Cursor Team Pricing', href: 'https://cursor.com/docs/account/teams/pricing' },
  { label: 'Cursor pricing', href: 'https://cursor.com/pricing' },
  { label: 'Claude Code CLI', href: 'https://code.claude.com/docs/en/cli-usage' },
  { label: 'Claude Code agent teams', href: 'https://code.claude.com/docs/en/agent-teams' },
  { label: 'Claude Code cross-session messaging', href: 'https://code.claude.com/docs/en/cross-session-messaging' },
  { label: 'Claude Code worktrees', href: 'https://code.claude.com/docs/en/worktrees' },
  { label: 'Claude Code subagents', href: 'https://code.claude.com/docs/en/sub-agents' },
  { label: 'Claude Code workflows', href: 'https://code.claude.com/docs/en/workflows' },
  { label: 'Claude Code costs', href: 'https://code.claude.com/docs/en/costs' },
  { label: 'Claude pricing', href: 'https://claude.com/pricing' },
  { label: 'Claude Code release', href: 'https://github.com/anthropics/claude-code/releases/tag/v2.1.318' },
]

const localizedSources = computed(() => sourceLinks.map(source => ({ ...source, label: sourceLabel(source.label) })))

onMounted(() => {
  if (!comparisonRobotRef.value) return

  comparisonRobotObserver = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return
      showComparisonRobotBubble.value = true
      comparisonRobotObserver?.disconnect()
      comparisonRobotObserver = null
    },
    {
      rootMargin: '0px 0px -12% 0px',
      threshold: 0.35,
    },
  )

  comparisonRobotObserver.observe(comparisonRobotRef.value)
})

onUnmounted(() => {
  comparisonRobotObserver?.disconnect()
  comparisonRobotObserver = null
})

function getCellClass(cell: CellValue): string {
  switch (cell.status) {
    case 'yes': return 'comparison-table__cell--yes'
    case 'no': return 'comparison-table__cell--no'
    case 'partial': return 'comparison-table__cell--partial'
    case 'na': return 'comparison-table__cell--na'
    case 'free': return 'comparison-table__cell--free'
    case 'soon': return 'comparison-table__cell--soon'
    case 'text': return 'comparison-table__cell--text'
    default: return 'comparison-table__cell--text'
  }
}

function getStatusIcon(status: string): string {
  switch (status) {
    case 'yes': return '\u2713'
    case 'no': return '\u2717'
    case 'partial': return '\u25D2'
    case 'na': return locale.value === 'ru' ? 'Н/Д' : 'N/A'
    case 'free': return locale.value === 'ru' ? 'Бесплатно' : 'Free'
    case 'soon': return '\uD83D\uDCC5'
    default: return ''
  }
}

function getPowerBar(power: number): string {
  const normalizedPower = Math.max(0, Math.min(10, Math.round(power)))
  return `${'█'.repeat(normalizedPower)}${'░'.repeat(10 - normalizedPower)} ${normalizedPower}/10`
}

function getPowerLabel(power: number): string {
  return locale.value === 'ru'
    ? `Живая командная работа: ${power} из 10`
    : `Live team collaboration: ${power} out of 10`
}
</script>

<template>
  <section id="comparison" class="comparison-section section anchor-offset">
    <v-container>
      <AnimatedContent class="comparison-section__header">
        <h2 class="comparison-section__title">
          {{ t("comparison.sectionTitle") }}
        </h2>
        <p class="comparison-section__subtitle">
          {{ t("comparison.sectionSubtitle") }}
        </p>
      </AnimatedContent>

      <div class="comparison-table__wrap">
        <span
          ref="comparisonRobotRef"
          class="comparison-table__robot"
          aria-hidden="true"
        >
          <Transition name="comparison-robot-bubble">
            <RobotSpeechBubble
              v-if="showComparisonRobotBubble"
              class="comparison-table__robot-bubble"
              tail="right"
            >
              {{ t("comparison.robotBubble") }}
            </RobotSpeechBubble>
          </Transition>
          <img
            class="comparison-table__robot-image"
            :src="robotAvatarCyan"
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
          >
        </span>
        <div class="comparison-table__preview">
          <div class="comparison-table__preview-content" aria-hidden="true" inert>
            <table class="comparison-table">
              <colgroup>
                <col class="comparison-table__feature-col">
                <col v-for="comp in competitors" :key="comp.key" class="comparison-table__tool-col">
              </colgroup>
              <thead>
                <tr>
                  <th class="comparison-table__th">{{ t("comparison.feature") }}</th>
                  <th v-for="comp in competitors" :key="comp.key" class="comparison-table__th">
                    {{ comp.name }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in rows.slice(0, 3)" :key="row.feature">
                  <th scope="row" class="comparison-table__td comparison-table__td--feature">
                    {{ row.feature }}
                  </th>
                  <td v-for="comp in competitors" :key="comp.key" class="comparison-table__td">
                    {{ getStatusIcon((row[comp.key as keyof ComparisonRow] as CellValue).status) || (row[comp.key as keyof ComparisonRow] as CellValue).note }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <v-dialog
            v-model="dialogOpen"
            fullscreen
            scroll-strategy="block"
            transition="fade-transition"
            aria-labelledby="comparison-dialog-title"
          >
            <template #activator="{ props: activatorProps }">
              <v-btn
                v-bind="activatorProps"
                class="comparison-table__open"
                :prepend-icon="mdiArrowExpand"
                variant="flat"
                size="large"
              >
                {{ dialogLabels.open }}
              </v-btn>
            </template>
            <div class="comparison-table__dialog" :dir="dialogDirection">
              <header class="comparison-table__toolbar">
                <div>
                  <h2 id="comparison-dialog-title">{{ t("comparison.sectionTitle") }}</h2>
                  <p id="comparison-scroll-hint" class="comparison-table__scroll-hint">{{ dialogLabels.scroll }}</p>
                </div>
                <v-btn
                  :icon="mdiClose"
                  variant="text"
                  :aria-label="dialogLabels.close"
                  @click="dialogOpen = false"
                />
              </header>
              <div
                class="comparison-table__scroll"
                role="region"
                aria-labelledby="comparison-dialog-title"
                aria-describedby="comparison-scroll-hint"
                tabindex="0"
              >
                <table class="comparison-table">
                  <colgroup>
                    <col class="comparison-table__feature-col">
                    <col v-for="comp in competitors" :key="comp.key" class="comparison-table__tool-col">
                  </colgroup>
                  <thead>
                    <tr>
                      <th class="comparison-table__th comparison-table__th--feature" scope="col">
                        {{ t("comparison.feature") }}
                      </th>
                      <th
                        v-for="comp in competitors"
                        :key="comp.key"
                        scope="col"
                        class="comparison-table__th"
                        :class="{ 'comparison-table__th--highlight': comp.highlight }"
                      >
                        <NuxtLink v-if="comparisonPaths.has(comp.key)" class="comparison-table__product-link" :to="comparisonPaths.get(comp.key)" :hreflang="comparisonLocale">
                          {{ comp.name }}
                        </NuxtLink>
                        <template v-else>{{ comp.name }}</template>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="(row, index) in rows"
                      :key="index"
                      class="comparison-table__row"
                    >
                      <th scope="row" class="comparison-table__td comparison-table__td--feature">
                        {{ row.feature }}
                      </th>
                      <td
                        v-for="comp in competitors"
                        :key="comp.key"
                        class="comparison-table__td"
                        :class="[
                          getCellClass(row[comp.key as keyof ComparisonRow] as CellValue),
                          { 'comparison-table__td--highlight-col': comp.highlight }
                        ]"
                      >
                        <div class="comparison-table__cell-inner">
                          <span class="comparison-table__cell-content">
                            <template v-if="(row[comp.key as keyof ComparisonRow] as CellValue).status === 'text'">
                              {{ (row[comp.key as keyof ComparisonRow] as CellValue).note }}
                            </template>
                            <template v-else>
                              {{ getStatusIcon((row[comp.key as keyof ComparisonRow] as CellValue).status) }}
                            </template>
                          </span>
                          <span
                            v-if="(row[comp.key as keyof ComparisonRow] as CellValue).power !== undefined"
                            class="comparison-table__power"
                            :aria-label="getPowerLabel((row[comp.key as keyof ComparisonRow] as CellValue).power!)"
                          >
                            {{ getPowerBar((row[comp.key as keyof ComparisonRow] as CellValue).power!) }}
                          </span>
                          <a
                            v-if="(row[comp.key as keyof ComparisonRow] as CellValue).noteLink && (row[comp.key as keyof ComparisonRow] as CellValue).status !== 'text'"
                            :href="(row[comp.key as keyof ComparisonRow] as CellValue).noteLink"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="comparison-table__cell-note comparison-table__cell-note--link"
                          >
                            {{ (row[comp.key as keyof ComparisonRow] as CellValue).note }}
                          </a>
                          <span
                            v-else-if="(row[comp.key as keyof ComparisonRow] as CellValue).note && (row[comp.key as keyof ComparisonRow] as CellValue).status !== 'text'"
                            class="comparison-table__cell-note"
                          >
                            {{ (row[comp.key as keyof ComparisonRow] as CellValue).note }}
                          </span>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </v-dialog>
        </div>
      </div>

      <ul class="comparison-table__product-list" :aria-label="t('comparison.sectionTitle')">
        <li v-for="{ path, name } in comparisonLinks" :key="path">
          <NuxtLink class="comparison-table__product-link" :to="path" :hreflang="comparisonLocale">
            {{ name }}
          </NuxtLink>
        </li>
      </ul>

      <p class="comparison-section__rating-note">
        {{ autonomyRatingNote }}
      </p>

      <ComparisonSources
        :prefix="sourcesPrefix"
        :links="localizedSources"
        :title="locale === 'ru' ? 'Исследование и источники' : 'Research and sources'"
        :date="locale === 'ru' ? '6 ноября 2026' : 'November 6, 2026'"
      />
    </v-container>
  </section>
</template>

<style scoped>
.comparison-section {
  position: relative;
}

.comparison-section,
.comparison-table__dialog {
  --comparison-feature-width: 200px;
  --comparison-tool-width: 280px;
}

.comparison-section__header {
  text-align: center;
  max-width: 640px;
  margin: 0 auto 56px;
  position: relative;
  z-index: 1;
}

.comparison-section__title {
  font-size: 2.4rem;
  font-weight: 800;
  letter-spacing: -0.03em;
  line-height: 1.15;
  margin-bottom: 16px;
  background: linear-gradient(135deg, #e0e6ff 0%, #00f0ff 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.comparison-section__subtitle {
  font-size: 1.1rem;
  color: #8892b0;
  line-height: 1.6;
  margin: 0;
}

/* Table wrapper */
.comparison-table__wrap {
  border-radius: 16px;
  border: 1px solid rgba(0, 240, 255, 0.15);
  background: rgba(10, 10, 15, 0.6);
  position: relative;
  z-index: 1;
}

.comparison-table__preview {
  display: grid;
  place-items: center;
  min-height: clamp(160px, 20vw, 235px);
  position: relative;
  overflow: clip;
  border-radius: inherit;
}

.comparison-table__preview-content {
  position: absolute;
  inset: 0;
  pointer-events: none;
  filter: blur(3px);
  opacity: 0.62;
  mask-image: linear-gradient(#000 8%, transparent 98%);
}

.comparison-table__preview .comparison-table__td {
  padding-block: 18px;
  color: inherit;
}

.comparison-table__open {
  z-index: 1;
  max-width: calc(100% - 24px);
  height: auto;
  min-height: 48px;
  padding: 10px 18px;
  background: #adf7ff;
  color: #06151f;
  letter-spacing: normal;
  white-space: normal;
  text-transform: none;
}

.comparison-table__open:deep(.v-btn__content) {
  white-space: normal;
}

.comparison-table__product-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 20px;
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;
}

.comparison-table__dialog {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
}

.comparison-table__toolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: max(12px, env(safe-area-inset-top)) clamp(12px, 2vw, 24px) 12px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.14);
}

.comparison-table__toolbar h2 {
  font-size: clamp(1.05rem, 2vw, 1.55rem);
  line-height: 1.3;
}

.comparison-table__scroll-hint {
  margin: 4px 0 0;
  font-size: 0.8rem;
}

.comparison-table__scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  scroll-padding-inline-start: var(--comparison-feature-width);
  overscroll-behavior: contain;
  scrollbar-color: #0891b2 transparent;
}

.comparison-table__scroll:focus-visible,
.comparison-table__open:focus-visible,
.comparison-table__product-link:focus-visible {
  outline: 2px solid #0891b2;
  outline-offset: 2px;
}

.comparison-table__feature-col {
  width: var(--comparison-feature-width);
}

.comparison-table__tool-col {
  width: var(--comparison-tool-width);
}

.comparison-table__robot {
  position: absolute;
  right: clamp(28px, 7vw, 96px);
  bottom: calc(100% - 4px);
  z-index: 4;
  width: clamp(82px, 7.2vw, 124px);
  height: auto;
  pointer-events: none;
  user-select: none;
  transform: translateY(4px) rotate(-0.5deg);
  transform-origin: center bottom;
  animation: comparisonRobotIdle 5.2s ease-in-out infinite;
  filter:
    drop-shadow(0 18px 22px rgba(0, 0, 0, 0.5))
    drop-shadow(0 0 18px rgba(0, 234, 255, 0.26));
}

.comparison-table__robot-image {
  display: block;
  width: 100%;
  height: auto;
  transform:
    scaleX(-1)
    rotate(2deg);
  transform-origin: center bottom;
  user-select: none;
}

.comparison-table__robot::selection {
  background: transparent;
}

.comparison-table__robot-bubble {
  --robot-bubble-position: absolute;
  --robot-bubble-min-width: 96px;
  --robot-bubble-max-width: 190px;
  --robot-bubble-min-height: 42px;
  --robot-bubble-font-size: 0.66rem;
  --robot-bubble-padding: 8px 26px 8px 13px;

  top: 10px;
  right: calc(100% + 12px);
  transform: rotate(-5deg);
  transform-origin: right bottom;
  animation: comparisonRobotBubbleFloat 2.6s ease-in-out 0.42s infinite;
}

.comparison-robot-bubble-enter-active,
.comparison-robot-bubble-leave-active {
  transition:
    opacity 0.26s ease,
    filter 0.26s ease;
}

.comparison-robot-bubble-enter-active {
  animation: comparisonRobotBubblePop 0.52s cubic-bezier(0.18, 0.9, 0.2, 1.24);
}

.comparison-robot-bubble-enter-from,
.comparison-robot-bubble-leave-to {
  opacity: 0;
  filter: blur(2px);
}

@keyframes comparisonRobotIdle {
  0%,
  100% {
    transform: translate3d(0, 4px, 0) rotate(-0.55deg);
  }

  50% {
    transform: translate3d(1px, 3px, 0) rotate(0.75deg);
  }
}

@keyframes comparisonRobotBubblePop {
  0% {
    opacity: 0;
    transform: translate3d(14px, 18px, 0) scale(0.48) rotate(-13deg);
  }

  58% {
    opacity: 1;
    transform: translate3d(-3px, -4px, 0) scale(1.1) rotate(-4deg);
  }

  100% {
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1) rotate(-5deg);
  }
}

@keyframes comparisonRobotBubbleFloat {
  0%,
  100% {
    transform: translate3d(0, 0, 0) rotate(-5deg);
  }

  50% {
    transform: translate3d(0, -2px, 0) rotate(-4deg);
  }
}

.comparison-section__rating-note {
  max-width: 1040px;
  margin: 12px auto 0;
  color: rgba(136, 146, 176, 0.9);
  font-size: 0.75rem;
  line-height: 1.4;
  text-align: center;
}

.comparison-table {
  width: 100%;
  border-collapse: collapse;
  min-width: calc(var(--comparison-feature-width) + 6 * var(--comparison-tool-width));
  table-layout: fixed;
  font-size: 0.85rem;
}

/* Header */
.comparison-table thead {
  position: static;
}

.comparison-table__th {
  position: sticky;
  top: 0;
  z-index: 3;
  padding: 16px 12px;
  text-align: center;
  font-weight: 600;
  font-size: 0.75rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #8892b0;
  border-bottom: 1px solid rgba(0, 240, 255, 0.1);
  white-space: nowrap;
  font-family: var(--at-font-mono);
  background: rgb(10, 10, 15);
}

.comparison-table__product-link {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.comparison-table__th--feature {
  text-align: start;
  padding-inline-start: 20px;
  white-space: normal;
}

.comparison-table__th--highlight {
  color: #00f0ff;
  background: rgba(0, 18, 20, 0.97);
  z-index: 4;
}

.comparison-table__th--highlight::after {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, #00f0ff, #39ff14);
}

/* Rows */
.comparison-table__row {
  transition: background-color 0.15s ease;
}

.comparison-table__row:hover {
  background: rgba(0, 240, 255, 0.03);
}

.comparison-table__row:not(:last-child) .comparison-table__td {
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
}

/* Cells */
.comparison-table__td {
  padding: 10px 8px;
  text-align: center;
  vertical-align: middle;
}

.comparison-table__td--feature {
  text-align: start;
  padding-inline-start: 20px;
  color: #e0e6ff;
  font-weight: 500;
  font-size: 0.85rem;
}

.comparison-table__th--feature,
.comparison-table__td--feature {
  position: sticky;
  inset-inline-start: 0;
  z-index: 2;
  background: rgb(10, 10, 15);
  box-shadow: 1px 0 rgba(0, 240, 255, 0.15);
}

.comparison-table__th--feature {
  z-index: 5;
}

.comparison-table__td--highlight-col {
  background: rgba(0, 240, 255, 0.04);
}

.comparison-table__cell-inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.comparison-table__cell-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  font-size: 0.9rem;
  font-weight: 700;
}

.comparison-table__cell-note {
  font-size: 0.78rem;
  color: #6b7994;
  line-height: 1.3;
  max-width: calc(var(--comparison-tool-width) - 32px);
  text-align: center;
  white-space: normal;
}

.comparison-table__power {
  color: #00d4e6;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: -0.04em;
  line-height: 1.2;
  white-space: nowrap;
}

.comparison-table__cell-note--link {
  color: #00d4e6;
  text-decoration: underline;
  text-decoration-color: rgba(0, 212, 230, 0.3);
  text-underline-offset: 2px;
  transition: color 0.2s ease, text-decoration-color 0.2s ease;
}

.comparison-table__cell-note--link:hover {
  color: #00f0ff;
  text-decoration-color: rgba(0, 240, 255, 0.6);
}

/* Cell status variants */
.comparison-table__cell--yes .comparison-table__cell-content {
  color: #39ff14;
  background: rgba(57, 255, 20, 0.1);
}

.comparison-table__cell--no .comparison-table__cell-content {
  color: #ff4757;
  background: rgba(255, 71, 87, 0.08);
  opacity: 0.6;
}

.comparison-table__cell--partial .comparison-table__cell-content {
  color: #ffd700;
  background: rgba(255, 215, 0, 0.08);
}

.comparison-table__cell--na .comparison-table__cell-content {
  color: #4a5568;
  background: transparent;
}

.comparison-table__cell--soon .comparison-table__cell-content {
  width: auto;
  padding: 4px 10px;
  font-size: 0.75rem;
  color: #00f0ff;
  background: rgba(0, 240, 255, 0.08);
  font-family: var(--at-font-mono);
}

.comparison-table__cell--free .comparison-table__cell-content,
.comparison-table__cell--text .comparison-table__cell-content {
  width: auto;
  padding: 4px 10px;
  font-size: 0.75rem;
  font-family: var(--at-font-mono);
  letter-spacing: 0.04em;
}

.comparison-table__cell--free .comparison-table__cell-content {
  color: #39ff14;
  background: rgba(57, 255, 20, 0.1);
}

.comparison-table__cell--text .comparison-table__cell-content {
  color: #8892b0;
  background: rgba(255, 255, 255, 0.04);
  max-width: 100%;
  white-space: normal;
  text-align: center;
  line-height: 1.35;
}

/* Highlight column — our product */
.comparison-table__td--highlight-col.comparison-table__cell--yes .comparison-table__cell-content {
  box-shadow: 0 0 12px rgba(57, 255, 20, 0.2);
}

.comparison-table__td--highlight-col.comparison-table__cell--free .comparison-table__cell-content {
  box-shadow: 0 0 12px rgba(57, 255, 20, 0.2);
}

/* Light theme */
.v-theme--light .comparison-section__title {
  background: linear-gradient(135deg, #1e293b 0%, #0891b2 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.v-theme--light .comparison-section__subtitle {
  color: #475569;
}

.v-theme--light .comparison-table__toolbar {
  color: #475569;
}

.v-theme--light .comparison-table__th--feature,
.v-theme--light .comparison-table__td--feature {
  background: #fff;
}

.v-theme--light .comparison-table__wrap {
  background: rgba(255, 255, 255, 0.8);
  border-color: rgba(0, 180, 200, 0.2);
}

.v-theme--light .comparison-table__th {
  color: #64748b;
  border-bottom-color: rgba(0, 0, 0, 0.08);
  background: #fff;
}

.v-theme--light .comparison-table__th--highlight {
  color: #0891b2;
  background: rgba(240, 253, 255, 0.97);
}

.v-theme--light .comparison-table__th--highlight::after {
  background: linear-gradient(90deg, #0891b2, #059669);
}

.v-theme--light .comparison-table__td--feature {
  color: #1e293b;
}

.v-theme--light .comparison-table__row:hover {
  background: rgba(8, 145, 178, 0.03);
}

.v-theme--light .comparison-table__row:not(:last-child) .comparison-table__td {
  border-bottom-color: rgba(0, 0, 0, 0.05);
}

.v-theme--light .comparison-table__td--highlight-col {
  background: rgba(8, 145, 178, 0.04);
}

.v-theme--light .comparison-table__cell-note {
  color: #64748b;
}

.v-theme--light .comparison-table__cell-note--link {
  color: #0891b2;
  text-decoration-color: rgba(8, 145, 178, 0.3);
}

.v-theme--light .comparison-table__cell-note--link:hover {
  color: #0e7490;
  text-decoration-color: rgba(14, 116, 144, 0.6);
}

.v-theme--light .comparison-table__cell--yes .comparison-table__cell-content {
  color: #059669;
  background: rgba(5, 150, 105, 0.1);
  text-shadow: none;
}

.v-theme--light .comparison-table__cell--no .comparison-table__cell-content {
  color: #dc2626;
  background: rgba(220, 38, 38, 0.06);
}

.v-theme--light .comparison-table__cell--partial .comparison-table__cell-content {
  color: #d97706;
  background: rgba(217, 119, 6, 0.08);
}

.v-theme--light .comparison-table__cell--free .comparison-table__cell-content {
  color: #059669;
  background: rgba(5, 150, 105, 0.1);
  text-shadow: none;
}

.v-theme--light .comparison-table__cell--soon .comparison-table__cell-content {
  color: #0891b2;
  background: rgba(8, 145, 178, 0.08);
}

.v-theme--light .comparison-table__cell--text .comparison-table__cell-content {
  color: #64748b;
  background: rgba(0, 0, 0, 0.04);
}

/* Responsive */
@media (max-width: 960px) {
  .comparison-section__title {
    font-size: 1.85rem;
  }

  .comparison-section__header {
    margin-bottom: 40px;
  }

  .comparison-section__subtitle {
    font-size: 1rem;
  }
}

@media (max-width: 600px) {
  .comparison-table__robot {
    display: none;
  }

  .comparison-section,
  .comparison-table__dialog {
    --comparison-feature-width: 144px;
    --comparison-tool-width: 220px;
  }

  .comparison-section__title {
    font-size: 1.6rem;
  }

  .comparison-section__header {
    margin-bottom: 32px;
  }

  .comparison-table {
    font-size: 0.8rem;
  }

  .comparison-table__th {
    padding: 12px 8px;
    font-size: 0.7rem;
  }

  .comparison-table__td {
    padding: 8px 6px;
  }

  .comparison-table__td--feature {
    padding-inline-start: 14px;
    font-size: 0.8rem;
  }

  .comparison-table__cell-note {
    font-size: 0.7rem;
  }
}
</style>
