// Library — one card per track (Track manifests first, then any track a loaded
// level belongs to), the level list filtered by the selected mode (switching
// the mode swaps the available levels in place), plus the Sandbox card and the
// Community tab (published scenarios/levels — community-backend § HTTP API).
// Solved levels carry a completion badge (architecture § 7 progress saving):
// the local record renders even with the community service unreachable.
import { useSyncExternalStore } from 'react';
import { CORE_MODES } from '@praxis/schema';
import type { Scenario } from '@praxis/schema';
import { CONTENT } from '../content';
import { trackPaletteTypes } from '../palette';
import { readSolved, subscribeSolved } from '../progress';
import { useStore } from '../store';
import { localizedTitle, useT, type Locale } from '../i18n';
import { CommunityPanel } from './CommunityPanel';
import { PackPanel } from './PackPanel';

const TRACK_ORDER = ['runtime', 'system-design', 'architecture'];

/** Titles for core tracks without a loaded Track manifest (e.g. system demo scenarios). */
const TRACK_TITLES: Record<string, { title: string; titleRu: string }> = {
  'system-design': { title: 'System Design', titleRu: 'Системный дизайн' },
  architecture: { title: 'Architecture', titleRu: 'Архитектура' },
};

function orderedTrackIds(): string[] {
  const ids = new Set<string>(CONTENT.tracks.keys());
  for (const level of CONTENT.levels.values()) {
    if (level.kind === 'Level') ids.add(level.metadata.track);
  }
  return [...ids].sort((a, b) => {
    const ra = TRACK_ORDER.indexOf(a);
    const rb = TRACK_ORDER.indexOf(b);
    return (ra < 0 ? TRACK_ORDER.length : ra) - (rb < 0 ? TRACK_ORDER.length : rb) || a.localeCompare(b);
  });
}

/** Levels of one track as (global id, scenario) pairs: Track-manifest order
 *  first, the rest by id. Pack levels carry their § 8 global `<packId>/<id>`
 *  (metadata.id inside a pack file is file-local — the loader derives the key). */
