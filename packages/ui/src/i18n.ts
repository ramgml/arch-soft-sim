// UI locale (architecture: «UI strings are i18n keys with en/ru locales»).
// Two dictionaries, `en` is the source of keys — `ru` is typed against it, so
// a missing or foreign key fails the typecheck. `t()` interpolates simple
// `{var}` placeholders (no i18next — the stack is react/zustand/pixi).
//
// Scope: UI chrome ONLY (buttons, panel headings, labels, empty states,
// aria-label and title attributes). The domain layer is never routed through
// here — run statuses (completed/deadline/deadlock), mode ids, metric ids
// (engine § 5.2), block and term ids, schema-validation findings and
// community-service messages are load-bearing contracts (e2e, engine § 5.2,
// data-model § 3/§ 9): they pass through as parameters ({message}, {rule},
// {id}, …) or raw ids. Captions around a contract id ARE chrome and translate:
// metric chips carry a `metric.label.*` caption with the raw id in the `title`
// attribute, and the breaker states (closed/open/half-open) render through
// `runInspector.state.*` — the id/word split of the run-inspector rows.
//
// This is NOT the terminology profile of data-model § 9 (goroutine/Thread/Task
// — the `profile-switch` control): that one switches domain term labels, this
// one switches the interface language.
import { useStore } from './store';
import { safeStorage } from './packs';
import type { StorageLike } from './packs';

export type Locale = 'en' | 'ru';

/** localStorage slot for the persisted UI-locale choice. */
export const LOCALE_KEY = 'praxis.locale';

/** A UI string that is only known at call time — store packNote, etc. */
export interface Message {
  key: MessageKey;
  params?: Record<string, string | number>;
}

// ---- dictionaries ----------------------------------------------------------

