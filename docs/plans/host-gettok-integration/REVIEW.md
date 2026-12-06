# Host + GetTok: журнал ревью плана

Это документационное review. Оно не подтверждает реализацию, native E2E,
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

Исправленный текст передаётся на повторное review. Успех этого прохода не
объявляется до получения фактических результатов.

## Проверки

Финальные formatting/link/readback проверки пока не заявлены.
Приложение, живые агенты, платежи и runtime E2E в docs-этапе не запускались.
