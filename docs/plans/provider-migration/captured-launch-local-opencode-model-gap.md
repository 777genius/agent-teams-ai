# Captured Launch: локальная OpenCode-модель не проходит Launch-диалог

Статус: тикет. Код не менялся, живого воспроизведения в Desktop нет. Найдено по коду при ревью одного captured-прохода подготовки моделей. Номера строк соответствуют дереву этой ветки.

## Наблюдение

Host-команда (`isHostTeamSelectionKey(teamName)`, `src/renderer/components/team/dialogs/useCapturedTeamLaunchReadiness.ts:46`) с OpenCode-участником на локальной модели (ollama, lmstudio, llama.cpp, vllm и т.п.):

1. Диалог считает такую модель проверенной без team tools и ставит ей статус `notes` с текстом «response verified; team tools not tested» (`providerPrepareDiagnostics.ts:142`, `:157`, `:171`).
2. Proof captured-подготовки прикладывается только к результату со статусом `ready` (`withCapturedTeamReadiness.ts:37`).
3. `hasCapturedTeamLaunchReadiness` требует `status === 'ready'` и proof (`capturedTeamLaunchReadiness.ts:34`).
4. При отправке `captureForSubmit` бросает «The selected model check changed. Check the current selection before launching.» (`useCapturedTeamLaunchReadiness.ts:172`).

Получается, что Launch такой команды из диалога не стартует. На голове PR до изменений одного прохода было так же. Тест `test/features/agent-backend/capturedTeamPreparation.test.ts` (источник `lmstudio`) закрепляет только безопасную часть: без проверки team tools proof не выдаётся.

## Сравнение с main

На `origin/main` (7e6a60ebc334b7d076d36758075f496e87bb89d6) статус `notes` Launch не блокирует. `LaunchTeamDialog.tsx` ставит `prepareState` в `ready` и показывает `launch.prepare.readyWithNotes` (строка 1588). Поэтому, если поведение воспроизведётся, это вероятная регрессия относительно main по Stage 1 §0, а не новая возможность.

## Что сделать

1. Воспроизвести в Desktop: Host-команда, OpenCode-участник с локальной моделью, Launch из диалога.
2. Если подтвердится, выбрать owning слой исправления. Нельзя выдавать proof «team tools verified» без проверки team tools и нельзя ослаблять проверку proof на Host.
