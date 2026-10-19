// Community — the Library tab over the community service (community-backend
// § HTTP API): published scenarios and levels, opening one replays it through
// the shareable-link mechanism (architecture § 6 — the item's published run is
// the same triple a share URL encodes, so the replay is bit-for-bit), and each
// row carries the rating aggregate (★ average + count) with 1–5 rating buttons
// (§ /items/{id}/rate — one rating per device, upsert). Without a reachable
// service the panel degrades to a note (§ 1: the SPA stays self-sufficient) and
// ratings queue locally in the outbox (progress.ts) instead of being lost.
import { useEffect, useState } from 'react';
import { encodeShare } from '@praxis/schema';
import type { ItemSummary } from '@praxis/schema';
import { CommunityError, getItem, listItems } from '../community';
import { CONTENT } from '../content';
import { formatMessage, localizedTitle, useT } from '../i18n';
import type { Message } from '../i18n';
import { outboxSize, submitRating, syncProgress } from '../progress';
import { useStore } from '../store';
import { openShareFromLocation, shareUrl } from '../shareRoute';

const RATING_VALUES = [1, 2, 3, 4, 5];

export function CommunityPanel() {
  const t = useT();
  const locale = useStore((s) => s.locale);
  const [items, setItems] = useState<ItemSummary[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [note, setNote] = useState<Message | null>(null);
  const [rateNote, setRateNote] = useState<Message | null>(null);
  const [kind, setKind] = useState<'all' | 'scenario' | 'level'>('all');
  const [sort, setSort] = useState<'recent' | 'rating'>('recent');

  // opening the tab is also a sync point: the outbox flushes and the device's
  // service-side progress merges into the local badge map (architecture § 7).
  // A stuck outbox (service unreachable/over quota) stays visible in the ready
  // phase instead of failing silently — nothing is lost, but the user sees it.
  useEffect(() => {
    void syncProgress().then(() => {
      if (outboxSize() > 0) setNote({ key: 'community.queued' });
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    listItems({ kind: kind === 'all' ? undefined : kind, sort, limit: 50 })
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setPhase('ready');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setPhase('unavailable');
        // community-backend messages pass through untranslated
        setNote(
          e instanceof CommunityError
            ? { key: 'community.reason', params: { message: e.message } }
            : { key: 'community.unreachable' },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [kind, sort]);

  // opening an item = replaying a share link (mc-31): the published run
  // (snapshot + params + seed) round-trips through the same codec and routing.
  // The URL is updated via replaceState (no hashchange event) and the decode
  // runs exactly once here — assigning `location.hash` AND calling the router
  // would decode the same fragment twice and race two openShared calls.
  const openItem = async (id: string) => {
    try {
      const item = await getItem(id);
      const enc = await encodeShare(
        {
          scenario: item.payload.run.snapshot,
          params: item.payload.run.params,
          seed: item.payload.run.seed,
        },
        CONTENT.ctx,
      );
      // a published snapshot that fails local validation must not be turned
      // into a dead link either — same refusal as the Share panel
      if (!enc.ok || !enc.fragment) {
        setNote({ key: 'community.openNotDecoded' });
        return;
      }
      history.replaceState(null, '', shareUrl(enc.fragment));
      const opened = await openShareFromLocation();
      if (!opened) setNote({ key: 'community.openNotDecoded' });
    } catch (e) {
      setNote(
        e instanceof CommunityError
          ? { key: 'community.openFailedCode', params: { code: e.code, message: e.message } }
          : { key: 'community.openFailed', params: { message: String(e) } },
      );
    }
  };

  // Ratings (§ /items/{id}/rate): upsert value 1..5, the row aggregate is
  // refreshed from the service response. An unreachable/over-quota service
  // queues the rating in the outbox — it replays on the next sync and the
  // aggregate catches up then.
  const rate = async (id: string, value: number) => {
    setRateNote(null);
    try {
      const res = await submitRating(id, value);
      if (res.queued) {
        setRateNote({ key: 'community.rateQueued', params: { value } });
        return;
      }
      const aggregate = res.aggregate;
      if (aggregate) {
        setItems((prev) => prev.map((it) => (it.metadata.id === id ? { ...it, rating: aggregate } : it)));
      }
    } catch (e) {
      setRateNote(
        e instanceof CommunityError
          ? { key: 'community.rateFailedCode', params: { code: e.code, message: e.message } }
          : { key: 'community.rateFailed', params: { message: String(e) } },
      );
    }
  };

  return (
    <section className="card" data-testid="community-panel">
      <h2>{t('community.title')}</h2>
      <p className="muted">{t('community.intro')}</p>
      <div className="row">
        <label className="param-row">
          <span>{t('community.kind')}</span>
          <select data-testid="community-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label={t('community.kindFilter')}>
            <option value="all">{t('community.kindAll')}</option>
            <option value="scenario">{t('community.kindScenario')}</option>
            <option value="level">{t('community.kindLevel')}</option>
          </select>
        </label>
        <label className="param-row">
          <span>{t('community.sort')}</span>
          <select data-testid="community-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t('community.sort')}>
            <option value="recent">{t('community.sortRecent')}</option>
            <option value="rating">{t('community.sortRating')}</option>
          </select>
        </label>
      </div>
      {phase === 'loading' && <p data-testid="community-note" className="muted">{t('community.loading')}</p>}
      {phase === 'unavailable' && (
        <p data-testid="community-note" className="muted">
          {t('community.unavailable', { note: note ? formatMessage(note, locale) : t('community.unreachable') })}
        </p>
      )}
      {phase === 'ready' && note && (
        // a background failure after a successful load (sync/rate) must stay
        // visible — degrading silently hides lost operations
        <p data-testid="community-note" className="muted">
          {t('community.syncProblem', { note: formatMessage(note, locale) })}
        </p>
      )}
      {phase === 'ready' && items.length === 0 && (
        <p data-testid="community-note" className="muted">{t('community.empty')}</p>
      )}
      <ul className="level-list" data-testid="community-list">
        {items.map((item) => (
          <li key={item.metadata.id} data-testid="community-item" data-item-id={item.metadata.id}>
            <button data-testid="community-open" onClick={() => void openItem(item.metadata.id)}>
              {localizedTitle(item.metadata, locale)}
            </button>
            {/* item kind is an entity id — untranslated */}
            <span className="muted">
              {' '}
              {item.metadata.kind} · {item.metadata.createdAt.slice(0, 10)} ·
            </span>{' '}
            <span className="rating" data-testid="community-rating">
              ★ {item.rating.value.toFixed(1)} ({item.rating.count})
            </span>{' '}
            <span className="rating" role="group" aria-label={t('community.rateGroup', { title: localizedTitle(item.metadata, locale) })}>
              {RATING_VALUES.map((v) => (
                <button
                  key={v}
                  data-testid={`community-rate-${v}`}
                  title={t('community.rateValue', { value: v })}
                  onClick={() => void rate(item.metadata.id, v)}
                >
                  {v}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {rateNote && (
        <p data-testid="community-rate-note" className="muted">
          {formatMessage(rateNote, locale)}
        </p>
      )}
    </section>
  );
}
