#!/usr/bin/env tsx
/**
 * gen-schemas — derives the JSON Schema files in `content/schemas/` from the
 * normative tables of `docs/data-model.md` (scenario § 2, block catalog § 3,
 * validation tables § 6, check rules § 7, ExtensionPack/BlockPreset § 8,
 * profile § 9, Palette/Track § 12) and the core metric table of
 * `docs/simulation-engine.md` (§ 5.2).
 *
 * The schemas are generated — never edited by hand — so that they cannot
 * drift from the spec:
 *   - every closed list (block ids, modes, categories, ports, fault actions,
 *     comparators, metric ids, check rules, profile terms/languages) and every
 *     block-param range/default is parsed out of the spec tables at generation
 *     time;
 *   - the generator refuses to emit when a table is missing, malformed, or no
 *     longer matches the frozen contract counts (20 blocks / 17 metrics /
 *     2 check rules / 18 profile terms);
 *   - every praxis/v1 YAML example fenced in the docs must validate against
 *     the derived schemas (the schemas have `additionalProperties: false`, so
 *     a field added to the spec examples forces a generator update);
 *   - output is deterministic (byte-identical across runs) and committed;
 *     `--check` re-derives the schemas and fails on any diff with the
 *     committed files.
 *
 * Usage:
 *   tsx scripts/gen-schemas.ts           # write content/schemas/*.schema.json
 *   tsx scripts/gen-schemas.ts --check   # verify committed files are in sync
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { pathToFileURL } from 'node:url';
import Ajv, { type ValidateFunction } from 'ajv';

export const ROOT = path.resolve(import.meta.dirname, '..');
const SCHEMA_DIR = 'content/schemas';

// ─── Frozen contract counts (AGENTS.md: 20/17/2/18 core sets) ───────────────

const EXPECTED = {
  blocks: 20,
  metrics: 17,
  checkRules: 2,
  terms: 18,
  modes: 6,
  categories: 6,
  ports: 5,
  paramTypes: 4,
  faultActions: 6,
  scenarioKinds: 2,
  profileLanguages: 4,
  tracks: 3,
} as const;

// ─── Spec model ─────────────────────────────────────────────────────────────

export interface ParamSpec {
  type: 'int' | 'float' | 'bool' | 'enum' | 'string';
  /** Numeric range from the § 3 notation, e.g. `0.1..100000`; absent when the notation has none (`int µs`). */
  range?: [number, number];
  /** Enum values when the notation is `a|b|c` (or a single literal). */
  values?: string[];
  unit?: string;
  default: number | boolean | string;
}

export interface BlockSpec {
  id: string;
  category: string;
  ports: string[];
  params: Record<string, ParamSpec>;
}

export interface SpecTables {
  blocks: BlockSpec[];
  blockIds: string[];
  categories: string[];
  ports: string[];
  trackModes: Record<string, string[]>;
  trackIds: string[];
  modeCategories: Record<string, string[]>;
  coreModes: string[];
  paramTypes: string[];
  scenarioKinds: string[];
  objectiveKinds: string[];
  comparators: string[];
  faultActions: string[];
  checkRules: string[];
  profileLanguages: string[];
  coreTerms: string[];
  coreMetrics: string[];
  completionLiteral: string;
}

// ─── Markdown helpers ───────────────────────────────────────────────────────

function readDoc(name: string): string {
  return fs.readFileSync(path.join(ROOT, name), 'utf-8');
}

/** Slice of `text` between the first match of `start` and the first match of `end` after it. */
function section(text: string, start: RegExp, end: RegExp, what: string): string {
  const s = text.search(start);
  if (s < 0) throw new Error(`gen-schemas: section not found in spec: ${what}`);
  const rest = text.slice(s);
  const e = rest.search(end);
  if (e < 0) throw new Error(`gen-schemas: section end not found in spec: ${what}`);
  return rest.slice(0, e);
}

/** Split a markdown table row into cells, honouring `\|` escapes inside cells. */
function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));
}

