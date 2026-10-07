// UI locale (architecture: «UI strings are i18n keys with en/ru locales»).
// Two dictionaries, `en` is the source of keys — `ru` is typed against it, so
// a missing or foreign key fails the typecheck. `t()` interpolates simple
// `{var}` placeholders (no i18next — the stack is react/zustand/pixi).
//
// Scope: UI chrome ONLY. The domain layer is never routed through here — run
// statuses (completed/deadline/deadlock), mode ids, metric names, block and
// term ids, schema-validation findings and community-service messages are
// load-bearing contracts (e2e, engine § 5.2, data-model § 3/§ 9).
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

// The en dictionary is the key source: `MessageKey = keyof typeof en`.
const en = {
  'nav.library': 'Library',
  'nav.community': 'Community',
  'nav.glossary': 'Glossary',
  'locale.label': 'Language',
  'library.tagline': 'Build block graphs, run the deterministic simulation, hit the objectives.',
  'filter.mode': 'Mode',
  'filter.allModes': 'all modes',
  'progress.solved': '{solved}/{total} solved',
  // palette composition badge on a Library track card (§ 12 union of palettes)
  'track.palette': '{count} blocks',
  'sandbox.title': 'Sandbox',
  'sandbox.tagline': 'Free building: define your own parameters and objectives, wire blocks, run.',
  'sandbox.open': 'Open sandbox',
  'workspace.back': '← Library',
  'toggle.base': 'as authored',
  // «Reset level» (companion #44): back to the authored snapshot + the saved
  // working state is cleared — the only action that deletes the snapshot bytes.
  'level.reset': 'Reset level',
  'level.reset.hint': 'Back to the authored snapshot; the saved working state is cleared',
} as const;

export type MessageKey = keyof typeof en;

export type MessageVars = Record<string, string | number>;

// Record<MessageKey, string>: full parity is a compile-time contract (a
// missing key or an excess one does not typecheck); test/i18n.test.ts re-checks
// the key sets at runtime.
const ru: Record<MessageKey, string> = {
  'nav.library': 'Библиотека',
  'nav.community': 'Сообщество',
  'nav.glossary': 'Глоссарий',
  'locale.label': 'Язык',
  'library.tagline': 'Собирайте графы блоков, запускайте детерминированную симуляцию, выполняйте цели.',
  'filter.mode': 'Режим',
  'filter.allModes': 'все режимы',
  'progress.solved': '{solved}/{total} решено',
  'track.palette': '{count} блоков',
  'sandbox.title': 'Песочница',
  'sandbox.tagline': 'Свободная сборка: задайте свои параметры и цели, соедините блоки, запустите.',
  'sandbox.open': 'Открыть песочницу',
  'workspace.back': '← Библиотека',
  'toggle.base': 'как задано',
  'level.reset': 'Сбросить уровень',
  'level.reset.hint': 'Возврат к эталонному снимку; сохранённое рабочее состояние очищается',
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, ru };

export type TFunction = (key: MessageKey, vars?: MessageVars) => string;

/** Translate one key; `{var}` placeholders are filled from `vars` (an unknown
 *  placeholder stays verbatim — visible, not silently dropped). */
export function t(locale: Locale, key: MessageKey, vars?: MessageVars): string {
  const template = MESSAGES[locale][key] ?? MESSAGES.en[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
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