function levelsOfTrack(trackId: string): { id: string; level: Scenario }[] {
  const declared = CONTENT.tracks.get(trackId)?.levels ?? [];
  const rank = (id: string): number => {
    const i = declared.indexOf(id);
    return i < 0 ? declared.length : i;
  };
  return [...CONTENT.levels.entries()]
    .filter(([, l]) => l.kind === 'Level' && l.metadata.track === trackId)
    .map(([id, level]) => ({ id, level }))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

export function Library() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const setLocale = useStore((s) => s.setLocale);
  const openLevel = useStore((s) => s.openLevel);
  const openSandbox = useStore((s) => s.openSandbox);
  const openGlossary = useStore((s) => s.openGlossary);
  const modeFilter = useStore((s) => s.modeFilter);
  const setModeFilter = useStore((s) => s.setModeFilter);
  // re-render on pack import/removal — the track list reads CONTENT at render
  const contentVersion = useStore((s) => s.contentVersion);
  // completion badges: local solved map (localStorage) merged with service records
  const solved = useSyncExternalStore(subscribeSolved, readSolved);
  // Task 83 #1: the active tab is a persisted pref (praxis.prefs.v1) — a local
  // useState reset it on every glossary/workspace trip and reload.
  const tab = useStore((s) => s.libraryTab);
  const setTab = useStore((s) => s.setLibraryTab);
  return (
    <div className="library" data-version={contentVersion}>
      <div className="toolbar">
        <h1>{t('library.title')}</h1>
        <button data-testid="tab-library" className={tab === 'library' ? 'storm-on' : ''} onClick={() => setTab('library')}>
          {t('nav.library')}
        </button>
        <button data-testid="tab-community" className={tab === 'community' ? 'storm-on' : ''} onClick={() => setTab('community')}>
          {t('nav.community')}
        </button>
        <button data-testid="open-glossary" onClick={openGlossary}>
          {t('nav.glossary')}
        </button>
        {/* UI locale (en/ru) — separate from the Terms profile switcher */}
        <label className="profile-switch">
          <span className="muted">{t('locale.label')}</span>
          <select
            data-testid="locale-switch"
            value={locale}
            onChange={(e) => setLocale(e.target.value as Locale)}
            aria-label={t('locale.aria')}
          >
            <option value="en">EN</option>
            <option value="ru">RU</option>
          </select>
        </label>
      </div>
      <p className="muted">{t('library.tagline')}</p>
      {tab === 'community' ? (
        <CommunityPanel />
      ) : (
      <>
      <div className="row">
        <label className="param-row">
          <span>{t('filter.mode')}</span>
          <select
            data-testid="mode-filter"
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            aria-label={t('library.modeFilter')}
          >
            <option value="all">{t('filter.allModes')}</option>
            {CORE_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      </div>
      {orderedTrackIds().map((trackId) => {
        const trackLevels = levelsOfTrack(trackId);
        const levels = trackLevels.filter(
          ({ level }) => modeFilter === 'all' || level.metadata.mode === modeFilter,
        );
        if (levels.length === 0) return null;
        const manifest = CONTENT.tracks.get(trackId);
        const fallback = TRACK_TITLES[trackId];
        const meta = {
          title: manifest?.metadata.title ?? fallback?.title ?? trackId,
          titleRu: manifest?.metadata.titleRu ?? fallback?.titleRu,
        };
        const title = localizedTitle(meta, locale);
        // The subtitle is the track's OWN-locale description (track metadata
        // `description`/`descriptionRu`) — it never falls back to the other
        // locale's text («сабтайтл трека не дублирует чужую локаль»).
        const description = locale === 'ru' ? manifest?.metadata.descriptionRu : manifest?.metadata.description;
        // palette composition badge (§ 12): the union of the track's palettes
        const palette = trackPaletteTypes(trackId);
        // mission progress: x/y solved across the WHOLE track (no mode filter)
        const solvedCount = trackLevels.filter(({ id }) => solved[id]?.solved).length;
        const pct = trackLevels.length ? Math.round((100 * solvedCount) / trackLevels.length) : 0;
        return (
          <section key={trackId} className="card" data-testid={`track-${trackId}`}>
            <h2>{title}</h2>
            {description && <p className="muted">{description}</p>}
            {palette.length > 0 && (
              <span className="badge" data-testid={`track-palette-${trackId}`} title={palette.join(', ')}>
                {t('track.palette', { count: palette.length })}
              </span>
            )}
            <div className="progress">
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <span data-testid={`track-progress-${trackId}`}>
                {t('progress.solved', { solved: solvedCount, total: trackLevels.length })}
              </span>
            </div>
            <ul className="level-list">
              {levels.map(({ id, level }) => {
                const diff = level.kind === 'Level' ? level.metadata.difficulty : null;
                return (
                  <li key={id} data-solved={solved[id]?.solved ? 'true' : 'false'}>
                    <button data-testid={`level-${id}`} onClick={() => openLevel(id)}>
                      {localizedTitle(level.metadata, locale)}
                      {diff && (
                        <span className="diff" title={t('library.difficulty', { value: diff })}>
                          {'●'.repeat(diff)}
                          <span className="diff-off">{'●'.repeat(5 - diff)}</span>
                        </span>
                      )}
                    </button>
                    {solved[id]?.solved && (
                      <span data-testid={`level-solved-${id}`} className="badge" title={t('library.completedTitle')}>
                        {t('library.completed')}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <PackPanel />
      {/* a11y (task 84): role=button carries its keyboard half — a tab stop
          and Enter/Space activation (the inner button keeps its own) */}
      <section
        className="card clickable"
        data-testid="sandbox-card"
        onClick={openSandbox}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openSandbox();
          }
        }}
        tabIndex={0}
        role="button"
        aria-label={t('sandbox.open')}
      >
        <h2>{t('sandbox.title')}</h2>
        <p className="muted">{t('sandbox.tagline')}</p>
        <button onClick={openSandbox}>{t('sandbox.open')}</button>
      </section>
      </>
      )}
    </div>
  );
}