function tableRows(text: string, columns: number): string[][] {
  return text
    .split('\n')
    .filter((l) => l.trim().startsWith('|'))
    .map(tableCells)
    .filter((cells) => cells.length === columns && !/^-+$/.test(cells[0]) && cells[0] !== 'id' && cells[0] !== 'track' && cells[0] !== 'mode');
}

function backticked(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

function splitList(raw: string, what: string): string[] {
  const items = raw
    .split('|')
    .map((s) => s.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
  if (items.length === 0) throw new Error(`gen-schemas: empty list parsed for ${what}`);
  return items;
}

// ─── § 3 param notation: `name: type range unit = default` | `name: a|b = a` ─

const SUPERSCRIPTS: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
};

/** Parse a § 3 number literal, incl. unicode-exponent forms like `10⁷`. */
export function parseSpecNumber(raw: string): number {
  const plain = /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isNaN(plain)) return plain;
  const pow = raw.match(/^(\d+)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)$/);
  if (pow) {
    const exp = [...pow[2]].map((d) => SUPERSCRIPTS[d]).join('');
    return Math.pow(Number(pow[1]), Number(exp));
  }
  throw new Error(`gen-schemas: cannot parse spec number '${raw}'`);
}

function parseDefault(raw: string): number | boolean | string {
  const unquoted = raw.trim().replace(/^"(.*)"$/, '$1');
  if (unquoted !== raw.trim()) return unquoted; // quoted string literal
  if (unquoted === 'true') return true;
  if (unquoted === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(unquoted)) return Number(unquoted);
  return unquoted;
}

/** Parse one § 3 param notation cell (without the enclosing backticks). */
export function parseParamSpec(notation: string): { name: string; spec: ParamSpec } {
  const eq = notation.indexOf(' = ');
  if (eq < 0) throw new Error(`gen-schemas: param notation without default: '${notation}'`);
  const left = notation.slice(0, eq);
  const defaultValue = parseDefault(notation.slice(eq + 3));
  const colon = left.indexOf(': ');
  if (colon < 0) throw new Error(`gen-schemas: param notation without name: '${notation}'`);
  const name = left.slice(0, colon);
  const rest = left.slice(colon + 2);

  // `a|b|c` (or a single literal) — enum with no explicit type word.
  if (rest.includes('|')) {
    return { name, spec: { type: 'enum', values: rest.split('|'), default: defaultValue } };
  }

  const tokens = rest.split(/\s+/);
  const type = tokens[0];
  if (type !== 'int' && type !== 'float' && type !== 'bool' && type !== 'string') {
    // single-literal enum, e.g. `strategy: token-bucket = token-bucket`
    return { name, spec: { type: 'enum', values: [rest], default: defaultValue } };
  }
  const spec: ParamSpec = { type, default: defaultValue };
  for (const token of tokens.slice(1)) {
    const range = token.match(/^(.+)\.\.(.+)$/);
    if (range) {
      spec.range = [parseSpecNumber(range[1]), parseSpecNumber(range[2])];
    } else if (token === 'µs' || token === 'tasks/s') {
      spec.unit = token;
    } else {
      throw new Error(`gen-schemas: unknown token '${token}' in param notation '${notation}'`);
    }
  }
  return { name, spec };
}

// ─── Spec extraction ────────────────────────────────────────────────────────

