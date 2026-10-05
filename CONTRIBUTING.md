# Contribution Guide / Вклад в проект

Praxis — документацио-первый проект: Phase 0 — нормативная спека, кода нет. Правила ниже — рабочий контракт для соло-автора и будущих контрибьюторов.

## Веточная модель: trunk-based (GitHub Flow)

- **`main`** — единственная долгоживущая ветка; всегда консистентна (YAML-примеры валидны, ссылки резолвятся).
- Короткоживущие ветки, сливаемые **squash-merge**:
  - `docs/<тема>` — документация;
  - `spec/<тема>` — правки нормативных секций (см. ниже);
  - `feat/<тема>`, `fix/<тема>` — код (с Phase 1);
- Ветку держим ≤ 1–2 дней; rebase на `main` перед слиянием.
- GitFlow/GitLab Flow не используются: нет релизных линий и окружений; дистрибуция пакетов (Phase 4) — npm, а не ветки.

## PR-политика

**PR обязателен** для правок нормативных секций — это контракт, который реализует движок:

- [docs/data-model.md](docs/data-model.md) — § 2 (схема сценария), § 3 (каталог блоков), § 5 (цели), § 6 (валидация), § 7 (check-правила), § 8 (пакеты и namespace), § 9 (профили), § 12 (Palette/Track);
- [docs/simulation-engine.md](docs/simulation-engine.md) — § 3 (детерминизм), § 4 (примитивы), § 5.2 (метрики), § 8 (модель задач и протокол), § 9 (плагинные контракты);
- таблицы треков в [docs/levels.md](docs/levels.md) и [docs/glossary.md](docs/glossary.md).

Прямой коммит в `main` допустим для: опечаток и формулировок вне нормативных таблиц, README/CONTEXT.md, служебных файлов.

Соло-режим: PR смержывает автор; PR существует ради читаемой истории и места для заметок «почему так».

## Коммиты: Conventional Commits

Формат: `<тип>(<scope>): <повелительное наклонение>`. Scope — по файлу/подсистеме: `data-model`, `engine`, `levels`, `glossary`, `architecture`, `readme`, `context`, `repo`.

```
docs(data-model): add requiresPack and load pipeline to § 8
spec(engine): widen determinism scan to timers and Atomics
feat(engine): scheduler with per-block FIFO by seq
fix(levels): R4 win criterion threshold
```

Типы: `docs` — текст спеки, `spec` — изменение нормативной семантики (влечёт минорный тег), `feat`/`fix`/`refactor`/`test`/`chore` — код (с Phase 1).

## Версионирование и теги

- Тег фиксирует **ревизию контракта**, не «релиз с фичами»: `v0.1.0` — Phase 0 спека (baseline: 20 блоков, 17 метрик, 2 check-правила, 18 терминов, 18 уровней).
- `spec:`-коммиты → минорный тег (`v0.2.0`, …) после завершения смысловой порции правок.
- При появлении движка — тег `engine-v1.0.0`; от него отсчитывается `requiresEngine` пакетов (semver по мажору).

## CI (план с Phase 1)

На каждый PR в `main` (`.sourcecraft/ci.yaml`) контент и ссылки проверяются машиной до слияния:

1. валидация контентных YAML (`content/**`) против JSON Schema, выведенных из [docs/data-model.md](docs/data-model.md): `npm run gen-schemas:check` (производные схемы в `content/schemas/` не разошлись со спекой) + `npm run validate-content` (Ajv); невалидный файл ломает PR;
2. проверка междокументных ссылок — `npm run check-links` (`README.md`, `README.ru.md`, `docs/*.md`, `CONTRIBUTING.md`);
3. YAML-lint — `npm run yaml-lint`: все fenced ```yaml блоки в доках парсятся (защита примеров спеки от регрессий);
4. позже — детерминизм-тесты движка обязательны к зелёному.

Схемы генерируются, а не пишутся руками: `npm run gen-schemas` выводит `content/schemas/*.schema.json` из нормативных таблиц спеки (сценарий § 2, каталог § 3, ExtensionPack/пресет § 8, профиль § 9, Palette/Track § 12); правка таблиц спеки без перегенерации делает CI красным.

## Языки

Нормативная спека — английская; README — пары EN/RU (правим синхронно, 1:1); CONTEXT.md — русский. Термины треков и id сущностей — только латиницей (kebab-case, § 8 data-model).
