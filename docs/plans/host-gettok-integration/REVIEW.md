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

Статус: первый текст передан для независимых раундов review.
Следующие записи добавляются после фактических проходов и исправлений.

## Проверки

Финальные formatting/link/readback проверки пока не заявлены.
Приложение, живые агенты, платежи и runtime E2E в docs-этапе не запускались.