export function extractSpecTables(): SpecTables {
  const dataModel = readDoc('docs/data-model.md');
  const engine = readDoc('docs/simulation-engine.md');

  // § 2 — scenario field rules: the "Exact fields" example carries the closed lists in comments.
  const s2 = section(dataModel, /^## 2\. Scenario schema$/m, /^## 3\. /m, 'data-model § 2');
  const s2example = s2.match(/```yaml\n(.*?)```/s);
  if (!s2example) throw new Error('gen-schemas: data-model § 2 has no yaml example');
  const ex = s2example[1];
  const commentAfter = (re: RegExp, what: string): string => {
    const m = ex.match(re);
    if (!m) throw new Error(`gen-schemas: cannot find ${what} in data-model § 2 example`);
    return m[1];
  };

  const scenarioKinds = splitList(commentAfter(/kind: Level\s+# ([^#\n]+)/, 'scenario kinds'), 'scenario kinds');
  const coreModes = splitList(commentAfter(/mode: concurrency\s+# core: ([^;]+);/, 'core modes'), 'core modes');
  const paramTypes = splitList(commentAfter(/^\s+type: int\s+# ([^#\n]+)$/m, 'param types'), 'param types');
  const objectiveKinds = splitList(commentAfter(/- kind: metric\s+# ([^#\n]+)/, 'objective kinds'), 'objective kinds');
  const faultActions = splitList(commentAfter(/action: replica-down\s+# ([^#\n]+)/, 'fault actions'), 'fault actions');

  const comparatorCell = s2.match(/`comparator: ([^`]+)`/);
  if (!comparatorCell) throw new Error('gen-schemas: comparators not found in data-model § 2 field rules');
  const comparators = comparatorCell[1]
    .split('|')
    .map((s) => s.trim().replace(/^"(.*)"$/, '$1'));

  const completion = s2.match(/until:.*#\s*optional µs bound \|\s*"([a-z]+)"/);
  if (!completion) throw new Error('gen-schemas: until/completion literal not found in data-model § 2');
  const completionLiteral = completion[1];

  // § 3 — block catalog table + port conventions sentence.
  const s3 = section(dataModel, /^## 3\. Block catalog$/m, /^## 4\. /m, 'data-model § 3');
  const blocks: BlockSpec[] = tableRows(s3, 4).map(([idCell, category, portsCell, paramsCell]) => {
    const id = backticked(idCell)[0];
    if (!id) throw new Error(`gen-schemas: bad block id cell '${idCell}'`);
    const ports = portsCell === '—' ? [] : backticked(portsCell);
    const params: Record<string, ParamSpec> = {};
    for (const notation of paramsCell === '—' ? [] : backticked(paramsCell)) {
      const { name, spec } = parseParamSpec(notation);
      params[name] = spec;
    }
    return { id, category: category.trim(), ports, params };
  });
  const portsSentence = s3.match(/Ports: (.+?)\. Params are/);
  if (!portsSentence) throw new Error('gen-schemas: port conventions sentence not found in data-model § 3');
  const ports = backticked(portsSentence[1]);

  // § 6 — validation tables: track → allowed modes; mode → allowed categories.
  const s6 = section(dataModel, /^## 6\. Validation rules$/m, /^## 7\. /m, 'data-model § 6');
  const trackModes: Record<string, string[]> = {};
  for (const [track, modes] of tableRows(s6, 3)) {
    trackModes[backticked(track)[0]] = backticked(modes);
  }
  const modeCategories: Record<string, string[]> = {};
  const categories = [...new Set(blocks.map((b) => b.category))];
  for (const [mode, cats] of tableRows(s6, 2)) {
    const values = cats.trim() === 'all six' ? categories : cats.split(',').map((s) => s.trim());
    modeCategories[backticked(mode)[0]] = values;
  }

  // § 7 — check rules (bold `rule-id` headings).
  const s7 = section(dataModel, /^## 7\. Check rules$/m, /^## 8\. /m, 'data-model § 7');
  const checkRules = [...s7.matchAll(/\*\*`([a-z][a-z0-9-]*)`\*\*/g)].map((m) => m[1]);

  // § 9 — profile languages + the closed core term list.
  const s9 = section(dataModel, /^## 9\. Language profile schema$/m, /^## 10\. /m, 'data-model § 9');
  const langComment = s9.match(/profile: go\s+# ([^#\n]+)/);
  if (!langComment) throw new Error('gen-schemas: profile languages not found in data-model § 9');
  const profileLanguages = splitList(langComment[1], 'profile languages');
  const termsLine = s9.match(/exactly 18 core keys \(closed\)[^\n]*\n\n`([^`]+)`/);
  if (!termsLine) throw new Error('gen-schemas: core term list not found in data-model § 9');
  const coreTerms = termsLine[1].split(',').map((s) => s.trim());

  // engine § 5.2 — the 17 core metric ids.
  const s52 = section(engine, /^### 5\.2 Core metric list$/m, /^### 5\.3 /m, 'simulation-engine § 5.2');
  const coreMetrics = [...s52.matchAll(/\|\s*`([a-z][a-z0-9_]*)`/g)].map((m) => m[1]);

  const tables: SpecTables = {
    blocks,
    blockIds: blocks.map((b) => b.id),
    categories,
    ports,
    trackModes,
    trackIds: Object.keys(trackModes),
    modeCategories,
    coreModes,
    paramTypes,
    scenarioKinds,
    objectiveKinds,
    comparators,
    faultActions,
    checkRules,
    profileLanguages,
    coreTerms,
    coreMetrics,
    completionLiteral,
  };
  assertContract(tables);
  return tables;
}

/** The spec must still match the frozen core contract — fail loudly otherwise. */
function assertContract(t: SpecTables): void {
  const count = (name: keyof typeof EXPECTED, actual: number): void => {
    if (actual !== EXPECTED[name]) {
      throw new Error(`gen-schemas: expected ${EXPECTED[name]} ${name}, spec table has ${actual}`);
    }
  };
  count('blocks', t.blocks.length);
  count('metrics', t.coreMetrics.length);
  count('checkRules', t.checkRules.length);
  count('terms', t.coreTerms.length);
  count('modes', t.coreModes.length);
  count('categories', t.categories.length);
  count('ports', t.ports.length);
  count('paramTypes', t.paramTypes.length);
  count('faultActions', t.faultActions.length);
  count('scenarioKinds', t.scenarioKinds.length);
  count('profileLanguages', t.profileLanguages.length);
  count('tracks', t.trackIds.length);
  if (new Set(t.blockIds).size !== t.blockIds.length) throw new Error('gen-schemas: duplicate block ids in § 3');
  if (new Set(t.coreMetrics).size !== t.coreMetrics.length) throw new Error('gen-schemas: duplicate metric ids in § 5.2');
  if (new Set(t.coreTerms).size !== t.coreTerms.length) throw new Error('gen-schemas: duplicate term keys in § 9');
}

// ─── JSON Schema construction ───────────────────────────────────────────────

const KEBAB = '^[a-z][a-z0-9-]*$';
const NAMESPACED = '^[a-z][a-z0-9-]+/[a-z][a-z0-9-]+$';

const idOrNamespaced = {
  anyOf: [{ type: 'string', pattern: KEBAB }, { type: 'string', pattern: NAMESPACED }],
};

const coreOrNamespaced = (ids: string[]) => ({
  anyOf: [{ type: 'string', enum: ids }, { type: 'string', pattern: NAMESPACED }],
});

const scalar = { type: ['number', 'boolean', 'string'] };
const stringArray = { type: 'array', items: { type: 'string' } };

const SOURCES = {
  scenario: 'docs/data-model.md § 2 field rules (sandbox deltas: § 11)',
  palette: 'docs/data-model.md § 12 (Palette)',
  track: 'docs/data-model.md § 12 (Track)',
  'extension-pack': 'docs/data-model.md § 8 (ExtensionPack)',
  'block-preset': 'docs/data-model.md § 8 (BlockPreset)',
  profile: 'docs/data-model.md § 9 (language profile)',
  'block-catalog': 'docs/data-model.md § 3 (block catalog mirror)',
};

function withSource(name: keyof typeof SOURCES, body: object): object {
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    $id: `${name}.schema.json`,
    description: `Generated by scripts/gen-schemas.ts from ${SOURCES[name]} — do not edit by hand.`,
    ...body,
  };
}

function metadataSchema(t: SpecTables, opts: { track: boolean }): object {
  const properties: Record<string, object> = {
    id: { type: 'string', pattern: KEBAB },
    title: { type: 'string' },
    titleRu: { type: 'string' },
    mode: coreOrNamespaced(t.coreModes),
    difficulty: { type: 'integer', minimum: 1, maximum: 5 },
    version: { type: 'integer', minimum: 1 },
  };
  const required = ['id', 'title', 'mode', 'difficulty', 'version'];
  if (opts.track) {
    properties.track = coreOrNamespaced(t.trackIds);
    required.push('track');
  }
  return { type: 'object', additionalProperties: false, required, properties };
}

function blockInstanceSchema(t: SpecTables): object {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'type', 'x', 'y'],
    properties: {
      id: { type: 'string', pattern: KEBAB },
      type: coreOrNamespaced(t.blockIds),
      label: { type: 'string' },
      x: { type: 'number' },
      y: { type: 'number' },
      params: { type: 'object', additionalProperties: scalar },
    },
  };
}

function edgeSchema(t: SpecTables): object {
  const endpoint = {
    type: 'object',
    additionalProperties: false,
    required: ['block', 'port'],
    properties: {
      block: { type: 'string' },
      port: { type: 'string', enum: t.ports },
    },
  };
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'from', 'to'],
    properties: {
      id: { type: 'string', pattern: KEBAB },
      from: endpoint,
      to: endpoint,
      delay: { type: 'integer', minimum: 0 },
    },
  };
}

function parameterSchema(t: SpecTables): object {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'label', 'type', 'default'],
    properties: {
      id: { type: 'string', pattern: KEBAB },
      label: { type: 'string' },
      type: { type: 'string', enum: t.paramTypes },
      min: { type: 'number' },
      max: { type: 'number' },
      step: { type: 'number', exclusiveMinimum: 0 },
      default: { anyOf: [scalar, stringArray] },
      enum: stringArray,
    },
  };
}

function objectiveSchemas(t: SpecTables): { metricItem: object; checkItem: object } {
  const when = {
    type: 'object',
    additionalProperties: false,
    required: ['param', 'value'],
    properties: {
      param: { type: 'string' },
      value: scalar,
    },
  };
  const metricItem = {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'metric'],
    properties: {
      kind: { const: 'metric' },
      when,
      metric: {
        type: 'object',
        additionalProperties: false,
        required: ['metric', 'comparator', 'threshold'],
        properties: {
          metric: coreOrNamespaced(t.coreMetrics),
          comparator: { type: 'string', enum: t.comparators },
          threshold: { type: 'number' },
          window: { type: 'integer', minimum: 0 },
        },
      },
    },
  };
  const checkItem = {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'rule'],
    properties: {
      kind: { const: 'check' },
      when,
      rule: coreOrNamespaced(t.checkRules),
      params: { type: 'object' },
    },
  };
  return { metricItem, checkItem };
}

function scenarioSchema(t: SpecTables): object {
  const { metricItem, checkItem } = objectiveSchemas(t);
  const objective = { type: 'array', items: { oneOf: [metricItem, checkItem] } };
  const topLevel = (kind: string, track: boolean, objectiveRequired: boolean): object => {
    const required = ['apiVersion', 'kind', 'metadata', 'blocks', 'edges'];
    if (objectiveRequired) required.push('objective');
    return {
      type: 'object',
      additionalProperties: false,
      required,
      properties: {
        apiVersion: { const: 'praxis/v1' },
        kind: { const: kind },
        metadata: metadataSchema(t, { track }),
        blocks: { type: 'array', items: blockInstanceSchema(t) },
        edges: { type: 'array', items: edgeSchema(t) },
        parameters: { type: 'array', items: parameterSchema(t) },
        objective: objectiveRequired
          ? { ...objective, minItems: 1 } // § 6 rule 4: kind: Level requires a non-empty objective
          : objective,
        seed: { type: 'integer', minimum: 0 },
        until: { anyOf: [{ type: 'integer', minimum: 0 }, { const: t.completionLiteral }] },
        deadline: { type: 'integer', minimum: 0 },
        faults: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['at', 'action', 'target'],
            properties: {
              at: { type: 'integer', minimum: 0 },
              action: { type: 'string', enum: t.faultActions },
              target: { type: 'string', pattern: KEBAB },
              params: { type: 'object' },
            },
          },
        },
      },
      // § 2: deadline is REQUIRED when until is the completion literal.
      allOf: [
        {
          if: { required: ['until'], properties: { until: { const: t.completionLiteral } } },
          then: { required: ['deadline'] },
        },
      ],
    };
  };
  return withSource('scenario', {
    title: 'Scenario (Level | SandboxScenario)',
    oneOf: [
      { ...topLevel(t.scenarioKinds[0], true, true), title: t.scenarioKinds[0] },
      { ...topLevel(t.scenarioKinds[1], false, false), title: t.scenarioKinds[1] },
    ],
  });
}

function manifestMetadata(t: SpecTables): object {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'title', 'version'],
    properties: {
      id: idOrNamespaced,
      title: { type: 'string' },
      titleRu: { type: 'string' },
      version: { type: 'integer', minimum: 1 },
      requiresEngine: { type: 'string' },
    },
  };
}

function paletteSchema(t: SpecTables): object {
  return withSource('palette', {
    title: 'Palette',
    type: 'object',
    additionalProperties: false,
    required: ['apiVersion', 'kind', 'metadata', 'blocks'],
    properties: {
      apiVersion: { const: 'praxis/v1' },
      kind: { const: 'Palette' },
      metadata: manifestMetadata(t),
      blocks: { type: 'array', minItems: 1, items: coreOrNamespaced(t.blockIds) },
    },
  });
}

function trackSchema(t: SpecTables): object {
  return withSource('track', {
    title: 'Track',
    type: 'object',
    additionalProperties: false,
    required: ['apiVersion', 'kind', 'metadata', 'modes', 'levels', 'metrics', 'terms'],
    properties: {
      apiVersion: { const: 'praxis/v1' },
      kind: { const: 'Track' },
      metadata: manifestMetadata(t),
      palettes: { type: 'array', minItems: 1, items: idOrNamespaced },
      modes: { type: 'array', items: coreOrNamespaced(t.coreModes) },
      levels: { type: 'array', items: idOrNamespaced },
      metrics: { type: 'array', items: idOrNamespaced },
      terms: { type: 'array', items: idOrNamespaced },
      visualizers: { type: 'array', items: idOrNamespaced },
    },
  });
}

