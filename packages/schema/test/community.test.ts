// Community backend contract — docs/community-backend.md `kind: HttpApi`
// (DoD: the API is machine-checkable — methods, error codes) and the entity
// examples of docs/data-model.md § Community entities.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { extractYamlBlocks } from '../src/docs-yaml.js';
import { httpApiSchema, publishedItemSchema, ratingSchema } from '../src/community.js';

const REPO = join(import.meta.dirname, '../../..');

function docBlock(doc: string, kind: string): unknown {
  const blocks = extractYamlBlocks(doc, readFileSync(join(REPO, 'docs', doc), 'utf8'));
  const block = blocks.find((b) => new RegExp(`^kind:[ \\t]*${kind}$`, 'm').test(b.yaml));
  expect(block, `a "kind: ${kind}" fenced block in docs/${doc}`).toBeDefined();
  return parse(block!.yaml);
}

describe('community backend HTTP API contract (DoD, machine-checkable)', () => {
  const api = docBlock('community-backend.md', 'HttpApi');

  it('the docs contract parses against httpApiSchema with 0 issues', () => {
    const res = httpApiSchema.safeParse(api);
    expect(res.success ? [] : res.error.issues).toEqual([]);
  });

  it('covers the required surface: publish, list, get, rate, progress', () => {
    const endpoints = (api as { endpoints: { method: string; path: string }[] }).endpoints.map(
      (e) => `${e.method} ${e.path}`,
    );
    for (const required of [
      'POST /items',
      'GET /items',
      'GET /items/{id}',
      'POST /items/{id}/rate',
      'PUT /progress/{levelId}',
    ]) {
      expect(endpoints).toContain(required);
    }
  });

  it('rejects an endpoint referencing an error code outside the closed catalog', () => {
    const tampered = structuredClone(api) as { endpoints: { errors: string[] }[] };
    tampered.endpoints[0]!.errors.push('made-up-code');
    expect(httpApiSchema.safeParse(tampered).success).toBe(false);
  });

  it('rejects a method outside the closed set', () => {
    const tampered = structuredClone(api) as { endpoints: { method: string }[] };
    tampered.endpoints[0]!.method = 'PATCH';
    expect(httpApiSchema.safeParse(tampered).success).toBe(false);
  });
});

describe('community entities (data-model § Community entities)', () => {
  it('the PublishedItem example parses and its run is the snapshot+params+seed triple', () => {
    const item = docBlock('data-model.md', 'PublishedItem');
    const res = publishedItemSchema.safeParse(item);
    expect(res.success ? [] : res.error.issues).toEqual([]);
    const run = (item as { payload: { run: Record<string, unknown> } }).payload.run;
    expect(Object.keys(run).sort()).toEqual(['params', 'seed', 'snapshot']);
  });

  it('the Rating example parses; out-of-range values are rejected', () => {
    const rating = docBlock('data-model.md', 'Rating');
    expect(ratingSchema.safeParse(rating).success).toBe(true);
    expect(ratingSchema.safeParse({ ...(rating as Record<string, unknown>), value: 6 }).success).toBe(false);
  });
});
