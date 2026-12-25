# Известные ограничения: поток A

- **Условие:** Restart участника записан (`team.member.action.prepare`, фаза `prepared`), но `execute` не выполнен, и Host перезапущен.
- **Симптом:** следующий Launch команды отвечает `hold / runtime-owner`.
- **Почему hold:** Host намеренно считает незавершённой любую команду не в `selected`/`refused` (`runtimeControlAuthority.ts:444`, `:629`).
- **Вариант решения:** новый Host при старте переводит оставшийся `prepared` в `refused`: до `requested` ничего не закрывалось и не открывалось, дальше работает правило `unopenedGenerations`.
- **Требуется:** критик high, потому что меняется восстановление Host-custody.

## Правка живой команды (A4/A5/E1): вне объёма

- Restart OpenCode-secondary участника на Host: `createHostMemberActions.ts` отказывает при `expectedSecondary` (Host не ставит `laneKind`); кнопки Restart этот флаг не передают, обычный путь Host для OpenCode есть. Текст про лимит 64 переходов требует нового кода ошибки Host.
- `updateConfig`/`removeMember` без fingerprint в API: окно между сверкой и записью при чужой правке остаётся (шаг `update` защищён).
- Если `removeMember` упал по таймауту, но удаление на Host прошло, лид письма об удалении не получит.
