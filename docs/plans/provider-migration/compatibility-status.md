# Stage 1 / #982 — текущий реестр функционального паритета

> Рабочий статус исходной [матрицы M01–M19](compatibility-matrix.md), срез 13 декабря 2026. Один реестр несовпадений и evidence, не новый acceptance denominator. Исторические receipts остаются в исходной матрице, recovery ledger и STATUS. Этот файл обновлять с каждым существенным verified изменением; комментарии PR — указатели.

## 1. Scope, исходники и правила оценки

- Старый baseline main: [e028d4ad](https://github.com/777genius/agent-teams-ai/tree/e028d4ad90d5862deda20f0b5fc975ec7e2c7420).
- Основной exact source audit (R1/R2/R3): [b0b518ab](https://github.com/777genius/agent-teams-ai/tree/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6).
- Latest observed #982: [94e4dbf6](https://github.com/777genius/agent-teams-ai/tree/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd), direct child b0b. Семь изменённых файлов: V1 account observation/preparation, owning tests, scoped Review Save cache + test, Main management observer, continuation ledger. Это не полный новый audit; affected M13/M15 обновлены ниже. Остальные R3 сравнения остаются привязанными к b0b. Compare [exact delta](https://github.com/777genius/agent-teams-ai/compare/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6...94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd).
- Frozen diagnostic [#1394](https://github.com/777genius/agent-teams-ai/pull/1394): b0b head, main e028 base, merge 08e27969cd0fa310a85bc6d5960bbf3ea9904822. [CI 49127627620](https://github.com/777genius/agent-teams-ai/actions/runs/49127627620) at observation: plan queued, process tuple diagnostic skipped. Не изменять/мержить/ретаргетить его. Новые #982 push не отменяют #1394. Не все специальные native Stage1/P7/Codex-login/retained coexistence selectors активируются для нового PR: см. [ci.yml](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/.github/workflows/ci.yml); пропущенные gates остаются обязательными на #982. Не считать разные PR/base/merge tuples одним PASS.
- [Stage 1 §0](stage-1-legacy-host.md#0-финальная-граница-982--указание-владельца-от-10-декабря-2026): normal Desktop Host default, Claude official SDK, Codex, OpenCode V1/V2 и существующие возможности. Решение владельца 13 Dec: удалять весь старый код не требуется; обычный путь не запускает старый fork и не fallback при отказе. Explicit legacy baseline, old owner read/Stop/cleanup, сохранение истории допустимы. Без Stage 2, новых интеграций/функций, релиза/rollout, ослабления guards/checks.
- Уточнение 12 Dec: старые приватные raw-SHA secret records HOLD, данные/ключи/история/Stop/cleanup сохранены; current protected Resume/fresh обязательны. [J117](private-secret-proof-retirement-2026-12-12.md).
- Сравниваем actual consumer → public contract → adapter → existing owning use case → persisted/native result. Same baseline scenario and isolated TEST project; не копируем старую внутреннюю архитектуру. Наличие метода, файла или fixture не равно PASS.

| Статус       | Значение                                                      |
| ------------ | ------------------------------------------------------------- |
| GAP          | Подтверждённое несовпадение (указать source/test/UI уровень)  |
| SOURCE DIFF  | Доказанное отличие; допустимость UX требует сравнения         |
| RISK         | Конкретный source trace; фактический gap ещё не доказан       |
| SOURCE       | Matching owner/route найден, не E2E                           |
| FIXED SOURCE | Опубликован fix; original qualification ещё требуется         |
| HIST         | Ограниченное evidence на конкретном предшествующем source     |
| FAIL         | Отрицательный/незавершённый исходный gate, не PASS            |
| OPEN         | Применимая квалификация отсутствует/не завершена              |
| PASS         | Точный scope/source/base/merge, actual execution и receipt    |
| N/A          | Доказанно отсутствует в baseline или согласованное исключение |

Достоверность finding 1–10 = уверенность в конкретном утверждении; confidence паритета 1–10 = оценка сохранения поведения. 1–3: конкретный gap; 4–6: значимый пробел/отрицательный gate; 7–8: matching source и scoped evidence; 9: свежие сильные проверки с узким остатком; 10: full applicable current evidence. Это не проценты кода и не средняя оценка E2E. P0 — критичный cutover/merge gate; P1 — существенное существующее поведение; P2 — UX уточнение. Не превращать RISK в speculative fix.

## 2. Карта всех M01–M19

| ID  | Область                                | Confidence | Priority | Status                     | Findings    |
| --- | -------------------------------------- | ---------- | -------- | -------------------------- | ----------- |
| M01 | Команды / roster / lifecycle           | 8/10       | P1       | SOURCE / HIST / RISK       | F03 F04     |
| M02 | Create / Launch / readiness / model    | 7/10       | P0       | SOURCE / HIST / OPEN       | F03 F07     |
| M03 | Tasks / Kanban / comments              | 7/10       | P1       | GAP / HIST                 | F01 F06     |
| M04 | DM / peer / media / queue              | 8/10       | P1       | SOURCE / HIST / OPEN       | F08         |
| M05 | Group / cross-team / reactions         | 7/10       | P1       | GAP / HIST                 | F01 F08     |
| M06 | Permissions / questions / approvals    | 7/10       | P0       | SOURCE / HIST / OPEN       | F09         |
| M07 | Interrupt / Stop / Retry / Restart     | 7/10       | P0       | SOURCE / HIST / OPEN       | F07 F10     |
| M08 | Ordering / recovery / unknown          | 6/10       | P0       | RISK / HIST / OPEN         | F02 F08     |
| M09 | Selected native Resume                 | 7/10       | P0       | HIST / OPEN                | F11         |
| M10 | Context / commands / Skills / MCP      | 7/10       | P1       | SOURCE / HIST / OPEN       | F09 F12     |
| M11 | Logs / streaming / subagents           | 8/10       | P1       | SOURCE / HIST / OPEN       | F13         |
| M12 | TaskRef / navigation                   | 8/10       | P1       | SOURCE / HIST / OPEN       | F01 F14     |
| M13 | Review / changes / Git                 | 8/10       | P1       | FIXED SOURCE / HIST / RISK | F05 F19     |
| M14 | Usage / notifications / recovery       | 6/10       | P1       | RISK / SOURCE / OPEN       | F02 F15     |
| M15 | Provider settings / auth / extensions  | 6/10       | P0       | FAIL / SOURCE / OPEN       | F12 F16     |
| M16 | History / import / backup / automation | 6/10       | P0       | SOURCE / FAIL / OPEN       | F04 F06 F17 |
| M17 | Packaged startup / OS                  | 7/10       | P0       | SOURCE / HIST / OPEN       | F07 F18     |
| M18 | Routing / feeds / Quit / Relaunch      | 8/10       | P0       | SOURCE / HIST / OPEN       | F03 F10 F18 |
| M19 | Background processes                   | 7/10       | P0       | HIST / OPEN                | F10         |

### R3: проверка полноты исходников и публичных контрактов

Полный recursive Git tree main 9477 entries / b0b 15190, truncation=false. Сравнение blob SHA старых TS/TSX/JS-файлов:

| Область                     | Main | Идентичны | Изменены | Отсутствуют |
| --------------------------- | ---- | --------- | -------- | ----------- |
| Team UI                     | 556  | 448       | 108      | 0           |
| features/team-*             | 252  | 220       | 32       | 0           |
| runtime-provider-management | 168  | 114       | 54       | 0           |
| member-work-sync            | 152  | 70        | 82       | 0           |
| team-runtime-recovery       | 30   | 30        | 0        | 0           |
| settings UI                 | 49   | 42        | 7        | 0           |
| main/services/schedule      | 15   | 5         | 10       | 0           |
| shared/types                | 32   | 19        | 13       | 0           |

Ни один из этих старых файлов не исчез по пути. Это inventory, не review всех веток. 108 изменённых Team UI файлов требуют внимательного проверки; неизменённый consumer тоже может потерять новый transport. Own API names main→Host: Teams 81→81 (2 moved to inherited contracts, 2 new raw Create results), Review 34→34, Schedule 11→11, Cross-Team 3→3, ProviderManagement 25→25, TeamReadLegacy 4→4, TeamMemberSettings 2→2. Не считать отсутствие прямого legacy renderer method дефектом, пока не проверен consumer. getMemberLogs relocated to [sessionHistory.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/contracts/sessionHistory.ts#L52-L61); delivery advisory to [teamMessageDelivery.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/shared/types/teamMessageDelivery.ts); shell API inherited, preload retained; WorkSync moved to feature contract. F01 показывает, почему одинаковое число методов не гарантирует семантику.

## 3. Единый реестр

| ID  | Rows        | Priority | Status              | Finding confidence | Parity confidence | Предмет                                         |
| --- | ----------- | -------- | ------------------- | ------------------ | ----------------- | ----------------------------------------------- |
| F01 | M03/M05/M12 | P1       | GAP                 | 10/10              | 3/10              | Existing task/group association update          |
| F02 | M08/M14     | P1¹      | RISK                | 9/10               | 4/10              | Ordinary transient/rate-limit runtime recovery  |
| F03 | M01/M02/M18 | P1       | SOURCE DIFF / RISK  | 10/10              | 5/10              | Cold partial-launch list/sidebar presentation   |
| F04 | M01/M16     | P2       | SOURCE DIFF / RISK  | 10/10              | 8/10              | Saved draft deletion vs reversible trash        |
| F05 | M13         | P1       | RISK                | 8/10               | 7/10              | Change-presence / badge freshness               |
| F06 | M03/M16/P04 | P1       | SOURCE              | 10/10              | 7/10              | Quiet task-first notifyOwner=false              |
| F07 | M02/M07/M17 | P0       | FIXED SOURCE / OPEN | 9/10               | 7/10              | Four-provider default launch/live Add/Retry     |
| F08 | M04/M05/M08 | P1       | HIST / OPEN         | 8/10               | 8/10              | Message delivery, outbox, queue and history     |
| F09 | M06/M10     | P0       | OPEN                | 8/10               | 7/10              | Native permission/interaction/command           |
| F10 | M07/M18/M19 | P0       | HIST / OPEN         | 9/10               | 7/10              | Actual Stop/Quit/process custody                |
| F11 | M09/M16     | P0       | HIST / OPEN         | 9/10               | 7/10              | Native selected cold restore / history          |
| F12 | M10/M15/P07 | P1       | HIST / OPEN         | 8/10               | 7/10              | Existing provider config/MCP/Skills/plugins     |
| F13 | M11         | P1       | SOURCE / HIST       | 9/10               | 8/10              | Logs/session history/subagents                  |
| F14 | M12/M16     | P1       | SOURCE / HIST       | 8/10               | 8/10              | TaskRef and imported owner routing              |
| F15 | M14         | P1       | SOURCE / OPEN       | 8/10               | 7/10              | Real usage, budget and notification target      |
| F16 | M15         | P0       | FAIL / OPEN         | 10/10              | 6/10              | Main60/management/GetTok/real auth              |
| F17 | M16/P04     | P0       | HIST / OPEN         | 8/10               | 6/10              | Actual History/import/backup/WorkSync/schedules |
| F18 | M17/M18     | P0       | OPEN                | 10/10              | 7/10              | Final exact-tree native/CI/security/review      |
| F19 | M13         | P1       | FIXED SOURCE / HIST | 10/10              | 8/10              | Review Save sibling original read (94e4 fix)    |

¹ P0 если воспроизведена критическая потеря работы, duplicate effect или нарушение безопасности/custody; сейчас не выдавать риск за доказанный unsafe effect.

### F01 — изменение связи существующей задачи с группой

**P1 / GAP / 10/10 finding, 3/10 parity.** Оба shared TaskFieldUpdates разрешают groupChatId string/null. Old controller и [TaskBoardCommands.e2e.test.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/test/features/task-board-commands/TaskBoardCommands.e2e.test.ts#L103-L152) сохраняют same archived association при недоступном каталоге, затем explicit null unlink. Candidate [createHostTeamMutations.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostTeamMutations.ts#L408-L419) допускает только subject/description; strict object lines42–48 отвергает любое определённое groupChatId. [operations.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/contracts/operations.ts#L125-L140) и [validateTeamCommand.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/team/validateTeamCommand.ts#L75-L81) / allowed keys241 также не поддерживают поле. Existing [hostTaskGroupAssociation.test.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/test/features/agent-backend/hostTaskGroupAssociation.test.ts) покрывает create/filter/readback, не update.

**Новое R3:** [applyTeamTask.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/team/applyTeamTask.ts#L33-L36) уже вызывает existing board.updateTaskFields; [taskStore.js](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/agent-teams-controller/src/internal/taskStore.js#L921-L928) и [taskGroupAssociation.js](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/agent-teams-controller/src/internal/taskGroupAssociation.js#L13-L19) уже реализуют set/clear. Новое хранилище не нужно. Однако [executeTeamCommand.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/team/executeTeamCommand.ts#L189-L192) проверяет group association сейчас только при create. Не расширять field admission без preserving owner/group authority and transaction/replay. Existing consumer search нашёл title/description save; отдельная UI кнопка reassign не установлена, не добавлять новую UI capability.

Минимальный existing command fix: исходный same-group archived no-op и null unlink; valid own group update; reject malformed/foreign association with no partial mutation; no duplicate notification; replay and cold readback. Существующий test oracle и реальный Host owning integration, applicable original UI/MCP consumer. Оценка предварительно 30–80 prod LOC / 60–150 test LOC; complexity 4/10, target reliability 9/10. Код не изменён этим аудитом.

**R4 recheck on exact 94e4:** [old executable oracle](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/test/features/task-board-commands/TaskBoardCommands.e2e.test.ts#L103-L153) distinguishes create replay after archive, conflict for changed input, rejection of new archived/foreign/malformed destination, and title update → same-group assignment → null unlink while the catalog rejects; asserts one task remains. [current renderer](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/features/agent-backend/renderer/createHostTeamMutations.ts#L408-L419) still rejects defined groupChatId before dispatch; [current task.update DTO](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/features/agent-backend/contracts/operations.ts#L125-L140) and [validator](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/packages/legacy-agent-host/src/team/validateTeamCommand.ts#L75-L81) independently exclude it. The [Host test](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/test/features/agent-backend/hostTaskGroupAssociation.test.ts#L104-L205) covers create, projection and malformed result, not update. Existing [board apply](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/packages/legacy-agent-host/src/team/applyTeamTask.ts#L33-L36) and [controller set/clear helper](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/agent-teams-controller/src/internal/taskGroupAssociation.js#L13-L17) are the established effect path. This confirms GAP, not an unimplemented controller. Original test proves same-group/null; a valid changed-group acceptance must also be checked against original service contract before claiming parity. Preserve original authority, command receipts and atomicity; no new UI feature or direct filesystem edits. No fresh executable run in R4.

### F02 — ordinary runtime recovery after provider failures

**P1 высокий риск / 9/10 finding, 4/10 parity.** Actual old [NotificationsSection.tsx](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/renderer/components/settings/sections/NotificationsSection.tsx) has transientErrorsEnabled, rateLimitsEnabled, retry delay and max attempts. [RuntimeFailureClassifier.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/features/team-runtime-recovery/core/domain/RuntimeFailureClassifier.ts) and policy distinguish SDK-internal retry, 429 with observed reset, 5xx/529, terminal/auth errors. [TeamRuntimeRecoveryFeature.sandbox-e2e.test.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/test/features/team-runtime-recovery/main/TeamRuntimeRecoveryFeature.sandbox-e2e.test.ts#L228-L278) demonstrates 10 simultaneous 529s → one probe after app restart; later cases cover config disable, foreign owner and correlated OpenCode outcome. Old scanner's autoResumeSink defaults null in both refs; don't reintroduce obsolete timer-only AutoResumeService.

**R3:** all 30 existing recovery feature TS files byte-identical. [index.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/index.ts#L1916-L1943) still connects recovery to old TeamProvisioningService active list/runtime snapshot, old inbox/relay and old failure observer; starts line2853. Host [createRuntimeWorkSyncWake.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/createRuntimeWorkSyncWake.ts) and goal/WorkSync settlement are not evidence of ordinary configured error recovery; [hostNotification.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/contracts/hostNotification.ts#L6-L26) event enum is not producer. Full Host tree path census found no dedicated existing recovery policy file by name, and sampled runtime composition has no corresponding wiring. R4 read of exact [94e4 Main composition](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/main/index.ts#L1916-L1943) confirms old active-team list, runtime snapshot, inbox/relay and observer still supplied by TeamProvisioningService. This proves retained legacy wiring only; it does not prove all Host-native paths miss recovery or establish a runtime failure. Negative inventory limited; provider SDK may internally retry. Do not claim demonstrated failure without controlled compare.

Run same enabled/disabled existing settings on main/normal Host, ordinary lead/member (not goal-only): actual transient terminal outcome, bounded authorized nudge and native result; rate reset timing, exhausted retry, terminal/auth/no reset, SDK-internal retry no duplicate, Stop/context/owner switch, cold persistence. If mismatch reproduced, reuse existing recovery policy with correct Host owning ports; do not create second scheduler/writer or weaken commerce admission. Complexity estimated 7/10, design confidence 5/10 until exact owner trace; LOC unknown, don't speculate.

### F03 — новая R3 находка: partial launch на карточке команды

**P1 / SOURCE DIFF + RISK / 10/10 fact, 5/10 parity.** Old [TeamListView.tsx](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/renderer/components/team/TeamListView.tsx#L369-L399) shows partial pending/failure/skipped copy and expected/missing counts. **R4 correction:** the conditional block was extracted, not removed: [TeamListView.tsx](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/renderer/components/team/TeamListView.tsx#L278-L280) invokes [TeamListCardDetails.tsx](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/renderer/components/team/TeamListCardDetails.tsx#L18-L49), preserving pending/failure/skipped copy and count logic. The unresolved gap is in the Host list producer; [createHostTeamsApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostTeamsApi.ts#L260-L285) projects summary without teamLaunchState, partialLaunchFailure, missingMembers, expected/confirmed/skipped fields. [teamListStatus.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/utils/teamListStatus.ts) retains partial branches and adds unknown; actual Host progress/member spawn projections exist, so live detail may be correct. R4 on exact 94e4: [core projectHostTeamSummaries.ts](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/features/agent-backend/core/application/projectHostTeamSummaries.ts#L7-L54) folds project history/count/activity, not launch state. [projectHostTeamView.ts](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/features/agent-backend/core/application/projectHostTeamView.ts#L51-L64) explicitly separates product snapshot from native readiness. [TeamListView.tsx](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/renderer/components/team/TeamListView.tsx#L438-L447) only adds synthetic provisioning rows when a matching durable row is absent; a warm transient snapshot cannot establish cold parity. Do not add a duplicate UI rendering branch or infer launch success from roster/process presence. Need cold Dashboard/card/sidebar after partial failed/pending/skipped launch (lead live and lead failed), app restart without populated store, project history, counts and Retry/Launch affordance. Fix only lost meaningful outcome by projecting actual current launch evidence. No copying old file/state or fake readiness. LOC after actual reproduction.

### F04 — draft deletion vs saved configured Team

P2 / source difference, not automatic defect. [createDraftTeamConfig.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/createDraftTeamConfig.ts#L72-L74) saves meta without config.json, [teams.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/ipc/teams.ts#L4877-L4899) draft-only permanent delete. Host [createConfiguredHostTeam.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/main/application/createConfiguredHostTeam.ts) stores real configured definition; [createHostProductLifecycleApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostProductLifecycleApi.ts#L209-L212) supports trash/restore/purge. Card still uses pendingCreate in [TeamListView.tsx](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/components/team/TeamListView.tsx#L264-L271), but Host summary doesn't synthesize it. Normal reversible deletion may be acceptable/stronger. Compare Save-only/failed Create, copy/reopen, deletion and restore with per-project child; no forced immediate purge or second draft owner.

### F05 — freshness of change badges

Both refs disable automatic presence tracking and background in-progress polling. [useTeamChangesSummaries.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/components/team/useTeamChangesSummaries.ts#L490-L535) updates cached/selected presence from actual Review summary; [createBoundHostReviewApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createBoundHostReviewApi.ts#L176-L205) provides summary/invalidate. [createHostTeamChanges.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostTeamChanges.ts#L204-L209) emits config/inbox rather than old log-source-change; old [teamSlice.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/store/slices/teamSlice.ts#L2754-L2766) refresh still calls old getTaskChangePresence. R4 exact 94e4 recheck: [Host feed](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/features/agent-backend/renderer/createHostTeamChanges.ts#L204-L209) explicitly labels config/inbox as read invalidations, not business events. Both [old refresh](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/renderer/store/slices/teamSlice.ts#L2816-L2827) and [new refresh](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/renderer/store/slices/teamSlice.ts#L2756-L2767) still call the API facade; the call name alone does not prove it routes to legacy. [Review summary](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/renderer/components/team/useTeamChangesSummaries.ts#L490-L535) writes presence into cache and selected task. This is a freshness risk, not absent Review. Test agent edit, in_progress/completed transition, externally changed file, Changes/Task/Kanban badge and cold refresh without manual reopen or stale owner. No new poller just to duplicate inactive baseline tracking.

### F06 — quiet schedule path exists (resolved source question)

Renderer createTask allowlist omits internal notifyOwner:false, but [HostSmartScheduleRuntimeAdapter.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/main/adapters/output/HostSmartScheduleRuntimeAdapter.ts#L423-L436) forwards it on scheduler-specific captured task.create, then task.start after readiness (lines460–484). [HostSchedules.safe-e2e.test.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/test/main/services/schedule/HostSchedules.safe-e2e.test.ts) covers actual Host commit/lost reply, outstanding task reuse, next task after completion, context/neighbor and pause. Not a missing renderer feature. Need original actual scheduled-run-host.native.ts/Codex login+schedule and old saved-team import, pause/edit/delete/resume/trigger. No new UI flag. R4 re-read exact [94e4 scheduler adapter](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/features/agent-backend/main/adapters/output/HostSmartScheduleRuntimeAdapter.ts#L414-L489) confirms explicit quiet create, completed receipt/readback, then separate admitted start. Matching source only, not native E2E.

### F07–F18 — open actual qualification

- **F07**: [createHostProjectRuntimeApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostProjectRuntimeApi.ts#L235-L247) current noAllocation Retry fix; [useTeamProvisioningPresentation.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/components/team/useTeamProvisioningPresentation.ts#L174-L194) bulk via captured individual restart. [createPrepareProvisioningHandler.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/ipc/teams/createPrepareProvisioningHandler.ts#L33-L89) Host preflight, no fork fallback. Actual ordinary four-provider launch/next input/live Add and partial retry, no duplicate. See [eea9f691 result](https://github.com/777genius/agent-teams-ai/pull/982#issuecomment-7674435503).
- **F08**: [createHostMessageDeliveryStatus.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostMessageDeliveryStatus.ts), [createHostCrossTeamApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostCrossTeamApi.ts), product lifecycle exact queue. Actual outbox, long messages, cold History, loss/recovery/no duplicate; historical 143/143 cohort not full current journey.
- **F09**: [createHostToolApprovals.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostToolApprovals.ts) pending interaction scope; selected prior native Claude/Codex questions/V1 permissions. Actual V2 supported permissions, file preview, cancellation and stale response, separate product approval; not unsupported new question shapes.
- **F10**: [createHostTeamLifecycle.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/core/application/createHostTeamLifecycle.ts#L119-L175) exact Stop generations; [RuntimeOwner.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/runtime/RuntimeOwner.ts#L570-L581) original custody; previous same-blob useTeamStopControl invokes stop/processAlive, not separate forceStop. Actual original Stop, cleanup, Interrupt/Quit, process registry/neighbor and cold readback. No unsafe force-control just for API symmetry.
- **F11**: [prepareLaunchResume.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/prepareLaunchResume.ts#L9-L46) selected source generation/reference; [restoreMemberSession.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/restoreMemberSession.ts) publishes exact restore. b0 owner Runtime+Model+retained account 184/184 now supersedes earlier scoped 112/113 (see §5). Actual selected cold native Resume on all supported paths still not final. Preserve protected current and specifically approved old-secret HOLD, not general retirement.
- **F12**: [captureRuntimeMcp.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/captureRuntimeMcp.ts), [createHostProviderManagementComposition.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/createHostProviderManagementComposition.ts) existing scoped config; verify actual old equivalent install/status/use/remove, precedence, context/skills/slash and provider-supported forms. No new EF or tool surface.
- **F13**: [ClaudeLogsSection.tsx](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/components/team/ClaudeLogsSection.tsx#L351-L385) uses captured member logs for Host lead instead of old getClaudeLogs; [MemberLogStreamWithLegacyFallback.tsx](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/renderer/components/team/members/MemberLogStreamWithLegacyFallback.tsx#L36-L44) routes Host to MemberLogsTab. Inherited getMemberLogs remains. Verify actual logs/filters/subagents/history.
- **F14**: [translateHostTaskReferences.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/translateHostTaskReferences.ts) and [importStoppedLegacyTeam.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/main/application/importStoppedLegacyTeam.ts); original internal/external refs and exact owner, distinct projects and same names, navigation scope.
- **F15**: [createHostTeamUsageAliases.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/composition/createHostTeamUsageAliases.ts) preserves old history and proven aliases; [createDesktopHostBudgetRuntime.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/composition/createDesktopHostBudgetRuntime.ts) original budget owner not visible tab. Actual real units/threshold, notification click target, no fabricated zero. F02 separately.
- **F16**: selected port [createDesktopProviderManagementFeatures.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/composition/createDesktopProviderManagementFeatures.ts#L83-L105), original 25 operations. New [observeOpenCodeV1Account.ts](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/packages/legacy-agent-host/src/composition/observeOpenCodeV1Account.ts) keeps synchronous V1 read and closing fence; fresh 24/24 account/target tests reported, but Main60 still FAIL; see §5. [GetTok native denial witness mismatch](https://github.com/777genius/agent-teams-ai/pull/982#issuecomment-7674339427) existing cross-repo owner, no commerce/admission weakening. Actual real auth/model/limits/reconnect/cancel required, no SDK-localhost claim of vendor auth.
- **F17**: [createHostWorkSyncComposition.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/createHostWorkSyncComposition.ts) + [createRuntimeWorkSyncWake.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/createRuntimeWorkSyncWake.ts) scoped own operations, old memberWorkSync IPC remains ([registerMemberWorkSyncIpc.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/member-work-sync/main/adapters/input/registerMemberWorkSyncIpc.ts#L129-L183)); no direct ordinary renderer memberWorkSync.* consumer found in inspected search. Do not invent new controls; actual existing MCP/report/History/import/backup/manual controls if used. F06 quiet scheduler plus old imports/restore, no dual writer.
- **F18**: [resolveDefaultHostSelection.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/composition/resolveDefaultHostSelection.ts#L206-L221) and [agentBackend.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/ipc/agentBackend.ts#L601-L624) normal default even missing/invalid material remains selected unavailable, explicit legacy only. [teams.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/main/ipc/teams.ts#L1795-L1811) and L3159–3173 captured Create/Save failure don't fall through. Actual ordinary dev/packed default without override, native/OS/security/current source and merge tree, independent review. #1394 evidence only its own scope.

### F19 — новая актуализация 94e4: Review Save original sibling content

**P1 / FIXED SOURCE / scoped prior owner proof.** Continuation ledger records unbound api.review.getFileContent refused for Host, leaving never-fetched sibling original absent after Save. Published [changeReviewSaveCache.ts](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/renderer/store/slices/changeReviewSaveCache.ts) binds reviewApiForTeam(scope.teamName, scope) to existing owner; no new API. Ledger reports Save/store/transport/recovery 111/111 on prior combined candidate, owning source bytes retained; no repeated count or final Desktop PASS. Require actual Save→sibling original→reload/Review, task/member scope and late response. This fix doesn't independently close F05.

## 4. Detailed acceptance for each original row

### M01 — Команды / roster / lifecycle

**Confidence 8/10 · P1 · SOURCE / HIST / RISK**

- Исторический exact old → new seam: [main TeamProvisioningService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamProvisioningService.ts) → [Host createHostProductLifecycleApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostProductLifecycleApi.ts).
- Acceptance: Создать solo/team; edit lead/member, роли, настройки, copy/template; live Add/Remove/Restore; save-only; trash/restore/purge; shared/per-project. Точные identity, без запуска при Save, сохранность соседей и данных.
- R1 evidence/scope on b0b518ab: Existing provisioning facade versus captured lifecycle change/lookup/purge; add/remove/restore also present in `createHostSavedMemberMutations`, role/settings in `createHostDefinitionEdits`. Historical stopped roster/Trash proof. Recheck save-only → list → delete/restore, name reuse, active removal and original identity. Never-launched Host row lacks legacy draft presentation; see specific parity question below.
- Current tracked items: F03 F04. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M02 — Create / Launch / readiness / model

**Confidence 7/10 · P0 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main TeamProvisioningService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamProvisioningService.ts) → [Host createHostTeamProvisioning.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostTeamProvisioning.ts).
- Acceptance: Normal default Create, Launch, первый/второй turn всех четырёх путей; смешанная команда; cold/live Add, выбранные model/effort/fast mode/cwd/role; partial no-allocation Retry, cancel, lost ACK. Не путать process registration с readiness.
- R1 evidence/scope on b0b518ab: Main create/launch admission → captured creation, progress and exact run cancellation. Real four-adapter factory; OpenCode V2 selected separately, current embedded protocol 2.1.4. Prior Create/Launch 17/17; Retry source fix and new tests not yet qualified. Prove normal default, mixed team, cold initial/live Add, exact project/model/effort, partial failure, no duplicates, next turn.
- Current tracked items: F03 F07. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M03 — Tasks / Kanban / comments

**Confidence 7/10 · P1 · GAP / HIST**

- Исторический exact old → new seam: [main TeamTaskWriter.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamTaskWriter.ts) → [Host createHostTeamMutations.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostTeamMutations.ts).
- Acceptance: CRUD/assign/claim/start/reopen/complete/delete/restore; status/reviewState/clarification/workIntervals; dependencies, порядок колонок, вложения и уведомления. Изменить group association; quiet task-first creation.
- R1 evidence/scope on b0b518ab: Legacy JSON task writer vs existing task lifecycle/start/review/board commands and attachment ports; all former top-level task actions have matching entrypoints in census. Historical Taskboard and cold attachment proof. Verify status/reviewState/clarification/acceptance criteria and comment notification parity, reorder/restore, simultaneous edits and task-first schedule.
- Current tracked items: F01 F06. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M04 — DM / peer / media / queue

**Confidence 8/10 · P1 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main TeamInboxWriter.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamInboxWriter.ts) → [Host createHostTeamMutations.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostTeamMutations.ts).
- Acceptance: Human→agent/peer/lead, reply-to, поддерживаемые MIME, long Unicode, pending/unknown/terminal, exact queue discard, reconnect/reload, next turn.
- R1 evidence/scope on b0b518ab: Legacy inbox writer vs sendMessage/processSend, captured receipt lookup, attachment handling and exact queue read/discard in product lifecycle. Historical native and mixed proofs. Verify first/second turn, reply-to, source and message kind, media by supported provider, late ACK, cancel exact queue IDs.
- Current tracked items: F08. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M05 — Group / cross-team / reactions

**Confidence 7/10 · P1 · GAP / HIST**

- Исторический exact old → new seam: [main CrossTeamService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/CrossTeamService.ts) → [Host createHostCrossTeamApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostCrossTeamApi.ts).
- Acceptance: Create/list/archive/reaction/send/reply, group-task filter/reassociation, distinct project/owner, outbox pagination and history, no duplicate recipient.
- R1 evidence/scope on b0b518ab: Actual crossTeam.send/outbox and group.create/archive/send/reaction methods in createHostGroupChatsApi. Prior History/CrossTeam cohort 143/143 on 8a40b9b1-related source. New exact-head proof needed for different projects, message size, durable delivery/duplicate recipient and no cross-owner mixup.
- Current tracked items: F01 F08. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M06 — Permissions / questions / approvals

**Confidence 7/10 · P0 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main teams.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/ipc/teams.ts) → [Host createHostToolApprovals.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostToolApprovals.ts).
- Acceptance: Actual Allow/Deny, file preview, pending request, cancel/Stop/revoke, late response; separate product approvals. Только поддерживаемые baseline provider shapes; не обещать неподдержанные OpenCode questions.
- R1 evidence/scope on b0b518ab: Existing approval respond/settings/preview versus captured Host interactions, pending request identity and settings. Historical Claude/Codex native question and V1 permission proof; OpenCode questions only if proven on baseline, not invent unsupported capability. Recheck V2 allow/deny, revoke/stop while pending, file preview, separate product approval.
- Current tracked items: F09. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M07 — Interrupt / Stop / Retry / Restart

**Confidence 7/10 · P0 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main useTeamStopControl.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/renderer/components/team/useTeamStopControl.ts) → [Host createHostTeamLifecycle.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/core/application/createHostTeamLifecycle.ts).
- Acceptance: Stop exact run/team/member, cancel provisioning, interrupt A not B, partial/bulk Retry, lost ACK recovery, no orphan or neighbor effects.
- R1 evidence/scope on b0b518ab: Same actual user Stop control; Host sends exact captured member generation and verifies released custody. Bulk OpenCode retry replaced by captured restartMember calls in useTeamProvisioningPresentation. Individual no-allocation Retry fixed on eea9f691. Recheck actual Stop cleanup, in-flight input, peer isolation, retry and wrong-generation refusal; no unsafe broad process kill.
- Current tracked items: F07 F10. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M08 — Ordering / recovery / unknown

**Confidence 6/10 · P0 · RISK / HIST / OPEN**

- Исторический exact old → new seam: [main TeamSentMessagesStore.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamSentMessagesStore.ts) → [Host createHostMessageDeliveryStatus.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostMessageDeliveryStatus.ts).
- Acceptance: Exact durable commit/admission/terminal, crash/reconnect, no ambiguous replay; ordinary recovery on transient/rate-limit, disable/stop/context change.
- R1 evidence/scope on b0b518ab: Host reads immutable receipt and runtime input, projects admitted/claimed/terminal/unknown/not-sent; preserves uncertainty instead of synthetic success. Runtime/work-sync composition uses durable outbox. Run lost ACK/reconnect/crash, exact intent retry, queued cancellation, original recipient and no duplicate side effect.
- Current tracked items: F02 F08. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M09 — Selected native Resume

**Confidence 7/10 · P0 · HIST / OPEN**

- Исторический exact old → new seam: [main TeamProvisioningService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamProvisioningService.ts) → [Host restoreMemberSession.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/restoreMemberSession.ts).
- Acceptance: Protected selected checkpoint for each provider, cold restore/next input, exact lineage, Restart vs fresh Relaunch, pending restore/cancel, no continue-latest/fresh-as-resume. Old private raw-SHA HOLD only as owner-approved.
- R1 evidence/scope on b0b518ab: Host validates selected source and generation/checkpoint and publishes new binding; historical selected three-provider H3 plus V2 lanes. Runtime Host previous 112/113, C10 pending diagnosis; current security HOLD for old private raw-SHA proofs is intentional owner exception, not green. Repeat real V1/V2/Claude/Codex current protected cold resume, invalid lineage, no accidental new session.
- Current tracked items: F11. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M10 — Context / commands / Skills / MCP

**Confidence 7/10 · P1 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main TeamMcpConfigBuilder.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamMcpConfigBuilder.ts) → [Host captureRuntimeMcp.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/captureRuntimeMcp.ts).
- Acceptance: User/project/local settings, inheritance and compaction, slash/session commands, Skills/hooks, MCP enable/disable/status/use, instructions retained; fail closed if required MCP unavailable.
- R1 evidence/scope on b0b518ab: Legacy builder scopes and Host captured MCP catalog/config/policy; runtime factory supplies tools/goal/work-sync. Check inherited/custom/disabled scoped MCP, project instructions, context compaction, provider-specific slash/skills/hooks, plugin failure isolation. Only existing supported capabilities; no new EF system.
- Current tracked items: F09 F12. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M11 — Logs / streaming / subagents

**Confidence 8/10 · P1 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main MemberStatsComputer.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/MemberStatsComputer.ts) → [Host createHostLogStatsApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostLogStatsApi.ts).
- Acceptance: Lead/member stdout/stderr, search/filter/scroll, source clock, real streaming/tools, task-window/history, solo DO subagents, isMeta and source provenance.
- R1 evidence/scope on b0b518ab: Native logs and session pages through captured activity API; old getClaudeLogs intentionally not called by Host ClaudeLogsSection, which selects member stream and preserves controls. Historical full renderer 6476 scoped PASS. Test lead/teammate stderr/stdout, native tool results, solo DO subagents, scroll/filter/search, activity/log/history refresh and provenance.
- Current tracked items: F13. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M12 — TaskRef / navigation

**Confidence 8/10 · P1 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main TeamTaskReader.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamTaskReader.ts) → [Host translateHostTaskReferences.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/translateHostTaskReferences.ts).
- Acceptance: Structured/encoded links in prompt/description/comments; imported internal vs external reference, identical display names, project switch during load, back navigation.
- R1 evidence/scope on b0b518ab: Old normalized description/prompt references vs explicit host-ref mapping and owner-qualified selection; remapSnapshot updates task/comments/message links. Verify imported internal vs external references, duplicate display names, project context changes and navigation back/forward.
- Current tracked items: F01 F14. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M13 — Review / changes / Git

**Confidence 8/10 · P1 · FIXED SOURCE / HIST / RISK**

- Исторический exact old → new seam: [main ReviewApplierService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/ReviewApplierService.ts) → [Host createBoundHostReviewApi.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createBoundHostReviewApi.ts).
- Acceptance: Changes/summary, hunk/file Keep/Reject/Undo/Redo, mixed hunks, save/manual edit/rename/delete/conflict, decision/draft history, watch, cold restore; sibling original content, badge freshness.
- R1 evidence/scope on b0b518ab: Host maps existing ReviewAPI to original captured writer/query; getTaskChanges, summaries, rejectHunks, apply, restore history, decision and watch routes present. Historical native warm/cold proofs only on previous sources. Recheck mixed hunk apply/reject/undo, rename/delete, stale change badges (see below), background/unproven effect and no invented attribution.
- Current tracked items: F05 F19. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M14 — Usage / notifications / recovery

**Confidence 6/10 · P1 · RISK / SOURCE / OPEN**

- Исторический exact old → new seam: [main MemberStatsComputer.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/MemberStatsComputer.ts) → [Host prepareHostNotification.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/main/application/prepareHostNotification.ts).
- Acceptance: Real token/cost/context units, budget warnings/stop, task/message/error notifications and original click targets, ordinary recovery settings; unknown not zero.
- R1 evidence/scope on b0b518ab: Host activity stats/read and notification target bound to original owner/task; no requirement to copy old zero placeholders. Existing UI branches may contain provider-specific rate-limit/error notification, auto-recovery and quick actions; compare baseline supported behavior before any code. Real usage/context and notification click targets; no false zero or scope mix.
- Current tracked items: F02 F15. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M15 — Provider settings / auth / extensions

**Confidence 6/10 · P0 · FAIL / SOURCE / OPEN**

- Исторический exact old → new seam: [main extensions.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/ipc/extensions.ts) → [Host createHostProviderManagementComposition.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/createHostProviderManagementComposition.ts).
- Acceptance: Detect/install/update selected major, login/cancel/reconnect/API key/catalog/model/default/effort, local companion, limits, Skills/MCP/plugins; applicable GetTok journey. Main60 actual timeout still open.
- R1 evidence/scope on b0b518ab: Existing extensions/MCP IPC versus captured Host provider-management composition incl V2 in-process selection and private credential ownership. Previous native extension proof scoped and prompt suggestion TEST c59 PASS, not genuine vendor auth. Main management 60s remained 25/26; GetTok allowance denial witness mismatch tracked. Recheck real account connect/cancel, latest stable same-generation selection, native model probe and existing MCP/skills/plugin install/use.
- Current tracked items: F12 F16. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M16 — History / import / backup / automation

**Confidence 6/10 · P0 · SOURCE / FAIL / OPEN**

- Исторический exact old → new seam: [main TeamBackupRestoreService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamBackupRestoreService.ts) → [Host importStoppedLegacyTeam.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/main/application/importStoppedLegacyTeam.ts).
- Acceptance: JSON/SQLite legacy history, stopped/archive/import/relaunch, per-project family, backup/restore; WorkSync actual existing MCP/report/history/control; schedules pause/edit/delete/resume/trigger/task-first.
- R1 evidence/scope on b0b518ab: Original backup identity and new stopped-source/family guards; no active dual writer; createHostWorkSyncComposition implements original report/outbox owner. 8a40b9b1 History fix, focused cohort PASS, final actual History and migration not qualified. Recheck old JSON/SQLite history, project family, backup, relaunch, scheduled target, HOLD for ambiguous effects, no deletion of originals.
- Current tracked items: F04 F06 F17. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M17 — Packaged startup / OS

**Confidence 7/10 · P0 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main package.json](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/package.json) → [Host package.json](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/package.json).
- Acceptance: Dev and packaged normal Host default, exact staged Node/provider binaries, missing inputs fail closed, supported Windows/macOS/Linux native combinations, no automatic fork fallback.
- R1 evidence/scope on b0b518ab: Candidate prebuild stages Host and includes resources/legacy-agent-host; original runtime may remain for explicit old-owner compatibility. Prior packaged proofs on bounded tuples, current exact builds not green. Verify normal packaged default (no override), actual Claude/Codex/OpenCode V1/V2 native paths, Linux/macOS/Windows supported combinations and cleanup.
- Current tracked items: F07 F18. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M18 — Routing / feeds / Quit / Relaunch

**Confidence 8/10 · P0 · SOURCE / HIST / OPEN**

- Исторический exact old → new seam: [main index.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/index.ts) → [Host BackendOwnerRouter.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/main/application/BackendOwnerRouter.ts).
- Acceptance: Correct project/owner/epoch, stale read/IPC, config/task/message feeds, captured command; Quit with active/pending work, cold reopen/relaunch, no replay, old owner cleanup.
- R1 evidence/scope on b0b518ab: Default selected before window open; stable binding/owner routing, partial failure unavailable; new app Quit drains captured Host. Historical exact owner/cold Quit proofs. Current fresh startup/failure/IPC and shutdown under active/pending input needed. Old read/cleanup/explicit legacy not automatic fallback.
- Current tracked items: F03 F10 F18. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

### M19 — Background processes

**Confidence 7/10 · P0 · HIST / OPEN**

- Исторический exact old → new seam: [main TeamDataService.ts](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamDataService.ts) → [Host createHostProcessControls.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/src/features/agent-backend/renderer/createHostProcessControls.ts).
- Acceptance: Actual service registration, list/health/history, original processRef Stop, neighbor remains alive, stopped row, cold/unknown custody, no broad cleanup.
- R1 evidence/scope on b0b518ab: Old controller process list/PID stop vs Host captured processRef lookup/terminate and receipt. Prior P7/positive M19 accepted controlled and native scopes, not current qualification. Recheck Windows/macOS/Linux original supported tuple, real live/cold process, neighbor unaffected, stopped row and no orphan.
- Current tracked items: F10. See §3–4 for R2/R3 findings and source delta; R1 text remains evidence, not current PASS.

## 5. Current provider and qualification overlay

| Provider        | Actual factory                         | Parity confidence | Current qualification                                                               |
| --------------- | -------------------------------------- | ----------------- | ----------------------------------------------------------------------------------- |
| Claude Code SDK | createClaudeMemberProvider             | 7/10              | Normal launch/turn/permissions/Stop/selected native Resume open                     |
| Codex           | createCodexMemberProvider              | 7/10              | Login/cancel, actual turn, next input/approval/Restart/Restore open                 |
| OpenCode V1     | createOpenCodeMemberProvider           | 7/10              | Selected supported V1, cold/live Add, next input, permission/Retry/Resume open      |
| OpenCode V2     | createOpenCodeV2EmbeddedMemberProvider | 6/10              | Embedded production 2.1.4, supported tuple and current native/UI qualification open |

[createRuntimeMemberProviderFactory.ts](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/packages/legacy-agent-host/src/composition/createRuntimeMemberProviderFactory.ts#L451-L460) dispatches four actual adapters. [runtime.lock.json](https://github.com/777genius/agent-teams-ai/blob/b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6/runtime.lock.json) 0.0.161 qualifies V2 engine 2.1.4 for darwin-arm64/darwin-x64/linux-x64/win32-arm64/win32-x64; linux-arm64 qualified list empty. Lock describes delivery tuple, not actual Host E2E. Factory lines178–180 requires production embedded 2.1.4. Historical 2.0.x tests do not qualify that tuple. Preserve supported V1/V2 policy, don't expand versions/OS or vendor auth beyond established baseline. Owner requires all four existing paths, not arbitrary unsupported combinations.

### Evidence chronology (non-overlapping scopes)

- [29 Oct original selected candidate](https://github.com/777genius/agent-teams-ai/actions/runs/40922483308): 11/11 original Source Desktop, H3 native continuity and [P7/M19](https://github.com/777genius/agent-teams-ai/actions/runs/40922483308/job/123619156277), controlled inference exact ec787 and selected candidate-synthetic scope only.
- Previous c59-related scoped Renderer 521 files/6476 PASS + 1 skip; Create/Launch 17/17, Worktree 17/17, Model 31/31; 8a40 History/CrossTeam 143/143. [Pinned Linux typecheck](https://github.com/777genius/agent-teams-ai/actions/runs/49117475902/job/151090958027) and [native prompt suggestion](https://github.com/777genius/agent-teams-ai/actions/runs/49117475920/job/151090960526) on older tuple; latter vendorAuth=false. [eea9f691 individual Retry](https://github.com/777genius/agent-teams-ai/pull/982#issuecomment-7674435503) ten authored tests and 57,232 controlled Boolean cases, not fresh Vitest/native.
- **Updated b0 source**: [continuation ledger](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/docs/plans/provider-migration/e2e-recovery-2026-12-12-continuation.md) explicitly reports exact b0 tree e0b82ae58b39230dfbe026cc36276b2efaf7826b, normal Host build and Renderer runtime owner16/16, complete Runtime Host + Model + retained-account owners **184/184** no skip/cancel, 12 original workspace compiler graphs PASS, separate root graph still pending after resource termination. Supersedes earlier scoped 112/113 and old Model failures for that owner scope, not entire Host/native/merge acceptance.
- **Latest 94e4 source**: ledger publication records revised account helper/observer build PASS, whole account/target **24/24**, strict Host-test/Main-script graphs, lint 0/0, source cap; prior Save/review **111/111** with identical owning bytes. Main original 60s still **FAIL**: IPC26 begins 57410ms, recover/current complete, refreshConfiguration pending at 60010ms; source qualification/candidate verification active; no catalog dispatch; all12 TEST native PIDs absent/2 shutdowns/0 pending. This is observed qualification cost, not proven deadlock. Don't change original timeout or KDF/authority guards. These are reported source-bound ledger results, not tests newly executed by this audit.
- Full actual current History/GetTok/genuine FULL, all applicable original Desktop/OS/P7, CodeQL official disposition and independent exact merge-tree review remain open. [Previous CodeQL observation](https://github.com/777genius/agent-teams-ai/runs/150868515534) not a current clear result. No current broad PASS.
- Audit receipts R1 [7675075084](https://github.com/777genius/agent-teams-ai/pull/982#issuecomment-7675075084), R2 [7675286125](https://github.com/777genius/agent-teams-ai/pull/982#issuecomment-7675286125). R3 adds full tree counts, controller existing reassociation reuse, cold partial list evidence, ordinary recovery identity and quiet schedule route. Source inspection and historical record reconciliation only. No pinned test execution by this executor (Node22/no complete original workspace).

### R4 — fresh exact-source / frozen diagnostic checkpoint (13 Dec 2026)

- PR API head observed repeatedly: #982 `94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd`; base `e028d4ad90d5862deda20f0b5fc975ec7e2c7420`. PR body references older 8384/main314f; use API SHA and run tuple rather than stale body. #1395 remains docs-only draft. R4 reviewed F01/F02/F03/F05/F06 and Host default on this exact source; other R1–R3 rows retain original bounds, not a new all-row source qualification.
- Frozen #1394 source `b0b518ab8ac11cb2a31d1ff369d64d439c2a4da6`, base `e028d4ad90d5862deda20f0b5fc975ec7e2c7420`. The 38 original #1394 workflow runs (49127627xxx/49127628xxx batch) observed 1 success, 1 in progress, 36 queued. [Native Linux package updater](https://github.com/777genius/agent-teams-ai/actions/runs/49127627538) success (workflow scope only); [Host GetTok native E2E](https://github.com/777genius/agent-teams-ai/actions/runs/49127627587) in progress; [CI proof](https://github.com/777genius/agent-teams-ai/actions/runs/49127627620) queued. Same source SHA has separate earlier #982 runs (49125526xxx); do not combine their outcomes or count cancellation against #1394. No dispatch, rerun or changes to frozen PR.
- #982 exact 94e4 batch: 37 queued, 1 pending, no completed success or failure in observed 38 workflow summaries. [CI proof 49131724374](https://github.com/777genius/agent-teams-ai/actions/runs/49131724374); its merge tuple `54d5fa3998cd6d783392e04bd806e9ff5af02b10`. Prior local ledger reports Main60 FAIL; distinct from unfinished current GitHub CI.
- [Current resolveDefaultHostSelection](https://github.com/777genius/agent-teams-ai/blob/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd/src/main/composition/resolveDefaultHostSelection.ts#L206-L221) selects Host by default and retains explicit legacy override per owner clarification; missing staged inputs do not select an alternate runtime. This is static evidence, not a completed packaged run.
- Acceptance focus: F01 confirmed transport gap; F02 high-confidence old-owner wiring risk, reproduce original ordinary recovery behavior before change; F03 preserve existing extracted UI, qualify cold list projection using real current launch observations. F05 remains a risk, F06 matching source. No new E2E receipt or changed confidence by workflow queue alone. No complete local checkout or native runner available to this audit executor; no production/test edits, no untested fix declared and no merge. Record fresh run/job outcomes in this document only once terminal and source-bound.

### R5 — F01 isolated candidate and current integration delta (13 Dec 2026)

- Latest observed #982 head [0f15f9ea](https://github.com/777genius/agent-teams-ai/commit/0f15f9ea481f1d4eaec659a65e1d77b0fb7de40b), base e028d4ad, merge tuple fffb09663611abea02fa0613c45a7132f72a7306. [Delta from 94e4](https://github.com/777genius/agent-teams-ai/compare/94e4dbf686695ab8f90e5a5e0f812ebf08ac6bbd...0f15f9ea481f1d4eaec659a65e1d77b0fb7de40b) touches HostMemberActivityLog, HostTaskActivityViews and existing hostTaskActivityTabs test only; no F01 owning file changed. M11 activity delta needs its own exact verification; don't upgrade unrelated rows. [#982 CI 49133257897](https://github.com/777genius/agent-teams-ai/actions/runs/49133257897): 36 queued, 2 pending, no completed workflow in observed 38; not a terminal result.
- **F01 / M03 M05 M12: GAP on #982, proposed FIXED SOURCE in stacked [#1396](https://github.com/777genius/agent-teams-ai/pull/1396)**, exact head [e3e70804](https://github.com/777genius/agent-teams-ai/commit/e3e708048857dcf8460e1dabfc93327decebcc03), parent 0f15f9ea. Reconfirmed [original Main service](https://github.com/777genius/agent-teams-ai/blob/e028d4ad90d5862deda20f0b5fc975ec7e2c7420/src/main/services/team/TeamDataService.ts#L2437-L2453) explicitly checks a new non-null association against its existing group, then applies controller update; original E2E demonstrates archived retention and unlink. Restores optional UUID-or-null field through renderer, Main strict parser, Host contracts and validator. Fresh changed non-null links reuse existing Team-fenced group admission; same-link and clear need no live catalog. Prepared/replayed commands keep original receipt/fingerprint/preimage checks. No new UI, registry or recovery layer.
- Added owning integration test in existing [hostTaskGroupAssociation.test.ts](https://github.com/777genius/agent-teams-ai/blob/e3e708048857dcf8460e1dabfc93327decebcc03/test/features/agent-backend/hostTaskGroupAssociation.test.ts): facade → strict Main parse → existing filesystem Team owner → projection/readback; archived same link; valid reassociation; foreign/archived rejection without partial title mutation; absent catalog same link; facade null unlink; replay must not resurrect association; changed input conflict; malformed input refusal and exactly one persisted task. Tests authored, not executed here. Approx. +29/-8 production lines, ~80 test lines, complexity 4/10, target reliability 9/10. Finding confidence 10/10; parity of current integration remains 3/10, not upgraded by draft. Await exact owning test, typecheck, applicable original task/recovery and integration checks, independent review and normal integration. [#1396 CI 49133747468](https://github.com/777genius/agent-teams-ai/actions/runs/49133747468) pending at checkpoint; observed CodeQL skipped on draft (not PASS).
- Frozen #1394 unchanged: same b0b source, e028 base, merge 08e27969; 1 workflow success (Linux package updater only), 1 GetTok native in progress, 36 queued in its own 38-run batch. Don't mix older same-SHA #982 attempts. No fresh native PASS or release approval.
- Executor has GitHub read/write access, no original worktree, only Node 22, and container cannot resolve github.com for checkout. No real local E2E, no bypass or test-result claim. Preserve live #982 and frozen #1394; follow the owning CI results, and record terminal source-bound outcomes here. F02/F03/F05 and original Main60/History/GetTok/genuine FULL gates remain open.

## 6. Maintenance and completion

Record one F-ID per distinct mismatch, linked to existing M/P row(s). For each: actual old vs new result, baseline/candidate/merge SHA, severity and confidence, actual consumer, owning layer, minimal fix and LOC/complexity/reliability/confidence estimates when known, published fix SHA, test/run/job/attempt/artifact, scope limits and status transition. Keep previous failures and historical results; after source changes evaluate affected proof boundaries, not blanket re-open/upgrade. Don't invent new product behavior to fill N/A. Prioritize F01 contract, F02 ordinary recovery reproduction, F03 cold partial list, current actual failing Management/History/GetTok and required current native/Stop/packaged/security. F04/F05 compare observable result before coding. F19 retest actual original Save scenario.

For PASS require original assertions, provider/model/OS/fixture, exact result and cleanup. Queued/running/skipped/cancelled/unknown not PASS. Do not dispatch/rerun/cancel or update frozen #1394 as part of a doc update. Preserve useful original CI; publish meaningful doc batches, interim comments only link current register. Independent review and normal merge #982 (not squash) only after all existing applicable gates, no release/Stage 2.

### Update template

- Date / F-ID / M/P:
- Baseline / candidate / merge SHA:
- Old actual behavior / new actual behavior:
- Source links / owning layer / minimal fix / estimate / fix SHA:
- Actual original run/job/attempt, assertions, cleanup, artifact:
- Status / priority / confidence / remaining scope:
