// Publishable content (community-backend § 1, data-model § 13): the published
// blob = ExtensionPack zip + the run triple (snapshot + params + seed — engine
// § Determinism contract, the same triple a shareable URL encodes). DoD: the
// blob is exactly that triple and opens through the pack pipeline pieces the
// service checks (pack.yaml schema, snapshot document among the blob files).

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64Decode, buildPublishRequest, canonicalJson } from '../src/publish.js';
import { extensionPackSchema } from '../src/manifests.js';
import { publishRequestSchema } from '../src/community.js';
import { readZip } from '../src/zip.js';
import { parse as parseYaml } from 'yaml';
import type { LevelScenario, SandboxScenario } from '../src/scenario.js';

const sandbox: SandboxScenario = {
  apiVersion: 'praxis/v1',
  kind: 'SandboxScenario',
  metadata: { id: 'sandbox', title: 'Sandbox «тест»', titleRu: 'Песочница', mode: 'concurrency', difficulty: 1, version: 1 },
  blocks: [
    { id: 'source-1', type: 'source', x: 80, y: 440, params: {} },
    { id: 'sink-2', type: 'sink', x: 230, y: 440, params: {} },
  ],
  edges: [{ id: 'e1', from: { block: 'source-1', port: 'out' }, to: { block: 'sink-2', port: 'in' }, delay: 0 }],
  parameters: [
    { id: 'runs', label: 'Runs', type: 'int', min: 1, max: 32, default: 4 },
    { id: 'flag', label: 'Flag', type: 'bool', default: false },
  ],
  objective: [],
  faults: [],
};

const level: LevelScenario = {
  apiVersion: 'praxis/v1',
  kind: 'Level',
  metadata: { id: 'fault-demo', track: 'system-design', title: 'Fault demo', mode: 'system', difficulty: 3, version: 1 },
  blocks: [{ id: 'source-1', type: 'source', x: 0, y: 0, params: {} }],
  edges: [],
  parameters: [],
  objective: [{ kind: 'check', rule: 'dependency-rule' }],
  faults: [],
  toggles: [],
};

describe('buildPublishRequest', () => {
  it('publishes the triple (snapshot + params + seed) — the blob carries the same run', async () => {
    const req = await buildPublishRequest({
      scenario: sandbox,
      params: { runs: 17, flag: true },
      seed: 4242,
      title: 'Bounded contexts bootcamp',
    });
    // the request passes the wire schema the service validates (§ HTTP API)
    expect(publishRequestSchema.safeParse(req).success).toBe(true);
    expect(req.metadata.kind).toBe('scenario');
    // DoD: published run == the shareable-URL triple (§ 6)
    expect(canonicalJson(req.payload.run.snapshot)).toEqual(canonicalJson(sandbox));
    expect(req.payload.run.params).toEqual({ runs: 17, flag: true });
    expect(req.payload.run.seed).toBe(4242);
  });

  it('the ExtensionPack blob is a zip of pack.yaml + the snapshot document', async () => {
    const req = await buildPublishRequest({
      scenario: sandbox,
      params: { runs: 17, flag: true },
      seed: 4242,
      title: 'Blob check',
    });
    const { pack, run } = req.payload;
    const bytes = base64Decode(pack.content);
    // content addressing (data-model § 13): bytes + sha256 describe the blob
    expect(bytes.length).toBe(pack.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(pack.sha256);

    const files = await readZip(bytes);
    expect(files.map((f) => f.path).sort()).toEqual([...pack.files].sort());
    expect(pack.files).toContain('pack.yaml');

    // pack.yaml passes the § 8 ExtensionPack schema
    const manifest = files.find((f) => f.path === 'pack.yaml');
    expect(manifest).toBeDefined();
    expect(extensionPackSchema.safeParse(parseYaml(manifest!.text)).success).toBe(true);

    // the blob contains the payload.run.snapshot document among its files
    const snapshotFile = files.find((f) => f.path !== 'pack.yaml');
    expect(canonicalJson(parseYaml(snapshotFile!.text))).toEqual(canonicalJson(run.snapshot));
  });

  it('a level publishes as kind "level" with the snapshot under provides.levels', async () => {
    const req = await buildPublishRequest({ scenario: level, params: {}, seed: 7, title: 'Level item' });
    expect(req.metadata.kind).toBe('level');
    const files = await readZip(base64Decode(req.payload.pack.content));
    const manifest = extensionPackSchema.parse(parseYaml(files.find((f) => f.path === 'pack.yaml')!.text));
    expect(manifest.provides.levels).toEqual(['levels/fault-demo.yaml']);
    expect(req.payload.pack.files).toContain('levels/fault-demo.yaml');
    expect(req.payload.run.seed).toBe(7);
    expect(req.payload.run.params).toEqual({});
  });

  it('rejects input that would fail the service contract', async () => {
    await expect(
      buildPublishRequest({ scenario: sandbox, params: {}, seed: 0, title: 'x'.repeat(121) }),
    ).rejects.toThrow();
    await expect(
      buildPublishRequest({ scenario: sandbox, params: { undeclared: 1 }, seed: 0, title: 'ok' }),
    ).rejects.toThrow(/undeclared parameter/);
  });
});
