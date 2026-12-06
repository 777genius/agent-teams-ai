# Host + GetTok: журнал ревью плана

Первые R1–R10 относятся к плану и границам; R11 и далее — к реализации.
Ни review документа, ни компонентные проверки не подтверждают native E2E,
формальный GitHub APPROVED или готовность #982/#1362 к merge.

## Baseline

- #982: `1bead1734ec6d8e274d3b72a2486d93d7c72bff9`.
- #1362: `76d2cdbdf9c1decbb4cebacb9915c6384ef6347d`.
- Ветка: `docs/host-gettok-compatibility-plan`.
- Публикуются только README.md, IMPLEMENTATION.md и этот журнал.

## Выполненные проходы

### R1 — исходники и первый проект

Прочитаны root/delivery/feature/provisioning instructions, актуальные PR refs,
Host Create/registry/startup и GetTok resolver/roster/metadata/picker.
Проверены существующие generation/V2 contract/source qualification.

Проект уточнён по source review:

- Identity подтверждается Host registry; новый alias registry не нужен.
- GetTok binding уже отделён от TeamCreateRequest; новые subscription fields
  в Host roster не нужны.
- Чистый route mapping отделяется от global-writer mutation.
- Обычный Stop сохраняет saved binding.
- Общая compatibility policy и pinned V1 factory уже поддерживают широкий V1;
  новое добавление patch в allowlist не является решением.
- Архитектура и свежая композиция кода предшествуют live-agent E2E.
- Удаление fallback другим агентом учитывается как направление; на обследованном
  SHA оно ещё не объявлено выполненным.

