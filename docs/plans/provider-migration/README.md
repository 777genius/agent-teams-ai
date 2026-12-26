# Provider migration — Stage 1 (#982)

> **Единственная действующая граница:** [Stage 1 §0 — указание владельца от 10 декабря 2026](stage-1-legacy-host.md#0-финальная-граница-982--указание-владельца-от-10-декабря-2026).
> Main — эталон пользовательского результата, не реализации. Новый Host должен быть обычным default launch path без старого fork execution. Исправлять только воспроизведённые регрессии и доказанные критические дефекты cutover; сохранять работающий код. Stage 2, новые возможности и production rollout исключены.

## Текущая работа

- [Открытый PR #982](https://github.com/777genius/agent-teams-ai/pull/982) — текущий HEAD, интеграция, независимое ревью и оставшиеся gates.
- [Recovery ledger](e2e-recovery-2026-12-04.md) — точные SHA, незакрытые сценарии, реальные результаты и ограничения доказательств.
- [Критерии приёмки Stage 1 §0](stage-1-legacy-host.md#0-финальная-граница-982--указание-владельца-от-10-декабря-2026) — контролирующий Definition of Done.
- Исторические PASS, queued/skipped/cancelled jobs и результаты другого source tree не заменяют требуемую qualification текущего exact merge tree. Обычный merge commit после действующих gates и независимого ревью, не squash. Без изменений protection или обязательных assertions.

## 1. Приоритет и результат

Существующий Desktop работает через независимый Host и provider library (Claude Code — официальный SDK, Codex, OpenCode V1/V2 в согласованном scope), без старого fork execution. Сохранять пользовательские контракты, а не внутренние алгоритмы старого пути. Будущие Orchestrator/runtime не являются prerequisite Stage 1.

## 2. Как читать документы

| Документ | Назначение |
| --- | --- |
| [Stage 1](stage-1-legacy-host.md) | Scope, инварианты и конечные критерии |
| [Контракты Stage 1](stage-1-contracts.md) | RPC, recovery, MCP, attachments, review и lifecycle |
| [Матрица совместимости](compatibility-matrix.md) | Сохраняемое поведение M01–M19 и границы доказательств |
| [Sources and reuse](sources-and-reuse.md) | Frozen donor, точные источники и reuse |
| [Recovery ledger](e2e-recovery-2026-12-04.md) | Оставшиеся проверки и результаты по exact source |
| [Frontend parity, исторические планы](frontend-parity-2026-11-12/README.md) | Только справка для конкретной подтверждённой регрессии |

### Как уточнять реализацию

Следовать Stage 1 §0: зафиксировать сценарий, сравнимый baseline, наблюдаемое расхождение, ближайший owning слой и адресную проверку. Не превращать исторические P/M-планы в новый backlog.

## 3. Где находится код

- `packages/legacy-agent-host` — Team/Runtime owners и Host composition.
- `src/features/agent-backend` — Desktop client, owner routing и projection.
- Provider library и Session SPI — отдельные пакеты; использовать фактические закреплённые artifacts и существующие границы.

## 4. Разделение ответственности

Team владеет roster/tasks/messages/review; Runtime — sessions/input/control/recovery; provider adapter — native protocol/SDK; Desktop — UI/IPC/HTTP и делегирование. Не добавлять конкурирующего владельца или хранилище.

### Описание каждого draft PR

Ссылаться на точные head SHA, конкретные M/P-сценарии, результаты и gaps. Не переносить прежние no-merge/default holds в актуальный scope.

## 5. Изоляция и порядок допуска

Использовать только отдельные TEST-профили, проекты и принадлежащие прогону ресурсы. Не использовать реальные пользовательские проекты или credentials без разрешения. Не ослаблять тесты, safety/ownership contracts и действующие CI/security gates.

## 6. Оценка объёма

Историческая оценка не является remaining LOC; см. [исходную оценку](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#6-оценка-объёма). Остаток определяется только актуальными подтверждёнными gaps.

## 7. Что не считается завершением

Mock, isolated unit PASS, process spawn, partial/native-incomplete run или исторический PASS не доказывают готовность полного Desktop cutover. Не подменять реальные пользовательские действия прямым API setup или forced TEST launcher.

## Исторические материалы (не инструкции)

[Полная неизменённая версия прежнего README](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md) на `3840bf1372f20effa0d93a17396df052b301632c` сохраняет все старые checkpoints, планы, ссылки и ограничения их применимости. [Историческое frontend-parity evidence](https://github.com/777genius/agent-teams-ai/tree/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/frontend-parity-2026-11-12/evidence) сохранено без изменения оригиналов; [Stage 2 design](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/stage-2-new-cores.md) и [contract delta](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/stage-2-contract-delta.md) — отложенный scope, не задача #982.

Старые материалы открывать только при необходимости воспроизведения конкретной проверки. Не считать их текущей инструкцией или свежим PASS.

### Архив отчёта прогресса от 23 октября 2026

Два замороженных исторических отчёта (снимок 2026-10-23T12:37:44.673807Z, revision 2) перенесены из рабочего дерева на неизменяемый [исходный ref `28c34f02ef39013821ccb22163630744ad477070`](https://github.com/777genius/agent-teams-ai/tree/28c34f02ef39013821ccb22163630744ad477070/docs/plans/provider-migration/progress). Они не являются текущими acceptance gates или измерением оставшихся LOC. Сохранены оба разных оригинала, без подмены HTML его JSON-источником:

- [stage-1-progress-2026-10-23.html](https://github.com/777genius/agent-teams-ai/blob/28c34f02ef39013821ccb22163630744ad477070/docs/plans/provider-migration/progress/stage-1-progress-2026-10-23.html) — 990932 bytes, Git blob `1e64a9b971322965cb1c305fdc7158687ec3fa5f`.
- [stage-1-report-data.json](https://github.com/777genius/agent-teams-ai/blob/28c34f02ef39013821ccb22163630744ad477070/docs/plans/provider-migration/progress/stage-1-report-data.json) — 1249440 bytes, Git blob `561fa1a908388ceb3472fc4268147bb25c3bd688`.

В рабочем дереве остаются [baseline](progress/baseline-2026-10-22.json), [QA receipt](progress/qa-receipt.json) с историческими ограничениями и [checkpoint от 27 октября](progress/checkpoint-2026-10-27.md). Для воспроизведения первоначальных путей используй точный исторический ref; восстановление оригинальных файлов не требует запуска кода. Историческая QA не является новой проверкой продукта. Проверка прямых ссылок и активных конфигураций проводилась по точному ref; полный локальный поиск потребителей недоступен из-за DNS GitHub.

### Ссылки на прежние разделы

- [Текущая приёмка — 9 декабря 2026](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#текущая-приёмка--9-декабря-2026)
- [Текущая интеграция поверх `1cfbb623` / `47f9b62e`](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#текущая-интеграция-поверх-1cfbb623--47f9b62e)
- [Проверки рабочей порции поверх `01b0a68e`](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#проверки-рабочей-порции-поверх-01b0a68e)
- [Проверки на `6a37c848` / `5d9f11de`](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#проверки-на-6a37c848--5d9f11de)
- [Ранее подтверждённые результаты](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#ранее-подтверждённые-результаты)
- [Предыдущая квалификация Host и Desktop startup](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#предыдущая-квалификация-host-и-desktop-startup)
- [Предыдущие проверки и сохраняющиеся пробелы](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#предыдущие-проверки-и-сохраняющиеся-пробелы)
- [Исторический checkpoint — 4 декабря 2026](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#исторический-checkpoint--4-декабря-2026)
- [План завершения общего стека, 1 декабря](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#план-завершения-общего-стека-1-декабря)
- [Перенос фактического остатка #1318](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#перенос-фактического-остатка-1318)
- [Первая добавочная часть Family C](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#первая-добавочная-часть-family-c)
- [Завершение подготовки и исходных записей — C01](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#завершение-подготовки-и-исходных-записей--c01)
- [Точная видимость исходного Codex cost reply](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#точная-видимость-исходного-codex-cost-reply)
- [Проверка сохранённых Header/receipts и исходных TEST observers](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#проверка-сохранённых-headerreceipts-и-исходных-test-observers)
- [Согласованные readers и выбранная подготовка Team — C02–C04](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#согласованные-readers-и-выбранная-подготовка-team--c02c04)
- [Проверенные originals и подготовка выбранного source — C04 / G2](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#проверенные-originals-и-подготовка-выбранного-source--c04--g2)
- [Проверенные source codecs, material и установщик — G2 / G3](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#проверенные-source-codecs-material-и-установщик--g2--g3)
- [Актуальное продолжение — 12 ноября 2026](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#актуальное-продолжение--12-ноября-2026)
- [Текущий checkpoint интеграции — 29 октября](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#текущий-checkpoint-интеграции--29-октября)
- [Исторические snapshots интеграции](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#исторические-snapshots-интеграции)
- [Текущая сводка приёмки](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#текущая-сводка-приёмки)
- [История отдельных проверок](https://github.com/777genius/agent-teams-ai/blob/3840bf1372f20effa0d93a17396df052b301632c/docs/plans/provider-migration/README.md#история-отдельных-проверок)
