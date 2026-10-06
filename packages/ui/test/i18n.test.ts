// i18n core (architecture: «UI strings are i18n keys with en/ru locales»):
// en/ru dictionaries keep full key parity (also a compile-time contract —
// `ru` is typed as Record<MessageKey, string>), t() interpolates {var}
// placeholders, localizedTitle() prefers the authored titleRu in ru and falls
// back to title, and initLocale() resolves praxis.locale → navigator.language
// → en with the choice persisted through setLocale.
import { beforeEach, describe, expect, it } from 'vitest';
import { LOCALE_KEY, MESSAGES, initLocale, localizedTitle, t } from '../src/i18n';
import { useStore } from '../src/store';

/** Same shape as the routePersist test memory stub — node-env vitest has no DOM. */
function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

beforeEach(() => {
  useStore.setState({ locale: 'en' });
});

describe('message dictionaries', () => {
  it('en and ru have identical key sets (parity)', () => {
    expect(Object.keys(MESSAGES.en).sort()).toEqual(Object.keys(MESSAGES.ru).sort());
    expect(Object.keys(MESSAGES.en).length).toBeGreaterThan(0);
  });
});

describe('t()', () => {
  it('translates a key per locale', () => {
    expect(t('en', 'nav.library')).toBe('Library');
    expect(t('ru', 'nav.library')).toBe('Библиотека');
  });

  it('interpolates {var} placeholders', () => {
    expect(t('en', 'progress.solved', { solved: 2, total: 5 })).toBe('2/5 solved');
    expect(t('ru', 'progress.solved', { solved: 2, total: 5 })).toBe('2/5 решено');
  });

  it('leaves an unfilled placeholder verbatim instead of dropping it', () => {
    expect(t('en', 'progress.solved', { solved: 1 })).toBe('1/{total} solved');
  });
});

describe('localizedTitle()', () => {
  const meta = { title: 'Ports & Adapters', titleRu: 'Порты и адаптеры' };

  it('ru prefers the authored titleRu', () => {
    expect(localizedTitle(meta, 'ru')).toBe('Порты и адаптеры');
  });

  it('en uses the base title even when titleRu exists', () => {
    expect(localizedTitle(meta, 'en')).toBe('Ports & Adapters');
  });

  it('ru falls back to title when titleRu is missing', () => {
    expect(localizedTitle({ title: 'Only English' }, 'ru')).toBe('Only English');
  });
});

describe('initLocale()', () => {
  it('a persisted praxis.locale wins over navigator.language', () => {
    const storage = memoryStorage({ [LOCALE_KEY]: 'ru' });
    expect(initLocale(storage, 'en-US')).toBe('ru');
    expect(useStore.getState().locale).toBe('ru');
  });

  it('detects ru from navigator.language when nothing is persisted', () => {
    expect(initLocale(memoryStorage(), 'ru-RU')).toBe('ru');
    expect(useStore.getState().locale).toBe('ru');
    expect(initLocale(memoryStorage(), 'en-US')).toBe('en');
    expect(useStore.getState().locale).toBe('en');
  });

  it('an unknown persisted value falls back to navigator detection', () => {
    expect(initLocale(memoryStorage({ [LOCALE_KEY]: 'de' }), 'ru-RU')).toBe('ru');
  });

  it('persists the resolved choice (round-trips across a reload)', () => {
    const storage = memoryStorage();
    initLocale(storage, 'ru-RU');
    expect(storage.getItem(LOCALE_KEY)).toBe('ru');
    // the next boot reads what the previous one wrote — navigator says en, the stored choice still wins
    const reloaded = memoryStorage({ [LOCALE_KEY]: storage.getItem(LOCALE_KEY)! });
    expect(initLocale(reloaded, 'en-US')).toBe('ru');
  });

  it('setLocale persists immediately', () => {
    const storage = memoryStorage();
    useStore.getState().setLocale('ru', storage);
    expect(useStore.getState().locale).toBe('ru');
    expect(storage.getItem(LOCALE_KEY)).toBe('ru');
  });
});
