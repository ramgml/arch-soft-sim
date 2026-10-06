// Community service entry point (community-backend.md). Deployment knobs:
//   PRAXIS_COMMUNITY_DATA     data directory (SQLite db + blob object store)
//   PRAXIS_COMMUNITY_PORT     listen port (default 4174)
//   PRAXIS_MODERATOR_TOKENS   comma-separated moderator bearer tokens (§ 3:
//                             a separate credential class, never from POST /devices)
// TLS is terminated in front of the service (the bearer token travels over
// HTTPS only — § Identification).

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCommunityServer } from './http.js';
import { CommunityStore } from './store.js';

const dataDir = resolve(process.env.PRAXIS_COMMUNITY_DATA ?? '.data');
mkdirSync(dataDir, { recursive: true });

const store = new CommunityStore({
  dbPath: join(dataDir, 'community.sqlite'),
  blobsDir: join(dataDir, 'blobs'),
});

const moderatorTokens = new Set(
  (process.env.PRAXIS_MODERATOR_TOKENS ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length > 0),
);

const port = Number(process.env.PRAXIS_COMMUNITY_PORT ?? process.env.PORT ?? 4174);
createCommunityServer(store, { moderatorTokens }).listen(port, () => {
  console.log(`praxis community service listening on http://localhost:${port}/api/v1`);
});
