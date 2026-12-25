# Известные ограничения: поток A

- **Условие:** Restart участника записан (`team.member.action.prepare`, фаза `prepared`), но `execute` не выполнен, и Host перезапущен.
- **Симптом:** следующий Launch команды отвечает `hold / runtime-owner`.
- **Почему hold:** Host намеренно считает незавершённой любую команду не в `selected`/`refused` (`runtimeControlAuthority.ts:444`, `:629`).
- **Вариант решения:** новый Host при старте переводит оставшийся `prepared` в `refused`: до `requested` ничего не закрывалось и не открывалось, дальше работает правило `unopenedGenerations`.
- **Требуется:** критик high, потому что меняется восстановление Host-custody.
