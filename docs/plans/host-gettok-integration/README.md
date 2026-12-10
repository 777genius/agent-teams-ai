# Host + GetTok: повторное использование и совместимость runtime

Статус: **реализация и исправления объединены; полный native E2E
и merge qualification не подтверждены**. Дата: 10 декабря 2026.
Источник текущего продолжения: [`13f860d5ea5b15398b50844582f11f6fe8ecb54e`](https://github.com/777genius/agent-teams-ai/commit/13f860d5ea5b15398b50844582f11f6fe8ecb54e).
Включён свежий Host `bf60412f7904447f3bd0a20fa3e002b50cf4e25e`; ранее включённый
Desktop/GetTok `a0eae9bb1b48e3dc77d29905545c1c736ca773eb` уже merged в main.
Их исходники объединены в собственном [PR #1372](https://github.com/777genius/agent-teams-ai/pull/1372);
ветки владельцев #982/#1362 не изменялись.

Сохранение funding, отмена/восстановление draft, исходная Host command/source identity,
connection custody и позднее завершение Create проверены локальными регрессиями.
Точные результаты, воспроизведённые проблемы и E1–E12 находятся в
[актуальной qualification record](../../validation/host-gettok-integration.md).
Host producer и целевые строгие проверки Main/installer и Desktop E2E прошли;
полная Root TS7 прервана с exit 137 без диагностики компилятора. AF_UNIX/D-Bus остаются недоступны,
поэтому реальный joined native E2E не объявляется успешным.
Финальный merge собственного PR — в main при выполнении условий
[IMPLEMENTATION.md](IMPLEMENTATION.md); ожидание CI не заменяет локальную работу.

После продуктового review PR переводится из Draft в Ready for review: существующий
CI выбирает полную Host-матрицу этого стека только для non-draft PR.
Открытые проверки и dependency gates остаются условиями финального merge.

Порядок чтения:

1. Этот документ: решения, владельцы, границы и оценка.
2. [IMPLEMENTATION.md](IMPLEMENTATION.md): этапы, файлы, обновление стека и приёмка.
3. [REVIEW.md](REVIEW.md): фактически выполненные раунды ревью и проверки документа.
4. [Проверки реализации](../../validation/host-gettok-integration.md): выполненные
   проверки, исходные SHA и ещё открытые условия приёмки.

## 1. Цель и указания владельца

Пользователь выбирает GetTok и модель в существующем picker; новый Host запускает
lead и teammate с их собственными managed credentials. Сохранение, запуск,
restart, recovery, удаление и Usage используют существующих владельцев.

Принятые направления задачи:

- Host — единственный целевой путь исполнения. Не возвращать удаляемый в #982
  legacy fallback и не создавать отдельный GetTok launcher.
- Сохранить готовые GetTok connection, recipient, credential, funding, Usage и UI.
- Убрать необходимость вручную дописывать каждый совместимый patch-релиз runtime
  в несколько Desktop/Host allowlists.
- Поддерживать весь разрешённый GetTok каталог в пределах существующего
  совместимого runtime/протокола, а не одну тестовую модель.
- Сначала архитектура и несколько раундов ревью; затем актуальная композиция
  исходников и минимальная реализация; живые агенты и совместный E2E — после этого.
- Другой агент продолжает #982, в том числе удаление fallback. Его runtime/provider
  реализацию не переписывать параллельно.
- Пользователь разрешил реализацию, исправление критических замечаний и merge
  собственного PR. Ветки #982/#1362 остаются у их владельцев.
- План и завершённое review документа не доказывают работающий продукт,
  совместимость версий или успешный Host + GetTok E2E.

«Все версии» означает все версии, допускаемые существующим контрактом адаптера,
платформой, поставленным engine и проверками выбранного маршрута. Неизвестный
breaking protocol не становится поддержанным из-за совпадения major-version.

## 2. Исторический baseline и приоритет источников

Следующая таблица сохраняет исходное обследование 6 декабря. Актуальные
включённые SHA и доказательства указаны в статусе выше и qualification record;
исторические statements о состоянии зависимостей не являются текущими gates.

| Источник                                                                                | Обследованный SHA / роль                                                  |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [Desktop #982](https://github.com/777genius/agent-teams-ai/pull/982)                    | `630209bd1cbd8357f4e8c2dcf48aa2e1aa6b8334`; родитель стека                |
| [Desktop GetTok #1362](https://github.com/777genius/agent-teams-ai/pull/1362)           | `4465d8edf9bb539cc245f6eb3816c069baf93999`; отдельная sibling-зависимость |
| [Platform #78](https://github.com/agent-teams-ai/agent-teams-platform/pull/78)          | `51a25eb6bbd2cb921ed421c2609947a60271272f`; native subscription scope     |
| [GetTok #13](https://github.com/get-tok/get-tok/pull/13)                                | `50793f6350ccd7afcd177696db90f854aa218701`; серверный E2E fixture         |
| [Feature standard](../../FEATURE_ARCHITECTURE_STANDARD.md)                              | нормативные process boundaries и public entrypoints                       |
| [Provisioning standard](../../team-management/team-provisioning-target-architecture.md) | композиция, узкие порты, один владелец состояния                          |

SHA — свидетельство обследования, не требование держать старый parent.
Исходный аудит и его immutable ссылки относятся к предыдущим SHA. Оба новых
Desktop parent включены в нашу ветку commit `19488091bec97295ecbe3f621225b175ce198d97`.
Они изменили CI/tests и native E2E diagnostics; removal legacy fallback в этих
обновлениях ещё не опубликован. Ветки их владельцев не изменялись.
На обследованном #982 fallback ещё присутствует. Сообщённое владельцем его удаление
учитывается как направление параллельной работы, а не уже проверенный commit.

Старый [gateway-план](../gateway-provider-per-teammate-plan.md) исключал lead и
subscription flow. Новая [native GetTok реализация](https://github.com/777genius/agent-teams-ai/blob/76d2cdbdf9c1decbb4cebacb9915c6384ef6347d/docs/validation/gettok-native-desktop.md)
уже расширяет managed GetTok на lead + teammate через OpenCode. Этот план соединяет
это расширение с Host; generic gateway scope не расширяется заново.

## 3. Подтверждённые точки повторного использования

| Факт                                                        | Минимальная работа                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------ |
| Host Create/Create-config обходят прежний provisioning      | Подключить GetTok к Host preparation                         |
| Gateway connection/recipient/credential owners уже отделены | Использовать их public API                                   |
| Host registry хранит исходные names и immutable IDs         | Проверить existing binding через registry                    |
| Gateway recovery читает старые файлы roster                 | Подключить Host reader к существующему порту                 |
| Старый OpenCode helper пишет global provider artifact       | Отделить нейтральный route mapping от применения Host config |
| Usage сохраняет launch-time source и session association    | Добавить фактические Host session/generation                 |
| Общая compatibility feature принимает широкий stable V1     | Устранить более узкие дублирующие enums/allowlists           |
| V2 разделяет native CLI и qualified engine                  | Сохранить runtime-owned contract и platform qualification    |

Источники:

- [Host Create](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/src/main/ipc/teams.ts#L1796-L1814)
  и [gateway wiring](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/src/main/index.ts#L1928-L1940).
- [Connection resolution](https://github.com/777genius/agent-teams-ai/blob/76d2cdbdf9c1decbb4cebacb9915c6384ef6347d/src/features/gateway-provider/main/application/GatewayProviderService.ts#L548-L593).
- [Host registry](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/packages/legacy-agent-host/src/team-registry/TeamRegistry.ts#L124-L148).
- [Gateway ports](https://github.com/777genius/agent-teams-ai/blob/76d2cdbdf9c1decbb4cebacb9915c6384ef6347d/src/main/services/gateway/composeGatewayProviderRuntime.ts#L41-L47)
  и [global artifact mapping](https://github.com/777genius/agent-teams-ai/blob/76d2cdbdf9c1decbb4cebacb9915c6384ef6347d/src/features/gateway-provider/main/adapters/output/GatewayRuntimeMappings.ts#L115-L141).
- [Usage association](https://github.com/777genius/agent-teams-ai/blob/76d2cdbdf9c1decbb4cebacb9915c6384ef6347d/src/main/services/gateway/GatewayRunMetadataStore.ts#L178-L229).
- [Общая version policy](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/src/features/opencode-compatibility/core/domain/generation.ts)
  и [Host source qualification](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/packages/legacy-agent-host/src/composition/runtimeSourceQualification.ts).
- [V2 native/engine contract](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/src/features/opencode-compatibility/core/domain/openCodeV2Contract.ts).

## 4. Один владелец каждой ответственности

| Ответственность                                     | Сохраняемый владелец                             | Допустимая адаптация                          |
| --------------------------------------------------- | ------------------------------------------------ | --------------------------------------------- |
| Login, grant, каталог, quota, settlement            | GetTok / существующий native client              | Существующий server contract                  |
| Connection, recipient receipt, managed key, binding | Gateway/GetTok feature                           | Входная identity и вызов при Host preparation |
| Saved Team/Member и execution identity              | Host registry/roster/project context             | Reader в существующий gateway-порт            |
| Version/generation support                          | Существующий compatibility/runtime contract      | Одна политика вместо дублирующих списков      |
| Config/account capture и model readiness            | Host provider preparation                        | Маршрут до capture/proof                      |
| Launch/replay/restart/stop/removal                  | Host lifecycle/provider implementations          | Факты для gateway metadata                    |
| История расхода                                     | Existing Token Usage и gateway metadata/importer | Host session association                      |
| Wiring разных features                              | Desktop app shell                                | Малые адаптеры через public entrypoints       |
| Picker/card/header indicator                        | Существующий GetTok renderer/UI                  | Host identity без нового setup flow           |

Host package не импортирует Electron feature internals. App shell не deep-imports
чужой feature. Новый порт появляется только при необходимой границе;
существующие `isMemberSaved`, `configurationOperation` и metadata API проверяются
раньше, чем вводится новый объект.
Для одного потребителя использовать функцию/callback. Новый interface/class
оправдан необходимой dependency boundary или реальными implementations;
отдельные facade, service, factory и DTO для каждой связи не требуются.

Временная подготовка переносит только проверенную исходную team/member identity,
execution context, runtime/model, binding/source и credential reference.
До первого возможного dispatch existing metadata/receipt связывает source с уже
созданной исходной Host command/admission identity. Replay этой команды использует
ту же association, а не второй случайный snapshot. Фактические launch/generation/
session дополняются после создания и восстанавливаются по исходной команде при
потерянном ACK; сопоставление по времени или имени не является доказательством.
Новая постоянная «универсальная launch database» не нужна.
Секрет остаётся в существующей private custody; публичный roster/renderer/receipt
не становятся хранилищем ключа.

Reference из Electron Main vault сам по себе не является доступным Host credential
или authority. До реализации в карте owners фиксируется конкретный private
preparation/capture entrypoint: existing GetTok/Main owner разрешает точный ключ,
existing Host/native configuration custody owner принимает его до capture.
Публичные registry/management/launch DTO и replay receipts содержат только
non-secret identity/reference. Если актуальный parent не предоставляет нужную
границу, это узкий явно записанный contract gap, а не разрешение на новый vault,
secret-bearing public DTO или импорт Electron service в Host.

## 5. Совместимость без patch allowlists

### Три разных понятия

| Понятие                                  | Назначение                                                  |
| ---------------------------------------- | ----------------------------------------------------------- |
| Фактическая версия и binary identity     | Диагностика, source capture, fingerprint, checkpoint/replay |
| Generation / protocol contract адаптера  | Формат config, запросов/ответов и lifecycle                 |
| Точный engine/artifact qualification pin | Воспроизводимая поставка, платформа и E2E evidence          |

Убираем дублирующий продуктовый gate «только две конкретные patch-версии».
Точные версии остаются в fingerprint, runtime lock, archive hash и E2E receipt.
Нельзя объявить фактическую 1.19.5 версией 1.19.4 ради старого enum.

### Использование уже готовой политики

`classifyNativeVersion` уже распознаёт stable V1 начиная с 1.16.0.
Это существующий contract floor, не новый список в GetTok. V2 получает range и
qualified engine из опубликованного runtime contract.

Поставленный [provider package](https://github.com/777genius/agent-teams-ai/blob/1bead1734ec6d8e274d3b72a2486d93d7c72bff9/vendor/provider-migration/probes-0ab3f0af/source-receipt.json)
уже принимает строковую actual V1 version с проверкой stable V1 и minimum minor;
его checkpoint digest сохраняет эту версию. См.
[V1 driver config](https://github.com/agent-teams-ai/old-provider-implementations/blob/0ab3f0afaef9b1030cacba8a2ee2a552f428dab8/packages/provider-implementations/src/features/provider-session-implementation/adapters/opencode-protocol/v1-driver-config.ts)
и [factory](https://github.com/agent-teams-ai/old-provider-implementations/blob/0ab3f0afaef9b1030cacba8a2ee2a552f428dab8/packages/provider-implementations/src/features/provider-session-implementation/adapters/opencode-protocol/v1-driver-factory.ts).
Новый donor PR или переписывание driver заранее не требуются.

План изменения:

1. Проверить consumers на пути discovery → startup profile → management →
   readiness → launch/restart, включая schema и provider factory.
2. Использовать существующие parser/classification и runtime contract.
3. Исправить representation фактической версии, где patch enum ошибочно подменяет
   compatibility policy; сохранить strict syntax/generation validation.
4. Сначала использовать существующий public compatibility export. Если фактическим
   Desktop/Host consumers иначе нужны отдельные продуктовые allowlists, выделить
   только необходимый pure predicate/parser в public subpath существующего Host
   package, например `./runtime-compatibility`; Desktop facade использует его.
   `runtimeSourceQualification` остаётся authority проверки captured bytes/proofs.
   App shell связывает V2 policy с existing runtime.lock/artifact/platform inputs;
   Host проверяет captured selection своим механизмом. Не переносить всю
   compatibility feature, V2 contract, UI или orchestration ради унификации.
   Новый package/parser/service не нужен. Если свежий parent уже дал эквивалентный
   public export, переиспользовать его.
5. Для V1 передать factory фактическую измеренную native CLI version. Для V2
   `nativeCli.version` сохраняет версию selector CLI, а `protocolRevision`/
   `embedded.version` — реальный qualified executing engine. Не подменять engine
   версией CLI. Сохранить config/account/source/platform/model readiness proofs.
6. Оставить тестовые бинарники и executing engine pinned для воспроизводимости.

Это не добавление 1.19.5 в новый Set и не замена enum на любую строку.
Range выбирает кандидата; existing contract/readiness допускают конкретный запуск.
Встроенная проверка public provider factory остаётся contract assertion,
а не второй редактируемой продуктовой allowlist.

| Состояние                                                                     | Поведение                                                  |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Совместимый stable V1, обязательные proofs есть                               | Тот же Host route без patch whitelist                      |
| V2 в опубликованном range, есть подходящий qualified engine/platform artifact | Существующий V2 owner/contract                             |
| Модель/connection не готовы                                                   | Явная причина и действие для исправления выбора            |
| Неизвестная generation, prerelease, missing capability                        | Отказ конкретному runtime; без legacy fallback             |
| Binary/config/account/model изменились после capture                          | Штатное новое разрешение; старый proof не переиспользовать |
| Подписка недействительна/исчерпана                                            | Серверный отказ; без wallet/ordinary-provider fallback     |

Общая CLI compatibility не доказывает пригодность оплаченного GetTok dispatch.
Сохраняются purchased request bounds, поддерживаемый wire protocol и assertions
реального запроса из native subscription profile.
Version probe не отправляет скрытый платный inference.
Если model-readiness probe выполняет inference, до отправки к нему применяются
те же existing admission/source/request bounds; он не получает особый бесплатный
или неучтённый путь.

Совместимость нового patch для нового запуска не разрешает повторно использовать
checkpoint/config proof другой actual version или source. Existing compatibility
digest и restore policy должны явно принять retained checkpoint либо вернуть
штатный отказ; общий version range не заменяет эту проверку.

В этой работе не расширяется Codex/Claude/Gemini protocol policy. Их permissive
string type сам по себе не доказывает совместимость. Для OpenCode используется
public factory поставленного package; только доказанный public API gap становится
узким вопросом владельцу #982.

## 6. Identity, preparation и lifecycle

### Identity и saved-only

Host registry подтверждает existing binding по owner/context и team/member identity.
Per-project execution не создаёт нового финансового владельца.
Names не заменяют проверку immutable IDs; отдельный alias registry не нужен.

Saved-only может сохранить уже полученный managed binding, но не вызывает
spawn/inference и не создаёт running session. При Launch заново проверяются
текущие разрешения, точная модель и сохранённый binding.

### Подготовка до capture

Existing resolver проверяет connection/model и получает конкретный credential.
Чистые mapping-функции формируют route; Host provider owner применяет окончательную
config до readiness и фиксации launch.

Старый global writer не вызывается автоматически ради reuse. Он допустим только
при доказанном совпадении с источником, который Host штатно captures, независимости
member namespaces и сохранении custody. Предпочтителен готовый private Host path.

### Lifecycle

В таблице create/add/restart/relaunch означают поддержанные действия приложения;
ограничение соответствующих автоматических native-команд описано в §8.

| Событие                              | Требуемый результат                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| Create / saved-only                  | Один binding на recipient; roster остаётся у Host                                          |
| Launch / live add                    | Собственный route/key каждого GetTok participant; source до dispatch                       |
| Повтор command / неизвестный ACK     | Исходное намерение и receipt, без второго платного запуска                                 |
| Новый restart/relaunch               | Новая текущая проверка; выбранная модель и принадлежность сохранены                        |
| Cancel до запуска                    | Закрыть только заведомо не начавшуюся попытку                                              |
| Cancel/Stop после возможного запуска | Unknown до подтверждения runtime owner                                                     |
| Обычный Stop                         | Завершить исполнение; сохранить binding saved participant                                  |
| Detach / removal                     | Свой binding; key retirement через existing recipient owner после завершения использования |
| Recovery                             | Saved Host roster защищает binding; unreadable отличается от absent                        |
| Disconnect / смена connection        | Существующие owner operations и receipts                                                   |

Recovery и roster mutation используют существующую сериализацию.
Не добавлять TTL удаления binding или новый global lock/reconciliation service.
Bridge не вводит собственную state machine, polling или recovery loop: он
связывает факты existing Host command/result и gateway metadata owners.
Новое persisted field допускается только если текущие receipts не содержат
необходимой correlation; существующие состояния и гарантии не дублируются.

### Usage

До dispatch сохранить `gatewayUsageRef`, funding source, исходную принадлежность
и correlation с исходной Host command/admission в existing metadata owner.
Тот же command повторно использует association. После ACK добавить фактические
Host session/generation; после crash/lost ACK восстановить их через ledger/result
той же Host-команды, без второго snapshot или платного dispatch.
Correction bucket 3 → 5 заменяет значение, а не даёт 8.
CLI estimate не суммируется второй раз с gateway facts.

Новый binding не переписывает source старой session. Исчезновение discovery row
не доказывает stop; недоступная аналитика остаётся неполной, а не нулевой.
Сохраняется текущая source/day/model детализация; exact task/project billing
в эту работу не входит.

## 7. UI и каталог

Сохраняются picker, общая subscription card и header indicator.
GetTok выбирает funding/connection; OpenCode остаётся runtime.
Новый `TeamProviderId='gettok'`, выбор Host и дополнительный setup screen не нужны.
Базовый объём нового UI — ноль. Допустима только необходимая передача Host identity
или existing read model; самостоятельный frontend-этап не планируется.

Любая текущая модель из разрешённого server catalog допускается при совместимых
runtime/protocol и request bounds. Тестовая модель не становится product whitelist.
Недоступная saved model не заменяется автоматически другой моделью, подпиской
или источником оплаты.

## 8. Scope и защита от усложнения

Входит: адаптация existing GetTok/Host owners; устранение дублирующих OpenCode
version gates; save/start/restart/stop/removal/Usage; поздний joined synthetic E2E.

**Поддерживаемая граница запуска.** Создание, добавление, запуск, restart и relaunch
GetTok-участников выполняются через существующие действия приложения и
Main → Host preparation. Runtime остаётся новым default Host. Автоматические
native-команды, которым нужен новый managed запуск, — create, restart или retry, —
должны отклоняться существующим native owner до изменения участника, его runtime
или выделения execution identity. Проверяется итоговый route конкретной операции,
а не наличие GetTok в команде. Native read/lookup/skip и ordinary routes сохраняются.
Полная автоматическая GetTok orchestration через native tools в эту итерацию
не входит: она требует отсутствующего сейчас Host → Main admission-контракта.
Второй provisioning или обход managed credential ownership не добавляется.

Вне работы: Paddle/криптопровайдеры, реальные платежи, новый billing/vault/roster/
Usage ledger, универсальный provider framework, широкая переработка native
drivers, сложная миграция пользователей и все независимые ошибки #982.

### Разрешённые семейства продуктовых изменений

| Область                                                                            | Разрешённое изменение                                                   | Граница                                                                        |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `src/main/services/gateway/`                                                       | App-shell callbacks, Host roster reader, existing metadata association  | Без второго launcher, store, lock или reconciler                               |
| `src/features/gateway-provider/`                                                   | Public resolver/receipt reuse и минимальная необходимая адаптация входа | Без новых billing, recipient или credential owners                             |
| `src/features/agent-backend/`                                                      | Подготовка member route и передача existing lifecycle facts             | Без второго provisioning и новой state machine                                 |
| `src/main/composition/`, app-shell wiring                                          | Связать готовые public entrypoints и compatibility inputs               | Только wiring; без переноса бизнес-логики в shell                              |
| `src/features/opencode-compatibility/`, existing Host profile/management consumers | Убрать patch gates, которые уже сужают разрешённый контракт             | Без переноса всей feature, нового protocol/engine или provider framework       |
| Host private config/readiness entrypoint                                           | Только конкретный gap, зафиксированный в A2 по свежему parent           | Не переписывать custody или native driver; независимые дефекты остаются у #982 |
| Existing picker/Usage consumers                                                    | Только доказанно необходимая identity/data plumbing                     | По умолчанию без UI diff, без новой настройки/экрана/провайдера                |

Пути обозначают владельцев, а не разрешение редактировать всё семейство.
Перед кодом зафиксировать конкретные entrypoints и изменяемые файлы.
Конкретный путь через existing artifact writer и Host configuration capture
зафиксирован в [решении A2](IMPLEMENTATION.md#решение-a2-по-повторному-source-review).
Его фактическая native source/credential continuity ещё требует проверки;
план не выдаёт source review за успешный запуск.

Ограничения:

- Один execution owner — Host; удалённый fallback не восстанавливать.
- Reuse через public API; не копировать class/file в Host.
- Выделять функцию при конкретной зависимости или нужных callers.
- Не создавать интерфейсы/classes/каталоги «на будущее»; сначала callbacks
  существующих портов.
- Не добавлять вторые datastore, reconciliation loop, state machine или
  универсальный compatibility layer.
- Независимый native-runtime дефект записывать как зависимость родителя;
  не включать его исправление в bridge под видом integration cleanup.
- Сохранить deadlines, required checks, 800-line/legacy-file и provisioning ratchets.
- Использовать existing test harness; расширять только затронутые сценарии.

## 9. Оценка

Добавленные/существенно изменённые рукописные строки; vendor, generated, lockfiles
и механический перенос не считаются новой реализацией.
Это предварительный резерв, а не целевой размер diff или обещание написать столько
кода. Верхняя оценка учитывает ещё не подтверждённые gaps; после A2 она пересчитывается.

| Часть                                                     |                   Production LOC |       Tests LOC |
| --------------------------------------------------------- | -------------------------------: | --------------: |
| Identity/roster/saved recovery                            |                          250–450 |         250–450 |
| Connection/model/private config preparation               |                          400–800 |         250–450 |
| Lifecycle/retirement/Usage                                |                          350–700 |         350–650 |
| Composition / необходимая identity plumbing               |                          200–350 |         150–250 |
| Сведение OpenCode compatibility к существующему контракту |                          300–700 |         300–600 |
| **Всего**                                                 |                  **1 500–3 000** | **1 300–2 400** |
| **Весь добавочный объём**                                 | **2 800–5 400 вместе с тестами** |                 |

Прежний bridge-only ориентир: 1 200–2 300 production + 1 000–1 800 tests.
Последняя строка учитывает новое уточнение владельца о version policy.
Повторное использование compatibility owner может уменьшить этот резерв.
Отдельного бюджета на новый UI нет. После выбора concrete private capture
entrypoint пересчитать непересекающиеся изменения: новый код, изменённые строки,
механический перенос и тесты. Wiring, уже учтённый в identity/preparation/lifecycle,
не считать повторно. Цель — минимальный связующий diff, сохраняющий все критерии
приёмки; снижение оценки без проверки актуальных исходников не заявляется.

| Оценка                             | Значение                                                         |
| ---------------------------------- | ---------------------------------------------------------------- |
| Сложность архитектурной адаптации  | 6/10                                                             |
| Полный lifecycle + E2E             | 7/10                                                             |
| Уверенность в общем LOC            | 6/10; version-policy части отдельно 5/10 до свежего parent       |
| Уверенность в разделении owners    | 8/10 по source review                                            |
| Ожидаемая надёжность после приёмки | 8/10 как инженерная цель; текущая совместная цепочка не измерена |

Новый protocol/engine при доказанной необходимости оценивается отдельно, а не
добавляется молча в bridge. Баллы не являются PASS или процентом готовности.

### Фактический объём первого продуктового checkpoint

Измерен diff `19488091..b42030f7` — только свои изменения поверх включённых
зависимостей; код #982/#1362 в эти числа не входит.

| Категория                  | Файлов | Добавлено | Удалено |
| -------------------------- | -----: | --------: | ------: |
| Product source/config      |     54 |     2 435 |     247 |
| Tests                      |     24 |     3 253 |      52 |
| Existing native harness/CI |     10 |       731 |      98 |
| Documentation              |      3 |       125 |       6 |

Это Git churn, а не число новых алгоритмов: product-строка включает механический
перенос двух существующих UI helpers/views в существующие соседние файлы и
изменённые строки. Продуктовая часть укладывается в исходный резерв; тестовая
превысила его из-за обнаруженных lifetime/replay/context границ. Не сокращать реальные
отрицательные проверки ради исходной оценки и не увеличивать product scope ради неё.

После R12 и native admission guard собственный кандидат относительно того же
dependency commit содержит **2 511 добавленных / 261 удалённую product-строку**
в 63 файлах; tests — **3 938 / 55** в 27 файлах; existing harness/CI — **1 006 / 117**
в 11 файлах. Net product growth — **2 250 строк**, без dependency-кода.
Дополнительная native product-часть использует существующие compiler/fence/callback,
а большая часть прироста после первого checkpoint — проверка запрета до эффектов
и один настоящий MCP-сценарий в existing harness. Эти числа — измерение исходников
после review, не доказательство успешного runtime E2E.