function extensionPackSchema(): object {
  return withSource('extension-pack', {
    title: 'ExtensionPack',
    type: 'object',
    additionalProperties: false,
    required: ['apiVersion', 'kind', 'metadata', 'provides'],
    properties: {
      apiVersion: { const: 'praxis/v1' },
      kind: { const: 'ExtensionPack' },
      metadata: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'version', 'requiresEngine'],
        properties: {
          // § 8: pack files carry the file-local id; the loader derives <packId>/<id>
          id: { type: 'string', pattern: KEBAB },
          title: { type: 'string' },
          version: { type: 'integer', minimum: 1 },
          requiresEngine: { type: 'string' },
          requiresPack: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'version'],
              properties: { id: { type: 'string' }, version: { type: 'string' } },
            },
          },
        },
      },
      provides: {
        type: 'object',
        additionalProperties: false,
        properties: {
          presets: stringArray,
          levels: stringArray,
          profiles: stringArray,
          palettes: stringArray,
          tracks: stringArray,
          visualizers: stringArray,
          metrics: stringArray,
          primitives: stringArray,
        },
      },
    },
  });
}

function blockPresetSchema(t: SpecTables): object {
  return withSource('block-preset', {
    title: 'BlockPreset',
    type: 'object',
    additionalProperties: false,
    required: ['apiVersion', 'kind', 'metadata', 'block'],
    properties: {
      apiVersion: { const: 'praxis/v1' },
      kind: { const: 'BlockPreset' },
      metadata: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title'],
        properties: {
          id: { type: 'string', pattern: KEBAB },
          title: { type: 'string' },
          titleRu: { type: 'string' },
        },
      },
      block: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'params'],
        properties: {
          type: coreOrNamespaced(t.blockIds),
          label: { type: 'string' },
          params: { type: 'object', additionalProperties: scalar },
        },
      },
    },
  });
}

