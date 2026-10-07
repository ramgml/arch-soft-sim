import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { restoreInstalledPacks } from './packs';
import { initLocale } from './i18n';
import { restorePrefs, startPrefsPersistence } from './prefs';
import { startSyncScheduler, syncProgress } from './progress';
import { restoreRoute, startRoutePersistence } from './routePersist';
import { initShareRouting } from './shareRoute';
import './styles.css';

// `#s=<fragment>` share links restore scenario + params + seed (architecture § 6)
initShareRouting();

// UI locale (en/ru): praxis.locale → navigator.language → en, persisted back
// through setLocale; before the first render so no frame flashes the wrong one.
initLocale();

// Prefs (mc-54): terms profile, Library mode filter and replay speed survive a
// reload. Before restoreRoute — openSandbox seeds a fresh scenario's
// metadata.mode from the mode filter, so the restored sandbox route must see
// the restored filter, not the default.
restorePrefs();
startPrefsPersistence();

// Level progress (architecture § 7): the local record is already complete, the
// sync is best-effort — it flushes the offline outbox and merges the device's
// service-side records; an unreachable service changes nothing locally.
void syncProgress();
startSyncScheduler();

// Extension packs (data-model § 8): persisted installs re-register before the
// first render; a pack that no longer loads is dropped from persistence
// (per-pack atomic rejection) — its findings stay visible in the console.
const packFindings = restoreInstalledPacks();
if (packFindings.length > 0) console.warn('persisted pack load findings:', packFindings);

// Route persistence (mc-44): after pack installs (pack levels must be
// registered) and before the first render; share links outrank it.
restoreRoute();
startRoutePersistence();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
