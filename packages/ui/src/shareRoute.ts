// Shareable-link routing (architecture § 6): `#s=<fragment>` restores the
// scenario snapshot, params and seed from the URL fragment — on load and on
// hashchange. The codec itself lives in @praxis/schema (share.ts); this module
// only glues it to `location` and the store. A fragment that fails to decode
// leaves the app exactly where it was.
import { decodeShare } from '@praxis/schema';
import { useStore } from './store';

/** The hash query that carries the codec fragment: `#s=s1.<base64url>`. */
export function shareUrl(fragment: string): string {
  return `${window.location.href.split('#')[0]}#s=${fragment}`;
}

export function fragmentOf(hash: string): string | null {
  const m = /[#&]s=([^&]+)/.exec(hash);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Opens the workspace from the current URL fragment; false when absent/invalid. */
export async function openShareFromLocation(): Promise<boolean> {
  const fragment = fragmentOf(window.location.hash);
  if (fragment === null) return false;
  const res = await decodeShare(fragment);
  if (!res.ok || !res.payload) {
    console.warn('share link did not decode:', res.errors.map((e) => `${e.path}: ${e.message}`).join('; '));
    return false;
  }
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
