// Run log — the finished run's event log as text rows (the canvas animates the
// same events as dots). Fault-related events are marked (mc-18: "в логе
// прогона события помечены"): fault actions, breaker transitions, invariant
// violations, and task failures with a fault-semantics reason (engine § 6.2).
import { useStore } from '../store';
import { useT } from '../i18n';
import { blockTerm } from '../profiles';
import type { LogEvent } from '@praxis/engine';

/** Actions without a counterpart that closes the window stay sticky. */
const FAULT_EVENT_KINDS = new Set([
  'partition-start',
  'partition-end',
  'replica-down',
  'breaker-open',
  'breaker-half-open',
  'breaker-close',
  'invariant-violation',
]);

const FAULT_FAILURE_REASONS = new Set([
  'service-down',
  'partition-quorum',
  'leader-down',
  'counterpart-isolated',
  'unconnected-fail',
]);

export function isFaultEvent(e: LogEvent): boolean {
  if (FAULT_EVENT_KINDS.has(e.type)) return true;
  if (e.type === 'task-failed') {
    const reason = e.data?.reason;
    return typeof reason === 'string' && FAULT_FAILURE_REASONS.has(reason);
  }
  return false;
}

/** Tail of the log — head rows are warmup and never the interesting part. */
const MAX_ROWS = 300;

function formatTime(us: number): string {
  return us >= 1_000_000 ? `${(us / 1_000_000).toFixed(2)}s` : `${Math.round(us / 1000)}ms`;
}

export function RunLog() {
  const t = useT();
  const events = useStore((s) => s.events);
  const runStatus = useStore((s) => s.runStatus);
  const scenario = useStore((s) => s.scenario);
  const profileId = useStore((s) => s.profileId);
  if (events.length === 0) return null;

  // block mentions get the profile term (mc-20): "@goroutine (worker-pool-1)"
  const typeOf = new Map(scenario?.blocks.map((b) => [b.id, b.type]) ?? []);
  const mention = (blockId: string): string => {
    const t = blockTerm(profileId, typeOf.get(blockId) ?? '');
    return t ? `${t.term} (${blockId})` : blockId;
  };

  const faultCount = events.reduce((n, e) => n + (isFaultEvent(e) ? 1 : 0), 0);
  const rows = events.slice(-MAX_ROWS);

  return (
    <section data-testid="run-log" className="editor run-log">
      <h2>
        {t('runLog.title')} <span className="muted">{t('runLog.events', { events: events.length, faults: faultCount })}</span>
      </h2>
      <ul>
        {/* event types, task/block ids and payloads are engine data — untranslated */}
        {rows.map((e) => (
          <li key={e.seq} data-fault={isFaultEvent(e) ? 'true' : undefined}>
            <span className="log-t">{formatTime(e.time)}</span> {e.type}
            {e.blockId ? ` @${mention(e.blockId)}` : ''}
            {e.taskId ? ` #${e.taskId}` : ''}
            {e.data ? ` ${JSON.stringify(e.data)}` : ''}
          </li>
        ))}
      </ul>
      {runStatus === 'running' && <p className="muted">{t('runLog.running')}</p>}
    </section>
  );
}