function profileSchema(t: SpecTables): object {
  return withSource('profile', {
    title: 'Language profile',
    type: 'object',
    additionalProperties: false,
    required: ['profile', 'locale', 'terms'],
    properties: {
      profile: { type: 'string', enum: t.profileLanguages },
      locale: { type: 'string' },
      terms: {
        type: 'object',
        propertyNames: idOrNamespaced,
        additionalProperties: {
          type: 'object',
          additionalProperties: false,
          required: ['term', 'hint'],
          properties: {
            term: { type: 'string' },
            hint: { type: 'string' },
            snippet: { type: 'string' },
          },
        },
      },
    },
  });
}

/** content/blocks.yaml is a generated mirror of the § 3 table — schema pins it to the table. */
function blockCatalogSchema(t: SpecTables): object {
  const paramSpecSchema = (p: ParamSpec): object => {
    const properties: Record<string, object> = {
      type: { const: p.type },
      default: { const: p.default },
    };
    const required = ['type', 'default'];
    if (p.values) {
      properties.range = { const: p.values };
      required.push('range');
    } else if (p.range) {
      // § 3 pins the range — the mirror must carry exactly that pair.
      properties.range = {
        type: 'array',
        minItems: 2,
        maxItems: 2,
        items: [{ const: p.range[0] }, { const: p.range[1] }],
      };
      required.push('range');
    } else if (p.type === 'int' || p.type === 'float') {
      // § 3 notation has no range (`int µs`) — the mirror may encode any 2-tuple.
      properties.range = {
        type: 'array',
        minItems: 2,
        maxItems: 2,
        items: [{ type: 'number' }, { type: ['number', 'string'] }],
      };
    }
    return { type: 'object', additionalProperties: false, required, properties };
  };

  const entries: Record<string, object> = {};
  for (const b of t.blocks) {
    const params: Record<string, object> = {};
    for (const [name, spec] of Object.entries(b.params)) params[name] = paramSpecSchema(spec);
    entries[b.id] = {
      type: 'object',
      additionalProperties: false,
      required: ['category', 'ports', 'params'],
      properties: {
        category: { const: b.category },
        ports: { const: b.ports },
        params: {
          type: 'object',
          additionalProperties: false,
          required: Object.keys(b.params),
          properties: params,
        },
      },
    };
  }

  return withSource('block-catalog', {
    title: 'Block catalog (mirror of data-model § 3)',
    type: 'object',
    additionalProperties: false,
    required: ['apiVersion', 'kind', 'blocks'],
    properties: {
      apiVersion: { const: 'praxis/v1' },
      kind: { const: 'BlockCatalog' },
      blocks: {
        type: 'object',
        additionalProperties: false,
        required: t.blockIds,
        properties: entries,
      },
    },
  });
}

