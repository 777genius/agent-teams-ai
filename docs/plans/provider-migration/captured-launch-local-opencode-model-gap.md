# Captured Launch: локальная OpenCode-модель не проходит Launch-диалог

Статус: исправлено в b848c56167 (ветка `fix/captured-launch-local-opencode-model-982` поверх 3df86d2b46), правки по ревью следующим коммитом поверх 79fd160c50. Воспроизведено интеграционным тестом через настоящий путь кода от IPC handler до `captureForSubmit`. Живого прогона в Desktop/Electron не было, причина ниже.

## Наблюдение

Host-команда (`isHostTeamSelectionKey(teamName)`) с OpenCode-участником на локальной модели (ollama, lmstudio, llama.cpp, vllm и т.п.):

1. Диалог считает такую модель проверенной без team tools и ставит ей статус `notes` с текстом «response verified; team tools not tested» (`providerPrepareDiagnostics.ts`, `buildModelSuccessResult`).
2. До исправления proof captured-подготовки прикладывался только к результату со статусом `ready` (`withCapturedTeamReadiness.ts`).
3. `hasCapturedTeamLaunchReadiness` и `currentCreatedTeamReadiness` требовали `status === 'ready'`.
4. При отправке `captureForSubmit` бросал «The selected model check changed. Check the current selection before launching.» (`useCapturedTeamLaunchReadiness.ts`). Create с запуском той же команды падал в Main на отсутствии `createdTeamReadiness`.

Host при этом proof выдавал: Main (`prepareCapturedTeamModels.ts`) возвращал `ready: true` и `capturedTeamReadiness`, а отбрасывал его диалог.

## Сравнение с main

На `origin/main` (7e6a60ebc334b7d076d36758075f496e87bb89d6) Host-команд нет, а статус `notes` Launch не блокирует: `LaunchTeamDialog.tsx` ставит `prepareState` в `ready` и показывает `launch.prepare.readyWithNotes`. Значит это регрессия относительно main по Stage 1 §0. Слой-владелец ошибки: renderer, гейт captured-proof в диалоге. Host и Main вели себя правильно.

## Воспроизведение

`test/features/agent-backend/capturedLaunchLocalOpenCodeModel.test.tsx` проходит такую цепочку:

- IPC handler `createPrepareProvisioningHandler`. Его параметр `host` подменён своей функцией: вместо `prepareDesktopCapturedTeam` она сразу вызывает `prepareCapturedTeamModels` с настоящим `FileTeamModelProbeIntents`.
- `runProviderPrepareDiagnostics` через настоящий `useCapturedTeamLaunchReadiness` с `createProviderSubmissionFence`.
- Запись результата в проверку провайдера. `LaunchTeamDialog` в тесте не рендерится, его вызов `updateProviderCheck` повторён вручную с теми же полями.
- `captureForSubmit`.

Host подменён на границе `backend.invoke` и возвращает то же, что Host отдаёт для решения `allow`: `phase: 'completed', ok: true`.

На базе 3df86d2b46 тест красный для `lmstudio` и `ollama` с точным сообщением «The selected model check changed. Check the current selection before launching.». С исправлением зелёный.

Живой прогон Desktop/Electron с Host, OpenCode и заглушкой локального сервера не делался. Для него нужен полный стенд (Electron, Host, бинарь OpenCode, драйвер UI), а ошибка сидит в чистом renderer-гейте уже после того, как Host отдал успешный результат. Host-часть не менялась.

## Что Host реально проверяет у локальной модели

При captured-подготовке Main передаёт для OpenCode-участника `localModelReadinessOrigin` (`CapturedLocalModelReadiness.ts`, `requestWithLocalModelReadiness`). Host запускает пробу с целью `native-local-readiness-v1` (`teamLaunchModelProbe.ts`, `ProviderModelProbePreparation.ts`, `OpenCodeLocalModelReadiness.ts`):

- обычная проба ответа модели;
- метаданные локального сервера: поддержка tools, контекст, размер модели;
- для применимых локальных провайдеров проба координации (`OpenCodeCoordinationProbe.ts`): отдельный MCP-endpoint `coordination` с инструментами `task_briefing` и `message_send`, OpenCode с этим MCP (`getMcp()` должен быть `connected`), модель обязана вызвать оба инструмента по challenge. Это эквивалент team tools.

