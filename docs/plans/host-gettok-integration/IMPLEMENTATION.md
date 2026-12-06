# Host + GetTok: порядок реализации и приёмка

Продолжение [архитектурного плана](README.md).
Текущий stacked Draft PR — только документация. Ни один будущий этап ниже
не считается выполненным из-за наличия текста или инженерного review.

## 1. Работа с движущимся #982

### Ветка и границы записи

- Родитель: `feat/provider-migration-stage-1` / [#982](https://github.com/777genius/agent-teams-ai/pull/982).
- Docs-ветка: `docs/host-gettok-compatibility-plan`.
- Sibling: `feat/gettok-native-subscriptions` / [#1362](https://github.com/777genius/agent-teams-ai/pull/1362).
- Писать только в свою ветку/checkout. Не перемещать ветки #982/#1362 и не менять
  рабочие файлы/checkout другого агента.
- Текущий docs diff: только `docs/plans/host-gettok-integration/`.
- Следовать актуальному владельцу capability; не возвращать исчезнувший legacy
  class ради устаревшего line-level плана.

### Checkpoints обновления

Во время активной реализации сверять parent и sibling:

1. В начале сессии и перед выбором изменяемых файлов.
2. После каждого архитектурного этапа.
3. Не реже раза за 30 минут продолжительной активной работы.
4. Перед push и перед формированием tests/E2E кандидата.
5. После существенного замечания или смены владельца интерфейса.

Это checkpoints текущей работы, не обещание фонового мониторинга после завершения
документационного PR.

Фиксировать full SHA/base/ancestry и изменения owners. При движении parent читать
пересекающийся diff и обновлять свою ветку обычным merge. Не форсировать чужой HEAD.

Удалённый родителем fallback не должен вернуться при merge sibling.
В конфликте сохраняется Host execution owner; GetTok подключается к нему.
«Оставить обе реализации» не является решением.

### Включение #1362

Сейчас #1362 — источник анализа; его продуктовый код не входит в docs PR.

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
- Общая pure policy — public subpath existing Host package; Desktop facade
  использует его, app shell связывает runtime-lock/platform inputs. Host source
  qualification остаётся authority, импорт Electron feature в Host не появляется.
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

Выход: общий набор identity/owners для всего lifecycle и recovery.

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

## 6. Этап D — поздний Host + GetTok E2E

Переиспользовать Desktop/GetTok native harness и финансовый oracle.
Новый framework не нужен. Только synthetic user/subscription/projects/upstream;
реальные платежи и пользовательские проекты не используются.

Зафиксировать Desktop integration SHA, GetTok SHA, runtime/engine/platform artifacts.
Harness доказывает фактический Host path; успех старого launcher не принимается.

| ID  | Сценарий                                                             | Результат                                                                                            |
| --- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| E1  | GetTok lead + teammate                                               | Два managed key, правильные routes                                                                   |
| E2  | Mixed team                                                           | Обычный participant сохраняет свой funding/provider                                                  |
| E3  | Saved-only → app restart → Launch                                    | Модель/binding сохранены; до Launch нет inference                                                    |
| E4  | Stop → Restart/Relaunch                                              | Binding переиспользован; новая попытка с точной identity                                             |
| E5  | Add / cancel / remove                                                | Только свой member/attempt; unknown не объявлен stopped                                              |
| E6  | Host принял launch, Desktop потерял ACK/перезапустился               | Та же попытка и одна source association; saved binding сохранён, нет второго dispatch                |
| E7  | Per-project launch                                                   | Исходный funding owner и правильный execution context                                                |
| E8  | Usage / correction / detach                                          | 3 → 5, retained history, нет дубля                                                                   |
| E9  | Quota exhausted / invalid subscription                               | Серверный отказ новому dispatch; нет upstream/wallet fallback                                        |
| E10 | Compatible patch / incompatible control / retained checkpoint        | Нет patch allowlist; новый patch не разрешает чужой checkpoint/source proof                          |
| E11 | Catalog / removed model                                              | Server-owned каталог, без автоматической подмены                                                     |
| E12 | OS custody / request bounds, включая compatible non-enumerated patch | Keychain и actual model/protocol/input/output assertions; inference probes проходят тот же admission |

Первым после этапа C может выполняться E1; он не закрывает E2–E12.
Начать с одной согласованной платформы. Другие платформы квалифицировать existing
lanes по требуемой поддержке; Linux не доказывает Windows/macOS.

Queued/running/skipped/killed/old-SHA не являются PASS. Ожидание CI не останавливает
независимую source/review работу и не требует ручного перезапуска здоровых lanes.
После изменения product paths оценивать влияние и повторять затронутые proofs.

## 7. Завершение будущей реализации

- Нет второго launcher, vault, roster, billing или Usage ledger.
- Host обслуживает scope без legacy fallback.
- Compatibility определяется existing contract и proofs, не local patch whitelist.
- E1–E12 имеют actual evidence на указанной композиции исходников.
- Критические findings исправлены и перепроверены.
- Diff к актуальному parent не возвращает удалённые механизмы.
- В PR разделены inherited dependency и собственный bridge.
- Product readiness не выводится из types/docs checks.

Текущий docs PR завершается опубликованным планом, фактическим review журналом,
проверкой формата/ссылок и подтверждением изменения только Markdown.