export function buildSchemas(t: SpecTables): Record<string, object> {
  return {
    'scenario': scenarioSchema(t),
    'palette': paletteSchema(t),
    'track': trackSchema(t),
    'extension-pack': extensionPackSchema(),
    'block-preset': blockPresetSchema(t),
    'profile': profileSchema(t),
    'block-catalog': blockCatalogSchema(t),
  };
}

/** Deterministic on-disk representation: 2-space JSON + trailing newline. */
export function renderSchemas(): Array<{ file: string; json: string }> {
  const schemas = buildSchemas(extractSpecTables());
  return Object.entries(schemas).map(([name, schema]) => ({
    file: `${name}.schema.json`,
    json: JSON.stringify(schema, null, 2) + '\n',
  }));
}

// ─── Spec examples must validate against the derived schemas ────────────────

export const DOC_FILES = [
  'README.md',
  'README.ru.md',
  'CONTRIBUTING.md',
  'AGENTS.md',
  'CONTEXT.md',
  ...fs
    .readdirSync(path.join(ROOT, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => `docs/${f}`),
];

export function extractYamlBlocks(file: string): Array<{ block: string; line: number }> {
  const content = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const blocks: Array<{ block: string; line: number }> = [];
  const regex = /```yaml\n(.*?)```/gs;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const line = content.slice(0, match.index).split('\n').length;
    blocks.push({ block: match[1], line });
  }
  return blocks;
}