Итог хранится приватно в `readiness.evidence` (`nativeLocalReadinessEvidence.ts`): `coordination` = `compatible | incompatible | unavailable | not-applicable`, `decision` = `allow | block`. Блокируют неподтверждённый ответ, `incompatible`, `tools: false`, маленький контекст, отсутствие модели. `unavailable` (например, есть managed-конфигурация OpenCode) не блокирует. Публичная проекция пробы (`BackendLaunchModelProbe`) отдаёт только `phase`, `ok`, `expiresAt`, без результата координации.

На main флаг `localCoordinationVerified` («…with Agent Teams tool coordination») ставит Main сам: `inspectLocalModelRuntime` и `probeOpenCodeLocalModelCoordination` (`OpenCodeLocalModelCoordinationProbe.ts`, инструменты `agent-teams_task_briefing` и `agent-teams_message_send` прямо против локального сервера). В captured-пути PR этот текст не приходит. Структурного эквивалента в публичном контракте Host тоже нет, хотя сам Host координацию проверяет.

## Исправление (вариант B)

- `ProviderPrepareDiagnosticsModelResult.noteCode = 'local-team-tools-unconfirmed'` (`LOCAL_TEAM_TOOLS_UNCONFIRMED`) ставится только в ветке успеха локальной модели, когда у диалога нет данных о проверке team tools. Это код заметки renderer. Он намеренно отличается от кода issue Main `local_team_tools_unverified`: тот значит «проба Main не проверила tools», а в captured-пути Host мог их проверить, только диалог этого не видит.
- `keepsCapturedProof` (`withCapturedTeamReadiness.ts`) оставляет Host-proof при `ready`, а при `notes` только если каждая заметка несёт этот код и других предупреждений нет. Любая другая заметка (в том числе без строки предупреждения, например «deep verification pending»), ошибка или runtime-предупреждение proof сбрасывают.
- `hasCapturedTeamLaunchReadiness` и `currentCreatedTeamReadiness` принимают `ready` или `notes`, но только с proof. Проверки команды, подготовки, подписи выбора, черновика и срока не менялись.
- Host, Main и допуск запуска по proof на Host не менялись. Текст «team tools verified» без Host не появляется.

Отрицательные тесты: Host-проверка не прошла; Host не выдал proof (локальная и облачная модель); proof истёк, от другой команды, от другой подготовки; проверка `failed` с proof; заметка вместе с runtime-предупреждением, с предупреждением модели или с отложенной deep-проверкой без строки предупреждения; `notes` без локальной заметки.

Мутанты: в первом наборе 13 из 13 были убиты. Но в нём не было мутанта, удаляющего условие `models.every(...)` в `keepsCapturedProof`. Такой мутант выживал, это нашёл критик. Добавлены тесты с отложенной deep-проверкой без строки предупреждения: один через настоящий `runProviderPrepareDiagnostics`, второй прямо через `keepsCapturedProof`. После них убиты все 14 мутантов, включая этот.

## Остаток

- Вариант A пока не сделан: Host мог бы отдавать структурный признак `coordination: compatible` в проекции пробы, тогда диалог показывал бы «response and team tools verified» и статус `ready`. Сейчас captured-путь всегда пишет «team tools not tested», даже если Host координацию проверил. Это консервативная формулировка, Launch не блокирует. Для варианта A нужно менять wire-контракт Host и Main.
- Семантика блокировки сверена с main только для применимых локальных маршрутов, где Host запускает пробу координации. На main проваленная проба (`local_coordination_probe_failed`) блокирует, недоступная (`local_coordination_probe_unavailable`) даёт предупреждение (`OpenCodeLocalModelRuntimeInspector.ts` на 7e6a60ebc3). На Host так же: `incompatible` блокирует, `unavailable` нет. Не сверено: неприменимые маршруты, например V2 с выбранным файлом ключа (`selectedFile` в `OpenCodeLocalModelReadiness.ts`). Там Host координацию не проверяет, ставит `not-applicable` и даёт `allow`, если обычная проба подтвердила ответ и других блокирующих признаков нет (строки 373-378 и 398). Совпадает ли это с main, не проверял.
- Сохранение результата с `notes` в `optionalProviderPreflight` при прерванном запуске работает как раньше: повторная отправка перечитывает те же Host-записи этой подготовки.