// The en dictionary is the key source: `MessageKey = keyof typeof en`.
const en = {
  // language switcher
  'locale.label': 'Language',
  'locale.aria': 'Interface language',

  // Library chrome
  'library.title': 'Praxis — Architecture & Software Simulation',
  'nav.library': 'Library',
  'nav.community': 'Community',
  'nav.glossary': 'Glossary',
  'library.tagline': 'Build block graphs, run the deterministic simulation, hit the objectives.',
  'filter.mode': 'Mode',
  'library.modeFilter': 'Mode filter',
  'filter.allModes': 'all modes',
  'progress.solved': '{solved}/{total} solved',
  'library.difficulty': 'difficulty {value}/5',
  'library.completed': '✓ completed',
  'library.completedTitle': 'completed',
  // palette composition badge on a Library track card (§ 12 union of palettes)
  'track.palette': '{count} blocks',

  // Sandbox card + panel
  'sandbox.title': 'Sandbox',
  'sandbox.tagline': 'Free building: define your own parameters and objectives, wire blocks, run.',
  'sandbox.open': 'Open sandbox',
  'sandbox.seed': 'Seed',
  'sandbox.save': 'Save',
  'sandbox.export': 'Export YAML',
  'sandbox.objectiveMetric': 'metric {metric} {comparator} {threshold}',
  'sandbox.objectiveCheck': 'check {rule}',
  'sandbox.removeObjective': 'Remove objective {index}',
  'sandbox.addMetricObjective': 'Add metric objective',
  'sandbox.metric': 'Metric',
  'sandbox.comparator': 'Comparator',
  'sandbox.threshold': 'Threshold',
  'sandbox.addCheckObjective': 'Add check objective',
  'sandbox.checkRule': 'Check rule',
  'sandbox.parameters': 'Parameters',
  'sandbox.removeParameter': 'Remove parameter {id}',
  'sandbox.paramMin': 'min',
  'sandbox.paramMax': 'max',
  'sandbox.paramDefault': 'default',
  'sandbox.addParameter': 'Add parameter',
  'sandbox.conflict': 'Another tab saved a newer sandbox — saving here overwrites it.',
  'sandbox.unreadable': 'The saved sandbox could not be read — its bytes were backed up to praxis.sandbox.v1.bak.',
  'sandbox.restoreBackup': 'Restore from backup',
  'sandbox.restoreFailed': 'The backup could not be restored — its bytes are still in praxis.sandbox.v1.bak.',

  // shared
  'common.back': '← Library',
  'common.remove': 'Remove',
  'common.add': 'Add',

  // Workspace toolbar
  'workspace.track': 'track',
  'workspace.terms': 'Terms',
  'workspace.languageProfile': 'Language profile',
  'workspace.ids': 'ids',
  'workspace.mode': 'Mode',
  'workspace.modeHintSandbox': 'Simulation mode (saved in the scenario, § 2)',
  'workspace.modeHintFixed': 'The mode is fixed by the level/snapshot (§ 2 metadata.mode)',
  'workspace.undo': 'Undo (Ctrl+Z)',
  'workspace.redo': 'Redo (Ctrl+Shift+Z)',
  'workspace.storm': 'Storm',
  'workspace.stormTitle': 'Event storming (sticker mode): a plain click on empty canvas drops a domain-event sticker; dragging pans the canvas',
  'workspace.stormGroup': 'Storm group',
  'workspace.noGroup': 'no group',
  'workspace.variant': 'Variant',
  'workspace.levelToggle': 'Level toggle',
  'toggle.base': 'as authored',
  'toggle.confirm': 'Switching the variant discards the edits made in this workspace. Continue?',
  // «Reset level» (companion #44): back to the authored snapshot + the saved
  // working state is cleared — the only action that deletes the snapshot bytes.
  'level.reset': 'Reset level',
  'level.reset.hint': 'Back to the authored snapshot; the saved working state is cleared',
  // level hint box (task 83 #3): the hint is a spoiler behind this reveal action
  'hint.reveal': 'Show hint',

  // Run controls
  'run.run': 'Run',
  'run.stop': '⏹ Stop',
  'run.speed': 'Playback speed',
  'run.play': '▶ Play',
  'run.pause': '⏸ Pause',
  'run.step': '⏭ Step',
  'run.levelComplete': 'Level complete',
  'run.allObjectives': 'all objectives satisfied',
  'run.winComputed': 'Win computed — not counted yet',
  'run.winComputedSub': 'watch the run to its end or confirm — the win is counted only then',
  'run.confirm': 'Confirm win',
  'run.engineError': 'engine failed — run aborted: {error}',
  'run.diagnostics': 'Run diagnostics',
  'run.deadlockCycle': 'wait-for cycle',
  'run.deadlockParticipants': 'cycle participants',
  'run.waitforEdge': '{waiter} waits for {holder} at {block}',
  'run.violations': 'violations',
  'run.violation': '{rule} at {path}: {message}',
  // task 79: run results over an edited scenario — marked stale, never shown
  // as current (RunControls banner + per-panel stale badges)
  'run.resultsStale': 'Scenario edited — run results are stale',
  'run.resultsStaleSub': 'run the simulation again to get results that match this scenario',
  'results.stale': 'stale',

  // Faults panel
  'faults.title': 'Faults',
  'faults.empty': 'no faults — the run is clean',
  'faults.remove': 'Remove fault {index}',
  'faults.action': 'Fault action',
  'faults.target': 'Fault target',
  'faults.momentSlider': 'Fault moment, virtual time',
  'faults.moment': 'Fault moment, microseconds',
  'faults.shard': 'Shard',
  'faults.replica': 'Replica',
  'faults.add': 'Add fault',

  // Run inspector (mode overlay rows — labels only; metric ids stay)
  'runInspector.title': 'Run inspector',
  'runInspector.na': 'n/a',
  'runInspector.breaker': '{block}: {state} (trips: {trips})',
  // breaker-state words — the `closed|open|half-open` ids localized as chrome
  'runInspector.state.closed': 'closed',
  'runInspector.state.open': 'open',
  'runInspector.state.half-open': 'half-open',
  'runInspector.row.utilization': 'saturation',
  'runInspector.row.queue_depth': 'queue depth',
  'runInspector.row.breaker-state': 'breaker state',

  // Visualizers
  'visualizers.title': 'Visualizers',
  'visualizers.loadError': 'failed to load: {error}',

  // Inspector
  'inspector.title': 'Inspector',
  'inspector.blockParamsDefaults': 'Block parameters (defaults)',
  'inspector.blockParams': 'Block parameters',
  'inspector.noParams': 'No parameters.',
  'inspector.checkViolations': 'Check violations',
  'inspector.noViolations': 'No violating edges.',

  // Objectives
  'objectives.title': 'Objectives',
  'objectives.runToEvaluate': 'Run to evaluate objectives.',
  'objectives.none': 'No objectives.',
  'objectives.value': 'value: {value}',
  'objectives.satisfied': 'satisfied',
  'objectives.notSatisfied': 'not satisfied',
  'objectives.check': 'check: {rule}',
  'objectives.metric': '{metric} {comparator} {threshold}',

  // metric comparators (operator symbols stay; the words are chrome)
  'comparator.<=': 'at most',
  'comparator.>=': 'at least',
  'comparator.==': 'equal to',

  // virtual-time units (engine § 2: the clock is integer µs; the formatter
  // picks the display unit and localizes the label)
  'unit.us': 'µs',
  'unit.ms': 'ms',
  'unit.s': 's',
  'time.inputHint': 'Accepts a µs number (60000000) or a duration (60 s / 60000 ms)',

  // Metrics (chip captions — the engine § 5.2 ids stay the contract)
  'metrics.title': 'Metrics',
  'metric.label.throughput': 'throughput',
  'metric.label.completed_tasks': 'completed tasks',
  'metric.label.latency_p50': 'latency p50',
  'metric.label.latency_p95': 'latency p95',
  'metric.label.latency_p99': 'latency p99',
  'metric.label.queue_depth': 'queue depth',
  'metric.label.drop_rate': 'drop rate',
  'metric.label.error_rate': 'error rate',
  'metric.label.dlq_count': 'DLQ count',
  'metric.label.event_loop_lag': 'event loop lag',
  'metric.label.utilization': 'utilization',
  'metric.label.retries': 'retries',
  'metric.label.cache_hit_ratio': 'cache hit ratio',
  'metric.label.staleness': 'staleness',
  'metric.label.availability': 'availability',
  'metric.label.invariant_violations': 'invariant violations',
  'metric.label.cost': 'cost',

  // Run log
  'runLog.title': 'Run log',
  'runLog.events': '({events} events, {faults} fault)',
  'runLog.running': 'running…',

  // Share & import
  'share.title': 'Share & import',
  'share.share': 'Share',
  'share.link': 'Share link',
  'share.importYaml': 'Import YAML',
  'share.placeholder': 'paste a praxis/v1 scenario YAML here',
  'share.yaml': 'Scenario YAML',
  'share.file': 'Import YAML file',
  'share.import': 'Import',
  'share.copied': 'link copied to clipboard',
  'share.noClipboard': 'clipboard unavailable — copy the link below',
  'share.stateInvalid': "this scene can't be shared yet — fix the problems below",
  'share.linkFailed': 'share link did not decode — the problems are listed below',
  'share.dismiss': 'Dismiss error',
  'share.imported': 'scenario imported',
  'share.importRejected': 'import rejected — see the findings below',
  'share.findingLine': ' (line {line}, col {col})',

  // Publish (community)
  'publish.section': 'Community',
  'publish.titlePlaceholder': 'title',
  'publish.title': 'Publish title',
  'publish.button': 'Publish',
  'publish.inProgress': 'publishing…',
  'publish.published': 'published {id}',
  'publish.failedCode': 'publish failed ({code}): {message}',
  'publish.failed': 'publish failed: {message}',

  // Extension packs
  'packs.title': 'Extension packs',
  'packs.intro': 'Import a pack (pack.yaml + its presets, palettes, tracks, levels, profiles, visualizers) as files or a built npm tarball (`.tgz`) — or drop them here.',
  'packs.importFiles': 'Import ExtensionPack files',
  'packs.broken': 'broken',
  'packs.brokenNote': '— files kept on this machine; re-import the pack to restore it, or remove it',
  // pack upload read failures (task 83 #4, finding rule `pack-read`)
  'packs.readError': 'could not read the pack file: {error}',

  // pack import/removal notes (store packNote)
  'pack.installed': 'pack {id} installed',
  'pack.importRejected': 'import rejected — nothing was registered',
  'pack.removed': 'pack {id} removed',
  'pack.removalRejected': 'removal of {id} rejected',

  // Palette
  'palette.title': 'Blocks',
  'palette.label': 'Block palette',
  'palette.hint1': 'Click a block to add it. Click an',
  'palette.hint2': 'port, then an',
  'palette.hint3': 'port to wire. Drag to move. Del removes selection.',

  // Canvas controls
  'canvas.heat': 'Heat',
  'canvas.heatTitle': 'Heat map: per-block utilization (§ 5.2) after a run',
  'canvas.zoomIn': 'Zoom in',
  'canvas.zoomOut': 'Zoom out',
  'canvas.fit': 'Fit scene',
  'canvas.reset': 'Reset view',
  'canvas.idle': 'idle',
  'canvas.hot': 'hot',
  'canvas.util': ' · util {percent}%',
  'canvas.panHint': 'Pan: drag empty space · middle-drag anywhere · wheel zooms',
  'canvas.stormBadge': 'Sticker mode',
  'canvas.stormHint': 'click — drop a sticker · drag — pan',
  // a11y (task 84): the canvas as a keyboard widget — its aria-label carries
  // the keyboard map, and the live region announces what the keys did
  'canvas.a11yLabel':
    'Simulation canvas. Arrow keys move the selection between blocks, Enter selects the first block, Delete removes the selected block.',
  'canvas.a11ySelected': 'Selected: {text}',
  'canvas.a11yDeleted': 'Deleted: {text}',

  // Glossary
  'glossary.title': 'Glossary — 4 languages',
  'glossary.intro': 'One row per abstraction, one column per language (glossary § 2 matrix, served from content/profiles). Click a term to open the related blocks in the sandbox palette.',
  'glossary.placeholder': 'Filter: goroutine, asyncio, мьютекс, aggregate…',
  'glossary.filter': 'Filter glossary',
  'glossary.abstraction': 'abstraction',
  'glossary.empty': 'Nothing matches “{query}”.',
  'glossary.confirm': 'A Glossary term opens the sandbox in mode «{mode}». Reset the saved parameter values to their defaults?',

  // Community panel
  'community.title': 'Community',
  'community.intro': 'Scenarios and levels published by other builders — open one to replay its run.',
  'community.kind': 'Kind',
  'community.kindFilter': 'Kind filter',
  'community.kindAll': 'all',
  'community.kindScenario': 'scenario',
  'community.kindLevel': 'level',
  'community.sort': 'Sort',
  'community.sortRecent': 'recent',
  'community.sortRating': 'rating',
  'community.loading': 'loading…',
  'community.unavailable': 'community service unavailable ({note}) — share links keep working',
  'community.syncProblem': 'sync problem: {note}',
  'community.empty': 'nothing published yet',
  'community.queued': 'some operations are still queued for the community service',
  'community.unreachable': 'community service is unreachable',
  'community.reason': '{message}',
  'community.rateGroup': 'rate {title}',
  'community.rateValue': 'rate {value}/5',
  'community.rateQueued': 'rating {value}/5 queued — service unavailable, will sync',
  'community.rateFailedCode': 'rating failed ({code}): {message}',
  'community.rateFailed': 'rating failed: {message}',
  'community.openFailedCode': 'open failed ({code}): {message}',
  'community.openFailed': 'open failed: {message}',
  'community.openNotDecoded': 'open failed — the share link did not decode (see the decode note)',
} as const;

