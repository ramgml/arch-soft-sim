// share-route regressions (architecture § 6):
// 1. the codec decodes against the live content registry (CONTENT.ctx — the
//    same context YAML import uses), so a link full of pack blocks/tracks
//    (`<packId>/…`) opens while the pack is registered, instead of failing
//    with "unknown block type"/"unresolvable track" under the core-only ctx;
// 2. `fragmentOf` never throws — broken percent-encoding degrades to the raw
//    fragment and surfaces as a visible note, not an unhandled URIError;
// 3. two quick hash changes decode out of order — the monotonic request token
//    drops the stale result so it cannot overwrite the fresher payload.
import { beforeEach, describe, expect, it } from 'vitest';
import { decodeShare, encodeShare } from '@praxis/schema';
import { CONTENT } from '../src/content';
import { fragmentOf, openShareFromLocation } from '../src/shareRoute';
import { useStore } from '../src/store';

/** node-env vitest has no DOM — share routing only reads `window.location.hash`. */
function setHash(hash: string): void {
  (globalThis as unknown as { window: { location: { hash: string } } }).window = { location: { hash } };
}

/** The bundled agent-lab level — real pack content (`agent-lab/*` blocks,
 *  `agent-lab/agents-track`), the shape the core-only context rejects. */
function packScenario() {
  const level = CONTENT.levels.get('agent-lab/agent-basics');
  if (!level) throw new Error('fixture level agent-lab/agent-basics missing from CONTENT');
  return structuredClone(level);
}

beforeEach(() => {
  useStore.setState({ route: { view: 'library' }, scenario: null, seed: 0, shareNote: null, shareErrors: [] });
});

describe('share routing', () => {
  it('decodes a pack-content link against CONTENT.ctx', async () => {
    const scenario = packScenario();
    // the fixture really is pack content — otherwise this test proves nothing
    expect(scenario.blocks.some((b) => b.type.startsWith('agent-lab/'))).toBe(true);
    expect(scenario.metadata.track).toBe('agent-lab/agents-track');
    const fragment = (await encodeShare({ scenario, params: {}, seed: 4242 }, CONTENT.ctx)).fragment!;

    // the regression itself: the core-only default context rejects the link …
    await expect(decodeShare(fragment)).resolves.toMatchObject({ ok: false });
    // … while the routing path (CONTENT.ctx) opens it
    useStore.setState({ shareNote: { key: 'share.linkFailed' }, shareErrors: [] });
    setHash(`#s=${fragment}`);
    await expect(openShareFromLocation()).resolves.toBe(true);
    const st = useStore.getState();
    expect(st.route).toEqual({ view: 'workspace', kind: 'shared' });
    expect(st.scenario?.blocks.map((b) => b.type).filter((t) => t.startsWith('agent-lab/')).length).toBeGreaterThan(0);
    expect(st.seed).toBe(4242);
    // a good link heals the UI — the stale note is gone
    expect(st.shareNote).toBeNull();
  });

  it('fragmentOf never throws — broken percent-encoding degrades to the raw fragment', () => {
    expect(() => fragmentOf('#s=s1.%zz%')).not.toThrow();
    expect(fragmentOf('#s=s1.%zz%')).toBe('s1.%zz%');
    expect(fragmentOf('#s=s1.ok')).toBe('s1.ok');
    expect(fragmentOf('#other')).toBeNull();
  });

  it('a link that does not decode leaves the scene untouched and reports a visible note', async () => {
    setHash('#s=s1.%zz');
    await expect(openShareFromLocation()).resolves.toBe(false);
    expect(useStore.getState().route).toEqual({ view: 'library' });
    // the note is a localized dictionary message + the raw findings list
    expect(useStore.getState().shareNote).toEqual({ key: 'share.linkFailed' });
    expect(useStore.getState().shareErrors.length).toBeGreaterThan(0);
  });

  it('a superseded decode never lands — the freshest request wins', async () => {
    const scenario = packScenario();
    const staleFragment = (await encodeShare({ scenario, params: {}, seed: 111 }, CONTENT.ctx)).fragment!;
    const freshFragment = (await encodeShare({ scenario, params: {}, seed: 222 }, CONTENT.ctx)).fragment!;
    setHash(`#s=${staleFragment}`);
    const stale = openShareFromLocation(); // decode stays in flight …
    setHash(`#s=${freshFragment}`);
    const fresh = openShareFromLocation(); // … while the user moves on
    await expect(stale).resolves.toBe(false); // superseded — its payload never lands
    await expect(fresh).resolves.toBe(true);
    expect(useStore.getState().seed).toBe(222);
  });
});
