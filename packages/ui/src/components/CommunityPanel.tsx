// Community — the Library tab over the community service (community-backend
// § HTTP API): published scenarios and levels, opening one replays it through
// the shareable-link mechanism (architecture § 6 — the item's published run is
// the same triple a share URL encodes, so the replay is bit-for-bit). Without a
// reachable service the panel degrades to a note (§ 1: the SPA stays
// self-sufficient).
import { useEffect, useState } from 'react';
import { encodeShare } from '@praxis/schema';
import type { ItemSummary } from '@praxis/schema';
import { CommunityError, getItem, listItems } from '../community';
import { openShareFromLocation } from '../shareRoute';

export function CommunityPanel() {
  const [items, setItems] = useState<ItemSummary[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<'all' | 'scenario' | 'level'>('all');
  const [sort, setSort] = useState<'recent' | 'rating'>('recent');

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
        setNote(e instanceof CommunityError ? e.message : 'community service is unreachable');
      });
    return () => {
      cancelled = true;
    };
  }, [kind, sort]);

  // opening an item = replaying a share link (mc-31): the published run
  // (snapshot + params + seed) round-trips through the same codec and routing
  const openItem = async (id: string) => {
    try {
      const item = await getItem(id);
      const fragment = await encodeShare({
        scenario: item.payload.run.snapshot,
        params: item.payload.run.params,
        seed: item.payload.run.seed,
      });
      window.location.hash = `s=${fragment}`;
      await openShareFromLocation();
    } catch (e) {
      setNote(e instanceof CommunityError ? `open failed (${e.code}): ${e.message}` : `open failed: ${String(e)}`);
    }
  };

  return (
    <section className="card" data-testid="community-panel">
      <h2>Community</h2>
      <p className="muted">Scenarios and levels published by other builders — open one to replay its run.</p>
      <div className="row">
        <label className="param-row">
          <span>Kind</span>
          <select data-testid="community-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Kind filter">
            <option value="all">all</option>
            <option value="scenario">scenario</option>
            <option value="level">level</option>
          </select>
        </label>
        <label className="param-row">
          <span>Sort</span>
          <select data-testid="community-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
            <option value="recent">recent</option>
            <option value="rating">rating</option>
          </select>
        </label>
      </div>
      {phase === 'loading' && <p data-testid="community-note" className="muted">loading…</p>}
      {phase === 'unavailable' && (
        <p data-testid="community-note" className="muted">
          community service unavailable ({note}) — share links keep working
        </p>
      )}
      {phase === 'ready' && items.length === 0 && (
        <p data-testid="community-note" className="muted">nothing published yet</p>
      )}
      <ul className="level-list" data-testid="community-list">
        {items.map((item) => (
          <li key={item.metadata.id} data-testid="community-item" data-item-id={item.metadata.id}>
            <button data-testid="community-open" onClick={() => void openItem(item.metadata.id)}>
              {item.metadata.title}
            </button>
            <span className="muted">
              {' '}
              {item.metadata.kind} · {item.metadata.createdAt.slice(0, 10)} · ★ {item.rating.value.toFixed(1)} ({item.rating.count})
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
