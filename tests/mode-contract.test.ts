/**
 * CI contract test — the "track → allowed modes" table (data-model § 6 rule 5)
 * must be byte-identical in docs/data-model.md and docs/architecture.md § 3
 * (AGENTS.md consistency rule 4). The CI test extracts both tables and
 * set-compares them; any divergence fails the build.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { TRACK_MODES } from '../src/index.js';

const ROOT = path.resolve(import.meta.dirname, '..');

const TABLE_HEADER = '| track | allowed `mode` values | block types |';

/** Extract all "track → allowed modes" markdown tables from a doc. */
function extractModeTables(filePath: string): string[] {
  const lines = fs.readFileSync(path.join(ROOT, filePath), 'utf-8').split('\n');
  const tables: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== TABLE_HEADER) continue;
    const block = [lines[i]];
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith('|')) {
      block.push(lines[j]);
      j += 1;
    }
    tables.push(block.join('\n'));
  }
  return tables;
}

/** Parse a table into track → set of allowed modes. */
function parseModeTable(table: string): Map<string, Set<string>> {
  const rows = new Map<string, Set<string>>();
  for (const line of table.split('\n').slice(2)) {
    const cells = line.split('|').map((c) => c.trim());
    // cells: ['', col1, col2, col3, '']
    const track = (cells[1].match(/`([^`]+)`/) ?? [])[1];
    const modes = [...cells[2].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    rows.set(track, new Set(modes));
  }
  return rows;
}

const dataModelTables = extractModeTables('docs/data-model.md');
const architectureTables = extractModeTables('docs/architecture.md');

describe('CI: track → allowed modes contract (AGENTS.md rule 4)', () => {
  it('both docs carry exactly one track → allowed modes table', () => {
    expect(dataModelTables).toHaveLength(1);
    expect(architectureTables).toHaveLength(1);
  });

  it('tables are byte-identical in data-model § 6 and architecture § 3', () => {
    expect(dataModelTables[0]).toBe(architectureTables[0]);
  });

  it('extracted tables set-compare equal (mismatch fails the build)', () => {
    const fromDataModel = parseModeTable(dataModelTables[0]);
    const fromArchitecture = parseModeTable(architectureTables[0]);

    expect([...fromArchitecture.keys()].sort()).toEqual([...fromDataModel.keys()].sort());
    for (const [track, modes] of fromDataModel) {
      expect(
        [...(fromArchitecture.get(track) ?? [])].sort(),
        `track "${track}": modes diverge between docs`
      ).toEqual([...modes].sort());
    }
  });

  it('code TRACK_MODES matches the extracted table (mode bound to track)', () => {
    const fromDataModel = parseModeTable(dataModelTables[0]);
    for (const [track, modes] of fromDataModel) {
      expect(
        [...(TRACK_MODES as Record<string, readonly string[]>)[track]].sort(),
        `TRACK_MODES["${track}"] diverges from the doc table`
      ).toEqual([...modes].sort());
    }
  });

  it('core Track manifests (content/tracks) match the extracted table', () => {
    const fromDataModel = parseModeTable(dataModelTables[0]);
    for (const [track, modes] of fromDataModel) {
      const file = path.join(ROOT, 'content', 'tracks', `${track}.yaml`);
      const manifest = yaml.load(fs.readFileSync(file, 'utf-8')) as { modes: string[] };
      expect(
        [...manifest.modes].sort(),
        `content/tracks/${track}.yaml modes diverge from the doc table`
      ).toEqual([...modes].sort());
    }
  });
});