export type MessageKey = keyof typeof en;

export type MessageVars = Record<string, string | number>;

// Record<MessageKey, string>: full parity is a compile-time contract (a
// missing key or an excess one does not typecheck); test/i18n.test.ts re-checks
// the key sets at runtime.
const ru: Record<MessageKey, string> = {
  // language switcher
  'locale.label': 'Язык',
  'locale.aria': 'Язык интерфейса',

  // Library chrome
  'library.title': 'Praxis — архитектура и симуляция ПО',
  'nav.library': 'Библиотека',
  'nav.community': 'Сообщество',
  'nav.glossary': 'Глоссарий',
  'library.tagline': 'Собирайте графы блоков, запускайте детерминированную симуляцию, выполняйте цели.',
  'filter.mode': 'Режим',
  'library.modeFilter': 'Фильтр режимов',
  'filter.allModes': 'все режимы',
  'progress.solved': '{solved}/{total} решено',
  'library.difficulty': 'сложность {value}/5',
  'library.completed': '✓ пройдено',
  'library.completedTitle': 'пройдено',
  'track.palette': '{count} блоков',

  // Sandbox card + panel
  'sandbox.title': 'Песочница',
  'sandbox.tagline': 'Свободная сборка: задайте свои параметры и цели, соедините блоки, запустите.',
  'sandbox.open': 'Открыть песочницу',
  'sandbox.seed': 'Зерно',
  'sandbox.save': 'Сохранить',
  'sandbox.export': 'Экспорт YAML',
  'sandbox.objectiveMetric': 'метрика {metric} {comparator} {threshold}',
  'sandbox.objectiveCheck': 'правило {rule}',
  'sandbox.removeObjective': 'Удалить цель {index}',
  'sandbox.addMetricObjective': 'Добавить цель по метрике',
  'sandbox.metric': 'Метрика',
  'sandbox.comparator': 'Оператор',
  'sandbox.threshold': 'Порог',
  'sandbox.addCheckObjective': 'Добавить цель по правилу',
  'sandbox.checkRule': 'Правило проверки',
  'sandbox.parameters': 'Параметры',
  'sandbox.removeParameter': 'Удалить параметр {id}',
  'sandbox.paramMin': 'мин',
  'sandbox.paramMax': 'макс',
  'sandbox.paramDefault': 'по умолчанию',
  'sandbox.addParameter': 'Добавить параметр',
  'sandbox.conflict': 'В другой вкладке сохранена более новая песочница — сохранение здесь перезапишет её.',
  'sandbox.unreadable': 'Сохранённую песочницу не удалось разобрать — её байты сохранены в praxis.sandbox.v1.bak.',
  'sandbox.restoreBackup': 'Восстановить из резервной копии',
  'sandbox.restoreFailed': 'Резервную копию не удалось восстановить — её байты по-прежнему в praxis.sandbox.v1.bak.',

  // shared
  'common.back': '← Библиотека',
  'common.remove': 'Удалить',
  'common.add': 'Добавить',

  // Workspace toolbar
  'workspace.track': 'трек',
  'workspace.terms': 'Термины',
  'workspace.languageProfile': 'Языковой профиль',
  'workspace.ids': 'id',
  'workspace.mode': 'Режим',
  'workspace.modeHintSandbox': 'Режим симуляции (сохраняется в сценарии, § 2)',
  'workspace.modeHintFixed': 'Режим зафиксирован уровнем или снимком (§ 2 metadata.mode)',
  'workspace.undo': 'Отменить (Ctrl+Z)',
  'workspace.redo': 'Вернуть (Ctrl+Shift+Z)',
  'workspace.storm': 'Сторминг',
  'workspace.stormTitle': 'Ивент-сторминг (режим стикеров): клик по пустому месту холста — стикер доменного события; перетаскивание — pan холста',
  'workspace.stormGroup': 'Группа сторминга',
  'workspace.noGroup': 'без группы',
  'workspace.variant': 'Вариант',
  'workspace.levelToggle': 'Вариант уровня',
  'toggle.base': 'как задано',
  'toggle.confirm': 'Смена варианта удалит правки, сделанные в этой рабочей области. Продолжить?',
  'level.reset': 'Сбросить уровень',
  'level.reset.hint': 'Возврат к эталонному снимку; сохранённое рабочее состояние очищается',
  'hint.reveal': 'Показать подсказку',

  // Run controls
  'run.run': 'Запустить',
  'run.stop': '⏹ Стоп',
  'run.speed': 'Скорость воспроизведения',
  'run.play': '▶ Воспроизвести',
  'run.pause': '⏸ Пауза',
  'run.step': '⏭ Шаг',
  'run.levelComplete': 'Уровень пройден',
  'run.allObjectives': 'все цели достигнуты',
  'run.winComputed': 'Победа вычислена — ещё не засчитана',
  'run.winComputedSub': 'досмотрите прогон до конца или подтвердите — только тогда победа засчитывается',
  'run.confirm': 'Засчитать победу',
  'run.engineError': 'движок завершился ошибкой — прогон прерван: {error}',
  'run.diagnostics': 'Диагностика прогона',
  'run.deadlockCycle': 'цикл ожидания',
  'run.deadlockParticipants': 'участники цикла',
  'run.waitforEdge': '{waiter} ждёт {holder} на {block}',
  'run.violations': 'нарушения',
  'run.violation': '{rule} в {path}: {message}',
  'run.resultsStale': 'Сценарий изменён — результаты прогона устарели',
  'run.resultsStaleSub': 'запустите симуляцию заново, чтобы получить результаты для этого сценария',
  'results.stale': 'устарело',

  // Faults panel
  'faults.title': 'Отказы',
  'faults.empty': 'отказов нет — прогон чистый',
  'faults.remove': 'Удалить отказ {index}',
  'faults.action': 'Действие отказа',
  'faults.target': 'Цель отказа',
  'faults.momentSlider': 'Момент отказа, виртуальное время',
  'faults.moment': 'Момент отказа, микросекунды',
  'faults.shard': 'Шард',
  'faults.replica': 'Реплика',
  'faults.add': 'Добавить отказ',

  // Run inspector
  'runInspector.title': 'Инспектор прогона',
  'runInspector.na': 'н/д',
  'runInspector.breaker': '{block}: {state} (срабатываний: {trips})',
  'runInspector.state.closed': 'закрыт',
  'runInspector.state.open': 'открыт',
  'runInspector.state.half-open': 'полуоткрыт',
  'runInspector.row.utilization': 'насыщение',
  'runInspector.row.queue_depth': 'глубина очереди',
  'runInspector.row.breaker-state': 'состояние автомата',

  // Visualizers
  'visualizers.title': 'Визуализаторы',
  'visualizers.loadError': 'не удалось загрузить: {error}',

  // Inspector
  'inspector.title': 'Инспектор',
  'inspector.blockParamsDefaults': 'Параметры блока (по умолчанию)',
  'inspector.blockParams': 'Параметры блока',
  'inspector.noParams': 'Нет параметров.',
  'inspector.checkViolations': 'Нарушения проверок',
  'inspector.noViolations': 'Нет рёбер с нарушениями.',

  // Objectives
  'objectives.title': 'Цели',
  'objectives.runToEvaluate': 'Запустите прогон, чтобы оценить цели.',
  'objectives.none': 'Нет целей.',
  'objectives.value': 'значение: {value}',
  'objectives.satisfied': 'достигнута',
  'objectives.notSatisfied': 'не достигнута',
  'objectives.check': 'правило: {rule}',
  'objectives.metric': '{metric} {comparator} {threshold}',

  // metric comparators
  'comparator.<=': 'не более',
  'comparator.>=': 'не менее',
  'comparator.==': 'равно',

  // единицы виртуального времени (engine § 2: часы — целые мкс)
  'unit.us': 'мкс',
  'unit.ms': 'мс',
  'unit.s': 'с',
  'time.inputHint': 'Принимает число в мкс (60000000) или длительность (60 с / 60000 мс)',

  // Metrics (chip captions — the engine § 5.2 ids stay the contract)
  'metrics.title': 'Метрики',
  'metric.label.throughput': 'пропускная способность',
  'metric.label.completed_tasks': 'завершённые задачи',
  'metric.label.latency_p50': 'латентность p50',
  'metric.label.latency_p95': 'латентность p95',
  'metric.label.latency_p99': 'латентность p99',
  'metric.label.queue_depth': 'глубина очереди',
  'metric.label.drop_rate': 'доля отброшенных',
  'metric.label.error_rate': 'доля ошибок',
  'metric.label.dlq_count': 'объём DLQ',
  'metric.label.event_loop_lag': 'лаг цикла событий',
  'metric.label.utilization': 'насыщение',
  'metric.label.retries': 'повторы',
  'metric.label.cache_hit_ratio': 'доля попаданий в кеш',
  'metric.label.staleness': 'отставание данных',
  'metric.label.availability': 'доступность',
  'metric.label.invariant_violations': 'нарушения инвариантов',
  'metric.label.cost': 'стоимость',

  // Run log
  'runLog.title': 'Лог прогона',
  'runLog.events': '({events} событий, {faults} с отказами)',
  'runLog.running': 'выполняется…',

  // Share & import
  'share.title': 'Поделиться и импорт',
  'share.share': 'Поделиться',
  'share.link': 'Ссылка',
  'share.importYaml': 'Импорт YAML',
  'share.placeholder': 'вставьте сюда YAML сценария praxis/v1',
  'share.yaml': 'YAML сценария',
  'share.file': 'Импортировать YAML-файл',
  'share.import': 'Импортировать',
  'share.copied': 'ссылка скопирована в буфер обмена',
  'share.noClipboard': 'буфер обмена недоступен — скопируйте ссылку ниже',
  'share.stateInvalid': 'сценарий пока нельзя отправить ссылкой — исправьте проблемы ниже',
  'share.linkFailed': 'ссылку не удалось открыть — проблемы перечислены ниже',
  'share.dismiss': 'Закрыть ошибку',
  'share.imported': 'сценарий импортирован',
  'share.importRejected': 'импорт отклонён — см. замечания ниже',
  'share.findingLine': ' (строка {line}, столбец {col})',

  // Publish (community)
  'publish.section': 'Сообщество',
  'publish.titlePlaceholder': 'название',
  'publish.title': 'Название публикации',
  'publish.button': 'Опубликовать',
  'publish.inProgress': 'публикуется…',
  'publish.published': 'опубликовано {id}',
  'publish.failedCode': 'публикация не удалась ({code}): {message}',
  'publish.failed': 'публикация не удалась: {message}',

  // Extension packs
  'packs.title': 'Пакеты расширений',
  'packs.intro': 'Импортируйте пак (pack.yaml вместе с пресетами, палитрами, треками, уровнями, профилями, визуализаторами) файлами или собранным npm-тарболлом (`.tgz`) — или перетащите их сюда.',
  'packs.importFiles': 'Импортировать файлы ExtensionPack',
  'packs.broken': 'сломан',
  'packs.brokenNote': '— файлы сохранены на этой машине; переимпортируйте пак, чтобы восстановить его, или удалите его',
  'packs.readError': 'не удалось прочитать файл пакета: {error}',

  // pack import/removal notes (store packNote)
  'pack.installed': 'пак {id} установлен',
  'pack.importRejected': 'импорт отклонён — ничего не зарегистрировано',
  'pack.removed': 'пак {id} удалён',
  'pack.removalRejected': 'удаление {id} отклонено',

  // Palette
  'palette.title': 'Блоки',
  'palette.label': 'Палитра блоков',
  'palette.hint1': 'Кликните по блоку, чтобы добавить его. Затем кликните по порту',
  'palette.hint2': ', а потом по порту',
  'palette.hint3': ', чтобы соединить. Перетаскивайте блоки для перемещения. Del удаляет выбранное.',

  // Canvas controls
  'canvas.heat': 'Тепло',
  'canvas.heatTitle': 'Тепловая карта: утилизация блоков (§ 5.2) после прогона',
  'canvas.zoomIn': 'Приблизить',
  'canvas.zoomOut': 'Отдалить',
  'canvas.fit': 'Вписать сцену',
  'canvas.reset': 'Сбросить вид',
  'canvas.idle': 'простой',
  'canvas.hot': 'пик',
  'canvas.util': ' · утилизация {percent}%',
  'canvas.panHint': 'Pan: тяните пустое место · средняя кнопка — отовсюду · колесо — масштаб',
  'canvas.stormBadge': 'Режим стикеров',
  'canvas.stormHint': 'клик — стикер · тяните — pan',
  'canvas.a11yLabel':
    'Канва симуляции. Стрелки перемещают выделение между блоками, Enter выделяет первый блок, Delete удаляет выделенный блок.',
  'canvas.a11ySelected': 'Выделено: {text}',
  'canvas.a11yDeleted': 'Удалено: {text}',

  // Glossary
  'glossary.title': 'Глоссарий — 4 языка',
  'glossary.intro': 'Одна строка на абстракцию, один столбец на язык (матрица glossary § 2 из content/profiles). Кликните по термину, чтобы открыть связанные блоки в палитре песочницы.',
  'glossary.placeholder': 'Фильтр: goroutine, asyncio, мьютекс, aggregate…',
  'glossary.filter': 'Фильтр глоссария',
  'glossary.abstraction': 'абстракция',
  'glossary.empty': 'Ничего не найдено по «{query}».',
  'glossary.confirm': 'Термин глоссария откроет песочницу в режиме «{mode}». Сбросить сохранённые значения параметров к значениям по умолчанию?',

  // Community panel
  'community.title': 'Сообщество',
  'community.intro': 'Сценарии и уровни, опубликованные другими участниками, — откройте любой, чтобы повторить его прогон.',
  'community.kind': 'Тип',
  'community.kindFilter': 'Фильтр по типу',
  'community.kindAll': 'все',
  'community.kindScenario': 'сценарии',
  'community.kindLevel': 'уровни',
  'community.sort': 'Сортировка',
  'community.sortRecent': 'недавние',
  'community.sortRating': 'по рейтингу',
  'community.loading': 'загрузка…',
  'community.unavailable': 'сервис сообщества недоступен ({note}) — ссылки-поделиться продолжают работать',
  'community.syncProblem': 'проблема синхронизации: {note}',
  'community.empty': 'пока ничего не опубликовано',
  'community.queued': 'некоторые операции всё ещё в очереди к сервису сообщества',
  'community.unreachable': 'сервис сообщества недоступен',
  'community.reason': '{message}',
  'community.rateGroup': 'оценить {title}',
  'community.rateValue': 'оценить {value}/5',
  'community.rateQueued': 'оценка {value}/5 в очереди — сервис недоступен, синхронизируется позже',
  'community.rateFailedCode': 'оценка не удалась ({code}): {message}',
  'community.rateFailed': 'оценка не удалась: {message}',
  'community.openFailedCode': 'не удалось открыть ({code}): {message}',
  'community.openFailed': 'не удалось открыть: {message}',
  'community.openNotDecoded': 'не удалось открыть — share-ссылка не декодировалась (см. примечание декодера)',
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, ru };