/** Map a parsed YAML doc to its schema name; `null` for non-praxis snippets. */
export function classifyDocument(doc: unknown): string | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const obj = doc as Record<string, unknown>;
  if (obj.apiVersion === 'praxis/v1') {
    switch (obj.kind) {
      case 'Level':
      case 'SandboxScenario':
        return 'scenario';
      case 'Palette':
        return 'palette';
      case 'Track':
        return 'track';
      case 'ExtensionPack':
        return 'extension-pack';
      case 'BlockPreset':
        return 'block-preset';
      case 'BlockCatalog':
        return 'block-catalog';
      default:
        return null;
    }
  }
  if ('profile' in obj && 'terms' in obj) return 'profile';
  return null;
}

export interface ExampleFinding {
  file: string;
  line: number;
  errors: string[];
}

/**
 * Pick the validator for a document. The scenario schema is a oneOf over the
 * Level and SandboxScenario variants (§ 2 + § 11) — validating the variant
 * selected by `kind` gives precise errors instead of both branches' noise.
 */
export function selectValidator(
  ajv: Ajv,
  validators: Map<string, ValidateFunction>,
  name: string,
  doc: unknown
): ValidateFunction {
  if (name === 'scenario') {
    const variant = (doc as { kind?: string }).kind === 'Level' ? 0 : 1;
    const sub = ajv.getSchema(`scenario.schema.json#/oneOf/${variant}`);
    if (sub) return sub;
  }
  return validators.get(name)!;
}

/** Validate every praxis/v1 example fenced in the docs against the derived schemas. */
export function checkSpecExamples(): ExampleFinding[] {
  const schemas = buildSchemas(extractSpecTables());
  const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
  const validators = new Map<string, ValidateFunction>();
  for (const [name, schema] of Object.entries(schemas)) {
    validators.set(name, ajv.compile(schema));
  }

  const findings: ExampleFinding[] = [];
  for (const file of DOC_FILES) {
    for (const { block, line } of extractYamlBlocks(file)) {
      let parsed: unknown;
      try {
        parsed = yaml.load(block);
      } catch {
        continue; // syntax is yaml-lint's job
      }
      const name = classifyDocument(parsed);
      if (!name) continue;
      const validate = selectValidator(ajv, validators, name, parsed);
      if (!validate(parsed)) {
        findings.push({
          file,
          line,
          errors: (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message}`),
        });
      }
    }
  }
  return findings;
}

// ─── CLI ────────────────────────────────────────────────────────────────────

function main(): number {
  const check = process.argv.includes('--check');
  const findings = checkSpecExamples();
  if (findings.length > 0) {
    console.error('❌ spec examples diverge from the derived schemas:');
    for (const f of findings) {
      console.error(`  ${f.file}:${f.line}`);
      for (const e of f.errors) console.error(`    → ${e}`);
    }
    return 1;
  }

  const rendered = renderSchemas();
  let drift = 0;
  for (const { file, json } of rendered) {
    const target = path.join(ROOT, SCHEMA_DIR, file);
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf-8') : null;
    if (check) {
      if (current !== json) {
        console.error(`❌ ${SCHEMA_DIR}/${file} is out of date — run: npm run gen-schemas`);
        drift++;
      }
    } else {
      fs.mkdirSync(path.join(ROOT, SCHEMA_DIR), { recursive: true });
      fs.writeFileSync(target, json);
      console.log(`${SCHEMA_DIR}/${file}`);
    }
  }
  if (check && drift > 0) return 1;
  if (check) console.log(`✅ ${rendered.length} derived schemas in sync with docs/data-model.md`);
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) process.exit(main());
