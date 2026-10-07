// Shareable-link routing (architecture § 6): `#s=<fragment>` restores the
// scenario snapshot, params and seed from the URL fragment — on load and on
// hashchange. The codec itself lives in @praxis/schema (share.ts); this module
// only glues it to `location` and the store. Decoding validates against the
// live content registry (CONTENT.ctx — the same context YAML import uses,
// store.importScenario): share links carrying pack blocks/tracks (`<packId>/…`)
// decode as long as their pack is registered. A fragment that fails to decode
// leaves the app exactly where it was — and the findings become a visible,
// dismissible note (`shareNote` + `shareErrors`, rendered app-wide) instead of
// a console-only warning.
import { decodeShare } from '@praxis/schema';
import { CONTENT } from './content';
import { useStore } from './store';

/** The hash query that carries the codec fragment: `#s=s1.<base64url>`. */
export function shareUrl(fragment: string): string {
  return `${window.location.href.split('#')[0]}#s=${fragment}`;
}

/**
 * The fragment after `#s=`; null when the hash carries none. Never throws:
 * broken percent-encoding degrades to the raw matched text so `decodeShare`
 * reports it through the regular finding channel ("not valid base64url")
 * instead of an URIError escaping through a `void`-ed call as an unhandled
 * rejection.
 */
export function fragmentOf(hash: string): string | null {
  const m = /[#&]s=([^&]+)/.exec(hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Monotonic request token: two quick hashchanges decode out of order, so a
 *  stale payload must never overwrite the fresher one — only the latest
 *  request may touch the store (everything after `await` is gated on it). */
let requestToken = 0;

/**
 * Opens the workspace from the current URL fragment; false when the fragment
 * is absent, does not decode, or was superseded by a newer request while its
 * decode was in flight. Decode findings land in `shareNote`/`shareErrors` — a
 * dead link explains itself in the UI (localized summary + the raw findings
 * list) instead of failing silently.
 */
export async function openShareFromLocation(): Promise<boolean> {
  const fragment = fragmentOf(window.location.hash);
  if (fragment === null) return false;
  const token = ++requestToken;
  const res = await decodeShare(fragment, CONTENT.ctx);
  if (token !== requestToken) return false;
  if (!res.ok || !res.payload) {
    console.warn(`share link did not decode: ${res.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`);
    useStore.setState({ shareNote: { key: 'share.linkFailed' }, shareErrors: res.errors });
    return false;
  }
  // openShared clears the note (CLEAR_SHARE_NOTE) — a good link heals the UI
  useStore.getState().openShared(res.payload);
  return true;
}

/** Boot-time + hashchange routing for share links. */
export function initShareRouting(): void {
  void openShareFromLocation();
  window.addEventListener('hashchange', () => {
    void openShareFromLocation();
  });
}