export type TFunction = (key: MessageKey, vars?: MessageVars) => string;

/** Dictionary key of a core-metric caption (`metric.label.<metricId>`). */
export function metricLabelKey(metricId: string): MessageKey {
  return `metric.label.${metricId}` as MessageKey;
}

/** Minimal `document` shape the locale sync needs — test-injectable. */
export interface HtmlLangTarget {
  documentElement: { lang: string };
}

/** DOM half of the UI locale: `document.documentElement.lang` mirrors the
 *  active locale so assistive tech reads the page in the right voice (the task:
 *  «html lang = активной локали при переключении и на reload»). Every locale
 *  change goes through setLocale → applyHtmlLang, and initLocale runs before
 *  the first render, so the attribute is fresh both live and after a reload.
 *  `doc` is injectable for the node-env unit tests; no DOM — no-op. */
export function applyHtmlLang(locale: Locale, doc: HtmlLangTarget | null | undefined = globalThis.document): void {
  if (doc) doc.documentElement.lang = locale;
}

/** Translate one key; `{var}` placeholders are filled from `vars` (an unknown
 *  placeholder stays verbatim — visible, not silently dropped). */
export function t(locale: Locale, key: MessageKey, vars?: MessageVars): string {
  const template = MESSAGES[locale][key] ?? MESSAGES.en[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** Translate a deferred message (store packNote, …) in the given locale. */
export function formatMessage(message: Message, locale: Locale): string {
  return t(locale, message.key, message.params);
}

/** Component hook: `t` bound to the store's current UI locale. */
export function useT(): TFunction {
  const locale = useStore((s) => s.locale);
  return (key, vars) => t(locale, key, vars);
}

/** Bilingual content title: the ru locale prefers the authored `titleRu`,
 *  everything else (and any metadata without one) gets `title`. */
export function localizedTitle(meta: { title: string; titleRu?: string | null }, locale: Locale): string {
  return locale === 'ru' && meta.titleRu ? meta.titleRu : meta.title;
}

/** Resolve the startup locale: `praxis.locale` (a valid choice always wins) →
 *  `navigator.language` starting with `ru` → `en`. The resolved choice is
 *  pushed through setLocale (persisted, best-effort). `storage`/`language` are
 *  injectable — unit tests pass a memory stub and a literal. */
export function initLocale(
  storage: StorageLike | null = safeStorage(),
  language: string | undefined = globalThis.navigator?.language,
): Locale {
  let stored: string | null = null;
  try {
    stored = storage?.getItem(LOCALE_KEY) ?? null;
  } catch {
    // storage unavailable (private mode) — detection still runs
  }
  const locale: Locale =
    stored === 'en' || stored === 'ru' ? stored : language?.toLowerCase().startsWith('ru') ? 'ru' : 'en';
  useStore.getState().setLocale(locale, storage);
  return locale;
}
