# Host + GetTok: порядок реализации и приёмка

Продолжение [архитектурного плана](README.md).
Пользователь разрешил реализацию, E2E, review, исправления и merge собственного PR.
Документационный stacked Draft PR уже опубликован. Продуктовые этапы ниже
не считаются выполненными из-за наличия текста или инженерного review.

## 1. Работа с движущимся #982

### Ветка и границы записи

- Родитель: `feat/provider-migration-stage-1` / [#982](https://github.com/777genius/agent-teams-ai/pull/982).
- Docs-ветка: `docs/host-gettok-compatibility-plan`.
- Sibling: `feat/gettok-native-subscriptions` / [#1362](https://github.com/777genius/agent-teams-ai/pull/1362).
- Писать только в свою ветку/checkout. Не перемещать ветки #982/#1362 и не менять
  рабочие файлы/checkout другого агента.
- До продуктовых изменений опубликовать уточнённый план; реализацию вести только
  в собственном checkout с проверенной композицией исходников.
- Следовать актуальному владельцу capability; не возвращать исчезнувший legacy
  class ради устаревшего line-level плана.

### Checkpoints обновления

Во время активной реализации сверять parent и sibling:

1. В начале сессии и перед выбором изменяемых файлов.
2. После каждого архитектурного этапа.
3. Не реже раза за 30 минут продолжительной активной работы.
4. Перед push и перед формированием tests/E2E кандидата.
5. После существенного замечания или смены владельца интерфейса.

Это checkpoints текущей работы, не обещание фонового мониторинга после её завершения.

Фиксировать full SHA/base/ancestry и изменения owners. При движении parent читать
пересекающийся diff и обновлять свою ветку обычным merge. Не форсировать чужой HEAD.

Удалённый родителем fallback не должен вернуться при merge sibling.
В конфликте сохраняется Host execution owner; GetTok подключается к нему.
«Оставить обе реализации» не является решением.

### Включение #1362

В опубликованный документационный этап продуктовый код #1362 не включался.

Перед реализацией проверить ancestry:

- Результат sibling уже в выбранном integration HEAD: использовать его без
  повторного переноса. Проверять merge/squash commit и фактическое дерево owners;
  отсутствие исходного sibling HEAD в ancestry после squash не означает отсутствие
  реализации.
- #1362 merged в main, но ещё не включён в parent: включить содержащий его main
  обычным merge в свою integration-ветку либо взять свежий #982, уже включающий
  эти изменения. Наличие кода только в main не равно наличию в кандидате от #982.
- Sibling ещё открыт и отсутствует в кандидате: merge проверенного SHA только
  в свою implementation/integration ветку от свежего #982.
- Не копировать service files и не cherry-pick фрагменты owners без их recovery.
- В PR отделять inherited dependency diff от собственного bridge.
- После включения зависимостей в parent/main обновить свою ветку/base и проверить
  итоговый diff. Merge #982 в main остаётся у его владельца.

Для docs-only синхронизации сохранить docs commits и добавить merge нового parent;
итоговое дерево должно равняться свежему parent плюс свои Markdown-файлы.

### Цель финального merge

Stacked base нужен для review и не разрешает влить собственный PR в активно
меняемую ветку #982. Финальная цель собственного integration PR — **main**,
после включения нужных родительских зависимостей их владельцами.
Проверить фактическое дерево main, обновить собственную ветку/base и повторно
просмотреть оставшийся diff, required checks и замечания на конкретном HEAD.
Не мерджить #982/#1362 от имени их владельцев и не обходить protections.
Пока необходимые зависимости не вошли в main, финальный merge заблокирован
зависимостью; stacked review и независимая работа над bridge продолжаются.

## 2. Этап A — архитектура и review до живых запусков

### A1. Сверить источники

Прочитать repo instructions и текущие #982/#1362; записать baseline.
Проверить owner matrix, исчезнувшие legacy seams, public exports и уже сделанное
другим агентом. Результат — одна карта актуальных capabilities.

### A2. Зафиксировать пять связей

1. Host logical team/member → existing GetTok binding.
2. Host saved roster → existing draft recovery.
3. Resolved connection → Host config capture до readiness.
4. Host launch/session/termination → existing metadata/Usage.
5. Existing compatibility policy → startup/profile/management/provider admission.

Для каждой указать producer/consumer, public entrypoint и факт проверки identity.
Не добавлять persisted field, если registry/receipt уже даёт этот факт.
Для Main → Host credential/config delivery назвать конкретный existing private
entrypoint и custody owner по свежему parent. Одна ссылка на Main vault эту границу
не реализует; недостающий entrypoint фиксируется как узкий contract gap до кода.
Не объявлять предполагаемый entrypoint существующим. Для каждого нового callback,
порта или persisted field указать, почему текущий public API/receipt недостаточен.
После A2 зафиксировать конкретный file list в разрешённых семействах из README
и пересчитать LOC без повторного учёта wiring и без отдельного UI-этапа.

#### Решение A2 по повторному source review

На тех же проверенных SHA выбран путь через существующий artifact writer и
существующий Host configuration capture. Новый secret RPC, vault и runtime-only
model store не требуются. Это решение для реализации; совпадение фактического
native source и ключа ещё должно пройти integration/E2E проверку.

| Связь              | Конкретный существующий путь                                                                                                                 | Необходимая адаптация                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Binding identity   | `captureHostTeamReads`, `logicalConnection`, `product(...).data.teamName`                                                                    | Проверять owner/context; один canonical resolver для create/launch и GetTok list/ensure/unbind         |
| Saved roster       | `CapturedHostTeamReads.savedConfiguration`                                                                                                   | Читать текущий roster; immutable registry bootstrap и display label не считать владением               |
| Credential/config  | `resolveMemberConnection` → `buildOpenCodeGatewayArtifactConfigureInput` → `configureGatewayArtifact` → `captureOpenCodeConfigurationSource` | Создать existing owned artifact до Main readiness origin и Host capture; сохранить exact managed route |
| Preparation/launch | `captureCreatedTeamConversation`, `requestWithLocalModelReadiness`, existing Host command/result receipts                                    | Узкие app-shell callbacks; source association до inference probe/dispatch в existing metadata          |
| Versions           | Existing parser + `runtimeSourceQualification` + provider factory                                                                            | Общий pure V1 predicate, actual measured revision при startup и runtime-source update                  |

Host-bound draft/roster использует точный `managedModelRoute`; исходный model ID
уже хранит existing binding, а picker принимает обе формы. Saved route обязан
совпасть с текущим binding route; нельзя срезать произвольный `gateway-*` prefix.
Gateway IPC разрешает Host selection в canonical owner только для обращения к
existing facade; ответ сохраняет исходный UI team selection, чтобы не сломать
`GatewayBindingDraft` cleanup/markSaved. Alias database не добавляется.

Default Host inline config пока содержит provider list со старта приложения.
В `launchConfiguration.ts` и `prepareTeamModelIdentity.ts` один небольшой pure
helper добавляет точный выбранный provider до fingerprint/probe. Существующие
disabled policy и независимые ordinary routes сохраняются. Native file reference
проходит existing captured-origin и resolved-key проверки; поддельный proof или
новый raw-key DTO не допускаются.

Predispatch correlation начинается с исходного preparation ID, owner ref/context
и member, поскольку readiness может вызвать inference до создания launch command.
`GatewayRunMetadataStore` сохраняет идемпотентную association в прежнем `runs.json`,
затем дополняет её exact Host command/run/generation. Unknown остаётся unfinished.
Retirement использует существующий barrier; отсутствие global artifact само по
себе не доказывает завершение Host consumer. Usage получает доказанный alias
исходной команды через existing read-model boundary, без переписывания importer.

Сериализацию roster/config mutation проверить на фактическом Host пути: прежний
`TeamDataService` gate сам по себе не защищает Host операции. Использовать existing
owner operation ordering; новый global lock/reconciliation loop запрещён.

### A3. Последовательные раунды review

- Scope, единичность owners, отсутствие второго launcher/store.
- Version policy, actual version/fingerprint, platform engine и dependency direction.
- Identity, saved-only, recovery, cancel/stop/remove, исторический Usage.
- После исправлений: повтор изменённых разделов и сверка с актуальным parent.

Записывать выполненное в [REVIEW.md](REVIEW.md).
Документационное review не заменяет будущие acceptance cases.

## 3. Этап B — актуальный код и архитектурные связи

Перечитать parent/sibling и собрать свой исходный кандидат по разделу 1.
Сначала контракты/композиция и детерминированные проверки. Полный live-agent E2E
не используется как способ выяснить архитектуру.

### B1. Identity, saved-only и recovery

- Подключить Host registry/roster через existing `isMemberSaved`.
- Проверять owner/context, stable team/member связь и logical/execution distinction.
- Использовать существующую сериализацию configuration/roster операций.
- Ошибка чтения/неполный Host ответ сохраняет recovery pending.
- Saved-only не создаёт running runtime; отсутствие legacy files не удаляет binding.
- Не делать массовую автоматическую миграцию пользовательских данных.

Выход: одна authoritative проверка saved participant для preparation/recovery.

### B2. Runtime compatibility

- Проверить все version consumers, включая management schema/provider factory.
- Reuse `opencode-compatibility`, Host source qualification и public provider contract.
- Сохранить отдельные V1/V2 generations.
- V1 factory получает actual native CLI version. V2 хранит actual selector CLI
  отдельно от qualified engine `protocolRevision`/`embedded.version`.
- Сначала existing public compatibility export. Только при двух фактических
  consumers и дублирующей product policy выделить минимальный pure predicate/parser
  в public subpath existing Host package; Desktop facade использует его.
  Не переносить всю compatibility feature или V2 contract. App shell связывает
  runtime-lock/platform inputs; Host source qualification остаётся authority.
  Импорт Electron feature в Host не появляется.
- Убрать patch enums лишь там, где они сужают уже допускаемый contract.
- Сохранить qualified V2 engine/platform, manifest/hash/source verification.
- Не расширять Codex/Claude/Gemini policy в рамках OpenCode/GetTok.
- Использовать существующие status/reason и UI-компоненты.

Выход: совместимый patch не требует редактирования нескольких списков.
Неизвестная generation/missing proofs по-прежнему запрещают запуск.

### B3. Connection и модель

- Existing `resolveMemberConnection` для точного участника.
- Сохранить managed owner/model проверки и private credential custody.
- Реализовать зафиксированную в A2 private Main → Host preparation/capture границу.
  Не передавать raw key в публичные launch/management DTO, не импортировать
  Electron keychain service в Host и не создавать второй credential store.
- Отделить нейтральный route mapping от global-writer input, где это необходимо.
- Передать окончательный route/config до Host capture/readiness.
- Сохранить отдельные lead/member keys и обычные routes смешанной команды.
- Saved model/source обязаны совпасть; ошибка не выбирает другой аккаунт.
- Не добавлять subscription/account objects в Host roster.

Выход: один подготовленный маршрут в existing Host launch, без второго provisioning.

**Граница автоматических native-команд.** Main остаётся владельцем подготовки
managed recipient, credential и source association перед новым запуском. Native
owner синхронно отклоняет create/restart/retry, если итоговый route этой операции
требует managed preparation. Проверка предшествует roster mutation, остановке
или изменению действующего runtime, inference/readiness probe, публикации
prepared member и generation allocation. Разрешена штатная проверка исходного
retained profile, если captured entry нужно восстановить для определения route.
Допустим штатный receipt отказа; новые participant, credential
association, runtime generation и платный запрос не возникают. Read/lookup/skip
и ordinary routes не блокируются. Host → Main provisioning RPC в эту итерацию
не вводится. Это явное ограничение capability, а не успешная автоматическая
native GetTok orchestration.

### B4. Lifecycle и Usage

- До первого dispatch связать source с исходной Host command/admission identity
  через existing metadata/receipt. Повтор команды использует ту же association
  и не вызывает ещё один случайный `snapshotLaunch`.
- После принятия команды дополнить association фактическими launch/generation/
  session. Потерянный ответ восстанавливать по ledger/result исходной Host-команды,
  без сопоставления по времени и без повторного dispatch.
- Unknown launch/stop сохраняет reconciliation obligation у existing owner.
- Stop сохраняет binding для restart.
- Detach/removal затрагивает свой participant; retirement выполняет existing coordinator.
- Новый binding не меняет старую session; CLI estimate не дублирует server usage.
- Использовать existing Usage/card/picker read models.
- Bridge не имеет собственной state machine, polling/reconciliation loop или
  хранилища. Новое correlation field — только при отсутствии факта в current receipt.

Выход: общий набор identity/owners для поддержанного Main-managed lifecycle и
его recovery; автоматические native paid allocations ограничены описанным выше
admission guard.

## 4. Карта возможных изменений

Пути — по обследованным SHA. При перемещении capability обновить карту перед кодом.
Это не разрешение переписывать каждый перечисленный файл.

| Область / файлы                                                                                                                          | Работа                                                         | Пересечение с #982                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| `src/main/services/gateway/composeGatewayProviderRuntime.ts`                                                                             | Host roster/config callbacks                                   | App-shell composition                                 |
| `src/main/services/gateway/GatewayDraftRoster.ts`                                                                                        | Reader выбранного owner через порт                             | Не execution fallback                                 |
| `src/main/services/gateway/createGatewayLaunchRuntime.ts`                                                                                | Host preparation/lifecycle вместо только старого adapter       | Shared wiring                                         |
| `src/main/services/gateway/GatewayRunMetadataStore.ts`                                                                                   | Host session association                                       | Existing metadata owner                               |
| `src/features/gateway-provider/main/application/GatewayProviderService.ts`                                                               | Reuse resolver; минимальное расширение порта при необходимости | Низкое                                                |
| `src/features/gateway-provider/main/application/GetTokRecipientCoordinator.ts`                                                           | Reuse receipts/recovery/retirement                             | Переписывание не предполагается                       |
| `src/features/gateway-provider/main/adapters/output/GatewayRuntimeMappings.ts`                                                           | Чистый route отдельно от global writer                         | Ограниченное                                          |
| `src/features/agent-backend/main/application/createConfiguredHostTeam.ts`, `createdHostTeam.ts`                                          | Shared capture и registry identity                             | Сначала свежий parent                                 |
| `src/main/composition/resolveDefaultHostSelection.ts`, `prepareHostSelection.ts`, `buildHostProfile.ts`                                  | Existing startup и version consumer                            | Активный owner #982; не переписывать fallback/custody |
| `src/features/opencode-compatibility/`                                                                                                   | Public policy/parser reuse                                     | Один источник семантики                               |
| `packages/legacy-agent-host/src/composition/runtimeProfile.ts`, `runtimeSourceQualification.ts`, `src/management/profile.ts` внутри Host | Strict representation и единый admission                       | Минимальный coherent patch                            |
| Host `OpenCodeMemberProvider` / public provider factory                                                                                  | Actual version через готовый API                               | Не driver rewrite                                     |
| Host config/readiness/lifecycle internals                                                                                                | Existing API; только доказанный узкий gap                      | Владелец #982                                         |
| GetTok picker / Token Usage importer                                                                                                     | Identity и association                                         | Без нового UI/ledger                                  |

`HostGatewayRosterAdapter` — возможное имя, не обязательный новый class.
Если достаточно callback, использовать callback. Полный список изменяемых файлов
фиксируется после свежего integration merge.
Новый facade/service/factory/interface не создаётся для каждого callback.
UI diff по умолчанию отсутствует; допускается только доказанная identity/data
plumbing существующего picker/Usage. Независимый native-runtime defect — зависимость
#982, а не разрешение переписать driver или добавить второй execution path.

## 5. Этап C — обновить parent и проверить архитектурный кандидат

Подтянуть накопившийся #982 и dependency #1362 перед проверками.
Повторно просмотреть конфликты и отсутствие удалённого fallback.

Целевые детерминированные scenarios:

- Version: совместимый non-enumerated patch, minimum, prerelease, unknown generation,
  неподходящий engine/platform, binary/config change и retained checkpoint при
  изменившейся actual version/source.
- Identity: draft → saved → launch, per-project alias, чужой owner, удалённый member.
- Lifecycle: replay/lost ACK, cancel до/после dispatch, unknown stop, stop/restart,
  detach одного participant; crash после принятия Host command и до Desktop ACK
  сохраняет одну association и не запускает преждевременный retirement.
- Usage: retained source, bucket correction, отсутствие double counting.
- Architecture: public imports, один state/execution owner, отсутствие key leakage.

Использовать pinned Node/pnpm/TypeScript из актуального workspace.
Применимые canonical gates:

- `pnpm guard:source-file-size`.
- `pnpm guard:team-provisioning-architecture`.
- `pnpm typecheck:workspace`.
- Targeted tests затронутых capabilities, lint изменённых TypeScript-файлов и build.

Проверить script names после интеграции. Не ослаблять gates/fixtures/deadlines,
чтобы скрыть несовместимость. Не запускать несвязанный native-provider matrix
до готовности архитектурного кандидата.

## 6. Этап D — поздний Host + GetTok E2E и доказательства приёмки

Переиспользовать Desktop/GetTok native harness и финансовый oracle.
Новый framework не нужен. Только synthetic user/subscription/projects/upstream;
реальные платежи и пользовательские проекты не используются.

Зафиксировать Desktop integration SHA, GetTok SHA, runtime/engine/platform artifacts.
Harness доказывает фактический Host path; успех старого launcher не принимается.

Не строить новую native матрицу для каждого parser/replay/metadata случая.
Ниже указан минимальный уровень доказательства: deterministic contracts проверяют
точные отрицательные и recovery-сценарии; native E2E проверяет реальное соединение
Host, runtime, custody и GetTok. Это совместный набор доказательств, а не замена
живого запуска одними mocks. Переиспользовать existing proof можно только если
его product path не изменён; затронутую новую границу проверять на текущем кандидате.

| ID  | Сценарий                                                      | Требуемый результат                                                                                  | Минимальное доказательство                                                                  |
| --- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| E1  | GetTok lead + teammate, созданные через приложение            | Два managed key, правильные routes                                                                   | Реальный native Host + synthetic GetTok                                                     |
| E2  | Mixed team                                                    | Обычный participant сохраняет свой funding/provider                                                  | Тот же native harness, независимые наблюдаемые routes                                       |
| E3  | Saved-only → app restart → Launch                             | Модель/binding сохранены; до Launch нет inference                                                    | Lifecycle integration + реальный запуск сохранённого участника после app restart            |
| E4  | Main-managed Stop → Restart/Relaunch                          | Binding переиспользован; новая попытка с точной identity                                             | Lifecycle contracts + реальный Host relaunch через действие приложения                      |
| E5  | Main-managed Add / cancel / remove                            | Только свой member/attempt; unknown не объявлен stopped                                              | Lifecycle contracts для стадий cancel/stop; реальный Host add/remove одного участника       |
| E6  | Host принял launch, Desktop потерял ACK/перезапустился        | Та же association; saved binding сохранён, нет второго dispatch                                      | Existing deterministic crash/replay harness                                                 |
| E7  | Per-project launch                                            | Исходный funding owner и правильный execution context                                                | Identity/command-association integration; отдельная native матрица не нужна                 |
| E8  | Usage / correction / detach                                   | 3 → 5, retained history, нет дубля                                                                   | Metadata integration + existing финансовый oracle и Usage реального E1                      |
| E9  | Quota exhausted / invalid subscription                        | Серверный отказ новому dispatch; нет upstream/wallet fallback                                        | Synthetic server refusal на реальном Host dispatch                                          |
| E10 | Compatible patch / incompatible control / retained checkpoint | Нет patch allowlist; чужой checkpoint/source proof не принимается                                    | Реальный совместимый non-enumerated patch + deterministic negative/restore contracts        |
| E11 | Catalog / removed model                                       | Server-owned каталог, без автоматической подмены                                                     | Existing catalog contracts + проверка передачи выбранной модели                             |
| E12 | OS custody / request bounds                                   | Keychain и actual model/protocol/input/output assertions; inference probes проходят тот же admission | Реальная затронутая custody-граница выбранной платформы и request assertions native harness |

Native admission guard проверяется deterministic regressions для managed
create/restart/retry: отказ сохраняет действующий runtime и saved binding, не
блокирует ordinary routes/read/lookup/skip. В existing native E2E нужен один
ограниченный отрицательный вызов через фактическую native-границу с отказом,
неизменными participant/binding/generation и отсутствием upstream-запроса.
Receipt самого отказа допустим. Это не замена E9: server refusal подтверждается
отдельным настоящим Host-запросом и точным финансовым witness.

Все шесть исходных критериев сохраняются для поддержанного пути приложения:
отдельные ключи (E1), mixed routes (E2),
saved/restart (E3–E4), targeted lifecycle/recovery (E4–E6), правильный Usage (E8),
server refusal без wallet fallback (E9). E7/E10–E12 проверяют необходимые границы
identity, compatibility и custody, не расширяя функциональный scope.

Первым после этапа C может выполняться E1; он не закрывает E2–E12.
Начать с одной согласованной платформы. Другие платформы квалифицировать existing
lanes по требуемой поддержке и влиянию diff; Linux не доказывает Windows/macOS.
Не объявлять support вне фактически полученных platform proofs.

Queued/running/skipped/killed/old-SHA не являются PASS. Ожидание CI не останавливает
независимую source/review работу и не требует ручного перезапуска здоровых lanes.
После изменения product paths оценивать влияние и повторять затронутые proofs.

## 7. Завершение будущей реализации

- Нет второго launcher, vault, roster, billing или Usage ledger.
- Host обслуживает scope без legacy fallback.
- Compatibility определяется existing contract и proofs, не local patch whitelist.
- E1–E12 имеют actual evidence указанного уровня на проверенной композиции исходников.
- Критические findings исправлены и перепроверены.
- Diff к актуальному parent не возвращает удалённые механизмы.
- В PR разделены inherited dependency и собственный bridge.
- Product readiness не выводится из types/docs checks.
- Собственный PR направлен в main, нужные dependencies уже включены,
  required checks и критические замечания проверены на актуальном HEAD.

План публикуется до продуктовых изменений. Завершение всей задачи требует
реализации, фактических доказательств, повторного review и разрешённого merge;
невыполненные dependency/runtime gates явно отмечаются и не считаются PASS.