Первая опубликованная ревизия: `b5e5e9cb49bbd0ff58d293ae2a921880878a18ed`.
Stacked Draft PR: [#1372](https://github.com/777genius/agent-teams-ai/pull/1372).

### R2 — независимое review runtime compatibility

Проверен полный первый текст. P1 не найдено; два P2:

1. Общая фраза «actual version в factory» смешивала V1 native CLI и V2 executing
   engine. Разделены `nativeCli.version` и qualified `protocolRevision`/
   `embedded.version`.
2. Не был однозначно выбран владелец общей pure policy. Зафиксирован public subpath
   existing Host package, Desktop facade, отдельная Host source authority и
   app-shell привязка runtime-lock/platform.

Дополнительно усилены actual paid request bounds и admission для inference probes.
Driver guard остаётся contract assertion; provider rewrite не добавлен.

### R3 — независимое review GetTok lifecycle и dependency stack

Проверен полный первый текст. P1 не найдено; три P2:

1. Наличие #1362 в main ошибочно могло считаться наличием в кандидате от #982.
   Теперь проверяются actual integration tree, merge/squash и нужные owners.
2. Command correlation откладывалась до launch ACK. Теперь existing source
   association фиксируется с исходной Host command до dispatch; replay не создаёт
   второй snapshot. Добавлен crash/lost-ACK witness.
3. Main vault reference мог быть ошибочно принят за доступный Host secret.
   Добавлено обязательное именование private delivery/capture entrypoint и
   явный узкий contract gap при его отсутствии.

### R4 — независимое review scope и последовательности

Другой reviewer повторно выявил два P2 из R3: source/command correlation и
main-versus-candidate dependency inclusion. Новых независимых P1 не найдено.
Дополнительно добавлен retained-checkpoint witness при смене actual version/source:
совместимый patch не разрешает автоматически использовать старый proof.

### R5 — авторский проход исправлений и упрощения

Все пять уникальных P2 из R2–R4 исправлены в README/IMPLEMENTATION.
Не добавлены новые сервисы, packages, storage или отдельный protocol framework.
Будущие live-agent проверки остаются после архитектуры и обновления родителя.

Проверенная первыми независимыми проходами ревизия:

| Файл              | SHA-256 первого текста                                             |
| ----------------- | ------------------------------------------------------------------ |
| README.md         | `47d0333bdb9b7677bcc87de8dc45f4fef6e226d318053534f14dbcbc71947982` |
| IMPLEMENTATION.md | `d8ec2c6cdd0fd1058741389bdba5b2c67a522aed518e716114e6f108ce10ab9e` |

Исправленный текст опубликован как
`662fe542391f926d06ddeb91e2da48c1c3a9c8e7` и прошёл повторные R6–R8.

### R6 — повторное независимое review совместимости

Reviewer R2 перечитал исправленные разделы и их взаимодействия.
Оба его P2 закрыты. Проверены actual CLI/engine separation, единая pure policy,
source authority, request bounds/inference probes и retained checkpoints.
Новых P1/P2 в пределах прохода не обнаружено.

### R7 — повторное независимое review lifecycle

Reviewer R3 перечитал stack, custody, lifecycle/Usage и acceptance.
Все три его P2 закрыты. Подтверждены одна association до dispatch, replay по
исходной команде, actual-candidate dependency inclusion и private delivery gate.
Новых P1/P2 в пределах прохода не обнаружено.

### R8 — повторное независимое review scope

Reviewer R4 полностью перечитал README/IMPLEMENTATION.
Два повторных P2 и checkpoint-уточнение закрыты; новых P1/P2 и существенного
расширения scope не обнаружено. Вторые launcher/store/registry не появились.

Проверенная всеми тремя повторными проходами ревизия:

| Файл              | SHA-256 исправленного текста                                       |
| ----------------- | ------------------------------------------------------------------ |
| README.md         | `e90a5770674a189abf1d22b6261df96c9bffa900a039c69d5f62e3e54a332c5d` |
| IMPLEMENTATION.md | `0c8f79820d284908d81bafddf7bb284e828d12dbf61ca8e2d8528c1448d7fe75` |

Итого: два авторских прохода и шесть независимых review в двух итерациях текста.
Пять уникальных P2 исправлены. Это замечания к плану, не заявления о найденных
или устранённых product bugs.

Конкретный private Main → Host entrypoint остаётся обязательным результатом A2
по свежему parent. Это явно ограниченная задача реализации; plan review не выдаёт
её за уже доступную/квалифицированную интеграцию.

### R9 — независимый аудит минимального scope после разрешения реализации

Проверены новые SOLID/Clean Architecture/DRY границы; рефакторинг legacy ради
принципов не добавлен. Исправлены два P2: финальный merge направляется в main
после включения зависимостей, а E1–E12 получили достаточный уровень evidence
без новой native матрицы. Все шесть исходных пользовательских критериев сохранены.
Установлены нулевой базовый UI budget, callbacks-before-classes, запрет второго
reconciler и ограничение compatibility extraction необходимым pure predicate.
LOC обозначены как резерв; повторный учёт wiring при пересчёте запрещён.

### R10 — повторный source audit существующих GetTok/Host владельцев

Выявлены и включены в A2 конкретные ограничения реализации:

- Canonical binding identity нужна также Add/Edit/List/ensure/unbind; IPC response
  должен сохранять UI selection для existing draft receipt lifecycle.
- Registry bootstrap members и display label не заменяют актуальный saved roster
  и исходное `product(...).data.teamName`.
- Readiness inference удерживает source уже по original preparation identity;
  неизвестный результат и отсутствие legacy artifact не доказывают termination.
- Existing writer + configuration capture позволяют обойтись без нового secret
  RPC; actual file source/resolved credential должны быть проверены позднее.
- Startup gate и runtime-source update должны передавать одну фактическую V1
  version; V2 engine pin не заменяется версией selector CLI.

Это source findings и требования к будущему diff; исправление продуктовых bugs
и успешные runtime checks на этом этапе не заявляются.

### R11 — независимое review продуктовых связей и исправлений

Два reviewers проверили GetTok/Host lifetime и конкретную private artifact
границу; третий проверил scope и existing native fixture. Автор дополнительно
проверил original-operation wiring и Usage на existing Token Usage owner.

Исправлены обнаруженные проблемы:

- Потеря captured Host context между async recipient ensure и локальной записью:
  current-context guard проходит до существующей атомарной мутации; удалённый
  commit receipt не изображается откатанным.
- В private Host config мог отсутствовать поздно созданный managed provider.
  Переиспользован существующий artifact writer; собственник проверяется по
  актуальному source/profile и exact canonical destination до/после записи.
- Creation capture, `runtime.restore` и fresh open/retry одной generation
  требуют исходной command/binding identity. Повтор не создаёт новый источник
  и не заменяет старый ключ текущим binding.
- Заведомый no-allocation с nullable binding и not-dispatched не должны оставлять
  ложный unfinished hold; unknown recovery не получает такого права.
- Ошибка gateway metadata не должна ломать ordinary provider dispatch или replay.
  Для managed/mixed операций association по-прежнему обязательна.
- Logical purge вызывает existing retirement только после подтверждённого
  удаления; execution purge сохраняет saved logical bindings.
- Picker сохраняет обеспеченный managed route, а Usage использует existing
  alias callback. Проверен correction bucket 3 → 5 без переписывания истории.
- Existing native harness различает измеренную версию и installer selector
  `latest`; server-refusal proof связан с точным input/generation и server code,
  а не с произвольной ошибкой провайдера.

Повторное review Gateway slice не оставило критических замечаний в проверенной
границе. Результаты соответствующих cohorts: 58, 58, 55, 117 и 40 passing tests;
это отдельные перечисленные группы, а не общий счёт всех ранее выполненных тестов.
Host producer build прошёл. Full-project typecheck и native E2E не объявлены PASS.
Подробности и ограничения — в [qualification record](../../validation/host-gettok-integration.md).

### R12 — найденная граница native admission

Независимое review нашло два дополнительных критических случая за Desktop
wrapper: native create может наследовать managed route lead, а native restart
может выделить generation одновременно с retirement исходного source в Main.
Read-only импорт action lineage после allocation не закрывает эту гонку.

Выбрано ограниченное исправление: existing native owner отклоняет новый managed
create/restart/retry до roster/runtime mutation, readiness и generation allocation.
Main-managed create/add/restart/relaunch остаётся целевым поддержанным путём.
Не добавляются второй provisioning, RPC, key store, launcher или unused importer.
Mixed team не блокируется целиком; проверяется выбранный route операции.

Независимое повторное review закрыло замечание в выбранной границе. Исправлены
два промежуточных ordering дефекта: callback create теперь находится до единственной
публикации в `TeamNativeMemberCreation.begin`; восстановление cold entry использует
existing `onPrepared` до install/publication. Main-managed путь не получает этот
запрет. Error class находится в domain contracts, MCP endpoint не зависит от
composition и возвращает только фиксированную причину отказа.

Окончательный focused набор: 17/17 PASS, включая 12 новых guard cases и 5 existing
creation-owner cases; producer build и scoped Host TypeScript 7 PASS. Reviewer
независимо проверил warm/create 14/14 и окончательные cold cases 3/3. Эти пересекающиеся
прогоны не складываются в новый общий счёт. Он также проверил original retry:
receipt/fingerprint replay не начинает второй эффект.

В existing native harness добавлен один реальный MCP restart witness без нового
API или serializer. Точный tool/command receipt, closed refusal reason, сохранение
roster/binding/attempt/generation и продолжение работы прежнего участника проверяются
вместе. Его deterministic helpers: 43/43 PASS; existing Desktop E2E TypeScript 7 PASS.
Независимое source review witness не нашло P1/P2. Два existing lead inference
запроса call/result имеют нулевую fixture cost; это не утверждение об отсутствии
любой сетевой активности. SQL/финансовый oracle не менялся.

Новых P1/P2 в проверенных продуктовых границах не осталось. Это не общий test-suite
PASS: полный native E2E и exact-head CI по-прежнему обязательны и ещё не выполнены.

## Сверка движущихся веток

Refs сверены перед созданием своей ветки, после первого текста, после исправлений
и перед итоговой публикацией. На последней сверке документационного этапа:

- #982: `1bead1734ec6d8e274d3b72a2486d93d7c72bff9`.
- #1362: `76d2cdbdf9c1decbb4cebacb9915c6384ef6347d`.

Позднее оба parent обновились до `630209bd` и `4465d8ed`. Они включены
в собственную ветку commit `19488091`; server fixture закреплён на `50793f6`.
Ветки владельцев не изменялись. Исходный documentation-only compare ниже
относится к названным ранним commits, а не к текущему интеграционному дереву.

## Проверки

- Форматирование трёх Markdown-файлов проверено Prettier с конфигурацией repo.
  Первый вызов из изолированного каталога не разрешил установленный plugin;
  повтор с той же конфигурацией из установленного workspace прошёл.
- Все 7 относительных ссылок разрешены, включая три существующих документа
  в точном parent.
- Все 14 immutable source-file ссылок прочитаны на указанных SHA; line anchors
  находятся в пределах соответствующих файлов.
- Арифметика LOC: 1 500–3 000 production, 1 300–2 400 tests,
  суммарно 2 800–5 400.
- Whitespace и отсутствие conflict markers проверены.
- Remote readback трёх файлов на `662fe542` точно совпал с локальным текстом.
  Финальная запись журнала не изменяет проверенные README/IMPLEMENTATION.
- Compare исходного parent с опубликованной веткой содержит только три новых
  Markdown-файла. Продуктовые и dependency-файлы не включены.

Приложение, живые агенты, платежи, types/build и runtime E2E в docs-этапе
не запускались; соответствующие PASS не заявляются. Required checks/protection
не изменялись, PR остаётся Draft.

## R13 — Host + GetTok follow-up source review (2026-12-06)

This checkpoint supplements the original R1–R12 audit; its earlier counts and
claims are historical, not evidence of a current-head native PASS.

- Own integration PR: [#1372](https://github.com/777genius/agent-teams-ai/pull/1372)
  on exact source `df69dfefbf91` before this journal update. Host parent #982
  (`630209bd`), Desktop GetTok #1362 (`4465d8ed`) and GetTok server #13
  (`8c872e9d`) were all open at review time.
- Existing Gateway/Main owns funding, credentials, recipient, usage and
  binding publication. The Host remains the sole runtime execution owner.
  No new payment store, retry daemon, alternative launcher or renderer vault.
- Reviewed native saved-binding replacement loss, stale callback/route and
  exact unbind; Main-only `managedSaved` evidence, current binding verification
  and existing draft ownership now keep confirmed replacements from speculative
  cleanup while still retiring abandoned provisional receipts.
- Additional independent review found an ordinary-provider P2: managed GetTok
  tab focus to Claude/Codex was read-only but offered no explicit activation.
  New `GetTokOrdinaryProviderActivation` uses the same `getTok.navigate`
  operation after a user click, performs the existing exact-receipt unbind
  and accepted funding read, then changes provider. OpenCode keeps its existing
  action. Static provider labels moved to an adjacent pure file to preserve
  the `TeamModelSelector.tsx` source-size cap; no broad UI refactor.
- Added focused hook/CTA/mounted-selector tests for both Claude and Codex
  to prove inspection itself leaves funding untouched and activation follows
  original Main-owned unbind. These are *source and test additions* pending
  execution on the final merge tree, not passing native evidence.

**Remaining qualification:** the saved replacement review thread is retained
until current-head native/full CI and independent checks pass. Related parent #982, Desktop #1362
and server #13 must satisfy their own required gates, then the composed
branch must be tested on its final exact source and merged without protection
bypass. Queued/pending/skipped checks are never counted as PASS.
