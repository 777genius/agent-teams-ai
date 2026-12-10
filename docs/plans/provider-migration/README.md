# Provider migration: двухэтапная программа

> **Актуальная инструкция владельца от 10 декабря 2026 — [финальная граница и Definition of Done #982](stage-1-legacy-host.md#0-финальная-граница-982--указание-владельца-от-10-декабря-2026).** Main является эталоном пользовательского результата, не внутреннего кода. Новый Host должен стать обычным default launch path без старого fork execution; исправлять только доказанные регрессии/критические дефекты миграции, сохранять уже работающий новый код. Stage 2 и новые возможности исключены. Исторические checkpoints ниже не изменяют это решение и не доказывают текущий PASS.
## Текущая приёмка — 9 декабря 2026

### Текущая интеграция поверх `1cfbb623` / `47f9b62e`

Общая ветка получила main, завершение Host Edit funding и закрытие исходного
readiness handle при отказе после `open`. Наши Host/Main sticky-loss исправления
объединены с ними. Runtime-путь повторных legacy observations теперь завершает
чтение проверкой приватного состояния без нового hash после closing callback.
После effectful qualification добавлена исходная physical history/Header проверка.
Корректный счёт — четыре journal observations; в исторической KDF-ветке раньше
их было семь. Ускорение по исходному Create ещё не измерено. На единый путь перенесён 31 отрицательный
и положительный контроль. Независимое ревью production-изменений — без блокеров.
На зафиксированном рабочем снимке поверх `1cfbb623` свежие strict ledger/Host
build, **67/67** проверок (42 fingerprint, 12 Host origin, 5 Host evidence,
8 Main) и полная Host test типизация прошли. Пропусков, отмен и принудительного
cleanup не было; source/dist/support manifests сохранились. Типизация прошла
за 33.093 s после исправления src/dist type import. Последующая интеграция
`47f9b62e` сохранила эти production/test bytes и входящие исправления трёх
frontend fixtures; их исполнение относится к отдельной frontend-проверке.
Прежняя локальная seed-only порция сохранена в `00a96dceb2` и её evidence.
Результаты 27/57 ниже относятся к тем рабочим снимкам; новый объединённый
кандидат ещё не прошёл исходные Create/C10 и полную E2E-приёмку.

### Проверки рабочей порции поверх `01b0a68e`

Входящие protected readiness и publication decoding сохранены. Независимое
ревью выявило два отказа sticky-loss защиты при вложенном чтении: callback мог
поймать отказ вложенной проверки, восстановить владельца, а внешняя проверка
возвращала успех. Host и Main теперь повторно проверяют уже наблюдённую потерю
после callback. Добавлены четыре регрессии для начальной и завершающей проверки;
независимое ревью исправлений — без блокеров. Объединённые проверки прошли
**57/57**: selection/publication 33, Host origin 12, Host evidence 5, Main 7.
Свежие strict ledger/Host build также прошли. Полная Host test типизация
завершилась с 11 диагностиками одной причины: тест импортировал nominal type
из `src`, а исполнял owner из `dist`. Исправлен только type import;
повторная полная типизация и исходные Create E2E ещё требуются.
Исходные deadlines, KDF, физические чтения и cleanup сохранены.

### Проверки на `6a37c848` / `5d9f11de`

Исправление причины отказа partial Create опубликовано в `ddeb6fad`;
его новый regression прошёл **1/1**. Оба исходных длинных Create-сценария
остаются FAIL по прежнему allocation deadline: readiness первого member
опоздала на 15956 ms в Create62 и на 5959 ms в admitted-source replay.

Профиль Create62 локализовал повторные чтения метаданных в исторической
KDF-ветке Claude, без `sourceIdentity`. Реализована узкая правка: использовать
существующий приватный механизм чтения отпечатка с проверкой исходных владельцев
до и после вычисления. **27/27** новых регрессионных сценариев прошли без
пропусков и отмен; они подтверждают **7 → 5** metadata callbacks и сохранение D.
Это ещё не измеренное ускорение исходного Create. Исходные дедлайны, KDF, raw-alias проверки,
различие current/retained и async preparation сохраняются. План, оценки и
обязательные отрицательные проверки — в [журнале квалификации](e2e-recovery-2026-12-04.md).

На этой рабочей порции поверх `5d9f11de` свежие strict ledger/Host build прошли.
Следующая полная Host test типизация завершилась SIGKILL без диагностик;
весь четырёхшаговый прогон остаётся INCOMPLETE. Исходники, compiled output
и cleanup проверены. Исходные Create/C10 квалифицируются отдельным прогоном.

На чистом `6a37c848` свежие strict ledger/Host build и полный Host test typecheck
прошли. Полный root typecheck получил SIGKILL без диагностик; следующие два
type scope в этом запуске не начинались. Actual Team UI снова остановился
с SIGKILL при Vite build, до Electron/CDP/PNG. Причина сигнала не установлена,
эти результаты остаются **INCOMPLETE**. Входящий `5d9f11de` меняет только
Gateway fixture для проверки десяти настоящих binding; source review пройден.
Полная E2E-приёмка, frontend/native gates и свежий CodeQL ещё не завершены.

### Ранее подтверждённые результаты

На опубликованном `f8f1a867` исходная пара C10 прошла **2/2** с прежним
30000 ms watchdog: 29144 / 26179 ms, без отмен и пропусков. Исходный Create62
впервые завершил обе allocation-проверки до их deadlines, `[C,C]` и повторный
Start, затем упал на причине отказа старого Create: Runtime `hold` не имел
ожидаемого `creation-launch-unresolved`. Последующие финальные assertions
этой попытки не достигнуты; весь Create62 остаётся FAIL.

Узкое исправление в `readCreatedLaunchAdmission` сохраняет полную проверку
custody и переводит только типизированный Runtime `hold` в существующую
Create-причину. Новый regression проверяет семь остальных видов ошибок по
идентичности объекта, исходный partial result и нулевые opens. Он прошёл вместе
с existing custody-debt/foreign-owner cases, полной Host test типизацией,
strict ledger/Host build, scoped lint и source cap. Неправильно подготовленная
первая версия нового fixture сохранена как FAIL; исправленный fixture включает
существующий source port и проходит. Исходный Create62 не ослаблен.

Дополнительный исходный admitted-source replay на том же working snapshot
завершился FAIL: readiness первого member пришла на 4355 ms после его deadline.
Из этого результата не следует исправление latency; повтор обоих исходных
сценариев на объединённом source ещё требуется. Новая входящая интеграция
`fef05b44` квалифицируется отдельно от этих результатов.

Actual Team UI на чистом `f8f1a867` остаётся INCOMPLETE: Host prebuild прошёл,
Vite SSR получил SIGKILL до renderer/CDP/screenshot. Причина сигнала не доказана.
Отдельный обнаруженный Node staging prerequisite теперь прошёл штатный download,
проверку locked SHA-256, версии 24.21.0 и бинарника. Это ещё не UI PASS.

На зафиксированном `59cc68ef` изменённые Stop/cleanup и reconciliation
проверки прошли **91/91**, выбор Host и сохранение profile seeds — **48/48**.
Все пять suites завершены исходным runner, без failures/skips/cancellations;
полные source/HEAD/dist manifests до/после совпадают. Gateway qualification
составляет **201 PASS**: 200 исходных проверок и исправленный composed test
`a72f7ff8`, повторно прошедший после восстановления executor.

Строгая ledger → Host build на `59cc68ef` с рабочей порцией исправлений —
**PASS**: 108 ledger / 728 Host модулей, полные JS/declaration пары. Из 13
исходных проектов workspace typing прошли **12**, включая весь Host test
project, Desktop scripts и MCP source/tests. Полный root `tsconfig.json`
завершён сигналом 9 без TypeScript diagnostics и остаётся **INCOMPLETE**;
это не PASS полного `typecheck:workspace`.

Публикуемая TEST startup правка передаёт ограниченные Go resources и один
checker до исходного Host prebuild для существующего явного 4096 `team-ui`
профиля. Исходные deadlines, assertions и production permissions сохраняются.
Для следующего interrupted Create run добавлена только failure-path запись
уже возвращённого admission и точного C Launch journal до cleanup. Она не
исправляет и не объявляет пройденным исходный failing case.

Actual Team UI, оба C10 и interrupted Create62 ещё требуют законченной
проверки. Последняя исходная UI попытка остановилась до Vite/Electron/CDP.
Полный Host/frontend/native acceptance и новый CodeQL verdict не выводятся
из focused результатов. Входящая интеграция `7900f5c7` прошла независимое source review без blockers;
её новые execution scopes квалифицируются отдельно;
исторические PASS ниже относятся к указанным source snapshots.

На `7900f5c7` frozen dependency install, новая strict ledger/Host build,
полный Host test type project и Desktop E2E script types прошли. Native-tar
fixtures и новый Gateway test также прошли свои строгие type scopes. Отдельная
типизация PR Monitor завершилась SIGKILL без TS diagnostics. Исходники,
lockfile, native SQLite binaries и полная dist closure сохранены. Actual UI
и native-tar runtime execution этим ещё не подтверждены.

### Предыдущая квалификация Host и Desktop startup

На чистом `79ee25a1` свежая полная strict ledger → Host build — **PASS**:
108 ledger и 728 Host модулей имеют полный JS/declaration output без missing/extra
файлов. Исходные ordinary/embedded checkpoint tests прошли **41/41**, root
embedded-member tests — **9/9**. Полные manifests до/после совпадают. Входящая
защита retained V2 member selection получила два независимых source review без
blocking findings; эти focused результаты не заменяют actual native acceptance.

На предыдущем чистом `d7fd71d1` свежая strict build и V1 coordination/protected
extension roots прошли **22/22**. Реальный исходный Team UI на том же source
завершился **INCOMPLETE**: штатная Host compilation была убита с exit 137 до Vite,
Electron и CDP. Исходный startup deadline 180 s не истёк; controls и screenshot
не достигнуты. Source/dist/HEAD сохранились, cleanup census пуст.

Следующая ограниченная порция исправляет именно TEST startup: existing explicit
4096 profile для `team-ui` получает проверенную ограниченную конфигурацию native
компилятора до Host prebuild. Другие режимы и обычный dev сохраняются. Отдельный
composed Gateway test проверит явный повторный ввод обычного legacy-ключа и
повторное использование исходного owned OpenCode artifact с сохранением usage
identity и истории, включая холодное открытие новых owners. Входящий `fa4bbae1`
восстановил точное legacy comparison; обязательная очистка artifact для этого
пути больше не требуется. Повреждённые markers и несовпадения остаются отказом.
План, оценки и точные границы результатов — в recovery ledger. Эти две порции
ещё не являются выполненной UI/migration qualification.

### Предыдущие проверки и сохраняющиеся пробелы

Продолжение выполняется в той же ветке #982, `feat/provider-migration-stage-1`.
Свежая полная strict Host build на `fabf4257` — **PASS**: source и вся compiled
Host/ledger closure проверены manifests, missing/extra outputs отсутствуют.
Полная root типизация снова завершилась SIGKILL/137 без TypeScript diagnostics и
остаётся **UNQUALIFIED**. Исправленный fallback fixture прошёл **48/48** вместе с
profile-seed cases на root Node 26.12.1 и реальном Host Node 24.21.0; тот же узкий
cohort повторно прошёл **48/48** после интеграции `main` на `d8081e0c` с
зафиксированным fixture diff. Это не полная приёмка combined head.

Измеренный interrupted Create B → fresh Launch C — **FAIL** за 332.765 s.
Для первого member callbacks `createProvider`, factory open и readiness пришли
на **7132 / 7518 / 7899 ms после** исходного deadline; для второго — на
**742 / 368 / 362 ms до** него. Durable claim timestamp не наблюдался;
business assertions после строгого deadline helper не достигнуты. Это наблюдения
TEST callbacks, не доказательство момента actual native allocation.

C10 на чистом `fabf4257` повторно проверен без profiler/observer: оба исходных
сценария CANCELLED по неизменённому 30000 ms watchdog, **0 PASS / 2 CANCELLED**.
Дополнительное измерение Create на этом source с test-only observer тоже FAIL:
к исходному timeout helper не зарегистрированы успешные opening writes или
provider callbacks. Оно не доказывает своевременный либо поздний claim; финальные
source/replay assertions не достигнуты, production fix по этим данным не заявлен.

Входящие `d74b5baa` → `4e1fc561` → `10865648` сохраняют физическое подтверждение
Stop cleanup, защищают новые MCP intents и вводят одноразовую V1 coordination
identity. Независимые source reviews не нашли blockers; execution qualification
этого нового source ещё требуется. Реальный Desktop остаётся **INCOMPLETE** после
resource correction `8eda56c6`. Нужны исходные journeys на свежем combined source;
deadlines и guards не ослабляются.

Точные источники и границы текущих проверок описаны
в [продолжении recovery ledger](e2e-recovery-2026-12-04.md#qualification-continuation--9-december-2026).
Исторические результаты ниже относятся к своим исходным версиям кода. Полная
приёмка опубликованного source, реальных Desktop/native journeys, обязательного
CI и незакрытого CodeQL #628 остаётся отдельным условием завершения.

Scope остаётся прежним: существующий Desktop и четыре провайдера в Stage 1.
#982 остаётся unmerged в main; release и default activation не выполняются.

## Исторический checkpoint — 4 декабря 2026

В продолжении #982 исправлены подтверждённые участки существующего Stage 1:

| Commit | Исправление | Сохранённая граница |
| --- | --- | --- |
| `5a9afa82` | Mixed Create/Launch находят существующий icon-only «Edit as JSON» по его accessible label. Live membership выбирает исходный OpenCode management profile по grant, owner, profile/revision и template, когда у fixture есть два допустимых профиля. | Исходные scope, уникальность выбранного control/profile, assertions и deadlines сохранены. |
| `208bf3a0` | Редактирование Launch prompt больше не сбрасывает последовательную очередь model preflight и не отменяет исходную проверку Codex запуском следующей проверки Anthropic. | Изменение настоящего provider/model/context по-прежнему прекращает устаревшую подготовку; stale-result и original-attempt guards сохранены. |
| `8302d471` | Windows Codex recent-project discovery использует `readdir` с Dirent вместо проблемного native async `opendir`; остальные платформы сохраняют прежний путь. | Depth, selected-file/metadata-read caps и ошибки отсутствующих/недоступных каталогов сохранены. На Windows один каталог сначала материализуется целиком; прежнее streaming memory property для него не заявляется. Native Windows подтверждение ещё требуется. |
| `0faab7e7` | Исходный V2 Review Redo ждёт восстановления pending hunk и toolbar после успешного Undo перед единственным физическим click. | Readiness, render frames и final target check укладываются в прежний click deadline. Сохранены точные history/bytes/events assertions; retry и увеличение timeout не добавлены. |
| Текущий checkpoint | Inflight распознаёт существующий Host OpenCode V2 child через точную Bun command shape, включая исходный unquoted macOS package path с пробелами. | Это только OS observation; public runtime PID, authority и controls не добавлены. Сохранены cwd/birth/branch/ancestry checks. 28/28 наблюдений и negative cases PASS после воспроизведения исходных отказов. |

Выполнены **50 содержательных проходов ревью: 10 по CI/scope/evidence, 20 по frontend и 20 по lifecycle/parity**. Это проверка исходников, исходных failure artifacts и адресных тестов, а не 50 полных native E2E-прогонов. Reviewed baseline — `59c8aeb0`; более поздние исправления проверялись отдельно. Полное отсутствие ошибок этим числом не подтверждается.

Локальные результаты до интеграции последнего main:

- Frontend: 33 файла, 479 уникальных PASS; семь выборочных serialization cases уже входят в этот итог.
- Windows discovery: 38/38 adapter tests PASS на Linux с обеими platform branches; после усиления positive maximum-depth fixture обе depth-проверки PASS отдельно. Это не запуск на Windows.
- Изменения #1336: 147 выбранных случаев прошли суммарно; первоначальные 146/147 на Node 24.22.3 и повторение двух preflight cases на закреплённом Node 24.21.0. Исходный отказ проверял точную версию Node и исчез после исправления среды; product guard не менялся.
- Review harness/fixture: 102 PASS в первом запуске; единственный сбой подготовки был вызван отсутствующим macOS Corepack path на Linux. Тот же case прошёл с существующим override к установленному Corepack. Все 103 выбранных case прошли суммарно за первоначальный запуск и адресную проверку среды; единый чистый 103-case run не заявляется.

В #982 уже merged дочерние #1315, #1318, #1333 и #1336; последний включён merge commit `57707fdb`. #1321 закрыт как superseded, #1322 закрыт без merge. Закрытие #1322 само по себе не квалифицирует весь Family C scope. В этот checkpoint включён актуальный main `559858a314e6ade1c2350103928c19fda0a74703`: project/context-scoped Inflight, его зависимости, системный язык briefing и tar 8.1 qualification. Конфликты сохраняют Host routing, preload bundling и исходные gates вместе с изменениями main. Проверки итогового состава кода выполняются отдельно.

После совмещения зависимостей с main прошли frozen pnpm install (11.22.0), guards для 5700 production-файлов, архитектуры и runtime artifacts; 5/5 реальных tar-consumer проверок без skip, включая uncached native build на Node 24.21.0; 17/17 policy/keyring, 13/13 дополнительных keyring, 16/16 pnpm-layout и 19/19 standalone landing проверок. Самостоятельный npm install и фактический postinstall тоже прошли. Полный локальный `typecheck:workspace` завершён принудительно с кодом 137 без TypeScript-диагностик; это не PASS, обязательная типизация итогового head остаётся открытой.

Исходный UI CodeQL #628 на analyzed merge `60ea82aa` позволил установить все девять показанных message sources: пять в `openCodeProbeAccount.ts`, два TEST OAuth start/cancel и два synthetic retained-account fixture. Четыре показанных production flow проверены как legacy compatibility reads; свежего durable weak-fingerprint writer в них не установлено. Исторический file-witness fallback возвращает private in-memory compatibility value, поэтому весь путь не объявляется equality-only. Fresh admission сохраняет существующий scrypt и nominal Prepared account. Это source qualification прежнего analysis: alert остаётся Open до проверки итогового source; suppression/dismissal не применялись.

**Текущие native/Desktop/packaged gates остаются непроверенными на итоговом source.** Старый cohort `5b366c9d` сохраняет собственные PASS/FAIL/INCOMPLETE и не переносит PASS на новый head. В оригинальном V2 Review Keep/Reject/Undo прошли, а предполагаемый Redo click попал в сместившийся span; новый harness ещё требует исходного journey. В active Quit исходное сообщение persisted, но не стало claimed/consumed; intended Quit не был достигнут. Причина завершения observer в том старом artifact не установлена, нового product fix для неё не заявляется.

Остаются исходные четырёхпровайдерные Desktop/native journeys и их recovery/cold-readback, Windows packaged qualification, обязательные build/types/lint/source-cap/CI проверки итогового commit и qualification незакрытого CodeQL #628. Адресные PASS, completed CodeQL analysis и closed/merged children не заменяют общую приёмку.

#982 остаётся unmerged в main. Host не включён по умолчанию. Scope — совместимость существующего Desktop с Claude Code, Codex, OpenCode V1 и V2 в Stage 1; Stage 2, новые product features, release и default activation не входят в это продолжение. Исторические checkpoints ниже сохраняют только свои исходные границы доказательств.

### План завершения общего стека, 1 декабря

Владелец поручил завершить E2E #982, #1318, #1321 и #1322. Исходные heads:
`09ff85fc`, `aad5a285`, `e047d67a`, `70326c20`; main — `6ba1704e`.
Отдельно порученный Goal #1315 (`9fa2ac47`) сохраняет своего исполнителя.

Контролирующий Family C документ — [reconciliation с поправками до R15](https://github.com/777genius/agent-teams-ai/blob/70326c2084dcc5bc02f70aa767a2ae11b0efa403/docs/plans/provider-migration/opencode-profile-identity-reconciliation-plan.md).
Поздний combined ledger содержит 345 unique paths / 317 edits, включая сохранение
Goal и исторические частные кандидаты. Начальные 268 paths уже не описывают весь
план. Сначала проверяются текущий код и фактический пробел; ledger не разрешает
заменять новые owners старыми файлами. Ссылка на утраченный candidate не является
доступным исходником или доказательством выполненной проверки.

| Шаг | Результат | Сложность / надёжность решения / уверенность, 1–10 |
| --- | --- | --- |
| Остаток #1318 | Перенести недостающие исправления существующих сценариев и meaningful controls; проверить все исходные review findings. | 5 / 8 / 8 |
| Windows #1321 | Подтвердить prerequisites исходными native и Electron jobs и product restart. | 3 / 9 / 8 |
| Family C settlement | C01–C03 и поправки: существующий owner удерживает lease до фактического завершения preparation/finalizers; сохранить cleanup debt и source originals. | 8 / 8 / 7 |
| Family C identity/cold paths | Согласовать парные producers/readers, Header, G2/G3, Main preclaim, profile/role и OAuth original completion. Fresh writer включается вместе с совместимыми readers. | 9 / 8 / 7 |
| Общая приёмка | Текущие types/builds/caps, timing/lifetime cases, исходные native/Desktop/packaged E2E, CodeQL и обязательный CI опубликованного кода. | 8 / 8 / 7 |

Root интегрирует и публикует согласованные изменения в существующей ветке #982;
исполнители готовят ограниченные drafts с явным владением файлами. Дочерние PR
закрываются как заменённые после переноса действительного остатка и его приёмки.
Нельзя добавлять старый head #1322 как parent при исключённой из дерева Goal:
это ложно пометит Goal ancestry интегрированной и повредит последующему merge.

R1 проверил ancestry и текущие owners; независимый R2 подтвердил порядок
settlement → парные identity producers/readers и перенос без старой Goal истории.
Каждый значимый source batch проходит собственную критику, независимое ревью,
meaningful regression и исходный E2E. План сам по себе не является PASS.
Очередь и выполняющийся CI требуют штатного ожидания.

Текущий audit failure GHSA-ghv9-86vm-4v8m устраняется точным обновлением
cross-spawn 7.x в существующих pnpm/npm graphs. Audit policy, runtime pins,
TypeScript и общая release-age защита сохраняются. Stage 2, новый UI, release,
default activation и merge #982 в main остаются вне продолжения.

### Перенос фактического остатка #1318

Сверены все 69 изменённых путей `aad5a285` относительно его исходной базы:
23 уже совпадают, шесть production owners сохраняют более новые исправления
родителя, семь test/script вариантов заменены более сильными текущими версиями.
Остальные 16 test/script путей согласованы узкими изменениями:

| Группа | Принято в текущем продолжении |
| --- | --- |
| Create pre-press | Повторное чтение только при настоящем `null` до первого ввода и в исходном deadline; пять проверок без повторного mouse press. |
| OpenCode selection | Общий non-key budget provider/model; исходный selector уже корректен. |
| Codex cost | Full Screen перед раскрытием исходной карточки; сохранены точный reply, существующий wheel budget, один screenshot и восстановление режима. |
| Fixture originals | Скалярные пути/hashes/environment до await, проверка исходных буферов, guard непосредственно перед Owner command и после proof write. Обычный Cross-Team по-прежнему требует обе политики; diagnostic допускает только явно заданный runtime-free build. |
| Codex diagnostics | Одна исходная process observation, allowlist и прежние assertions; не более 16 roots, 32 helpers, 16 KiB. Современные v2 profile checks сохранены. |
| Action/OAuth | Недостающие проверки actual action preparation и синхронного/асинхронного отказа OAuth; исходные receipts и отсутствие побочных native/browser действий проверяются. |

Добавлены воспроизводимые fixture-original regressions в существующий
`desktop-owner-routing-product.test.ts`. Два continuation дефекта воспроизведены
до патча; после него проходят исходные physical/Owner/lease проверки. Проверяется
и отказ после выполненной команды: фактический completed receipt не объявляется
откаченным. Старый off-repository 53-checkpoint driver доказательством не считается.

17 дочерних документов — исторические планы/results. Три уже имеющихся родительских
плана сохранены в новых версиях, 14 отсутствующих старых планов не заменяют текущую
приёмку; их исходные тексты остаются в истории `aad5a285`. Диспозиция всех групп
зафиксирована здесь. Три исходных review findings сохранены: UTF-8 boundary,
retained cancellation debt и unopened Runtime после owner continuation.
Локальные finite проверки не закрывают исходный native/Desktop gate; #1318 остаётся
открытым до общей приёмки опубликованного кода.

### Первая добавочная часть Family C

В существующие `commandIdentity` и `PreparedRuntimeRecipeTemplates` добавлены
строгий profile-identity companion, парные проверки и номинальный prepared profile
proof. Material сохраняет все непубличные поля исходного profile; шесть публичных
labels проецируются без повторного KDF. Производный proof сохраняет стабильные
Header/material/source originals и не зависит после передачи от отставленного
предыдущего operation. Исторический template algorithm остаётся прежним.

Два критических review раунда завершены до реализации. Каноническая сборка Host,
типизация его tests и 20 actual-primitive проверок проходят; отдельно проходят
36 существующих composition/handoff/diagnostic случаев. Это добавочная основа:
Initial V2, все активные hash/identity writers/readers, source/Main/OAuth lifetime
и полная приёмка Family C ещё требуют следующих согласованных порций.

На `09ff85fc` platform fixture workflow выявил две одинаковые ошибки наблюдения
в `saved-team-model-probe.test.ts`: `readdir` более не равен границе namespace
validation после существующей оптимизации directory census. Test seam перенесён
на настоящий `TeamOwnerStore.validateNamespace` с делегированием исходному методу.
Исходные order arrays, все fault boundaries, lock tokens и no-effect assertions
сохранены; production поведение не менялось. Исходный 0/2 и исправленный 2/2
подтверждены локально, свежий platform workflow остаётся обязательным.

### Завершение подготовки и исходных записей — C01

Согласованная порция меняет 17 существующих production owners. ModelProbe, OAuth,
Runtime, target/source caches и полные credential/catalog/Team-probe операции
сохраняют фактическое завершение callback/finalizer отдельно от публичного отказа.
Host начинает очистку созданных native owners сразу и удерживает writer lease до
завершения уже начатой подготовки. Drain сам не запускает initialization.

В существующем source custody map исходная запись и выбранная история фиксируются
до первого await. Expected state меняется после собственного успешного write и
точного readback; неопределённая запись и наблюдавшаяся потеря остаются held.
Восстановление прежних байтов не даёт этому экземпляру право на публикацию.
Проверенный новый cold owner сохраняет прежний допустимый recovery protocol.
Эквивалентные canonical requests используют одну операцию; конфликтующий запрос
не отравляет её. Допустимое изменение другого семейства и поздно захваченная
очистка проверены отдельно. Новый G3 index-before-admission protocol этой порцией
не включается.

Ревью потребовало двух дополнительных regression controls перед интеграцией:
normal admission проверяется до создания обоих физических source namespaces;
обычный seal target preparation не инвалидирует уже выданный proof, если его
настоящие Header/profile/coordinate originals остаются действительными.
Проверки добавлены в существующие tests, включая явно учтённый
`management-coordinator-targets.test.ts`. Исходные проверки потери originals и
отказа новой подготовки после seal сохранены.

На совместно интегрированном дереве проходят Host/ledger build, Host test types,
**181/181** случаев в 11 исходных suites без skipped cases, source-size ratchet
(5638 production files, прежние 139 exceptions) и provisioning architecture guard.
До изменения воспроизведены четыре run/close receipt-loss случая, шесть случаев
неопределённой command/index записи и преждевременное завершение source drain.
Это bounded owner/protocol qualification; исходные platform/Desktop jobs остаются
отдельной обязательной приёмкой опубликованного кода.

### Точная видимость исходного Codex cost reply

В исходном run `46705993028`, job `142852361921`, ответ присутствовал, но floating
Composer перекрывал рассчитанную область просмотра после первого wheel. TEST
observer теперь учитывает существующие footer/fade markers именно этого thread,
как текущая product geometry. Сохранены точная идентичность строки, независимый
hit test, integer wheel, исходные 12 попыток и контрольное чтение после последнего
wheel. Чужие, скрытые и неоднозначные markers не дают право на прокрутку.

Оба source review раунда завершены. Совместная visibility suite проходит **25/25**;
неизменённые deadline/control cases отдельно прошли **93/93**. Координаты footer
в finite fixture явно моделируются; они не выдаются за измерение исходного artifact.
Свежий исходный Codex E2E нужен для подтверждения всей пользовательской цепочки.

### Проверка сохранённых Header/receipts и исходных TEST observers

Checking-only методы `ManagementFingerprintIdentity` используют тот же физический
`FileHostFingerprintIdentity`: Header фиксируется до чтения канонической квитанции
и проверяется вокруг него. Здесь нет создания identity, census всей истории или KDF.
Отказ свежего history admission не лишает действительный original права на чтение;
потеря Header/root/writer остаётся sticky для настоящего owner, а чужой descriptor
или изменившаяся квитанция не отравляет другой действительный original.
Регрессии выявили и закрыли missing-receipt TypeError и cold receipt-before-Header
порядок. Восстановление прежних байтов не оживляет наблюдавший потерю экземпляр.

R15 TEST observer сохраняет полную исходную receipt inventory в lifetime callback
Seed при двух настоящих chained source publications. Удаление/замена последней
квитанции запрещает чтение более ранней публикации; отдельный новый observer
сохраняет допустимый cold read. На совместном дереве Header/file/observer suites
проходят **90/90**, без skipped cases; Host build, test types и scripts types проходят.
Новый schema2 Candidate/source protocol этой порцией не активирован.

Исходный Taskboard run `46705993028`, job `142852361724`, остановился до Mark-as-read:
TEST helper искал прежний preview из 100 символов, тогда как текущий NotificationRow
хранит полный текст и обрезает его CSS. Исправлен ровно этот lookup; исходные
Host/Task/notification identity, unique-row refusal, 12 wheels, deadlines и действия
сохранены. Actual React regression: **4 PASS / 2 FAIL → 6/6 PASS**. Это не подмена
обязательного исходного GUI E2E на итоговой опубликованной версии.

Закрытая TEST CPU projection узнаёт текущий `scanDirectoryTree` и разбивает уже
учтённые controller-lock samples по фактическим фазам, сохраняя общие totals,
лимиты и уничтожение raw profile. Новые source-backed controls: **0/2 → 2/2**.
Sampled stack attribution не доказывает lock contention. Один прежний child-observer
control требует точный Node 24.21.0 и одинаково не включается на локальном 24.22.3
до/после изменения; guard не ослаблен, его исходная qualification остаётся в CI.
Два source review раунда выполнены; свежие native/platform outcomes ещё требуются.

### Согласованные readers и выбранная подготовка Team — C02–C04

Следующая добавочная порция перенесена после независимого source review каждой
части. Она сохраняет существующие owners, Team fences, Task policy и MCP schemas.
Новый G2/G3 source issuer, Main protocol и свежие identity writers пока не включены.

| Часть | Проверенное поведение |
| --- | --- |
| Парные profile readers | Все четыре пары hash/identity читаются вместе, включая checkpoint fallback. Исторические данные сохраняют прежний алгоритм; own-undefined и неполные пары отвергаются. История использует checking-only original Header без KDF и переписывания records. |
| Task и MCP | Каноническая Task policy применяется один раз к принадлежащему ей provisional work. До записи effects проверяются исходные grant, selections, attachments, receipt/absence и все реальные notifications. Одинаковые команды присоединяются к одной операции; изменённая команда не подменяет original. MCP фиксирует prepared method и не вызывает синхронный fallback после отказа. |
| Cross-Team | Перед отправкой сохраняются обе фактические стороны, binding, grants и исходная квитанция. Полный terminal replay всё ещё проверяет target/generation/visibility, но не запускает новую подготовку или доставку. Неподтверждённое завершение не даёт права на source write. |
| Initial | Строгий V2 reader проверяет один whole-parent aggregate на attach batch и выбранные recipes под исходным descriptor. V1 authoring и исторический алгоритм сохраняются. Actual entry и holder принадлежат одной выдаче; удаление/копирование DTO не сбрасывает наблюдавшую потерю. Все probes и абсолютные cutoffs фиксируются до await. |
| Templates | Подготавливаются выбранные provider subsets, а синхронная публикация объединяет их с фактическим последним nominal proof. Повторный warm read возвращает тот же объект; потеря последнего cache, включая пустой набор, не создаёт новую цепочку originals. B material и шесть публичных labels не изменены. |

Task recovery сохраняет original retractions без нового credential admission
только на реально подключённой prepared ветке; прежняя синхронная ветка сохраняет
свои исходные preflight brackets. Recovery не присоединяется к собственной
операции. Seal завершает публичное ожидание, но owner удерживает фактическую
подготовку и private-work cleanup; непроверенная очистка сохраняется как debt.
Потеря внешнего Team fence тоже sticky: возвращение того же каталога не оживляет
приостановленную операцию. Чистые отрицательные записи освобождают Task payload
только после подтверждённого завершения и очистки.

Ревью дополнительно воспроизвело и закрыло четыре Cross-Team late/replay случая,
потерю внешнего Task fence и два template cache/ancestry случая. Проверки используют
реальные stores, физическую замену/удаление, исходные Task notifications и MCP HTTP;
native provider при этих локальных controls не запускается. На общем дереве
**269/269 Host cases в 16 suites и 44/44 Cross-Team cases** проходят без skips;
строгая сборка Host проходит. Отдельный saved-team-model probe проходит все девять
режимов в одном case без skips. Строгие typecheck graphs девяти изменённых Host
tests/fixtures и двух Cross-Team tests проходят. Полный Host test typecheck дважды
завершился локальным кодом 137 без TypeScript diagnostics, включая отдельный
последовательный запуск; он не считается пройденным и остаётся обязательной
проверкой CI. Отдельные локальные результаты не суммируются с этими числами
повторно. Исходная native/Desktop/Windows приёмка итогового head, активный
cold/selected путь и оставшаяся Family C integration остаются открытыми.

Отдельный подтверждённый landing CI blocker
[GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
закрыт обновлением только `ws` до исправленной `8.23.0` в обоих dependency graphs.
Закреплённый `pnpm 11.22.0` устанавливает frozen lockfile с прежней release-age
policy. Оба существующих audit helpers завершаются успешно: high/critical — 0;
оставшиеся low/moderate — 16/62 в root и 1/24 в landing. Обычный localhost echo,
один ping/pong и normal close с фактически установленной `ws 8.23.0` проходят.
Версии Node, TypeScript, pnpm, audit policy и age exceptions не изменены.

### Проверенные originals и подготовка выбранного source — C04 / G2

Следующая порция сохраняет существующих владельцев и не включает новый G3 writer,
Main protocol или общий cold startup. Каждая часть прошла два review раунда и
независимое чтение итогового source. Параллельный renderer-коммит `598011b3`
с исправлением release initial attachment uploads сохранён как родитель.

| Часть | Результат |
| --- | --- |
| Source | Metadata фиксирует полный raw Host parent, commands/index и существующий Header без KDF. Actual raw member/template slot и current/reference/absence сохраняются до await. Только реально выданный original может получить и потребить выбранный proof. |
| Management | Credential/Skill/Extension lookup, pending и original replay читают исходную запись без подготовки текущего material. Protected trash проверяет сохранённые path/token и физический parent. Проверка секрета credential использует исходный KDF и допускает завершение той же команды во время проверки. |
| Launch | Добавочный reopen читает настоящий Launch под исходным fence и original guard без fresh definition, worktree/readiness finalization или записи. Обычный свежий constructor сохраняет прежнее поведение. |
| G2 physical capture | Общий SDK-free codec и retained reader используют одну descriptor grammar и тот же строгий Host owner schema. Main сохраняет реальные descriptor/raw owner associations; Host отдельно выполняет полный strict parse. |
| Реальный writer lease | Checking API принимает только объект настоящего acquisition и точный root. Копии/callbacks не дают provenance. Потеря запрещает новый issuer; cleanup восстановленного исходного каталога сохраняет возможность освободить свой lock. |

Shared seed/raw/Header lifetime, выбранный current pointer и cutoff конкретного
вызова разделены. Продвижение current не отравляет действительный historical
reference. Seal запрещает новую подготовку, но не отменяет уже выданную проверку
действительных originals. Settlement дожидается callback и finalizer именно этого
cache entry. Потеря внешнего lease, включая отказ до входа в callback, остаётся
sticky после возвращения того же каталога.

Management helper сохраняет полную request и те же physical observations через
await до handler. Двенадцать actual read-handoff controls воспроизвели замену
записи/namespace, ещё три — query или nested payload. После закрывающей namespace
проверки новое storage чтение не запускается. C01 disposal control запускает тот
же initialization через fresh catalog: absent credential lookup больше не обязан
подготавливать material. Все deadline/lease/callback/Header/native-zero assertions
сохранены.

G2 сохраняет Main error adapters, raw 0644 policy, 256 KiB cap-plus-one и
immediate-parent identity без изменяемых timestamps. Физическая замена не лечится
равными байтами; обычное создание соседа допустимо. Transport-only association не
получает фиктивный raw profile. Carrier, producer opt-ins и source issuer остаются
следующей согласованной G2/G3 частью.

На совместном дереве проходят **253/253 случая в десяти полных Host suites без
skips**, включая неизменённые legacy source positives, полный Launch, management
owners/RPC, actual lease и C01 disposal. Целевые Main descriptor/originals проверки
проходят **12/12**; 18 остальных cases этого файла не выбирались. TEST parser
проходит **16/16** без skips. Полный Main file run ранее завершился локальным 137
на collection без результата assertions.

Отдельно прошли строгие G2 Host source/test и Main production graphs, Launch
source/test и оба графа lease; G2 Main test graph завершился 137. Финальный
management five-test graph прошёл. Eleven-source management strict/declaration
проверки прошли до последних guard-only поправок, но итоговый source graph
завершился 137 без diagnostics. Итоговый selected-source strict graph, включая
single-threaded попытку после устранения type import cycle, также завершился 137.
Эти результаты не считаются PASS и остаются current CI gate. После оборванного
emit runtime JS восстановлен из фактических TS sources для execution; генерация
не выдаётся за semantic typecheck. Caps и architecture guard проходят с прежними
5638 production files, 139 exceptions и лимитом 800 строк.

TEST parser Alice/Bob распознаёт ровно один исходный retry wrapper и проверяет
фактически завершённые tuples. First-seen reverse retry остаётся отказом; текст
wrapper не доказывает доставку исходного запроса модели. В artifact `2430c14a`
reverse seed остановился на existing-host health/identity проверке до model
submission. Исправление parser не объявляет native delivery исправленной и не
меняет исходные budgets, receipts или cleanup assertions.

Свежий [native app lifecycle на `4fd306cb`](https://github.com/777genius/agent-teams-ai/actions/runs/46749394772/job/143007996529)
прошёл 29/29 проверок: создание/доставка/Stop, отказ неизвестной модели до открытия
lane и recovery после offline restart. Граница результата: Darwin x64,
Node 26.12.1, OpenCode 2.1.4, SDK `275251d2`, runtime 0.0.162 в cli-source,
authless local provider, candidate-not-delivered. Free big-pickle step пропущен.
Это не заменяет Linux packaged runtime 0.0.161 Alice/Bob, Windows или итоговый
commit gate.

### Проверенные source codecs, material и установщик — G2 / G3

Эта порция продолжает `9810c204` поверх параллельного `e34f0ba1`: проверка Tasks
после lock-owned census сохранена вместе с четырьмя исходными race controls.
Goal #1315 и старое ancestry #1322 не переносятся повторно. Значимые source
изменения прошли предварительные R1/R2 и независимое итоговое чтение.

| Часть | Проверенное поведение |
| --- | --- |
| Установщик | Только настоящий acquired lease и тот же полный strict Host profile выдают private issuer. File Desktop/Host и явный programmatic вариант разделены; физические originals, raw Host namespace и launcher namespace проверяются независимо. Подмена, потеря и восстановление исходных файлов не возрождают выданный issuer. |
| Candidate material | Реальная выбранная подготовка связывает полный grant/candidate, D, новый C и seed metadata с тем же Header. Сохраняется исходный порядок полей исторического D. Неверный caller не отравляет original; наблюдавшаяся потеря original остаётся sticky. Копии, proxy и заменённый static checker не дают prepared authority. |
| Codecs и index | Строгие новые companions, F/R/N и predecessor relations проверяются независимо от скопированных hashes. Mixed index v2 сохраняет старые записи и алгоритмы, потребляет только точный legacy tail и не возвращается к v1. Незавершённая индексированная запись не означает runnable admission. |
| Последняя проверка публикации | Четыре pure projections перенесены целиком в существующий runtimeRecipe. Native/fd helper использует те же custody и callbacks; файловые guards остаются открыты через синхронный Index finalizer. Старый порядок admission/index/ACK сохранён. |

Полный finite прогон восьми Host suites завершился **195/195 без skips**:
fingerprints, selection, native identity, process selections, probe origins,
OpenCode configuration, bootstrap profile и TeamOwnerStore fence. Два новых
контроля наблюдают настоящие открытые fd: между последней проверкой и commit нет
microtask handoff, а фактическая потеря Header даёт ноль admission/index writes.

Строгий bounded source/declaration graph проверяет десять изменённых production
sources и настоящий acquired-lease prerequisite; **11 roots проходят**.
Граф трёх изменённых test files также проходит. Остальные зависимости в этом bounded
графе используют существующие emitted declarations: это не полный workspace
typecheck/build. Изменённый runtime использует результаты этого успешного emit.
Первоначальные интегрированные selection workers получили SIGKILL без assertion
failure; после окончания параллельной компиляции полный selection прошёл 26/26,
затем он прошёл и в общем 195-case прогоне. Старые прерванные попытки не названы PASS.
Fast lint всех 13 изменённых TS files, diff check, source cap и architecture guard
проходят; прежние 5638 production files, 139 exceptions и лимит 800 сохранены.

Это согласованные primitives и проверка совместимости. Fresh protected writer,
G2 carrier/producer opt-ins, actual family custody/recovery, BASE/Main/OAuth и
оставшиеся cold/Create пути требуют совместной активации и текущих native/Desktop
gates. Существующие RPC request codecs не принимают новые private companions.
Дочерние PR остаются открытыми до полной приёмки; эта порция не объявляет #1322 или
весь #982 завершённым.

## Актуальное продолжение — 12 ноября 2026

[Полное соответствие текущему frontend: десять отдельных планов](frontend-parity-2026-11-12/README.md)
ведётся в [draft PR #1186](https://github.com/777genius/agent-teams-ai/pull/1186), база —
`feat/provider-migration-stage-1`. По новому поручению владельца сохраняются existing
UI-возможности Claude Code, Codex, OpenCode V1 и V2. Планы прошли три круга ревью;
реализация и E2E выполняются, новая полная приёмка пока не заявлена.

Следующий текст сохраняет исторические checkpoints и их прежние ограничения.
Scope «только V1» ниже не описывает новую работу. Stage 2, release, включение Host
по умолчанию и merge в `main` по-прежнему не выполняются.

**Физическое отделение провайдеров (25 октября):** исходники `provider-implementations`
и независимого Session SPI теперь находятся в [old-provider-implementations](https://github.com/agent-teams-ai/old-provider-implementations).
Перенос подготовлен в [draft PR #1](https://github.com/agent-teams-ai/old-provider-implementations/pull/1), CI Node 24/26 прошёл;
merge не выполнялся. Зависимости от движка старого `agent-runtime` у этих пакетов нет.
Host/Team/Runtime owner и адаптеры Desktop остаются во frontend. Текущий provider-архив
`codex-runtime-mcp-v1` (`e3a45cde…`) собран из отдельного репозитория на
[`7573a50`](https://github.com/agent-teams-ai/old-provider-implementations/commit/7573a50842c3eeacb473f9d97d40f3ddf6ac0cf9).
От сохранённого `readonly-probe-metadata-v1` (`2aa5d730…`, source `8a5759e`)
отличаются только private Codex `driver-config.js` и его declaration: явный
`runtimeMcpServer` разрешает смену принадлежащего consumer HTTP URL при cold
restore, сохраняя точную live/native MCP policy и остальные compatibility fields.
OpenCode, public exports, metadata/dependencies и Session SPI сохранены;
состав из 209 файлов не меняется. Прежние локальные архивы остаются неизменны.
Локальный `pnpm check` прошёл: 355 source tests и оба packed consumers на каждом
из exact Node 24.21.0 и 26.11.1 с pnpm 11.18.0.
[CI этого commit](https://github.com/agent-teams-ai/old-provider-implementations/actions/runs/40668064198)
также прошёл на обеих версиях Node. Прежний actual Codex 0.162.0 readonly probe
относится к архиву `2aa5d730…`; новый native/UI PASS из неизменности probe-кода
не переносится автоматически.
PR #1 остаётся Draft; новый runtime/native/UI PASS из локального check не следует.
Этап 2 по-прежнему не входит в работу.


Обновлено: 29 октября 2026, UTC.

**Направление согласовано владельцем. Этап 1 реализуется и проверяется в изолированных lanes.**
Есть работающий legacy-host и принятые scoped E2E; полная приёмка этапа 1 ещё не завершена.
Планирование и дальнейшая разработка ведутся изолированно от release-работы.
Merge, публикация и включение нового пути остаются отдельным решением после
проверок и ревью; прежнее общее разрешение автономного merge здесь не применяется.

**Обязательное правило UI (прямое указание владельца, 22 октября): использовать
только существующий UI. Не писать новые альтернативные формы/диалоги запуска,
создания команды, resume/relaunch, задач или review.** Сохраняются существующие
компоненты, поля и сценарии. Интеграция меняет backend/API adapters и необходимые
источники данных; недостающая поддержка доводится в backend. E2E проходит через
эти же пользовательские controls, прямой API setup не заменяет приёмку диалога.

**Текущий scope — только этап 1, P0–P8 / M01–M19.** По уточнению владельца
22 октября этап 2 сейчас **не выполняем**. Он означает последующее подключение
новых Orchestrator и agent-runtime после появления их готовых реализаций и
отдельного решения начать интеграцию. Их разработка, адаптеры и переключение
не входят в текущую задачу, оценку процентов, оставшийся LOC и Definition of done.
Сейчас сохраняем только необходимые границы замены; будущее ядро не проектируем.

**OpenCode: только интеграция V1 (прямое указание владельца, 25 октября).**
Desktop/legacy-host использует `createOpenCodeV1DriverFactory`; текущий native
profile — OpenCode 1.19.4. Интеграция V2 исключена из реализации, отдельных
проверок, критериев приёмки, оставшегося LOC и оценки готовности этой программы.
V2 не подключаем как дополнительный driver или fallback и не исправляем в рамках
этой задачи: владелец считает текущую реализацию неверной. Наличие V2-кода/exports
в выделенной библиотеке и ссылок в исторической source inventory не создаёт
обязательства его интегрировать. Существующие общие CI-тесты не означают поддержку
V2 в новом Host; отдельно заниматься V2 можно только по новому поручению владельца.

**M06, выбранные interactions:** Claude permissions/questions, Codex approval/userInput,
OpenCode V1 permissions. Native OpenCode questions — unsupported/unqualified;
Host MCP не предоставляет generic ask-user замену. P0 `opencode-driver.useCases`
и frozen donor выбирают permission path без прежнего рабочего question/UI/answer
consumer. [P4.4](stage-1-legacy-host.md#p4-полноценные-несколько-участников-и-три-provider-пути)
уточняет прежнюю неоднозначную общую формулировку, сохраняя все Claude/Codex Question
workflows, pending/revoke/control guards и product approvals. Это не заявление о
поддержке native questions всеми тремя providers и не удаление прежнего UI.

## Текущий checkpoint интеграции — 29 октября

**Последний independently audited remote ref —
[`451e9bb1914e45489c182c32a085e0f2da72911c`](https://github.com/777genius/agent-teams-ai/commit/451e9bb1914e45489c182c32a085e0f2da72911c).**
Original manual [CI 40903039695](https://github.com/777genius/agent-teams-ai/actions/runs/40903039695),
attempt 1, завершился **SUCCESS: canonical + все 11 Source jobs + P7**.
Оригинальные raw receipts, source/payload bindings и cleanup независимо проверены
в указанных ниже границах. Новый controlled M19 TEST delta ещё не получает этот PASS.
[Compact sanitized audit](evidence/451-source-native-and-canonical-audit.json)
сохраняет исходные refs/digests и ограничения без bulk source pins/raw logs.

**Canonical Full qualification PASS на exact `451`:** MODE_FULL=true,
MODE_REUSE=false; четыре original root shards дают **24 104 PASS / 98 SKIP / 0 FAIL**
и 2 051 passed / 37 skipped files. Это totals именно нового manual run;
workspace/CI-script/Windows/native suites в эти root counts не включены.
Automatic Draft [CI 40901837868](https://github.com/777genius/agent-teams-ai/actions/runs/40901837868)
дал Fast feedback PASS и ожидаемый отказ Full qualification с MODE_FULL=false,
`Draft feedback does not qualify for merge`; это не regression и не полная приёмка.

**Source11 / paired readbacks PASS в своих границах.** Девять остальных jobs дают
12 original receipts; Mixed и Codex Resume/H3 независимо проверены отдельно.
Все 11 primary + три paired receipts сохраняют 1 414 source pins, совпадающих с
immutable `451` Git blobs, без before/after drift. Семь остальных Source checkpoint
payload/history/source bindings rehashed. Теперь retained Claude JSONL,
epoch-1 bundles и Downloads bytes независимо проверены там, где это явно
зафиксировано audit. Offline/same-Host Taskboard controls не превращаются в native
M05; отдельные native own-ref proofs и affected composition checks сохраняются.
Pending-open оставляет held/unknown/open-unknown debt, active input остаётся UNKNOWN
после released custody. Review PARTIAL_OR_GAP/fullM13=false не повышает unsafe rows
до authorship и не создаёт обязанности универсального tool coverage.

**Mixed `451` — scoped PASS, включая original whole-Team Stop.** Исходный scroll
показал прежнюю кнопку, затем произошёл один original Stop. Group Create/Send,
изолированный Bob Restart и продолжение всех трёх providers прошли; model observations
13/15/13, failures 0, три completed Task и exact six-line ONE/TWO effects сохранены.
Original Host/management и peers не заменены; старый Bob отсутствует, новый выбран
один раз. Все три selected sessions и четыре run sessions closed/sealed/released.
Original pinned source reached the Stop receipt only after exact runtime absence
and unchanged Host/management-only census assertions; отдельная final process table
в receipt не сохранена. Wrapper затем потребовал exact-owned SIGTERM cleanup;
final group empty/Host absent — не natural wrapper exit или отдельный Host exit code.
Прежний `36dfe` INCOMPLETE Stop не переписан и не принят задним числом.

**Codex Resume/H3 PASS на `451`.** Native Codex identity/history prefix, checkpoint
bytes и исходный helper absence после Stop проверены. H3 сохраняет alice/bob/carol,
три actual Host exit 0/null, по 12 model observations без failures, все шесть
checkpoint digests и unchanged native identities; шесть sessions closed/sealed/released.
Это native history qualification; Desktop controls и vendor authentication отдельно.

**P7 original job 123550232268 — scoped raw ACCEPT.** Bounded artifact 12910648921
(1 201 479 bytes) независимо rehashed; original P7/kernel/normal-SDK/packed receipts,
малый native module/manifest/C source, source bindings и два checkpoints/Claude JSONL
проверены. Текущий tuple — macOS build24G624 / arm64 / Node24.21.0. Full artifact
12912655632 (3 151 798 558 bytes) не downloaded/rehash: большие Electron/ASAR/SDK/
provider/runtime/renderer/terminal bytes остаются frozen receipt assertions.
Packed cleanup reached an exact-identity SIGTERM attempt while original wrapper
remained; success/final empty group не доказывают natural Quit или принятие сигнала.

**CodeQL [40903047474](https://github.com/777genius/agent-teams-ai/actions/runs/40903047474)
PASS на exact `451`.** Оба analysis jobs и SARIF provenance проверены. По сравнению
с exact main `ce967e14…` новых finding identities нет: JS/TS identity multisets равны,
Actions0 против main1. Остаются 187 inherited open branch instances; zero-alert
claim, dismissal или изменение состояния findings не выполнялись.

**Остался конкретный positive M19 seam из §8:** register/list → actual Host restart
→ прежний UI Stop того же original captured TEST child → stopped history.
Normal-live UI Kill/native SDK Stop и cold already-absent read-only row этого
positive composed workflow не заменяют. Подготовлен
[bounded controlled-native acceptance](m19-controlled-cold-ui-acceptance.md):
реальная Darwin custody и canonical registry, два real Hosts, тот же ProcessesSection
и один Stop, затем original-held-child neighbor cleanup. Actual SDK/MCP registration
остаётся отдельным original P7 proof; native SDK cold survival не заявляется.
Новый TEST step выполняется отдельно **после** original P7/sourceFreeze PASS и не
переписывает его receipt. Его собственные original raw receipts ещё не получены.

Новые TEST/workflow bytes требуют fresh exact-head combined manual CI
(`stage1_desktop=true`, `stage1_process_diagnostic=false`,
`stage1_process_qualification=true`), manual CodeQL и original raw audit после
review/commit/push. Успешные own-ref proofs переиспользуются по unchanged boundaries;
новых universal features, второго harness или original failed-action replay нет.
Это pre-run checkpoint нового controlled candidate; после зелёного exact-head run
итоговый audit/M01–M19 handoff фиксируется в PR description на immutable refs,
без отдельного retrospective code commit ради нового native цикла.
Original M19 root911 остаётся immutable SDK-custody HOLD; его release не является
утверждением нового controlled proof. **Full Stage1 не завершён до positive M19,
итогового M01–M19 mapping/review/handoff.** Real auth, other OS tuples и release/
default activation отдельно unqualified. **PR Draft; без merge/release/publication;
Stage1 P0–P8/M01–M19, existing UI, OpenCode V1 only; Stage2/V2 Host исключены.**

### Исторические snapshots интеграции

Статусы и формулировки «текущий» ниже относятся к своим исходным checkpoints;
актуальный список оставшихся проверок приведён выше.

**Текущая подготовка после merge main:** `02c2e68b1` уже запушен; он включает
main `11418fb29` без конфликтов и только пять upstream TEST files. Это обновление
базы, не новая native приёмка. Независимое ревью TEST fixes подтвердило точный
H3 profile RED→projected GREEN через production validator и успешный Mixed list
decoder: 6/6 focused tests, без FAIL/SKIP. Original receipts не изменены.
Локально meaningful Group RED→GREEN 2/2, Cross-Team RED 2 FAIL / 1 PASS→GREEN
3/3, fixture models 18/18 и main-merge regressions 25/25 прошли; strict Host
types, scoped lint и оба guards PASS. Final AST review подтвердил semantic match
всех 10 source/TEST files. Полный root typecheck остановился local OOM137;
полный Group file отменён на 90s — это не PASS и не regression evidence: прежний
принятый 50-test gate занимал 121.88s. Remote Validate/Host обязательны.
После commit/push обязательны один существующий combined CI (`stage1_desktop=true`,
`stage1_process_qualification=true`) и manual CodeQL на том же exact head.
Новый Source11/H3/P7/canonical PASS пока не заявлен.

**Дополнение после свежей проверки `26d17c7`: исправлен отдельный дефект
холодного Codex Resume с managed MCP.** Новый случайный URL принадлежащего Host
Team endpoint менял checkpoint compatibility и отклонял исходную native thread.
Canonical provider fix `7573a50` запушен и прошёл собственный CI на Node24.21.0/
26.11.1. Новый immutable `codex-runtime-mcp-v1` (`e3a45cde…`) выбран в package/lock
вместе с узким Host opt-in; source-код consumer и native MCP policy сохраняют
прежнюю thread при смене этого URL, не ослабляя foreign MCP policy. Полный
контролируемый Host candidate gate прошёл 796/796, focused граница — 59/59.
Точный [canonical provider commit](https://github.com/agent-teams-ai/old-provider-implementations/commit/7573a50842c3eeacb473f9d97d40f3ddf6ac0cf9)
и [Host/test patch](evidence/codex-runtime-mcp-frontend-host.patch)
описаны в [canonical delivery checkpoint](progress/checkpoint-2026-10-27.md#authentication-recovery-and-canonical-provider-selection).
GitHub auth восстановлена; прежний blocked/unselected handoff в истории больше
не является текущим delivery status. Свежая exact-head frontend/native/UI
квалификация остаётся отдельным обязательством. Прежний Claude Resume evidence
gap, packed P7/M17 и M19 HOLD этой отдельной Codex-проверкой не закрываются.
Исторические CI/review ниже сохраняют собственные точные source bytes и границы.

**Свежий canonical срез — exact `b63ec69`:**
[CI 40729216816](https://github.com/777genius/agent-teams-ai/actions/runs/40729216816)
прошёл Full qualification (job 122965649359): 24 034 root PASS / 0 FAIL / 98 SKIP,
2 046 passed files / 37 skipped. Отдельно прошли Host 813, controller 423, MCP 74,
scripts 179, feedback 119, release 9, MCP E2E 24 и policy 10; эти counts не прибавляются
к root total. Это свежий canonical результат после native sidecar closure,
а не перенос 8471. Original combined run завершился COMPLETED/FAILURE: canonical
и scoped P7 PASS не заменяют успешные Source11/H3. Их итоговые границы ниже;
следующая production-композиция ещё не имеет свежей квалификации.
Отдельный [canonical CI 40735000801](https://github.com/777genius/agent-teams-ai/actions/runs/40735000801)
также завершился SUCCESS на том же exact b63; Source/P7 в нём были SKIPPED.

**CodeQL на exact `b63ec69` прошёл оба анализа:**
[run 40729234419](https://github.com/777genius/agent-teams-ai/actions/runs/40729234419)
завершился SUCCESS для actions и JS/TS. Нет branch-only findings относительно
main и нет новых относительно exact 8471; в 14 sidecar source paths открытых
alerts нет. Оставшиеся 187 open instances — inherited baseline, не заявление об
alert-free репозитории. 591/592 остаются fixed; их last-occurrence commit 7fec
не переписывается как b63. Подавления/dismissals не выполнялись.

**Original Source audit `b63ec69` завершён:** run 40729216816 имеет итог
COMPLETED/FAILURE; Source jobs — 9 SUCCESS / 2 FAIL, без pending. Primary UI
receipts отдельно дают 10 scoped ACCEPT / 1 Mixed INCOMPLETE. Codex UI PASS
не превращает его job в green: этот job завершился FAIL на conditional H3,
который тоже INCOMPLETE. Полная таблица receipts/artifact IDs — в
[итоговом Source checkpoint](progress/checkpoint-2026-10-27.md#b63-original-source11-terminal-audit-and-changed-host-requalification).

Codex UI подтвердил ONE8/TWO3, исходную native thread и смену managed MCP URL;
JSONL/history prefix независимо rehashed, оба original Code Mode helpers после
Stop физически отсутствуют, native pair и 1 413 source pins неизменны. Claude
Resume также принят в своей границе, но его native JSONL отсутствует в selective
artifact: независимый transcript/prefix rehash для Claude не заявлен.

Mixed завершил один Group Create и один directed Bob Send, затем native
`group_chat_list` вернул forbidden. Реальный дефект composition — сравнение
canonical HostedTeam с легитимным capturedTeam wrapper. Group guard и existing
regressions имеют meaningful RED→GREEN / 50 affected PASS; аналогичная native
Cross-Team correction принята локально с meaningful RED→GREEN 3/3. PairAuthority остаётся строгой.
TEST decoder успешного list ARRAY независимо принят с actual MCP DTO/structured
wrapper и строгим exact group ID; это не причина исходного forbidden. Общего
нового native freeze/ACCEPT или будущего SHA ещё нет; original Mixed
receipt остаётся INCOMPLETE, member Restart не достигнут, физическое отсутствие
captured Host отдельно не доказано.

H3 остановился до native observations: artifact-only `codeModeHost` попал в strict
runtime executable profile. Approved one-line TEST projection только `path`/
`sha256` сохраняет artifact metadata/pair freeze; actual-validator RED→GREEN,
29/29 existing tests и scoped gates прошли. Primary original stderr не сохранён:
причина воспроизведена schema/CLI parse chain. Original H3 остаётся INCOMPLETE,
cleanup unconfirmed, 0 model observations; fix ещё не делает его native PASS.

Source cleanup scopes различаются: часть app epochs завершается существующим
identity-checked wrapper SIGTERM. Нет общего claims о natural Quit, нулевых
signals или отдельном Host exit code. Omitted original Downloads files и Claude
JSONL не rehashed независимо. Taskboard offline cross/default routing принят
через три cold epochs с исходными bytes, но не заменяет native Cross-Team proof;
notification Mark Read остался unavailable/already read. Review сохраняет
PARTIAL_OR_GAP, fullM13=false и unsafePromotion=false. Captured-stopped import
использует finite Node Stop fixture, не квалифицирует actual old SDK owner.

**P7 scoped raw ACCEPT — exact `b63ec69` / macOS 24G624 / arm64 / Node 24.21.0.**
Genuine ancestry и normal SDK Stop подтверждены с Claude SDK 0.3.305, Sonnet 4.6/
low: original Host 4125 exit 0/null, harness signals 0. Packed business использовал
тот же SDK, Claude Opus 4.6/medium, один original Launch и один Stop; сохранён
эффект `ONE\n`, SDK 4895 released/physically absent до Quit.

Cleanup wrapper имеет отдельную границу: перед harness cleanup в исходной app
group остаётся только app 4452; Host 4480 отсутствует именно в этой группе.
Глобальное captured Host absence подтверждено только после существующей cleanup,
достигшей identity-checked SIGTERM attempt для app group. Принятие/доставка сигнала
не записаны; итог app 0/null и пустая группа не доказывают Quit-only natural reap.
Packed Host exit code не exposed. Normal SDK proof с нулём harness signals —
отдельное подтверждение, не свойство packed wrapper.

Official Codex helper archive, три binary copies и exact two-file Codex census
проверены; packed Codex business/Code Mode lifecycle не выполнялись. Сверены
1 419 Git source pins, packed 1 413 before/after, 120 packages и 15 708 unique
archive pins. Renderer/terminal concatenated tree hashes независимо повторно
не вычислялись; original runner final checks PASS сохранены. Полный artifact
stream 12835327021 проверен, точные hashes и cleanup limits — в
[checkpoint](progress/checkpoint-2026-10-27.md#b63-p7-scoped-raw-accept-with-wrapper-cleanup-boundary).
Это scoped candidate-synthetic proof; не real-auth/other-OS/release приёмка.

**Сохранённый snapshot 8471:** следующий исходный summary относится к своему
checkpoint. Текущий terminal b63 результат указан выше; старые source refs и
receipt limits не переписываются.

**Исходный Source Desktop11 — exact `8471c25`: восемь scoped PASS,
три INCOMPLETE; общий run 40716971821 завершился FAILURE.** Этот исходный
результат не переписывается новым запуском. Mixed завершил native inputs/notices и один group
Create, затем остановился на TEST assertion порядка membership; group delivery
и Restart не квалифицированы. Taskboard завершил image add, затем остановился
на неподходящей pending-only проверке уже in-progress comment stage до focus/
typing/Comment. Codex остановился из-за отсутствующего native Code Mode sidecar
(ENOENT), без TWO; последующий all-three native restore H3 был SKIPPED.
Прежний Claude Resume gap закрыт scoped PASS этого8471, но current-head/native
приёмка целиком ещё не завершена. Исходные failed inputs не переигрываются.

Mixed TEST correction опубликован в `709f123`, Taskboard TEST correction —
в `d61e2a0`; matching RED/GREEN и полные prerequisite31/31 и32/32 прошли.
Свежего UI результата для этих исправлений пока нет. Rich retained-delivery
product correction вошёл в8471 и его canonical gate. Точные source refs,
receipts, локальные gates и ограничения сохранены в
[checkpoint](progress/checkpoint-2026-10-27.md).

**P7 принят в точной исходной границе `8471c25` / macOS24G624 / arm64:**
независимый raw audit подтвердил genuine kernel ancestry, обычный SDK process
registration/Stop и unsigned packed Launch/Stop/public-close через существующий
Claude Opus4.6/medium путь. Normal SDK Host завершился0/null; packed app —0/null,
её process group пуст, отсутствие captured Host наблюдалось. Artifact stream и
file census проверены; отдельного независимого пересчёта renderer/terminal
concatenated tree hashes после stream не заявлено. Packed Codex Code Mode этим
Claude-only сценарием не квалифицирован. Sidecar closure меняет native candidate
и требует свежей affected P7 проверки; старый PASS на новый HEAD не переносится.

Node acquisition/cache MISS→SAVE и последующий locked-SHA HIT уже подтверждены
на24G624. Это отдельные setup/diagnostic proofs; они не заменяют SDK/native/UI
приёмку. [Process candidate binding](progress/checkpoint-2026-10-27.md#prospective-process-artifact-tuple-binding)
сохраняет exact selected-manifest/native-build equality для24G90/24G624;
historical90 records не переписываются и не дают control на624.

Reviewed official Codex sidecar closure подготовлен: exact pinned companion
сохраняется рядом с native Codex и проходит candidate capture/stage/reader census;
Source отдельно наблюдает исходный own-PGID helper до Stop и его отсутствие,
без новых действий/signals. H3/Mixed direct MCP проверяют только native payload,
не заявляя live Code Mode witness. Локально43 PASS /0 FAIL /2 Darwin-only SKIP,
strict types/lint/workflow syntax прошли; фактический native PASS из этого не следует.
Canonical/CodeQL и scoped P7 на original b63 сохраняют собственные source и
artifact refs. Новые production Host corrections отменяют прежнюю H3-only reuse
границу для rebuilt candidate: обязательны fresh Source11 с Mixed delivery/
Restart, actual all-three H3, canonical, CodeQL и новый P7 ancestry/normal SDK/
packed candidate на выбранном ref. Existing manual flags достаточны; нового
selector/framework нет. Эта docs-подготовка ничего не квалифицирует, не выбирает
будущий SHA и не запускает rerun.
Draft candidate-synthetic scope,
Stage1-only и OpenCodeV1-only сохранены. Real auth, другие native OS tuples,
release/default activation остаются unqualified/отдельным решением.
**Исходный M19 root911 остаётся immutable HOLD: не adopted, не replayed и не closed.**
Исторические проценты за23октября и прежние receipt boundaries не пересчитаны.

**Исторические snapshots ниже сохраняют собственные source boundaries.**
[Checkpoint за 27–28 октября](progress/checkpoint-2026-10-27.md) сохраняет merge с
main, независимое ревью конфликтов, исправления Create/Launch/Task/group/attachment/
import/backup путей и точные результаты каждого запуска. В том историческом срезе
последний коммит с изменением CI — **`8664c62`**, он сразу запушен и добавляет только prerequisite
в одном workflow и
документацию. Код приложения и тестов побайтно совпадает с `514082c`, где поверх
production-исправления `8465a0a` принята TEST-замена CodeQL. Собственный canonical
запуск `514082c` —
[canonical CI40634432861](https://github.com/777genius/agent-teams-ai/actions/runs/40634432861)
завершился **PASS: 23 896 /0 FAIL /97 SKIP**, со всеми lint, Validate, workspace
suites и Windows smoke. TeamBackupService72 и queue27 прошли полностью.
[CodeQL40634384705](https://github.com/777genius/agent-teams-ai/actions/runs/40634384705)
прошёл оба анализа; alert590 исправлен, все три review threads resolved/outdated.

Исторический полный native/CI запуск —
[8465 / run40631328410](https://github.com/777genius/agent-teams-ai/actions/runs/40631328410),
он завершён. **Canonical Full qualification прошёл: 23 896 PASS / 0 FAIL / 97 SKIP**,
все typed lint, Validate, workspace/Host и Windows smoke. Полные affected suites
тоже прошли: TeamBackupService72 и queue27. Все десять Desktop-job остановились
на существующем 60-секундном таймауте загрузки pinned Node **до TEST/native/UI**.
Свежих native PASS, ZIP или workflow receipts нет; общий workflow имеет failure.
Исходные логи и точные границы результата сохранены.

Финальная проверка PR выявила и локально исправила CodeQL590: private TEST regex
для SDK reminder wrappers допускал экспоненциальный перебор. Последовательный
scanner сохраняет прежнюю грамматику и все проверки original/current input.
Независимый критик и root приняли семантику и линейность; **14/14** локальных
HTTP/fixture тестов прошли, включая 4 097 обёрток с недопустимым хвостом.
Собственные удалённые CodeQL и canonical проверки `514082c` прошли.
Новая macOS/native квалификация из этого локального результата не следует.

Предыдущий завершённый combined run —
[`40629530746`](https://github.com/777genius/agent-teams-ai/actions/runs/40629530746)
на точном `a98b4a1`. Canonical: **23 894 PASS / 1 FAIL / 97 SKIP**. Единственный
тест упал с ENOTEMPTY при cleanup public startup scan. Root и два критика нашли
конкретный пропуск: очередь отслеживала audit promises, но stop их не ожидал.
Исправление `8465a0a` добавляет их в существующий drain-loop. Детерминированная
регрессия воспроизвела RED, затем прошли **27/27** тестов очереди и исходный
startup-scan тест без изменений. Strict TypeScript, lint, formatting, source guard
и финальное независимое ревью точных хешей прошли. Новых API, lock, timeout,
cleanup-retry или source pins нет.

В завершённом a98 **3 из 10 Desktop-job прошли**: Create, import-only и полный
Taskboard со всеми тремя cold owner-этапами. Все собственные raw-аудиты приняты.
У шести вариантов — Member, Pending Quit, Mixed, Active Quit, import Launch,
Review — pinned Node acquisition достиг существующего 60-секундного таймаута
до TEST/native подготовки и UI. Их native receipts отсутствуют. Resume дошёл до
прежнего диалога и остановился перед исходным Launch; новых business inputs нет.
Итого сохранены четыре ZIP, четыре workflow receipts: **3 PASS / 1 INCOMPLETE**,
плюс отдельный original Taskboard epoch. Исходные попытки не перезаписаны и не
отменены; неподтверждённая глобальная причина сетевых отказов не заявляется.

Taskboard a98 подтверждает исходные Create/assign/единственный Mark resolved,
Review, вложения, notification/cross-Team, F08, Trash/Restore и холодные owner-этапы.
Независимый аудит проверил 1 367 файлов в 17 census и rollback-сохранность всех
6 файлов B и 136 файлов A. Исходная обёртка и default-B завершены через SIGTERM;
unavailable-A и rollback-A — естественно с кодом 0. Все группы пусты и captured
Hosts отсутствуют. Предыдущие результаты cleanup не переносятся автоматически.

Для a98 Resume обе полные readiness snapshots сохраняют один draft: сначала
checking, позже ready/verified, но captured signature/proof остаются null и Launch
выключен. Selected Opus probe завершён успешно и ещё не истёк; конечный prepare
response/current deep-stage association не сохранены. Source-проверка исключает
поздний same-request progress после финального proof: реальный producer публикует
его синхронно до возврата await. Конечного обоснованного исправления по этим
данным нет. Deadline, TTL, readiness и retry не ослабляются.

Предыдущий точный `4479718`,
[run40626350466](https://github.com/777genius/agent-teams-ai/actions/runs/40626350466),
сохраняет собственный **canonical PASS 23 895 / 0 / 97 и Desktop 9/10**. Actual
macOS selected-Node gate был 29/29; у a98 он прошёл 30/30. Эти scoped PASS не
заменяют отсутствующую текущую native квалификацию. Прежний Mixed447 отклонил
canonical Board-complete notice; failed HTTP body не сохранён. Два критика
подтвердили отдельный TEST-дефект по реальным Member carriers: SDK добавляет
complete system-reminder wrappers вокруг точного Runtime текста. Узкое
исправление a98 сохраняет canonical bytes/привязку/receipt/current-input/replay
и cap16; actual HTTP RED→GREEN и bounded Mixed/provider31/31 прошли. Native
уведомления/group/Restart всё ещё требуют собственного результата.

Точный upstream до `c4c576ce` включён merge `8db2347b`; при merge все 13 файлов
сохранены побайтно. Последующая отдельная portability-проверка выявила отсутствие
сборки Host перед тестами нового upstream-workflow. На всех трёх ОС не загружаются
те же dist exports. Root и критик приняли отдельную двухстрочную правку:
существующий Host build перед прежними тестами. Её собственные
[три ОС40635359186](https://github.com/777genius/agent-teams-ai/actions/runs/40635359186)
и [CodeQL40635359267](https://github.com/777genius/agent-teams-ai/actions/runs/40635359267)
прошли: Linux190 PASS/5 SKIP, macOS195 PASS, Windows170 PASS/15 SKIP
(Windows8 suites PASS/2 SKIP). Оба CodeQL-анализа `8664c62` прошли. Отдельный
[packaged Windows UI/default-model E2E40635359053](https://github.com/777genius/agent-teams-ai/actions/runs/40635359053)
тоже PASS. Общая [Electron matrix40635359127](https://github.com/777genius/agent-teams-ai/actions/runs/40635359127)
завершилась **5/5 PASS** с успешным full gate: Linux x64, обе macOS и обе Windows.
Её фактический checkout — synthetic merge `9631cb08`, чьё дерево побайтно равно
`8664c62`; эта привязка сохранена в checkpoint. Обычные packaged-проверки не
подменяют квалификацию нового Host по P7/M17. Остальной upstream сохранён.
Строгий TEST shell согласован с command printf, с исходным
RED и последующим локальным/macOS PASS. Provider-архив `2aa5d730…` и OpenCode V1
scope неизменны. Финальное source review включает matcher и исправление audit
drain и двухстрочный CI prerequisite. Финальное целостное ревью исходников и
отчёта принято; все три CodeQL review threads закрыты автоматически. Итоговый
коммит прогресса меняет только документацию, без новых source/test правок.

Frozen dashboard от 23 октября остаётся историческим снимком. Текущая native
квалификация, packed/installed P7/M17 и исходный M19 custody HOLD остаются
отдельными обязательствами. Этап 1 не объявлен завершённым, PR остаётся Draft.

## Текущая сводка приёмки

Ниже перечислены принятые границы доказательств, а не полностью закрытые строки
M01–M19. Полный сохраняемый функционал задан в [матрице](compatibility-matrix.md);
точные jobs, source/bundle pins, raw failures и ограничения — в соответствующих handoffs.
Последующие изменения не получают прежний PASS автоматически.

| Область | Уже принято | Граница результата |
| --- | --- | --- |
| [M01: состав и удаление](evidence/m01-existing-roster-trash-purge-ui-handoff.json) | Прежние Create save-only, Add/Remove/Restore, Trash/Restore/reload и identity-fenced Delete forever; соседняя команда сохранена | Stopped TEST Team, native allocations 0; UNKNOWN/native-stop случаи отдельно |
| [M03: blobs после Host replacement](evidence/m03-actual-host-replacement-blobs-handoff.json) | Task/comment metadata и точные bytes/size/SHA читаются public RPC из нового настоящего Host с тем же profile/root | Дополняет [прежний attachment UI](evidence/m03-existing-task-attachments-ui-handoff.json); Runtime не запускался, весь M03/M04 не закрыт |
| [M03 / §9: Claude native PDF](evidence/m03-claude-native-pdf-handoff.json) | PDF 589 bytes в original second DM; actual SDK/CLI document/base64 и public canonical bytes до/после cold Host | Host/native, 2170 files/errors 0; PDF UI/picker, vendor auth и полные M03/Stage1 не заявлены |
| [Прежние Task/review/notification/cross-Team controls](evidence/existing-task-workflow-ui-handoff.json) | Task11: Create/assign/dependencies/drag, attachments/comments/reload, Request Changes/Approve/Disapprove, notification View/read/delete и cross-Team Send/Reply прошли через прежний UI | Canonical offline owner, Runtime sessions 0; 2665 retained files, qualification issues 0. SIGTERM dev wrapper; natural app exit, native authorship/delivery и полный M13 здесь не заявлены |
| [M05: native cross-Team](evidence/m05-native-cross-team-roundtrip-handoff.json) | Mixed Claude/Codex/OpenCode + вторая Claude-команда; exact recipients/replyTo, 12 успешных inputs, 3 задачи и cold readback без replay | Native/Host proof; полная mixed UI приёмка отдельно. [Прежний group UI](evidence/m05-existing-group-native-ui-handoff.json) имеет свой двух-Claude scope |
| [M06: Claude approvals](evidence/m06-existing-approval-ui-handoff.json) | Прежние Composer/Sheet: Bash Deny, Write Preview/Allow, Allow all и следующий auto Write, Question Deny/TEST_BLUE; 6 inputs, 21 model requests, 15 tool results, затем Stop/released | Host-lifetime policy; Bash Allow, pending-permission cancel, cold policy, natural Quit и vendor auth не заявлены. [Codex Question UI](evidence/m06-existing-codex-question-ui-handoff.json) принят отдельно |
| [M03/M06: OpenCode native PNG/permissions](evidence/m03-m06-opencode-native-image-permission-handoff.json) | Два original DM, PNG 71 bytes и точные warm/cold canonical bytes; 2 current-input permission resolved один раз, оба Host exit0 | Host/native V1 1.19.4 на macOS arm64; 2330 files, errors 0. Desktop UI/vendor auth/whole-tree cleanup и полные строки M03/M06 не заявлены |
| [M07: shared OpenCode](evidence/m07-opencode-shared-native-isolation-handoff.json) | Один actual 1.19.4 server, две native public-D sessions; A.close сохраняет UNKNOWN, B2 продолжает свою history/reply, исходный CapturedProcess owner завершает server | Проверка Driver; production Host остаётся dedicated, shared Host pool/reference manager не заявляется |
| [M13: native Codex failed-tool](evidence/m13-codex-native-failed-tool-handoff.json) | Исходный TaskStart → настоящий shell exit7 → успешный содержащий input; exact dirty before/final blobs читаются после Stop без новой allocation | PARTIAL/nonreviewable, executionSeq0, без nativeCaptureProof и writable content; index/посторонние bytes сохранены, 2247 files/184 directories, issues 0. Это не Bash authorship, OpenCode, Desktop Changes или полный M13 |
| [M13: native OpenCode V1 failed-tool](evidence/m13-opencode-native-failed-tool-handoff.json) | Исходный TaskStart → actual 1.19.4 Bash exit7 → успешный содержащий input; exact before/final blobs читаются после Stop без новой allocation | PARTIAL/nonreviewable, executionSeq0, без nativeCaptureProof/writable content; index/посторонние bytes сохранены, 2201 files/174 directories, issues 0. Tool text не служит доказательством exit7; M13/Stage1 остаются открытыми |
| [M13: Claude warm/cold review](evidence/m13-existing-native-review-warm-cold-ui-handoff.json) | Прежние Changes Keep/Reject/Undo/Redo, History/reload и отдельный cold Host/app readback; 2 qualified Edit + 5 partial failed/hook/Write/background rows | 2614/5242 retained files, errors 0; cold allocations/inputs 0. Writable context только native-review.ts; partial rows не повышены до authorship, SDK cleanup/vendor auth/полные M13 и Stage1 не заявлены |
| [M19: cold original row](evidence/m19-existing-cold-original-row-ui-handoff.json) | Прежний ProcessesSection и unified API читают исходный processRef после Host crash; target absent/Kill 0, original gen 1 detached/held/unknown; новых inputs/Stop/allocation/replay нет | Только read-only scope. Original 911 остаётся INCOMPLETE/SDK HOLD; это не живой cold Stop или SDK-root cleanup. [Live UI Kill + следующее сообщение](evidence/m19-existing-live-process-ui-handoff.json) принят отдельно |

Также уже приняты scoped [pristine Claude Launch](evidence/m02-existing-pristine-claude-launch-ui-handoff.json),
[холодный Resume](evidence/m16-existing-cold-resume-ui-handoff.json),
[fresh relaunch](evidence/m16-existing-fresh-relaunch-ui-handoff.json),
[Skills](evidence/m15-existing-skills-ui-handoff.json) и
[Quit/cold-start](evidence/m18-existing-quit-ui-handoff.json). Их отдельные provider,
OS, inference и cleanup ограничения сохраняются; они не заменяют оставшуюся матрицу.

[M03: вложения native chat через прежний UI](evidence/m03-existing-native-chat-attachments-ui-handoff.json):
два исходных Claude input и 11 localhost model observations прошли Composer/Send,
раскрытие исходного сообщения по canonical messageId, PNG preview и точное скачивание
TXT 40 bytes. Исходный PNG 71 bytes сохранён; штатный canvas подготовил PNG 90 bytes,
одинаковый в preview/canonical blobs/native request. Исправлены три строки проекции
публичных metadata; UI прежний. Original Stop подтвердил captured native PID absent
и Runtime closed/released до Quit; app exit0, Host отсутствует, writer released,
сохранён 2591 файл. Raw Chat2/3/4 и отказ collector 39 сохранены; успешный Chat5
квалифицирован новым collector без повторного запуска workflow. Это scoped
Claude/macOS arm64 дополнение: vendor auth/inference, native picker, размерные/OS
границы, global Quit и полные M03/Stage1 не квалифицированы; этап 2 исключён.

[M03 / §9: native PDF Claude](evidence/m03-claude-native-pdf-handoff.json):
actual SDK 0.3.305 / CLI передали один PDF 589 bytes во втором из двух исходных DM
как `document/source.type:base64/media_type:application/pdf`; native bytes и
canonical blob имеют один SHA `b68de0…`. Public attachment read до и после cold
Host вернул те же bytes; 11 model observations, failures 0, без новых native inputs
после restart. Исходный Stop — closed/released, оба Host exit0/null; 2170 files,
errors 0, manifest `54ab03c…`. Это отдельное доказательство PDF serialization §9,
дополняющее прежний Chat5 PNG/TXT: PDF UI/picker, vendor auth, все MIME/provider/OS,
независимая whole-tree cleanup и полная Stage1 им не квалифицированы.

[M03: native PNG Codex](evidence/m03-codex-native-message-image-handoff.json): standalone Host + actual Codex 0.162.0 передали два
исходных DM; второй содержит PNG 71 bytes с точными opaque red/green pixels и
native base64/data part. Public canonical attachment bytes совпали до и после
cold Host; всего 11 model observations, новых native inputs после restart нет.
Исходный Stop дал closed/released, оба Host exit0 без сигнала; 2235 files, issues 0,
manifest `76b9882…`. Прежний `03c097…` сохранён INCOMPLETE: TEST oracle не учитывал
native `</image>` delimiter; исправлен только точный допустимый wrapper. Это
Host/native proof без UI, vendor auth/inference, native picker или независимой
whole-tree cleanup; полная Stage1 остаётся открытой.

[M03/M06: native PNG и permissions OpenCode V1](evidence/m03-m06-opencode-native-image-permission-handoff.json):
два исходных DM завершились успешно; второй передал PNG 71 bytes с точными
2×1 red/green pixels и canonical bytes до/после cold Host. Два разных pending
permission разрешены ровно по одному разу для своего original input; 11 model
observations, failures 0, оба Host exit0, Stop closed/released. Квалифицированы
2330 retained files, errors 0, manifest `12c351d…`. Это Host/native proof на
macOS arm64 без Desktop UI, vendor auth и независимой whole-tree cleanup.
Прежние UNKNOWN/INCOMPLETE, включая unconfirmed Host exit `68e0f5…`, и M19 SDK HOLD
сохранены; полные M03/M06/M13 и итоговые Stage1 gates этим proof не закрыты.

Текущие незакрытые проверки и неопределённости перечислены в checkpoint выше:
исправленный native Mixed и итоговая проверка candidate, а также packed tuple
и исходный M19 custody. Cold owner/default и Resume отдельного исторического `3d147d2` запуска прошли;
их новые результаты не изменяют исходные failed/UNKNOWN traces.
Task11 принят в своём
offline scope; [обычные Claude warm/cold review](evidence/m13-existing-native-review-warm-cold-ui-handoff.json)
`57c477…` / `4bd123…` (RO0002) приняты в указанной границе. Retention manifests:
`723c190…` / `eb0a10…`, collection/qualification errors 0.
Прежний cold `6b1577…` остаётся INCOMPLETE: singleton TEST cache oracle и его raw
failure сохранены; новый RO0002 сохраняет все шесть warm keys и старые файлы без
повтора native work.
Остальная перечисленная приёмка ещё не объявляется PASS. Исторический
[packed Launch/app.relaunch](evidence/p7-packed-existing-launch-relaunch-ui-handoff.json)
относится только к его зафиксированным bytes, а не к нынешним исправлениям.
**M13: поведенческие proofs выбранных поддерживаемых путей приняты; итоговые
gates текущего candidate ещё не завершены.** Совокупность qualified native Edit
Claude/Codex/OpenCode, failed-tool tuples всех трёх profiles, Claude same-file
post-hook и correlated background completion, прежних Changes/mixed-hunk review
и warm/cold readback покрывает эти acceptance paths. Недоказанное авторство
произвольных Bash/Write/background effects и external/overlapping writers остаётся
gap/nonreviewable по [§10 контракта](stage-1-contracts.md#10-task-lifecycle-и-evidencereview),
без unsafe Apply и без требования универсального capture engine. Это не закрывает
итоговые M13/Stage1 review, CI или P7. Исторические GAP/`fullM13: false` ниже и в
handoffs сохраняют границы своих отдельных snapshots; они не являются новым списком
обязательных tool classes. UNKNOWN/HOLD и raw INCOMPLETE сохраняются, original
M19 SDK HOLD не снят.
Canonical qualification на `3d147d2` прошла; исправленный Mixed и итоговая фиксация candidate
ещё предстоят. Старые тестовые счётчики ниже относятся к соответствующим
историческим snapshots, не к текущему CI.
Доставка остаётся **draft-only**: без merge в main/release, публикации или
включения нового пути пользователям; этап 2 сейчас не выполняется.

## История отдельных проверок

Следующие записи сохраняют исходный scope каждого proof и состояние **на момент
его capture**. Фразы «ещё не проверено/подключено» и старые test counts внутри
этой истории не являются текущим списком работ. Текущий список и более новые
принятые handoffs находятся выше и в [матрице](compatibility-matrix.md).

[Доска задач и вложения через существующий UI](evidence/m03-existing-task-attachments-ui-handoff.json)
прошли свежий Electron E2E: создание, зависимости, назначение, сортировка мышью,
blocked/unblocked Start, загрузка и preview изображения Task, файл комментария,
renderer reload, точное скачивание и удаление изображения с сохранением комментария.
Байты сверены с canonical artifacts; исходные add/comment/remove завершены.
App exit0, Host отсутствует, группа пуста, writer освобождён; сохранены 2655 файлов.
Это offline Team owner и прежние controls: native/chat delivery, cold UI restart,
размерные границы и полные M03/M04 этим proof не закрыты. Public blobs после actual
Host replacement приняты отдельно в текущей сводке. Прежние отказы сохранены.

[Pristine Claude Launch UI](evidence/m02-existing-pristine-claude-launch-ui-handoff.json)
прошёл с обычным Host и выбранной provider library: существующий диалог изменяет
модель/effort/prompt, native CLI выполняет задачи, сообщения и Bash, исходный Stop
освобождает custody, настройки сохраняются после reload. Один native input,
8 model steps, 2 read-only model checks, без ошибок; app exit0, Host отсутствует,
группа пуста, writer released. Это изолированный TEST HOME и localhost API,
без vendor credentials. Исправлен только ранний клик теста до hydration формы;
Resume/relaunch, packed приложение и полная Stage1 этим прогоном не закрыты.

[Холодный Resume через существующий UI](evidence/m16-existing-cold-resume-ui-handoff.json)
прошёл на выбранном provider00b: Launch, Stop, guarded Quit, холодное открытие того же
профиля, явный выбор checkpoint, новое сообщение с прежней native history и второй
Stop. Оба input succeeded, custody released; app exit0, Host отсутствует, writer
освобождён. Сохранены 2477 файлов; прежние отказы не изменены. Исправлено только
ожидание inherited fieldset disabledness в TEST controls. Это localhost SDK/CLI
proof, без vendor auth, multi-member Resume и automatic app.relaunch.

[Fresh relaunch существующей команды](evidence/m16-existing-fresh-relaunch-ui-handoff.json)
прошёл отдельно: после первого Stop прежний Launch-диалог создаёт новую беседу
с новым run/principal/generation, сохраняя участника, завершённую задачу и оба
ответа в существующем чате. Два native input, 11 model steps, два Stop с released
custody до app cleanup; Host отсутствует, writer released. Это fresh conversation
в одном Host, без восстановления checkpoint, cold Resume и vendor auth.

[Scoped Codex Question UI proof](evidence/m06-existing-codex-question-ui-handoff.json)
прошёл на настоящем Codex 0.162.0 с localhost inference/MCP: прежние Composer и
Question Sheet передали два исходных ответа — `accept` с выбранным значением и
`decline`. Получены два canonical receipt и видимые ответы агента; native custody
освобождена, Desktop/Host завершились без сигналов, writer lock отсутствует.
Первый отказ объяснён TEST policy `never`; исправлены только две policy фикстуры
на `on-request`, sandbox сохранён. Raw/source/bundle evidence сохранены отдельно.
Исторический Host gate этого snapshot: **734/734 PASS**, 97 файлов, без пропусков.
Вложения Task, cold Resume и новые Claude approvals имеют отдельные принятые
handoffs в текущей сводке. Сам Codex Question результат — scoped M06 proof,
не vendor auth, не все формы вопросов и не завершение этапа 1.

[M19: существующий ProcessesSection и следующее сообщение](evidence/m19-existing-live-process-ui-handoff.json)
прошли отдельный Desktop E2E на provider dad39: один Kill исходного сервиса,
работающий сосед, native acknowledgment и второй успешный input в той же session,
видимый ответ человеку, затем Team Stop с released custody. Original job и retainer
завершились с кодом 0; сохранены 7997 файлов и исходные source/bundle pins.
App закрылась без harness signal, Host отсутствует, writer released. Это normal-live
proof; crash/cold, native Quit, whole-tree finality и полный M19 не заявляются.

[M19: live ancestry и штатный Stop](evidence/m19-native-live-registration-stop-handoff.json)
прошли kernel и actual SDK/MCP proof: исходный процесс из другой OS-сессии
зарегистрирован, Human Stop подтвердил его отсутствие, соседний сервис продолжил
отвечать, owner cleanup завершён. TEST-модель учитывает точное native completion
notification; ошибок нет. Прежний отказ сохранён отдельно. Этот normal Stop proof не квалифицирует cold/crash
или Desktop: более новые live UI и cold read-only handoffs перечислены в сводке.

[Scoped cross-Team UI proof](evidence/m05-existing-cross-team-ui-handoff.json)
подтвердил отправку, ответ и reload через существующие Messages/Composer с canonical
receipts обеих команд в одном Host. Exact source/bundle bytes и raw failures
сохранены локально и исключены из Git. Завершение тестовых процессов потребовало
scoped SIGTERM; естественный Quit, native reply и полный M05 этим не закрыты.

[Scoped OpenCode task capture](evidence/m13-opencode-native-task-capture-handoff.json)
подтверждён сверкой 1185 сохранённых файлов исходного native PASS: явный Start
задачи, actual OpenCode read/edit, один qualified ledger event и cold Reject
с восстановлением исходных dirty bytes без изменения index и посторонних файлов.
Все 50 OpenCode protocol JS совпадают с выбранной текущей provider library;
позднейшие Host wrapper/lifecycle изменения этим старым прогоном не проверены.
Исторический ENOENT остаётся отдельным failed outcome; причинный fix не заявляется.
Desktop Changes, failed/background capture и полный M13 остаются открытыми.

[Scoped Skills UI proof](evidence/m15-existing-skills-ui-handoff.json) прошёл через
существующие Import/Create/Edit/Delete: exact bytes, stale source/context, OS Trash
с сохранением замены по старому имени и удержание UNKNOWN. Приложение и Host вышли
с кодом 0; source/bundle evidence и скриншоты сохранены. Plugins/MCP, provider auth
и полный M15 остаются отдельными открытыми сценариями.

[Scoped Quit и cold-start proof](evidence/m18-existing-quit-ui-handoff.json)
подтвердил закрытие при активном input с очередью и во время native provider open.
Существующий Composer и public guarded Quit API сохраняют исходы UNKNOWN/cancelled;
Electron, Host и CLI завершаются без сигналов тестовой очистки, writer освобождён.
Оба прежних TEST-профиля открываются без native allocation/replay и сохраняют точные
Runtime/product records через второе закрытие, включая исходный pending-open debt.
Все четыре job PASS; прежние отказы сохранены. Это localhost SDK/CLI proof:
автоматический app.relaunch, vendor auth, другие providers/OS и полный M18 открыты.

Доставка по уточнению владельца: PR остаются **draft**; в основную/release ветку
их не мержим. Допустим стек небольших зависимых PR и объединение проверенных частей
только в отдельную изолированную integration-ветку. Это не разрешение включить путь
пользователям. Feature/business policy остаётся в Team/Runtime owners legacy-host;
UI сохраняет формы и presentation, Desktop backend — IPC/transport/composition.
**Переиспользуем существующие CreateTeamDialog/LaunchTeamDialog и остальные формы
со всеми полями и сценариями.** Отдельный урезанный Host UI не создаём. Подключение
делается через backend/API и данные существующих компонентов; отсутствие поддержки
поля исправляется в backend, а не обходится новым диалогом.

[Scoped M10 native proof](evidence/m10-native-compaction-handoff.json) подтвердил
настоящий manual compact в Claude CLI: после штатного Stop и cold recapture
следующий исходный input получает актуальные roster/Task context ровно один раз.
Проверены original identity/ASK, отсутствие скрытого input и cold proof без native
allocation. Три Host завершились, захваченные native processes отсутствуют.
Hot roster, automatic compaction, Desktop и полный M10 этим proof не закрываются.

[Scoped Codex appOnly proof](evidence/m02-codex-app-only-native-handoff.json)
прошёл на настоящем Codex 0.162.0 с localhost inference. Native catalog содержит
ровно захваченный Team MCP subset; выбранные внешние и ambient MCP не получили
initialize/list/call. Собственные loopback OAuth metadata GET учитываются отдельно:
это не утверждение об отсутствии HTTP. Изменение native catalog отказало следующему
input до отправки, исходный outcome не повторялся; cleanup подтверждён. `inheritLead`,
OpenCode и полный M02/M15 этим прогоном не закрываются.

[Scoped Codex inheritLead proof](evidence/m02-codex-inherit-lead-native-handoff.json)
подтвердил один исходный input/result и один настоящий read-only MCP echo при двух
model requests. Selected initialize/list/call: 4/4/1, ambient: 0/0/0; собственные
OAuth metadata GET: 24/96, поэтому zero-network не заявляется. Изменение выбранного
catalog отказало следующему distinct input как `known-not-sent`, без replay;
native permission policy не менялась, cleanup подтверждён.

[Scoped OpenCode appOnly proof](evidence/m02-opencode-app-only-native-handoff.json)
показал ровно 27 захваченных Team tools и один исходный успешный result: raw HTTP
attempt к local model endpoint и admitted request — по одному, external selected/
ambient MCP и OAuth counters — ноль. Это не общий HTTP census. После отзыва
исходного Team MCP endpoint следующий distinct input получил `known-not-sent`:
проверена потеря captured authority, не config-file drift. Этот appOnly case
использовал прежний provider baseline 49448 и остаётся отдельным доказательством.

[Scoped OpenCode inheritLead proof](evidence/m02-opencode-inherit-lead-native-handoff.json)
на D55/209 + SPI/12 подтвердил один исходный successful result, два local model
HTTP requests, exact27 Team tools + selected echo и selected initialize/list/call
1/1/1 при ambient 0/0/0; metadata GET отдельно: 1/0. После изменения captured
selected catalog следующий distinct input получил `known-not-sent`, без новых
requests/calls или replay. Native subprocess exit0, cleanup и полные afterpins
подтверждены. Product native PASS отделён от managed-wrapper observation UNKNOWN:
сохранён `running`, но записанный PID отсутствует; raw ошибка сохранена без retry
и ремонта metadata. Полные M02/M15 и этап 1 остаются открытыми; этап 2 исключён.

[Scoped M11 native proof](evidence/m11-ordinary-subagent-native-handoff.json) прошёл на
официальном SDK 0.3.305 и настоящем Claude CLI с локальной inference-фикстурой:
ASK/DO, дочерний Write и provenance, отсутствие Team grants у child,
остановка родителя и сохранение работы соседнего участника. Остановленный input
остаётся `unknown`; полный M11, UI logs, M13 child attribution и реальная авторизация
этим прогоном не закрываются. Raw отказы прежних test-oracle и успешный новый epoch
сохранены раздельно, без повторного выполнения эффектов при проверке evidence.

[Scoped M11 Logs/Stats UI proof](evidence/m11-existing-native-logs-stats-ui-handoff.json)
прошёл через прежний MemberDetailDialog и renderer reload на сохранённых native
child facts: original provenance и parent usage показаны без replay и сложения
child totals. После Host close исходные 24 canonical файла, profile и receipt
не изменились; raw PASS, screenshots и точный source/bundle epoch сохранены.
Task Activity/detail/logstream, полный M11 и этап 1 остаются открытыми; этап 2 исключён.

[Отмена saved-model probe после отзыва прав](evidence/p5-saved-model-revoke-cleanup-handoff.json)
исправлена: exact original context разрешает завершить уже запущенную проверку,
новые проверки и чтения по-прежнему требуют действующих прав. Owner/lease guards
сохранены. Регрессия RED → GREEN, шесть focused source-проверок, types/lint PASS;
это controlled-provider proof, без нового native запуска.

**Принят scoped Electron E2E импорта сохранённой legacy-команды через исходный
[LaunchTeamDialog](evidence/p6-existing-stopped-import-ui-v1/manifest.json).**
Прежняя кнопка Launch импортирует конфигурацию, задачи, комментарии, ссылки и
attachment bytes в canonical Host target. Сохранённые поля показаны в том же
диалоге; два настоящих SDK/CLI model-probe к localhost прошли и освободили ресурсы.
После Close и renderer reload прежняя карточка по точному Team ID открывает тот же
import/диалог без повторного model request. Исходные файлы не меняются, Runtime
sessions/captures и Team inputs отсутствуют: **Launch Submit здесь не выполняется**.
Managed job exit0/PASS, Host отсутствует, TEST process group пуста, sentinel
отказов нет; сохранены 458 файлов evidence. Ранее выявленные ошибки и неудачные
test-oracle попытки сохранены отдельно. Полный M16 и ранее запущенные native Teams
этот прогон не закрывает.

[Вложения исходного сообщения Task](evidence/m03-m04-source-message-attachments-handoff.json)
подключены к прежним AttachmentDisplay/Kanban controls через единый API. Чтение
привязано к exact owner/Team/Task и исходному message snapshot, ограничено по размеру
и проверяет итоговый SHA-256; private пути в renderer не передаются. Прошли восемь
current-source Host и 36 Main/renderer/UI проверок, types/lint/format PASS. Actual
Electron thumbnail/download acceptance ещё не выполнен; это не закрытие M03/M04.

[OpenCode native payload probe](evidence/p6-opencode-filechange-payload-probe-v1/manifest.json)
сохранён отдельным TEST tuple **1.19.4 / SHA `417af539…`**; отказ прежнего
1.18.35 pin сохранён без эффекта и не переобозначен как новый proof. Один native
read → edit сохранил исходный dirty marker, TEST process group пуста. Raw
`metadata.filediff` содержит `file/patch/additions/deletions`, а не полные
`before/after`; установленный V1 projector теряет metadata. Это payload probe,
без auth/UI parity; **M13 остаётся открытым**. Копии и hashes проверены без replay.

**[Scoped native → прежний Changes UI](evidence/p6-native-review-composite-v1/manifest.json)
подтверждён составным evidence без повторного native input.** Настоящие SDK/CLI
создают Task через MCP; исходный Task Start передаёт exact outbox/input, два
foreground Edit сохраняют dirty before/final bytes и immutable attribution.
Исходные Keep/Reject дают точные mixed bytes; после перезапуска Host/app прежние
Undo/Redo, History и renderer reload сохраняют решения и посторонние файлы.
Первый run остановился на ложном external-write guard, продолжение — на слишком
строгом сравнении вычисляемого cache. Guard исправлен, cache сверён с production
алгоритмом; отдельная read-only reconciliation проверила пропущенные инварианты.
**Обе raw-квитанции остаются INCOMPLETE.** При shutdown Runtime дописал по два
повторных closed-state events; остальные поля и исходные inputs сохранены.
Сохранены оба selected collection tree, source epochs, logs и screenshot.
Это выбранные успешные Claude Edit, не полный M13/этап 1 и не vendor inference.

[Дополнительный native Changes readback](evidence/p6-existing-native-review-history-ui-v1/manifest.json)
сохранён как отдельный **PASS/exit0**: прежний History показывает undo2/redo0,
renderer reload сохраняет точные mixed bytes и authoritative review snapshot;
Host отсутствует, TEST process group пуста. Этот run не повторяет ни native input,
ни Keep/Reject/Undo/Redo. Исходный native run (`6758429e…`) и отдельный run четырёх
review actions (`9b99345c…`) остаются **INCOMPLETE**; архив связывает три source epochs,
raw-квитанции, bundles, logs и screenshot. Предыдущая попытка keyboard-навигации
вставила 59 отступов по два пробела в editor draft: его точные bytes, SHA и inode
сохранены без discard или применения к файлу. Отдельный pre-app job `fa0d1b4d…`
отказал из-за ошибки helper mode до создания raw-квитанции и запуска приложения;
этот отказ не переобозначен как PASS. Это scoped Claude Changes evidence,
**не полная M13/этап 1 приёмка**.

**Принят scoped Electron E2E исходного Changes UI:**
[решения и renderer reload](evidence/p6-existing-review-ui-v1/manifest.json),
[отдельный перезапуск Host/app и внешняя правка](evidence/p6-existing-review-readback-ui-v1/manifest.json).
Оригинальные hunk-controls сохраняют первый hunk, отклоняют второй и немедленно
записывают точные смешанные bytes на диск; Undo/Redo и история сохраняются после
reload и полного перезапуска. Git index и посторонний untracked-файл не меняются.
После внешней TEST-правки прежний Changes показывает Changed on disk и блокирует
Undo, сохраняя внешние bytes. Оба managed job завершились exit0/PASS;
Host отсутствует, TEST process groups пусты, selected sources не менялись.
Сохранены 413 + 416 файлов evidence. Исправлена реальная гонка: параллельные
чтения hydration больше не создают user-mutation receipts; неизвестные реальные
записи по-прежнему удерживаются. Регрессия воспроизведена RED → GREEN, 164 теста.
**Это fixture-ledger → настоящий Desktop/Main/Host/filesystem, не native M13
attribution.** Agent-wide changes, другие workspace/provider profiles, direct-edit
crash с недоказанным commit и полный этап 1 остаются открытыми.

[Настоящий Host/native capture](evidence/p6-host-native-capture-handoff.json)
подтвердил цепочку MCP task_create → человеческий task.start → TaskRecovery outbox
→ native input → четыре partial ledger rows: failed Bash, Edit, Write и отдельный
файл delayed post-hook. Original owner/input/generation сохранены; background и
grouped overlap дают gaps. Native runner exit1 сохранился как исходный результат:
ошибка была в terminal-ID oracle теста. Read-only reconciliation проверил исходные
records/bytes и physical cleanup без повторных effects; Host exit0, custody released.
Это подтверждает partial capture, **не полноту M13 и не Desktop review этого capture**.

[Native Codex file-change payload](evidence/p6-codex-filechange-payload-probe-v2/analysis.json)
проверен на выбранном app-server 0.162 и localhost fixture: native apply_patch
через поддерживаемый exec_command возвращает exact unified diff по dirty bytes.
Forward/reverse преобразования совпали с actual before/final файлами,
item/thread/turn correlation сохранена, TEST процессы завершены. Первый отказ
из-за отсутствия отдельного apply_patch tool сохранён. Это достаточность payload
для следующего bounded input-baseline slice, не готовый Host capture и не M13 parity.

[Agent-wide evidence](evidence/p6-agent-evidence-handoff.json) теперь включает
обычные сообщения без Task: исходный Runtime input и Team outbox связывают запись
с неизменным ID участника. История задач агрегируется по этому ID, включая
переназначенные задачи; фиктивные Task ID не создаются. Cold reads/content прошли
focused проверки, partial/unknown stats отображаются через прежний toolbar.
В handoff раздельно указаны 45 проверок по нескольким прогонам, три UI-проверки и
пересекающиеся финальные rechecks. Это **не native/Electron приёмка всего M13**.

[Исторические workspace и review](evidence/p6-captured-review-roots-handoff.json)
прошли 17 Host и 23 transport-проверки: контент, watch и Git используют исходный
workspace capture после смены рабочего каталога и выбранного restore. Actor ID и
исходные события сохраняются. Замена каталога, отзыв прав и смена контекста дают
отказ. Исправлено повторное ручное сохранение: завершённая самостоятельная
транзакция освобождает свою ссылку на файл; parent WAL сохраняет отдельный порядок
финализации. Это focused проверки с controlled provider, **не весь M13 E2E**.

[Освобождение старого CLI перед импортом](evidence/m16-native-stop-handoff.json)
подключено к существующему Stop для ограниченного solo Unix-варианта. Проверены
настоящие TEST Node-процессы: остановлен только исходный child, посторонний sentinel
сохранён, birth/group отсутствуют, durable proof прочитан холодным exporter.
Исходный job завершился exit1 из-за неполной TEST-оболочки exporter; отдельная
read-only сверка того же proof прошла без повторного Stop. OpenCode/tmux/Windows,
другие участники и неизвестные native obligations остаются HOLD. Это **не полная
приёмка Desktop Stop/provider и не закрытие M16**.

**Принят scoped E2E выбранного checkpoint через исходный
[LaunchTeamDialog](evidence/p5-existing-resume-ui-v1/manifest.json).**
После Launch → Stop → reload пользователь явно выбирает Resume и опубликованный
checkpoint. Сохраняется один product launch, создаётся новая technical generation;
Resume не отправляет prompt. Следующее сообщение через прежний Composer использует
исходную native историю и завершает три actual SDK/CLI запроса к localhost fixture.
Задача и оба ответа сохранены, второй Stop освобождает native child. Исправлено
сравнение старой roster revision с новым техническим поколением: готовность теперь
проверяется по точному исходному resume intent/member command map.
**Ограничение cleanup:** raw runner завершился exit 1 / INCOMPLETE, потому что
один Electron dev helper оставался после 30 секунд scoped SIGTERM. Отдельное
read-only наблюдение подтвердило его последующий выход, отсутствие Host/native
PIDs и пустую TEST process group. Исходная квитанция сохранена без изменений;
повтора native effects не было. Сохранены 276 файлов evidence. Это один Claude
lead, не полный M09 и не весь этап 1; multi-member/provider UI, legacy import,
review/apply и остальные обязательные пункты остаются открытыми.

**Принят E2E двух последовательных fresh Launch через исходный
[LaunchTeamDialog](evidence/p5-existing-relaunch-ui-v1/manifest.json).**
Первый запуск выполняет восемь настоящих SDK/CLI запросов к localhost fixture;
после Stop и renderer reload тот же диалог запускает новую техническую session
с сохранённой командой. Второй запуск выполняет три запроса без native history
первого; прежняя задача и сообщения остаются в UI. Оба Stop подтверждают release
до Quit; после cleanup Host отсутствует и TEST process group пуста. Сохранены
228 файлов evidence с проверкой исходных hashes. Исправлены регистрация captured
model-probe profile и гонка переключения модели при незавершённой отмене предыдущей
проверки. **Это fresh запуск остановленной Host-команды, не checkpoint Resume и
не импорт legacy Team.** Resume, review/apply и остальные P0–P8/M01–M19 остаются
открытыми; этап 2 не выполняется.

**Принят E2E создания с немедленным запуском через исходный
[CreateTeamDialog](evidence/p5-existing-create-launch-ui-v1/manifest.json).**
Обычные controls задают TEST workspace, Opus 4.6 / Medium и lead prompt.
Один submit создаёт одну команду, fresh capture и native input. Настоящий
SDK/CLI с localhost inference выполняет MCP-задачу, Bash с exit 7 и ответ,
видимый в существующем чате. Исходный Stop освобождает native child до Quit;
после renderer reload команда и настройки сохранены. Проверены source hashes,
strict sentinel без legacy команд, отсутствие Host и пустая TEST process group.
Исправлены потеря scoped proof из-за отложенного React ref и изменение модели
при фоновом обновлении каталога; реальный SDK envelope принят TEST oracle.
Это один Claude lead на Node 24.21 / macOS arm64, **не весь этап 1**:
полные составы/providers/settings, Resume/relaunch, review/apply и P6–P8 открыты.
Избыточные model checks при изменении нерелевантных полей остаются отдельным
известным риском до проверки с vendor API; данный прогон выполнил один model probe.

**Дополнительно принят E2E сохранения новой команды через исходный
[CreateTeamDialog](evidence/p5-existing-create-config-ui-v1/manifest.json).**
Пользовательские controls задают TEST workspace и отключают немедленный запуск;
один Save создаёт одну durable registry/Team запись. Существующий Team view
открывается по canonical owner-qualified selection; после реального reload
команда доступна через прежний список Teams, настройки не перезаписаны.
Исправлена блокировка save-only после отмены незавершённого launch preflight.
Strict sentinel без legacy команд, TEST process group пуста; Host PID до Quit
в этом save-only proof не захвачен, поэтому отдельного physical-Host-exit claim нет.
Это сохранение конфигурации; Create с запуском проверяется отдельно.

**Принятый E2E запуска сохранённой Claude-команды через исходный
[LaunchTeamDialog](evidence/p5-existing-launch-ui-v2/manifest.json).** В реальном
Electron изменены модель/effort/prompt, выполнены scoped preflight, сохранение и
fresh capture, настоящий SDK/CLI выполнил MCP-задачу и Bash; ответ виден в прежнем
чате. Исходный Stop освободил native child до Quit; после reload исходный диалог
показал сохранённые настройки без нового agent input. Sentinel не зафиксировал
legacy status/agent команд до или после Quit. Фоновый legacy warmup отключён при
выбранном Host. Проверены source hashes до/после; Host отсутствует и тестовая
process group пуста после cleanup. Dev wrapper потребовал scoped SIGTERM — это
не доказательство его естественного выхода. Inference — localhost fixture;
реальная vendor auth отдельно. **Это один сценарий, не весь этап1:** полные Create/Launch составы,
selected Resume/relaunch, новые участники/provider recipes, остальные settings,
review/apply и оставшиеся P0–P8/M01–M19/owning gates ещё обязательны. История
предыдущих scoped proofs ниже сохраняет их исходные границы.

[Team model test](evidence/p5-team-model-probe-handoff.json) теперь проверяет модель
конкретного captured member через тот же Host owner. Actual SDK/CLI использовал
отдельный Team endpoint и effort `medium`; проверены отмена, warm/cold replay без
нового model request, stale roster и revoke/regrant без оживления старого proof.
Прошли234 Host и170 frontend тестов. Это положительный backend prerequisite;
на момент того capture обычный `prepareProvisioning` ещё не был подключён.

[Captured Team preflight](evidence/p5-existing-team-preflight-handoff.json) теперь
подключает model-часть существующего `prepareProvisioning` к Host. Исходный ID
проверки сохраняется через reload/UNKNOWN, полный выбор моделей — через cached
runtime-only вызов; warm/cold replay не отправляет второй model request. Прошли
506 frontend/IPC тестов и actual SDK/CLI с localhost API.

[Повтор preflight](evidence/p5-team-preflight-renewal-handoff.json) теперь сохраняет
original intent каждого открытия/явного обновления через cold reload. Новый intent
может заменить только подтверждённо освобождённую проверку; UNKNOWN/неизвестные
ресурсы не получают новый UUID. Две одновременные новые подготовки используют один
successor, после revoke/regrant требуется fresh probe. Прошли540 frontend/IPC,
235 Host тестов и actual SDK/CLI с localhost API. Следующий model-only slice описан
ниже; полный launch/create/resume ещё впереди.
**E2E существующих диалогов не закрыт**; model-preflight не означает готовность команды.

[Точный выбор моделей участников](evidence/p5-team-member-model-mapping-handoff.json)
связывает выбор в существующем диалоге с authoritative lead/member через Host,
включая rename по исходному имени и наследование настроек. Перестановка одинаковых
моделей/effort между участниками инвалидирует cache. Actual SDK/CLI с localhost API
проверил двух участников с отдельными account/workspace/config: сохранённый effort
`low` заменён на `medium` у lead и `high` у worker. Прошли235 Host и257 фокусных
frontend тестов. Это model-preflight: dynamic roster/provider/workspace configuration,
ordinary launch/create/resume и E2E исходных диалогов ещё не завершены.

[Обычный provisioning progress](evidence/p5-existing-provisioning-progress-handoff.json)
теперь читает состояние и отменяет captured launch через прежний Teams API.
Run key привязан к handle/launch/roster revision; отмена фиксирует поколения
участников до первого эффекта. Existing callback использует тот же цикл Team
наблюдений, включая долгий bootstrap, partial/human/unknown состояния и отбрасывание
поздней готовности после stop. Время берётся из Host. Прошли238 Host тестов,
170 frontend тестов, включая15 progress-тестов; реальный NDJSON
Host/Runtime проверен с controlled provider. Это **не actual SDK/Electron dialog
приёмка progress**. Ordinary launch submission, dynamic roster settings и оставшиеся
P0–P8/M01–M19 по-прежнему обязательны.

[Team-owned saved roster](evidence/p5-team-roster-owner-handoff.json) добавляет
реальное сохранение состава и всех teammate-настроек с revision/original intent,
устойчивыми product IDs и восстановлением controller projection после сбоя.
Live/unknown ресурсы не переоформляются; после подтверждённого release старые
runtime targets/grants не оживают от восстановления имени. Прошли254 Host и170
frontend тестов, включая13 roster cases и3 controlled-provider NDJSON сценария.
**Desktop facade/ordinary `replaceMembers`, fresh native capture и Launch submit
ещё не подключены**; это обязательная оставшаяся работа этапа1, а не этап2.

[Desktop roster facade](evidence/p5-desktop-roster-facade-handoff.json) теперь
передаёт read/replace/original lookup через существующие Main/preload/HTTP операции
с исходными handle/command/revision и ограниченными DTO. Исправлена проверка после
завершённого сообщения: immutable admission receipt Team не заменяет текущую
input/custody-проверку Runtime. Прошли254 Host и178 frontend тестов, включая Main →
real NDJSON сохранение/lookup/replay и stale refusal после сообщения/stop.
**Existing `replaceMembers`/диалоги ещё не приняты:** сначала нужны сохранённые
lead/global settings, точные default/clear/CAS semantics и fresh native capture.
Это оставшаяся реализация этапа1; SDK/Electron UI proof здесь не объявляется.

[Configured Team settings](evidence/p5-team-saved-settings-handoff.json) закрывает
следующий пробел: исходные общие/lead choices теперь сохраняются у того же Team
owner вместе с составом, CAS revision и original receipt. Defaults/clear/false/off,
prompt, worktree/args и local-model opt-in не подменяются effective Runtime values.
Trusted descriptor задаёт их только при первом bootstrap. Existing `getSavedRequest`
и `getData` читают этот источник; исходный `LaunchTeamDialog` заполняет прежние поля
и сохраняет пользовательский ввод при поздней hydration/local draft.
Прошли256 Host и267 frontend тестов; после исправления stable callback dependencies
повторно прошли99 относящихся к форме тестов (они входят в267, не суммируются).
Это сохранение/hydration, **не завершённый Create/Launch/Resume Electron E2E**.
Следующие обязательные шаги: ordinary `replaceMembers` с исходной revision/intent и
member-settings CAS, trusted fresh native capture, затем submit прежних диалогов.
Остальные P0–P8/M01–M19 сохраняются полностью; этап2 не выполняется.

[Existing roster submission](evidence/p5-existing-roster-submission-handoff.json)
подключает обычный `replaceMembers` исходного `LaunchTeamDialog` к тому же Team owner.
Форма сохраняет исходную hydrated revision и ID первого submit независимо от
обновлений model-preflight. После UNKNOWN неизменённый retry остаётся тем же intent,
изменённый payload требует заново открыть форму. Один verified read-only lookup
может подтвердить commit без повторной мутации. Member-settings CAS проверяется
внутри прежнего roster transition по owner-issued tokens и canonical identity.
Прошли260 Host и129 frontend/интеграционных тестов, включая submit исходной кнопкой
React-диалога и actual Main → NDJSON с потерей ответа. **Это ещё не Electron
Launch/Create/Resume E2E**: далее нужны fresh native capture, обычный launch/create
и приёмка исходных controls через CDP. Полный P0–P8/M01–M19 остаётся обязательным.

[Ordinary launch integration](evidence/p5-ordinary-launch-handoff.json) добавляет
fresh capture из сохранённого roster intent и private recipes: новые sessions,
bindings/grants регистрируются у прежнего Team owner до native allocation.
Обычный `launchTeam` использует исходный command; первый prompt проходит через Team
message, повтор после потери ACK не дублирует allocation/input. Historical reads
сохраняют исходные run/generation. Relaunch прежнего диалога удерживает исходный run,
member-settings baseline и подтверждённые stop/save, поэтому retry не останавливает
успешную замену. Прошли276 Host и132 различных frontend/интеграционных теста,
production typecheck, scoped fast lint и frozen guards; критик повторно проверил
исправления. **Actual SDK/Electron Launch/Create/Resume E2E ещё не закрыт.**
Новые участники/provider recipes, worktree/args/MCP, Create и остальные обязательные
сценарии остаются в этапе1. Отказы compiler не уменьшают сохраняемый scope.

[Fresh capture через actual SDK/CLI](evidence/p5-fresh-capture-native-v1/manifest.json)
теперь подтверждён отдельно: сохранённый roster command создаёт новую привязку и
principal, prompt проходит через Team, модель/effort доходят до native HTTP requests.
Native MCP выполнил task lifecycle/comment/message, а Bash записал TEST-файл и
вернул exit7. Warm/cold replay не создал повторного input/allocation; физический
cleanup подтверждён. Прошли278 Host тестов и отдельный native proof. Read projection
effective permissions теперь берётся из compiled profile и для fresh capture.
Это localhost inference через настоящий SDK, **не Electron dialog или vendor auth
приёмка**; Launch/Create/Resume и весь оставшийся scope этапа1 остаются открытыми.

[Native probe + fresh capture](evidence/p5-fresh-capture-native-v2/manifest.json)
дополнительно проверяет исходный `team.launch.probe` до сохранения состава: настоящий
SDK отправляет единственный no-tool input, затем выполняется тот же fresh launch
с MCP/Bash и восстановлением без повторного input. Исправлена TEST-фикстура полного
probe prompt с добавляемыми CLI reminder blocks; каталог не считается доказательством
авторизации. Прошли три проверки oracle и native proof1/1, cleanup подтверждён.
Это отдельное backend evidence; Electron Launch/Create/Resume по-прежнему требуют
приёмки исходных диалогов.

[Existing preflight context](evidence/p5-existing-preflight-context-handoff.json)
передаётся из исходных Create/Launch диалогов через preload к Main. Контекст команды
отделяет request/model-proof cache от другой команды и Create. Host-намерение больше
не запускает fork preflight; первоначальный guard возвращал `ready:false`, теперь
model-проверка captured Team подключена описанным выше adapter. Create/draft-only отказывают до legacy writers,
чтобы `Skip preflight` не запускал старый owner. Прошли513 тестов и2 дополнительных assertion-сценария
существующих форм; финальный guard создания проверен239 IPC-тестами. Это
prerequisite, **не завершённый preflight или E2E диалогов**.

[Claude model test](evidence/p5-claude-model-probe-handoff.json) проверен через
Main → standalone Host → actual SDK/CLI с локальным inference API: успех выбранной
модели, отказ при ответе другой модели, отмена и повтор исходного command ID после
перезапуска Host без нового model request. Прошли231 Host и169 frontend тестов,
strict typechecks и отдельный packed consumer. Это backend prerequisite:
**E2E существующих Launch/Create/Resume ещё не закрыт**, auth/team-launch authority
не выводится из metadata или одного model test. Новые формы не добавляются.

[Claude metadata](evidence/p5-claude-metadata-handoff.json) добавляет native SDK
catalog/status через public provider library и captured Host/Main к существующему
model selector. Actual SDK/CLI и standalone Host прошли metadata-сценарии без
model requests; configured hooks отключены, native cleanup подтверждён отдельно.
Источник `claude-sdk` не выдаётся за vendor auth/model proof. **Обычные
Launch/Create/Resume ещё не приняты:** нужны интеграция model/auth checks и полная
preflight/roster/launch/progress цепочка. Общий provider gate сохраняет29 Darwin
fixture failures; FMS/scoped types/lint и отдельный packed consumer прошли.

[Existing launch data](evidence/p5-existing-launch-data-handoff.json) подключает
сохранённые Host settings к `getSavedRequest` и metadata существующего Team view,
без нового диалога. Альтернативная экспериментальная форма удалена по указанию
владельца. Прошли 118 frontend тестов и Electron Composer/Task/replies/Stop с
actual SDK/CLI и localhost inference. **Initial launch остаётся TEST API setup;
existing Launch/Create/Resume пока не приняты.** Host-набор —231 на сохранённом tuple.
Три неуспешные попытки другого UI сохранены как abandoned, без Launch/model effects.
Native и Host остановлены; dev wrapper очищен guarded SIGTERM, не объявлен exit0.
Основной следующий участок — existing preflight/roster/launch/progress chain,
описанный в [P5](stage-1-legacy-host.md#подключение-существующих-launchcreateresume-форм).

[Initial launch configuration](evidence/p5-launch-configuration-handoff.json) теперь
записывает выбранные параметры до allocation и восстанавливает их из того же launch
record. Выбор Opus/medium подтверждён actual native HTTP через standalone Host и
Electron IPC; после checkpoint/restore в смешанной Claude/Codex/OpenCode-команде
он сохранился. Прошли 231 Host и 108 frontend тестов, обычные Composer/Task/replies/Stop
в Electron и mixed native restore. Найден и исправлен отказ Main на новой configured
revision; исходная неуспешная попытка и её фактические эффекты сохранены.
Это finite backend API: обычные Launch/Resume dialogs, изменение состава и остальные
поля/сценарии этапа ещё в работе. Ошибки unsupported не считаются parity.

[Request-shaped routing](evidence/p5-host-request-routing-handoff.json) закрывает
обход renderer-перехвата через `{teamName: …}` в Launch/create/config/member settings
и через notification target. Прошли 106 frontend тестов и actual Electron regression
Composer→Claude SDK/CLI→MCP→Task/replies→Stop. Шесть отрицательных API probes
проверяют точный отказ до legacy dispatch; положительная реализация этих операций
и обычные Launch/Resume остаются обязательной следующей работой. Ошибка пути
тестового import первой попытки сохранена отдельно; Native в ней не запускался.

Отдельный [Team read/feed v3](evidence/p5-team-read-feed-handoff.json) проверил
согласованные state+cursor под одним Team lock, source replay/retention/restart gaps,
дедупликацию и защиту UI от поздних ответов. Обычный Claude Composer/Task/reply/Stop
прошёл на actual Electron/SDK/CLI с localhost inference. Полные scoped наборы —
228 Host и103 frontend теста; последующий lint-отказ и его исправление сохранены
раздельно. Это приёмка Team product resource; обычные Launch/Resume, другие feeds
и остальные P0–P8/M01–M19 остаются незавершёнными. Ниже сохранена история отдельных
proofs с их собственными source tuples и границами.

Последний [selected native restore proof](evidence/p4-mixed-native-restore-handoff.json)
прошёл на Claude/Codex/OpenCode: checkpoint, released stop, перезапуск Host,
восстановление выбранной истории в новую generation и второй input в прежней native
session/thread. Одновременные дубли resume получают один результат; устаревшие
stop-команды отклоняются. Полный Host-набор — 226/226; отдельный frontend-набор —
27/27. Это scoped проверка с localhost inference, без обычных Desktop Resume controls
и без заявления завершения P0–P8/M01–M19. Точные pins, ошибки предыдущих попыток
и незакрытые owning gates сохранены в handoff.

Следующий [native peer proof](evidence/p4-mixed-native-peers-handoff.json) проверяет
все шесть направлений Claude↔Codex↔OpenCode и шесть ответных подтверждений внутри
того же Team после восстановления. Все 25 native inputs завершились успешно;
67 localhost model requests, 15 completed peer-команд, три Host exit0 и отсутствие
оставшихся TEST-процессов подтверждены. Group/cross-Team, второй Team и обычный
Desktop workflow этим доказательством не закрыты.

В [Native Desktop Stop attempt](evidence/p5-desktop-native-stop-handoff.json)
через обычные controls созданы Task и проверено сохранение после reload; Claude
запущен через явную TEST API setup-команду. Обычный Stop нажат один раз, но
ошибка сборщика не позволила зафиксировать отсутствие native PID **до Quit**.
Исходный результат остаётся INCOMPLETE; read-only reconciliation подтвердил
финальное closed/released состояние без повтора действий. Strict sentinel
отказов не обнаружил; разрешённая legacy `--version` зависимость ещё остаётся.
Обычные launch/resume controls и полный P5/P8 этим не приняты.

Следующий [ordinary Composer/native proof](evidence/p5-desktop-native-conversation-handoff.json)
прошёл: два Send, actual Claude/MCP/Bash/Task lifecycle, два ответа в обычном thread
и один Stop с отсутствием exact native PID **до Quit**. Модель localhost scripted;
первоначальный launch — TEST API setup. Исправлен реальный Send focus/layout дефект.
226 Host и47 focused frontend проверок прошли на закреплённом Node24.21.
Native Task пока не обновляет Kanban/sidebar автоматически; body-text observer
также не квалифицирует viewport/auto-scroll последнего ответа. Эти пробелы,
обычные Launch/Resume controls и весь оставшийся этап не объявлены закрытыми.

[Product-updates v2](evidence/p5-desktop-native-product-updates-handoff.json) закрыл
следующий UI slice: Native Task автоматически появился в Kanban/sidebar, оба ответа
подтверждены в видимой области, два inputs и обычный Stop до Quit прошли. После
исправления поздней подписки прошли98 frontend тестов; полный Host-набор —227.
Отдельный saved-state readback сохранил исходный Runtime без новых native inputs.
Первоначальная ошибка text-node collector и transient zombie cleanup сохранены,
успешные команды в прежней Team не повторялись. Это snapshot-invalidation slice;
полный согласованный snapshot/feed§6, обычные Launch/Resume и остальные сценарии
этапа остаются открытыми.

P0–P5 имеют реализованные и отдельно проверенные slices; host CLI уже соединяет отдельного Claude-участника с
Team/Runtime/MCP и автоматическим dispatch, а bounded Task recovery и checkpoints
проверяются отдельно. Полный native Team workflow, UI cutover и приёмка P4–P8
ещё не завершены. Проверены отдельные Team/Runtime/MCP и Desktop owner-routing
slices, что не является приёмкой всей программы. Актуальные selected sources,
Node profile и ограничения доказательств — в
[selection manifest](stage-1-source-selection.json). Direct native capture source/
receipts сохранены в [P1 feasibility artifact](evidence/p1-native-capture-feasibility.tar.gz);
это ранняя проверка native mechanisms, без заявления M13 или полного Desktop E2E.

**Evidence в репозитории и локальные архивы.** Raw captures, сохранённые копии
source/bundles/state и новые tar-архивы сохранены локально и исключены из будущего
PR через `.gitignore`; это не удаление доказательств. Для review остаются компактные
[handoffs и manifests](evidence/README.md) с исходными статусами, scope и hashes.
Ниже ссылка на handoff заменяет ссылку на ignored архив только при наличии его
точной identity; иначе архив указан как локальный файл, без обещания GitHub-ссылки.
Уже tracked artifacts сохраняют прежние ссылки. Исторический LOC census включает
эти retained копии и не означает предполагаемый размер PR.

Первый связанный Claude slice сохранён в
[native Team/Runtime/MCP proof](evidence/p4-claude-team-native-v1.tar.gz): два
business inputs, canonical Task lifecycle и ответы участника человеку через
actual SDK/CLI/MCP с локальной моделью. Он проверяет in-process owners;
host stdio и Desktop/mixed-team приёмку не заменяет. Точные source/artifact hashes,
исходный неуспешный fixture-run и успешный receipt сохранены внутри.

Следующий [standalone-host Claude proof](evidence/p4-claude-host-native-v1.tar.gz)
прошёл уже через настоящий CLI stdio, production composition и выбранный D artifact:
два business inputs, canonical Task/MCP/native file effects, остановка и перезапуск
host с теми же receipts без повторного исполнения. Полные source/dist/artifact
digests сохранены в архиве. Это отдельный участник и локальная тестовая модель;
Desktop, mixed teams, native history restore и real-auth квалификация остаются впереди.

[Следующий Claude proof с prepared human messages](evidence/p5-claude-rich-host-native-v1-handoff.json) (локальный архив `evidence/p5-claude-rich-host-native-v1.tar.gz`)
проверяет текущий Host/D tuple и обязательный visible-reply contract нового Composer:
все 11 actual native model requests получили его, два ответа опубликованы через
настоящий MCP в canonical human inbox. Два inputs, Task lifecycle, Bash effects,
stop/restart и receipt replay без нового native submit прошли; оба Host exit0 и
released custody подтверждены. Модель локальная scripted, поэтому это не обещание
соблюдения инструкций произвольной реальной моделью и не Desktop UI acceptance.

Отдельный [Codex Team proof](evidence/p4-codex-team-native-v1.tar.gz) проверяет
actual app-server 0.162.0, same-thread MCP discovery и два inputs через in-process
Team/Runtime. Шесть Team tools явно разрешены в TEST-конфигурации native provider;
это не проверка human approval UI. Архив сохраняет три неуспешные попытки,
различие external harness cleanup и Runtime custody, успешный receipt и source.
Этот архив не закрывает standalone Codex host, mixed-team и Desktop qualification.

Отдельный [standalone-host Codex proof](evidence/p5-desktop-backend-bridge-handoff.json) (локальный архив `evidence/p5-codex-host-native-v1.tar.gz`)
прошёл через production CLI/Team/Runtime/D: два business inputs, Task lifecycle,
MCP replies, native file effects и durable text/tool activity. Host restart возвращает
явный incarnation gap старому cursor и не повторяет inputs. Оба Host завершились
с кодом 0 при closed/released custody. Это один участник и localhost модель;
полный mixed-team/bootstrap и Desktop workflow ещё не квалифицированы.

Отдельный [Desktop backend bridge proof](evidence/p5-desktop-backend-bridge-handoff.json) (локальный архив `evidence/p5-desktop-backend-bridge-v1.tar.gz`)
проверяет 15 диагностических вызовов через actual Electron preload/main и standalone
Host: Task lifecycle, receipt replay/lookup, conflict и forged-handle rejection.
Guarded Quit остановил captured Host до внешней очистки TEST process group.
Это prerequisite для UI cutover: пользовательские controls и native sessions в Desktop
здесь не проверялись. Полный sentinel census сохраняет отклонённый старый OpenCode
maintenance-вызов при Quit; fork-free cutover ещё открыт. Архив хранит все три
попытки и ограничения provenance; [handoff](evidence/p5-desktop-backend-bridge-handoff.json)
связывает digests и границы проверки.

Текущий production path дополнен OpenCode V1 adapter через публичный D и
контролируемыми проверками config/tool/context/custody. Первый native Host attempt (локальный архив `evidence/p5-opencode-host-native-attempt1.tar.gz`)
завершился INCOMPLETE до business inputs: selected native создал session, но
adapter ошибочно искал MCP tools в builtin-only `/experimental/tool` catalog.
Discovery proof исправлен и прошёл следующий actual native запуск. Во
второй попытке (локальный архив `evidence/p5-opencode-host-native-attempt2.tar.gz`) инструмент реально
создал задачу, но тестовый parser потерял верхний уровень receipt; parser исправлен.
Третья попытка (локальный архив `evidence/p5-opencode-host-native-attempt3.tar.gz`) выполнила первый
input целиком на native стороне, но выявила public-D несовместимость: OpenCode
не включает idle sessions в `/session/status`, а driver ожидает явный idle row.
Исправление внесено в provider library; исходный unknown третьей попытки
сохранён, второй input в ней не отправлялся. Host exit0/cleanup подтверждены
отдельно для попыток 2/3.
Исходные Host exit1 и UNKNOWN custody первой попытки остаются неизменными;
отсутствие listener не объявлено доказательством её полной очистки.
Свежий standalone-host OpenCode proof (локальный архив `evidence/p5-opencode-host-native-v1.tar.gz`)
прошёл с новым D artifact: два inputs, 11 localhost model requests, Task/MCP/Bash
effects, 2 text/18 tool activity events, closed/released custody и два Host exit0.
После перезапуска receipts/outbox не исполняются повторно. Exact source/dist,
portable controller и artifact pins сохранены; mixed teams, shared backing,
positive native restore и Desktop этим proof не закрыты. Owning aggregate gates
provider repo остаются отдельно неуспешными/незавершёнными; native PASS их не отменяет.
На том source tuple интегрированный Host suite прошёл целиком: 172/172 на Node24.21.

Aggregate launch теперь сохраняет весь static roster
до allocation и отделяет native readiness от доказанного initial context; полный
retry с заменой generation ещё впереди. Обычный UI получает Host product snapshots
и поддерживаемые Task mutations; partial-outage global listing пока остаётся
явным ограничением, без legacy fallback. Prepared Composer metadata уже проходит
focused/native Host проверки; actual Composer/native UI ещё открыт.

**Обычный Task UI workflow прошёл** в [actual Electron proof](evidence/p5-desktop-team-ui-attempt11-handoff.json) (локальный архив `evidence/p5-desktop-team-ui-attempt11.tar.gz`):
sidebar → Open team → Create Task, ровно одна completed human command/Task,
та же доска, ID и поля после настоящего renderer reload и повторной навигации.
UI mutations исполнялись только обычными controls через CDP Input. TEST renderer
использует focus emulation: на macOS occlusion после reload скрытый Chromium
подтверждал Input, но не доставлял DOM events; с focus emulation записаны trusted
pointer/click events и повторное открытие прошло. Это тестовая настройка фокуса,
не обход application API. Captured Host и TEST app group остановлены.

**Общий proof остаётся INCOMPLETE:** неизменённый strict sentinel выявил 12
отклонённых legacy provider catalog/status попыток CLI. Native provider execution
не было; shutdown через обычный Quit после этого отказа не проверялся. Полный
cutover, native Desktop launch/messaging и P8 не приняты. Предыдущие ошибки
contextBridge Proxy, TEST pnpm route, dev dependency reload, hook-scaffold census
и automation focus сохранены с точными source/receipt hashes в
[selection manifest](stage-1-source-selection.json). Исходные неуспешные receipts
не переписаны; business mutations в прежние TEST runs повторно не отправлялись.

User/legacy Task start теперь направляются в Host с правдивым `notifiedOwner`:
Task, inbox и original-generation outbox публикуются по durable recovery plan;
отсутствие owner и legacy lead-self skip возвращают false. Тексты уведомлений
переиспользуют portable helper; Host примеры tools используют его strict schema.
6 Task-start и 8 rich-message проверок, 27 focused feature/golden проверок и
176 top-level Host тестов прошли; actual UI start notification ещё не принят.
В реальном Desktop пути обнаружен необработанный EPIPE старого JSON-RPC client;
focused actual-subprocess red/green регрессия подтверждает исправление без
uncaught main-process exception. Aggregate provider repo gates по-прежнему
не объявляются зелёными по этим frontend/Host результатам.

Management OpenCode теперь имеет собственный captured native path внутри Host,
отдельный от conversation SPI. [Native adapter proof](evidence/p5-opencode-management-handoff.json) (локальный архив `evidence/p5-opencode-management-native-v1.tar.gz`)
проверил каталог и запись/удаление dummy credential в выбранном TEST namespace;
[Host catalog proof](evidence/p5-opencode-management-handoff.json) (локальный архив `evidence/p5-opencode-management-host-native-v1.tar.gz`) — actual
stdio, profile/config refusals и безопасную проекцию моделей. Следующий
[credential/restart proof](evidence/p5-opencode-management-handoff.json) (локальный архив `evidence/p5-opencode-credential-host-native-v1.tar.gz`)
проверил durable command IDs, conflict и lookup: повтор старого set после forget
и перезапуска **не восстановил удалённый ключ и не запустил новый native server**.
Оба Host exit0. Последующий controlled Host + model-oracle suite прошёл 202/202 на Node24.21;
точные source/dist и исторические результаты указаны в manifest.

[OAuth process E2E](evidence/p5-oauth-host-synthetic-handoff.json) (локальный архив `evidence/p5-oauth-global-host-synthetic-v1.tar.gz`) прошёл без
Team bootstrap (`teams: []`): code/auto, физическая отмена исходного процесса,
reconnect и restart/replay без нового login или восстановления удалённых credentials.
URL/instructions остаются в Main; journal и progress проверены на отсутствие secrets.
Это синтетический TEST HTTP server через actual Host/D, без реального vendor login.
[Handoff](evidence/p5-oauth-host-synthetic-handoff.json) сохраняет обе source-bound
попытки и первоначальную ошибку Desktop TEST fixture с отдельным успешным исправлением.

В Main подключены catalog/models, native auth options/prompts, API-key form и
set/forget к новому Host. Следующий IPC OAuth proof (локальный архив `evidence/p5-main-oauth-ipc-v1.tar.gz`)
прошёл целую цепочку IPC → Main → Host → отдельный TEST HTTP process: code submit,
auto cancel с физической остановкой, restart Main с восстановлением исходного intent,
stale-code refusal и отсутствие secrets в progress/journals. Повторный connect с тем
же ID читает исходное состояние, не запускает второй login. После мутации каталог
обновляется у того же captured owner. 27 focused Host и 28 frontend/IPC тестов,
root TS7, строгая проверка Host test sources, affected fast lint и архитектурные guards
прошли. Это текущий отдельный прогон, а 202/202 выше относится к предыдущему полному
Host tuple; результаты разных запусков не складываются.

Следующий model-probe proof (локальный архив `evidence/p5-model-probe-integration-v1.tar.gz`)
прошёл с настоящим OpenCode/D и standalone Host: ровно один запрос в локальную
scripted модель без offered tools, ответ от exact provider/model/session, физический
stop и повтор receipt после Host restart без нового inference. Отдельный actual
IPC/Main/Host/TEST-server сценарий проверяет успешную пробу и физическую отмену
зависшего запроса. Native permission policy запрещает все tools; management
catalog/auth по-прежнему не создаёт session, она создаётся только explicit model-test.

На этом tuple полный Host + model-oracles прогон прошёл 212/212. После consumer
cancel refinement отдельный frontend/IPC прогон прошёл 33/33: отмена до завершения
lazy Host startup предотвращает сам `probe.start`, а late native success не становится
UI availability. Cancellation proof (локальный архив `evidence/p5-model-probe-cancel-v1.tar.gz`) хранит
его source/receipt. Последующая малая правка recovery schema запрещает противоречивый
cancelled receipt с unknown custody; build и6 focused проверок прошли отдельно,
без повтора уже успешного inference. Эти прогоны не складываются в искусственный aggregate.

Defaults proof (локальный архив `evidence/p5-model-defaults-v1.tar.gz`) проверяет actual Main IPC → Host → TEST native process:
project/global default, clear/inheritance, probe-before-save и сохранность legacy v1/v2
preferences/limits/extensions после restart. На этом отдельном tuple прошли 213 Host
и41 frontend/IPC проверки. Preference roots задаются private descriptor; renderer их
не получает. Сломанные/symlink preferences не сбрасываются в пустые настройки.

Controlled limits proof (локальный архив `evidence/p5-model-limits-controlled-v1.tar.gz`) проверяет
применение exact context/output pair перед no-tool probe, запись project override
только после success и чтение после restart: 217 Host и33 frontend/IPC проверки.
Первый actual OpenCode limit-прогон остановился до session/inference: ноль запросов
в TEST model endpoint и ноль Native sessions; его INCOMPLETE receipt сохранён.
Он не объявляется native qualification. Последующая правка читает private effective
provider config, потому что official catalog может не содержать custom npm/options.
[Main delta](evidence/p5-model-limits-main-import-order.patch) после controlled proof
содержит только import ordering; successful business effects ради этого не повторялись.

[Limits integration v2](evidence/p5-model-limits-handoff.json) (локальный архив `evidence/p5-model-limits-integration-v2.tar.gz`) связывает
текущий Host tuple с двумя отдельными проверками. Настоящий pinned OpenCode/D
применил context4096/output128 к модели, ранее имевшей context200000/output2000/
input100000, до единственного запроса в localhost scripted model; actual request
содержал `max_tokens:128` и не предлагал tools. Native process завершён, replay и
Host restart вернули прежний receipt без нового inference. Второй IPC/Main/Host/
TEST-native сценарий проверяет, что обычный Test model использует сохранённую пару
3072/192, а project/global preferences переживают restart. 34 frontend/IPC и4 focused
Host policy проверки прошли; root TS7, Host test-source strict, affected fast lint,
size/provisioning guards зелёные. Полный217/217 выше относится к предшествующему
Host tuple; результат не переносится на новый tuple как повторный полный прогон.
История native failure и обе успешные конфигурации сохранены, эффекты не replay-ились
ради metadata. [Текущий handoff](evidence/p5-model-limits-handoff.json) сохраняет полный
незакрытый scope.

Новый источник `RuntimeProviderStatusPort` отделяет статус Desktop от наличия
бинарника форка: readiness подтверждает handshake исходного Host, каталог OpenCode
читает его native adapter. Каталог не выдаётся за auth/execution proof. Непрозрачная
presentation-метка не позволяет UI унаследовать модели другого profile; IPC проверяет
исходные frame/context и обходит прежний общий TTL cache. Status attempt1 (локальный архив `evidence/p5-native-status-attempt1.tar.gz`)
сохраняет completed Main/IPC/Host/TEST-native scenario receipt и полный218/218 Host
прогон, но его test process был FAIL: ожидаемый отказ sender попал в error-log,
а legacy IPC suite имела неполный module mock. Repair proof (локальный архив `evidence/p5-native-status-repair-v1.tar.gz`)
фиксирует отдельные35/35 проверок и зелёные root TS7/lint/guards после ремонта.
Успешные credential/model effects ради исправления логирования не повторялись.
Claude/Codex native status/account adapters остаются незавершёнными.

[Electron attempt12](evidence/p5-desktop-team-ui-attempt12-handoff.json) (локальный архив `evidence/p5-desktop-team-ui-attempt12.tar.gz`) прошёл обычные
sidebar/Open Team/Create Task и проверку того же канонического Task после reload.
Прежние fork `runtime status` отказы исчезли, но строгий неизменённый sentinel
нашёл ещё два отдельных Codex nonversion вызова. Общий результат INCOMPLETE.
Тестовый Host остановлен; orphan TEST Electron пришлось закрыть по отдельно
подтверждённой custody этого процесса, поэтому штатный Quit не квалифицирован.
[Handoff](evidence/p5-desktop-team-ui-attempt12-handoff.json) сохраняет исходный отказ
и отдельное cleanup evidence; повтор бизнес-операций не выполнялся.

Обычные Electron controls этими proofs не квалифицированы; browser opening заменён
TEST callback. Native instructions/device-code presentation, применение сохранённых defaults/limits
к новым ordinary launches, полная UI-интеграция model-test/default/limits, companion/local-provider cutover, Claude/Codex status/account и два оставшихся
Codex sentinel refusals остаются открытыми. Полная P0–P8/M01–M19 цель не сужена. Наличие
credential или native connected не объявляется успешной authentication/model proof.

[Codex metadata и Electron attempt13](evidence/p5-codex-metadata-handoff.json) (локальный архив `evidence/p5-codex-metadata-and-desktop-attempt13-v1.tar.gz`)
добавляют конечные account/config/model чтения в public D Codex adapter. Host
выбирает executable/HOME/CODEX_HOME, проверяет namespace из native initialize и
подтверждает остановку процесса до ответа. Desktop больше не запускает свой
ambient app-server для этих чтений. Разные runtime/profile выбираются явно;
late reply после смены окна/контекста не публикуется. Native0.162.0 вернул11 моделей,
не отправил ни одного inference запроса и не создал conversation store.

Electron Task UI/Create/reload теперь PASS при неизменённом строгом sentinel:
nonversion обращений0, прежние2 Codex вызова устранены. Версионный preflight ещё
остаётся. Это узкий Task/source-cutover proof. В app log сохранены2 отказа
автоматического Codex refresh с includeRateLimits: чтение rate limits и остальные
auth-операции ещё нужно перенести. Они не заменены fake success. Dev wrapper
после закрытия Host остановлен узким SIGTERM cleanup; это не packaged
Quit/Relaunch proof. [Текущий handoff](evidence/p5-codex-metadata-handoff.json)
сохраняет незавершённый полный scope и следующий шаг.

[Следующий quota/read proof](evidence/p5-codex-metadata-handoff.json) (локальный архив `evidence/p5-codex-quota-and-desktop-read-v1.tar.gz`)
закрывает два includeRateLimits отказа: существующий read-only renderer API теперь
проходит preload/Main/Host/D/native Codex, а отсутствие ChatGPT account возвращает
честный null quota. Отдельный synthetic subprocess проверил настоящий quota0%
и custody fence. Новый Electron прогон не повторял Task mutation; refresh handler
ошибок0, nonversion sentinel вызовов0. Пакет D прошёл180 тестов, Foundation/FMS/lint;
Host custody3 и frontend Codex4. Vendor quota/auth не проверялись.
Полный fast gate ещё красный: canonical test:ci на Node24.21 дал288 pass/1 fail/1 skip
на aggregation fixture (foundation-fixture-sharding.test.ts:219); direct-file retry
не был квалификацией всех зарегистрированных сценариев. Gate не ослаблялся.

[Codex auth и защита refresh](evidence/p5-codex-auth-handoff.json) добавляют
refresh/logout через public D и durable Host, original intent/recovery в Main.
Повторное обновление использует исходный результат в течение существующих30с
для всего credential namespace, включая alias-профили и restart; logout сбрасывает
это окно. Native proof и настоящий Electron API прошли на TEST dummy API key.
Host224 теста, текущие Main8 и focused Host11 — PASS. Политика preferred auth
теперь поступает из Desktop composition; неподдержанный native named profile
не принимается как работающий. Browser/device login/cancel, реальная ротация
ChatGPT token, ordinary account controls и остальная программа ещё не закрыты.
Предыдущие quota/metadata архивы сохраняют свои исторические ограничения;
[новый source-bound proof](evidence/p5-codex-auth-handoff.json) (локальный архив `evidence/p5-codex-auth-namespace-reuse-v2.tar.gz`)
ссылается на [полный D/auth predecessor](evidence/p5-codex-auth-handoff.json) (локальный архив `evidence/p5-codex-auth-native-and-desktop-v1.tar.gz`).

[Смешанная native Team](evidence/p4-mixed-host-handoff.json) прошла общий
bootstrap трёх providers, параллельную работу, три canonical Task, шесть ответов
человеку, уведомления и restart без повторных inputs. Все агенты настоящие,
модельные ответы локальные. [Handoff архива](evidence/p4-mixed-host-handoff.json) (локальный архив `evidence/p4-mixed-host-native-v2.tar.gz`)
сохраняет первый неуспешный прогон, failed read-only reconciliation и исправленный
прогон. Ошибка MCP tool теперь проваливает fixture, даже если сам native turn
мог бы закончиться успешно. Текущий Host suite225/225 и root TS7 — PASS.
Это один static Team через Host; ordinary Desktop launch, второй Team,
group/cross-Team, native restore и вся остальная приёмка ещё впереди.

## 1. Приоритет и результат

Главный поддерживаемый актив сейчас — `provider-implementations`: одна реализация
интеграции Claude/Codex/OpenCode, пригодная для разных host/runtime. Claude первым
использует официальный Agent SDK. При замене SDK/CLI меняется provider adapter,
а не команды, задачи или UI.

Нынешний `agent-runtime` может быть переписан с нуля. Поэтому работоспособность
первого этапа не зависит от его implementation, базы или embedded Host. Его
проверенные контракты и rejecting fixtures используются как исходный материал.
Будущий Orchestrator тоже не требуется для завершения первого этапа.

**Этап 1:** старый Desktop полноценно работает через выделенный `legacy-agent-host`
и provider library без запуска/import исходников старого Claude-форка.
Сохраняемые возможности перечислены в [матрице совместимости](compatibility-matrix.md), включая attachments, полный
review workflow, trash/restore/backup и используемый реестр фоновых services.

**Этап 2:** командный и runtime-модули legacy-host независимо заменяются будущими
Orchestrator/runtime через уже определённые границы. Не обещается перенос native
checkpoints между разными движками или отсутствие любой миграционной работы.

```mermaid
flowchart TB
    UI["Старый UI"] --> Desktop["Backend Desktop / feature API"]
    Desktop --> Boundary["Desktop backend port + captured owner binding"]
    subgraph S1["Этап 1: совместимый legacy-agent-host"]
        Team["Командный модуль: Team / Task / Message / Review"]
        Runtime["Runtime-модуль: session / input / control / recovery"]
        Team --> Runtime
    end
    subgraph S2["Этап 2: будущие ядра"]
        NewTeam["Новый Orchestrator"] --> NewRuntime["Новый agent-runtime"]
    end
    Boundary -->|"сейчас"| Team
    Boundary -.->|"позже"| NewTeam
    Runtime --> SPI["Версионированный provider Session SPI"]
    NewRuntime --> SPI
    SPI --> Providers["provider-implementations"]
    Providers --> Claude["Claude Agent SDK"]
    Providers --> Codex["Codex"]
    Providers --> OpenCode["OpenCode"]
```

Сплошные стрелки описывают этап 1; пунктир означает последующую замену. Это
логические границы: четыре новых сервиса или четыре отдельные базы не нужны.

## 2. Как читать документы

| Документ                                  | Единственная ответственность                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| Этот README                               | Направление, этапы, размещение, оценки и разрешения                            |
| [Этап 1](stage-1-legacy-host.md)          | Пошаговая реализация, invariants, переходы, зависимости и exit criteria        |
| [Протоколы этапа 1](stage-1-contracts.md) | Recovery/RPC, MCP/config/attachments, capture/review, data lifecycle и приёмка |
| [Матрица](compatibility-matrix.md)        | Полный сохраняемый функционал и доказательства; не проценты готовности         |
| [Источники и reuse](sources-and-reuse.md) | Frozen donor, существующие результаты и ограничения их применения              |
| [Этап 2](stage-2-new-cores.md)            | Что стабилизируем сейчас и как заменяем владельцев позднее                     |

Старый [A–F](../runtime-provider-extraction-and-claude-sdk-plan.md) сохраняет историю
первого направления и выполненных проверок. Его схема «сначала полностью новое
ядро» не является текущей последовательностью. Уже сделанные B/C/D/E не удаляются,
не переписываются под новую историю и не объявляются доказательством legacy-host.

### Как уточнять реализацию

Таблица задаёт владельцев решений P0/P1 и последующих фаз. Она сохраняет границы
спецификации; это не утверждение, что уже реализованные contracts, package selection
и receipts пока planned. Текущий статус определяется scoped evidence и exit criteria.
Дополнительная архитектурная программа для этих локальных решений не требуется.

| Решение                                                        | Кто и когда                                              | Конкретный результат                                                                                                                                                                       |
| -------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Какие bytes переносим и устанавливаем                          | Frontend/Provider owners, P0                             | Один selection manifest с выбранными refs/blobs/artifact digests; включённые donor deltas перечислены явно                                                                                 |
| Точные TypeScript shapes и profile limits                      | Владельцы consumer ports и Provider package, P1          | Public DTO/errors, SPI artifact/re-export, captured Node/provider profile и bounded transport limits; SDK types остаются private                                                           |
| Как хранить новые receipts/technical records и соединить locks | Team/Runtime owners, P1 contracts → P2/P3 implementation | Versioned records и reuse existing stores/helpers, удовлетворяющие §3–§5 протоколов; exact layout не навязывается будущим ядрам                                                            |
| Как доказать change capture конкретного provider               | Provider + capture adapter owner, P1; product wiring P6  | P1 native fixture подтверждает before/final bytes, immutable attribution и timeline/outcomes выбранного hooks/window/native-chain path; полный ledger/review и его guards проверяются в P6 |
| Что именно квалифицировано в тестовой среде                    | Integration owner, P0 profiles → P4/P7/P8 evidence       | Separate synthetic/native, real auth и OS tuple results на выбранной composition; отсутствующий доступ не записывается как PASS                                                            |

Точные имена файлов, внутренние record shapes и композиция пригодных helpers
определяются при реализации этих фаз. Материальная ошибка boundary/guarantee меняет
соответствующий контракт; обычный локальный выбор не расширяет scope программы.
Точки входа для работы: [P0](stage-1-legacy-host.md#p0-зафиксировать-source-и-недостающую-совместимость),
[P1](stage-1-legacy-host.md#p1-замкнуть-contractspackages-и-один-технический-walking-slice)
и [протоколы](stage-1-contracts.md).

## 3. Где находится код

| Часть                | Размещение и scope                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Provider library     | Отдельный `agent-teams-ai/old-provider-implementations`, draft PR #1; независимые build/test/packed entrypoints и выбранный exact artifact во frontend |
| Legacy-host          | Новый portable package `packages/legacy-agent-host` в изолированном frontend worktree; два внутренних модуля `team` и `runtime`, explicit composition        |
| Desktop connection   | Feature `src/features/agent-backend` с process-specific entrypoints по стандарту frontend; это host client/owner routing/projection, не второй Team store    |
| Provider Session SPI | Независимый `provider-session-contracts` в том же отдельном provider repository; выбранный contracts artifact, без зависимости от runtime engine |
| Будущие ядра         | Их собственные репозитории и worktrees; этап 1 не меняет их accepted ADR или implementation scope                                                            |

Имена новых package/feature — выбранные рабочие имена спецификации, не заявление
об уже существующем npm-пакете. Если в выбранном baseline есть пригодная public
feature, P0 фиксирует её reuse вместо второго одинакового gateway.

Provider library и Session SPI физически отделены от старого `agent-runtime`.
Frontend потребляет выбранные exact artifacts; SDK/protocol остаются внутри provider
library, Team/Runtime policy — в legacy-host. Draft PR #1 не merged. Будущий rewrite
agent-runtime не требует переносить обратно текущее командное ядро. Совместимые
re-exports не создают второй редактируемый источник контрактов.

## 4. Разделение ответственности

| Владелец                   | Данные и решения                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Team-модуль legacy-host    | Состав команды, задачи/назначения/зависимости, inbox/messages/groups, product approvals, task evidence/review, product retry policy    |
| Runtime-модуль legacy-host | Технические sessions/generations, durable input admission/handoff, control, event progress, custody, checkpoint compatibility/recovery |
| Provider driver            | SDK/protocol, нормализация событий, приватный native checkpoint, ограниченная volatile очередь; без product writers                    |
| Desktop                    | Представление, IPC/HTTP, private credential UI flow и host adapter; authoritative mutations делегируются владельцу                     |

У каждого бизнес-эффекта и технического handoff один writer. Указанные модули
могут жить в одном Node host process и используют собственные focused ports,
а не два конкурирующих manager/журнала одного назначения.

### Описание каждого draft PR

В описании обязательны прямые Markdown-ссылки на основной план этапа 1,
`stage-1-contracts.md` и релевантные строки `compatibility-matrix.md` **на exact
head commit этого PR** (GitHub `blob/<head-sha>/docs/plans/provider-migration/...`).
Не ссылаться только на локальный путь или `main`, где текущего плана может ещё
не быть. Для stacked PR указать dependency/base и явно ограничить покрываемые
P/M-пункты, проверки и остающиеся gaps; полный этап не объявлять завершённым по
одному slice. В description повторить правило переиспользования существующего UI.

Минимальный блок для описания PR (заменить `HEAD_SHA` фактическим head этого PR):

```markdown
План: [этап 1](https://github.com/777genius/agent-teams-ai/blob/HEAD_SHA/docs/plans/provider-migration/stage-1-legacy-host.md).
Контракты: [stage-1-contracts](https://github.com/777genius/agent-teams-ai/blob/HEAD_SHA/docs/plans/provider-migration/stage-1-contracts.md).
Приёмка: [compatibility-matrix](https://github.com/777genius/agent-teams-ai/blob/HEAD_SHA/docs/plans/provider-migration/compatibility-matrix.md).

UI: только существующие формы и сценарии; новые альтернативные диалоги запрещены.
Scope: указать покрытые P/M-пункты, проверки и оставшиеся gaps.
Доставка: draft, без merge в основную/release ветку. Для стека указать base/dependency.
```

После обновления head обновить эти ссылки и проверить, что документы доступны
на указанном commit. Ссылки не заменяют конкретное описание поведения и проверок.

## 5. Изоляция и порядок допуска

1. Все изменения frontend, provider package и host делаются только в отдельных
   worktrees/ветках. Release checkout и чужие незакоммиченные изменения не меняются.
2. Переносятся выбранные Git blobs/проверенные patches и exact package artifacts,
   а не содержимое грязного соседнего checkout по случайному пути.
3. Один integration worktree собирает выбранные artifacts. Свои TEST roots,
   app userData, HOME/config/data/cache, БД, порты и process ownership обязательны.
4. Внутри изолированных веток допустимы checkpoint commits и draft stacked PR
   для небольших проверяемых частей. Объединение частей допустимо только в отдельную
   integration-ветку. Merge в основную/release ветку, публикация, переключение
   production default и обновление пользовательских данных сейчас не выполняются.
5. Шаги допуска различаются: implemented → scoped-tested → integrated-E2E →
   reviewed → candidate. `candidate` не означает merged/activated/released.

## 6. Оценка объёма

Ниже сохранена исходная оценка программы до реализации; это **не текущий
remaining LOC**. Остаток нельзя получить вычитанием diff из этого диапазона.

Единица `k` — тысяча физических строк рукописного production-кода, которые нужно
создать или содержательно изменить **от текущего состояния**. Уже реализованную
provider library и существующие reusable tests не считаем написанными повторно.
Это инженерная оценка, а не измеренный diff или обещание точного итогового размера.

| Первый этап                                                 | Production LOC |
| ----------------------------------------------------------- | -------------: |
| Границы подключения, SPI, workspace/package composition     |         1–1.5k |
| Team/Task/Message/MCP, product blobs и registry             |         3.5–6k |
| Runtime-host: launch/input/control/checkpoint/recovery      |           4–6k |
| Desktop routing, reads/logs/usage и полный review cutover   |         2.5–4k |
| D/private adapters: config/auth/attachments/capture/context |         4–7.5k |
| **Этап 1, округлённый диапазон**                            |     **15–25k** |

| Этап                                    | Production |  Tests/E2E |
| --------------------------------------- | ---------: | ---------: |
| 1. Совместимый host без fork executable |     15–25k |      7–12k |
| 2. Подключение уже готовых будущих ядер |       4–8k |       3–6k |
| **Два этапа интеграции**                | **19–33k** | **10–18k** |

Предполагаемый преимущественно механический перенос: **20–40k существующих строк**.
Его точная dependency closure ещё не установлена. Изменяемая часть переноса —
подмножество 15–25k, её нельзя прибавлять второй раз. Generated/locks/docs и перенос
старых fixtures считаются отдельно в фактическом diff.

В 4–8k второго этапа не входит разработка новых ядер. Если они меняют смысл
identity, delivery, authorization или recovery, integration forecast возрастает
ориентировочно до 8–15k production и пересматривается до переключения. Будущая
разработка ядер пока не оценена: прежняя цифра 8–18k не применяется к неизвестному
rewrite. Оценка этапа 1: confidence 6/10, complexity 8/10; риск регрессий до проверок
7/10. Это шкалы инженерного суждения, не вероятность дефекта.

Прежние 11–20k были оптимистичны: source review выявил text-only input,
потерянный compact event, fork management executor, pre/post capture seam и скрытые
MCP/review/blob writers. Это существующий product scope, не новые функции.
Пересмотренный диапазон включает эти доработки один раз: Team semantics/stores
во второй строке, durable technical state в третьей, UI routing в четвёртой,
provider protocol/config/capture observations в пятой. Boundaries/composition —
первая строка. Нового provider loop или generic artifact/process platform нет.
Pinned Node поставляется в candidate resources; lifecycle/backup reuse и точная
owner qualification TaskRefs входят в соответствующие composition/Team/Desktop
части. Достаточный capture mechanism для M13 — ещё недоказанная предпосылка оценки:
его узкий proof проводится в P1 до широкого extraction, без обязательного per-tool
interception для всех providers. Если подходящего механизма нет, пересматривают
конкретный seam и диапазон, сохраняя M13 открытым; fallback в fork parity не закрывает.

Диапазон ещё не measured diff: нижняя граница предполагает reuse существующих
stores/config/protocol code. P0/P1 уточняют closure и стоимость отсутствующих D
capabilities до широкого переноса; fixture PASS не доказывает, что эти gaps готовы.

## 7. Что не считается завершением

Один работающий агент, успешный mock, наличие интерфейса, отсутствие imports форка
или ответ `unsupported` вместо прежней функции не закрывают этап 1. Его критерий —
вся сохраняемая матрица на новом пути и clean packed Desktop без fork executable.
Реальная model/auth qualification и OS packaging учитываются отдельно от synthetic
E2E; отсутствие тестового Claude-доступа не блокирует локальные fixtures и не
разрешает читать пользовательские credentials.
