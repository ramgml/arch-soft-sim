// Graph validation — docs/data-model.md § 6 (rules 1–6), § 4 (port conventions),
// § 5 ($param bindings), § 2 (fault targets, deadline rule, objective requirement).
// Every violation is reported as `{path, rule}` (see errors.ts for the code list).

import {
  BlockCategory,
  BlockDecl,
  CORE_CHECK_RULES,
  CORE_METRIC_IDS,
  CORE_MODES,
  CORE_PALETTES,
  CORE_TRACKS,
  MODE_CATEGORIES,
  ParamDecl,
  PortId,
  blockDecl,
  isPackQualified,
} from './catalog.js';
import { Finding, finding } from './errors.js';
import { LevelScenario, Scenario, ScenarioParam, isParamBinding } from './scenario.js';
import { applyToggle } from './toggle.js';

/** Registries a scenario is validated against (§ 6 rule 5: resolvable track/mode/type). */
export interface ValidationContext {
  /** Track manifests by id; core tracks preloaded from the catalog mirror.
   *  Every track carries `allowedTypes` — the union of its palettes (§ 12). */
  tracks: Map<string, TrackInfo>;
  /** Pack block types by full `<packId>/<type>` id (registered primitives or presets). */
  blockTypes: Map<string, BlockDecl>;
}

export interface TrackInfo {
  id: string;
  modes: readonly string[];
  /** Pack tracks resolve block types through the union of their palettes (§ 6 rule 5); core tracks use the mode → categories table. */
  allowedTypes?: ReadonlySet<string>;
}

/** Context over the three core tracks only (§ 6 rule 5 table). Core palettes
 *  come from the catalog mirror (§ 12, CORE_PALETTES) — doc examples validate
 *  against the same unions as real content. */
export function coreContext(): ValidationContext {
  const tracks = new Map<string, TrackInfo>();
  for (const t of CORE_TRACKS) {
    const allowed = new Set<string>();
    for (const paletteId of t.palettes) for (const typeId of CORE_PALETTES[paletteId] ?? []) allowed.add(typeId);
    tracks.set(t.id, { id: t.id, modes: t.modes, allowedTypes: allowed });
  }
  return { tracks, blockTypes: new Map() };
}

function trackOf(ctx: ValidationContext, id: string): TrackInfo | undefined {
  return ctx.tracks.get(id);
}

function blockDeclIn(ctx: ValidationContext, type: string): BlockDecl | undefined {
  return blockDecl(type) ?? ctx.blockTypes.get(type);
}

const pathSeg = (p: string, seg: string | number, key = false): string =>
  p.length === 0 ? `${seg}` : key ? `${p}.${seg}` : `${p}[${seg}]`;

// ---- § 6 rules ---------------------------------------------------------------

/** Validates a parsed scenario; returns all findings (errors make the scenario invalid, § 6). */
export function validateScenario(scenario: Scenario, ctx: ValidationContext): Finding[] {
  const findings: Finding[] = [];
  const base = scenario.kind === 'Level' ? 'metadata' : '';

  // -- rule 1: unique ids
  const blockIds = new Set<string>();
  for (const [i, b] of scenario.blocks.entries()) {
    if (blockIds.has(b.id)) findings.push(finding(pathSeg('blocks', i), 'id-uniqueness', `duplicate block id "${b.id}"`));
    blockIds.add(b.id);
  }
  const edgeIds = new Set<string>();
  for (const [i, e] of scenario.edges.entries()) {
    if (edgeIds.has(e.id)) findings.push(finding(pathSeg('edges', i), 'id-uniqueness', `duplicate edge id "${e.id}"`));
    edgeIds.add(e.id);
  }
  const paramIds = new Set<string>();
  for (const [i, p] of scenario.parameters.entries()) {
    if (paramIds.has(p.id)) findings.push(finding(pathSeg('parameters', i), 'id-uniqueness', `duplicate parameter id "${p.id}"`));
    paramIds.add(p.id);
  }

  // -- parameters (§ 5/§ 6 rule 3): declaration consistency, then binding resolution
  const paramDecls = new Map<string, ScenarioParam>();
  for (const [i, p] of scenario.parameters.entries()) {
    const at = pathSeg('parameters', i);
    paramDecls.set(p.id, p);
    if (p.type === 'int' || p.type === 'float') {
      if (p.min !== undefined && p.max !== undefined && p.min > p.max) {
        findings.push(finding(pathSeg(at, 'min', true), 'param-decl', `parameter "${p.id}": min > max`));
      }
      const dflt = p.default;
      if (typeof dflt === 'number' && ((p.min !== undefined && dflt < p.min) || (p.max !== undefined && dflt > p.max))) {
        findings.push(finding(pathSeg(at, 'default', true), 'param-decl', `parameter "${p.id}": default outside [min, max]`));
      }
    }
  }
  // -- rule 5: track resolution (Level only; sandbox has no track by schema, § 11)
  let track: TrackInfo | undefined;
  if (scenario.kind === 'Level') {
    track = trackOf(ctx, scenario.metadata.track);
    if (!track) {
      findings.push(finding(pathSeg(base, 'track', true), 'track-resolvable', `unresolvable track "${scenario.metadata.track}"`));
    } else if (!track.modes.includes(scenario.metadata.mode)) {
      findings.push(finding(pathSeg(base, 'mode', true), 'mode-allowed', `mode "${scenario.metadata.mode}" is not declared by track "${track.id}"`));
    }
  } else if (!CORE_MODES.includes(scenario.metadata.mode)) {
    findings.push(finding(pathSeg(base, 'mode', true), 'mode-allowed', `sandbox mode "${scenario.metadata.mode}" is not one of the six core modes`));
  }

  // -- allowed block types per track/mode (§ 6 rules 5–6): levels resolve
  // through the union of their track's palettes (§ 12, all tracks); the
  // sandbox keeps the mode → categories allow-list plus loaded pack palettes
  const categoryAllowed = (type: BlockDecl): boolean => {
    if (scenario.kind === 'Level') return track?.allowedTypes?.has(type.id) ?? false;
    const cats = MODE_CATEGORIES[scenario.metadata.mode];
    return cats !== undefined && cats.includes(type.category);
  };
  /** A pack primitive allowed by the palette union but not yet registered with code decls (engine § 9). */
  const OPAQUE_PORTS: readonly PortId[] = ['in', 'out', 'fail', 'miss', 'dlq'];
  const opaqueDecl = (type: string): BlockDecl => ({ id: type, category: 'concurrency', ports: OPAQUE_PORTS, params: {}, opaque: true });
  const typeAllowed = (type: string): BlockDecl | undefined => {
    const decl = blockDeclIn(ctx, type);
    if (isPackQualified(type)) {
      const allowed = scenario.kind === 'SandboxScenario' || (track?.allowedTypes?.has(type) ?? false);
      if (!allowed) return undefined;
      return decl ?? opaqueDecl(type);
    }
    if (!decl) return undefined;
    return categoryAllowed(decl) ? decl : undefined;
  };

  const declById = new Map<string, BlockDecl>();
  for (const [i, b] of scenario.blocks.entries()) {
    const decl = typeAllowed(b.type);
    if (!decl) {
      const known = blockDeclIn(ctx, b.type);
      findings.push(finding(
        pathSeg('blocks', i),
        'block-type-allowed',
        known ? `block type "${b.type}" is not allowed in this ${scenario.kind === 'Level' ? 'track/mode' : 'sandbox'}` : `unknown block type "${b.type}"`,
      ));
      continue;
    }
    declById.set(b.id, decl);
    findings.push(...validateBlockParams(scenario, i, b.id, decl, paramDecls));
  }

  // -- rule 2: edges reference existing blocks and declared ports (§ 4)
  for (const [i, e] of scenario.edges.entries()) {
    const at = pathSeg('edges', i);
    const fromDecl = declById.get(e.from.block);
    const toDecl = declById.get(e.to.block);
    if (!fromDecl) {
      findings.push(finding(pathSeg(at, 'from', true), 'edge-endpoints', `edge references unknown block "${e.from.block}"`));
    } else if (!fromDecl.ports.includes(e.from.port as PortId)) {
      findings.push(finding(pathSeg(pathSeg(at, 'from', true), 'port', true), 'edge-endpoints', `block "${e.from.block}" (${fromDecl.id}) has no port "${e.from.port}"`));
    }
    if (!toDecl) {
      findings.push(finding(pathSeg(at, 'to', true), 'edge-endpoints', `edge references unknown block "${e.to.block}"`));
    } else if (e.to.port !== 'in') {
      findings.push(finding(pathSeg(pathSeg(at, 'to', true), 'port', true), 'edge-endpoints', `edge target port must be "in" (§ 4), got "${e.to.port}"`));
    } else if (!toDecl.ports.includes('in')) {
      findings.push(finding(pathSeg(pathSeg(at, 'to', true), 'port', true), 'edge-endpoints', `block "${e.to.block}" (${toDecl.id}) has no port "in"`));
    }
  }

  // -- § 4 port arity (out exactly one edge, load-balancer ≥ 2; fail/miss/dlq ≤ 1)
  const outEdges = new Map<string, string[]>();
  for (const e of scenario.edges) {
    const list = outEdges.get(e.from.block) ?? [];
    list.push(e.from.port);
    outEdges.set(e.from.block, list);
  }
  for (const b of scenario.blocks) {
    const decl = declById.get(b.id);
    if (!decl || decl.opaque) continue;
    const outgoing = outEdges.get(b.id) ?? [];
    for (const port of decl.ports) {
      const n = outgoing.filter((pt) => pt === port).length;
      if (port === 'out') {
        if (decl.id === 'load-balancer') {
          if (n < 2) {
            findings.push(finding(pathSeg('blocks', scenario.blocks.indexOf(b)), 'port-arity', `load-balancer "${b.id}" fans out on ≥ 2 out edges, found ${n}`));
          }
        } else if (decl.id === 'mutex') {
          // § 4 mutex exception: multi-out with first-unvisited-target routing (engine § 4.6)
          if (n === 0) {
            findings.push(finding(pathSeg('blocks', scenario.blocks.indexOf(b)), 'port-arity', `mutex "${b.id}" requires at least one outgoing "out" edge, found 0`));
          }
        } else {
          if (n === 0) {
            findings.push(finding(pathSeg('blocks', scenario.blocks.indexOf(b)), 'port-arity', `port "out" of "${b.id}" requires exactly one outgoing edge, found 0`));
          } else if (n > 1) {
            findings.push(finding(pathSeg('blocks', scenario.blocks.indexOf(b)), 'port-arity', `port "out" of "${b.id}" has ${n} outgoing edges, exactly one allowed`));
          }
        }
      } else if ((port === 'fail' || port === 'miss' || port === 'dlq') && n > 1) {
        findings.push(finding(pathSeg('blocks', scenario.blocks.indexOf(b)), 'port-arity', `port "${port}" of "${b.id}" allows 0..1 outgoing edges, found ${n}`));
      }
    }
    for (const port of outgoing) {
      if (!decl.ports.includes(port as PortId)) {
        findings.push(finding(pathSeg('blocks', scenario.blocks.indexOf(b)), 'port-arity', `block "${b.id}" (${decl.id}) has no port "${port}" but an edge leaves it`));
      }
    }
  }

  // -- rule 4: Level requires a non-empty objective
  if (scenario.kind === 'Level' && scenario.objective.length === 0) {
    findings.push(finding('objective', 'objective-required', 'kind: Level requires a non-empty objective (§ 6 rule 4)'));
  }

  // -- objective references (§ 5): metric ids, check rules, when params
  findings.push(...validateObjective(scenario, paramDecls));

  // -- faults: closed action list is schema-level; target references an existing block (§ 6)
  for (const [i, f] of scenario.faults.entries()) {
    if (!declById.has(f.target)) {
      findings.push(finding(pathSeg(pathSeg('faults', i), 'target', true), 'fault-target', `fault targets unknown block "${f.target}"`));
    }
  }

  // -- § 2: deadline REQUIRED when until: "completion"
  if (scenario.until === 'completion' && scenario.deadline === undefined) {
    findings.push(finding('deadline', 'deadline-required', 'deadline is REQUIRED when until: "completion" (§ 2, engine § 6.1)'));
  }

  // -- rule 7: toggles (§ 2 § Level toggles) — anchored patches + variant snapshots
  findings.push(...validateToggles(scenario, ctx));

  findings.push(...bufferedCycleWarnings(scenario, declById));
  return findings;
}

// ---- § 6 rule 7: toggle patches over the base snapshot -----------------------

/** Rule 7 (data-model § 6): toggle ids unique, patch targets anchored to the
 *  base snapshot, patch lists disjoint, and every variant snapshot satisfies
 *  rules 1–6 itself (checked recursively with the toggles stripped). */
function validateToggles(scenario: Scenario, ctx: ValidationContext): Finding[] {
  if (scenario.kind !== 'Level') return [];
  const findings: Finding[] = [];
  const baseBlockIds = new Set(scenario.blocks.map((b) => b.id));
  const baseEdgeIds = new Set(scenario.edges.map((e) => e.id));
  const toggleIds = new Set<string>();

  scenario.toggles.forEach((t, i) => {
    const at = pathSeg('toggles', i);
    /** `toggles[i].<field>[j]` / `toggles[i].<field>[j].<leaf>` */
    const entry = (field: string, j: number, leaf?: string): string => `${at}.${field}[${j}]${leaf === undefined ? '' : `.${leaf}`}`;
    if (toggleIds.has(t.id)) findings.push(finding(at, 'id-uniqueness', `duplicate toggle id "${t.id}"`));
    toggleIds.add(t.id);

    const patched = new Set<string>();
    t.blocks.forEach((p, j) => {
      const pat = entry('blocks', j, 'id');
      if (patched.has(p.id)) findings.push(finding(pat, 'id-uniqueness', `duplicate block upsert "${p.id}" in toggle "${t.id}"`));
      patched.add(p.id);
      if (!baseBlockIds.has(p.id) && (p.type === undefined || p.x === undefined || p.y === undefined)) {
        findings.push(finding(pat, 'toggle-target', `block upsert "${p.id}" of toggle "${t.id}" is a new block and MUST declare type, x, y (§ Level toggles)`));
      }
    });
    const removedBlocks = new Set<string>();
    t.removeBlocks.forEach((id, j) => {
      const pat = entry('removeBlocks', j, 'id');
      if (removedBlocks.has(id)) findings.push(finding(pat, 'id-uniqueness', `duplicate removeBlocks id "${id}" in toggle "${t.id}"`));
      removedBlocks.add(id);
      if (!baseBlockIds.has(id)) findings.push(finding(pat, 'toggle-target', `toggle "${t.id}" removes unknown block "${id}"`));
      if (patched.has(id)) findings.push(finding(pat, 'toggle-target', `toggle "${t.id}" both patches and removes block "${id}"`));
    });

    const upserted = new Set<string>();
    t.edges.forEach((e, j) => {
      const pat = entry('edges', j, 'id');
      if (upserted.has(e.id)) findings.push(finding(pat, 'id-uniqueness', `duplicate edge upsert "${e.id}" in toggle "${t.id}"`));
      upserted.add(e.id);
    });
    const removedEdges = new Set<string>();
    t.removeEdges.forEach((id, j) => {
      const pat = entry('removeEdges', j, 'id');
      if (removedEdges.has(id)) findings.push(finding(pat, 'id-uniqueness', `duplicate removeEdges id "${id}" in toggle "${t.id}"`));
      removedEdges.add(id);
      if (!baseEdgeIds.has(id)) findings.push(finding(pat, 'toggle-target', `toggle "${t.id}" removes unknown edge "${id}"`));
      if (upserted.has(id)) findings.push(finding(pat, 'toggle-target', `toggle "${t.id}" both upserts and removes edge "${id}"`));
    });

    // the variant snapshot is a complete scenario: rules 1–6 must hold for it
    // (toggles stripped — a variant is not re-patched recursively)
    const variant = applyToggle(scenario, t);
    for (const f of validateScenario({ ...variant, toggles: [] }, ctx)) {
      findings.push({ ...f, path: f.path === '$' ? at : `${at}.${f.path}` });
    }
  });
  return findings;
}

// ---- § 5/§ 6 rule 3: block params against catalog ranges, $param resolution ---

function validateBlockParams(
  scenario: Scenario,
  index: number,
  blockId: string,
  decl: BlockDecl,
  paramDecls: Map<string, ScenarioParam>,
): Finding[] {
  const findings: Finding[] = [];
  if (decl.opaque) return findings; // decls arrive with the PrimitiveRegistry (engine § 9)
  const block = scenario.blocks[index]!;
  for (const [name, value] of Object.entries(block.params)) {
    const at = pathSeg(pathSeg(pathSeg('blocks', index), 'params', true), name, true);
    const pdecl: ParamDecl | undefined = decl.params[name];
    if (!pdecl) {
      findings.push(finding(at, 'param-range', `block type "${decl.id}" has no param "${name}"`));
      continue;
    }
    if (typeof value === 'string' && isParamBinding(value)) {
      const paramId = value.slice(1);
      const param = paramDecls.get(paramId);
      if (!param) {
        findings.push(finding(at, 'param-binding', `binding "${value}" references undeclared parameter "${paramId}"`));
        continue;
      }
      const compatible =
        (pdecl.type === 'int' && param.type === 'int') ||
        (pdecl.type === 'float' && (param.type === 'int' || param.type === 'float')) ||
        (pdecl.type === 'bool' && param.type === 'bool') ||
        (pdecl.type === 'enum' && param.type === 'enum');
      if (!compatible) {
        findings.push(finding(at, 'param-binding', `parameter "${paramId}" (${param.type}) is not assignable to ${pdecl.type} param "${name}"`));
        continue;
      }
      // § 6 rule 3: values must stay in catalog ranges AFTER resolution — the whole
      // parameter range must therefore fit the catalog range.
      if (pdecl.type === 'enum' && param.enum) {
        const foreign = param.enum.filter((v) => !pdecl.values!.includes(v));
        if (foreign.length > 0) {
          findings.push(finding(at, 'param-binding', `parameter "${paramId}" offers values outside enum of "${name}": ${foreign.join(', ')}`));
        }
      } else if (pdecl.type !== 'bool' && pdecl.type !== 'string' && pdecl.type !== 'enum') {
        const lo = pdecl.min ?? -Infinity;
        const hi = pdecl.max ?? Infinity;
        if (param.type === 'int' || param.type === 'float') {
          if ((param.min !== undefined && param.min < lo) || (param.max !== undefined && param.max > hi)) {
            findings.push(finding(at, 'param-binding', `parameter "${paramId}" range [${param.min ?? '-inf'}, ${param.max ?? '+inf'}] exceeds catalog range of "${name}" [${pdecl.min ?? '-inf'}, ${pdecl.max ?? '+inf'}]`));
          }
        }
      }
      continue;
    }
    // literal value
    if (pdecl.type === 'enum') {
      if (typeof value !== 'string' || !pdecl.values!.includes(value)) {
        findings.push(finding(at, 'param-range', `"${String(value)}" is not one of ${pdecl.values!.join(' | ')}`));
      }
      continue;
    }
    if (pdecl.type === 'bool') {
      if (typeof value !== 'boolean') findings.push(finding(at, 'param-range', `param "${name}" expects a boolean`));
      continue;
    }
    if (pdecl.type === 'string') {
      if (typeof value !== 'string') findings.push(finding(at, 'param-range', `param "${name}" expects a string`));
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || (pdecl.type === 'int' && !Number.isInteger(value))) {
      findings.push(finding(at, 'param-range', `param "${name}" expects a ${pdecl.type}`));
      continue;
    }
    if ((pdecl.min !== undefined && value < pdecl.min) || (pdecl.max !== undefined && value > pdecl.max)) {
      const range = `[${pdecl.min ?? '-inf'}, ${pdecl.max ?? '+inf'}]`;
      findings.push(finding(at, 'param-range', `param "${name}" = ${value} outside catalog range ${range}`));
    }
  }
  return findings;
}

// ---- § 5 objective references -------------------------------------------------

function validateObjective(scenario: Scenario, paramDecls: Map<string, ScenarioParam>): Finding[] {
  const findings: Finding[] = [];
  scenario.objective.forEach((item, i) => {
    const at = pathSeg('objective', i);
    if (item.when) {
      if (!paramDecls.has(item.when.param)) {
        findings.push(finding(pathSeg(pathSeg(at, 'when', true), 'param', true), 'param-binding', `when references undeclared parameter "${item.when.param}"`));
      }
    }
    if (item.kind === 'metric') {
      const id = item.metric.metric;
      if (!CORE_METRIC_IDS[id] && !isPackQualified(id)) {
        findings.push(finding(pathSeg(pathSeg(at, 'metric', true), 'metric', true), 'param-binding', `unknown metric "${id}" (core 17 or <packId>/<metricId>, engine § 5.2)`));
      }
    } else {
      const rule = item.rule;
      if (!CORE_CHECK_RULES.some((r) => r.id === rule) && !isPackQualified(rule)) {
        findings.push(finding(pathSeg(at, 'rule', true), 'param-binding', `unknown check rule "${rule}" (§ 7 core rules or <packId>/<ruleId>)`));
      }
      if (rule === 'context-isolation' && item.params) {
        const decl = CORE_CHECK_RULES.find((r) => r.id === 'context-isolation')!;
        for (const [name, value] of Object.entries(item.params)) {
          const pdecl = decl.params[name];
          if (!pdecl) {
            findings.push(finding(pathSeg(pathSeg(at, 'params', true), name, true), 'param-range', `rule "context-isolation" has no param "${name}"`));
          } else if (pdecl.type === 'int' && (typeof value !== 'number' || !Number.isInteger(value))) {
            findings.push(finding(pathSeg(pathSeg(at, 'params', true), name, true), 'param-range', `param "${name}" expects an int`));
          }
        }
      }
    }
  });
  return findings;
}

// ---- informational: directed cycle without a queue/channel --------------------
// Non-invalidating by design — see errors.ts `cycle-without-buffer`.

function bufferedCycleWarnings(scenario: Scenario, declById: Map<string, BlockDecl>): Finding[] {
  const adj = new Map<string, string[]>();
  for (const e of scenario.edges) {
    const list = adj.get(e.from.block) ?? [];
    list.push(e.to.block);
    adj.set(e.from.block, list);
  }
  const state = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  const onPath: string[] = [];
  const cycles: string[][] = [];
  const visit = (id: string): void => {
    const mark = state.get(id);
    if (mark === 2) return;
    if (mark === 1) {
      const start = onPath.indexOf(id);
      cycles.push(onPath.slice(start));
      return;
    }
    state.set(id, 1);
    onPath.push(id);
    for (const next of adj.get(id) ?? []) visit(next);
    onPath.pop();
    state.set(id, 2);
  };
  for (const b of scenario.blocks) visit(b.id);
  const findings: Finding[] = [];
  for (const cycle of cycles) {
    if (cycle.some((id) => declById.get(id)?.id === 'queue' || declById.get(id)?.id === 'channel')) continue;
    const i = scenario.blocks.findIndex((b) => b.id === cycle[0]);
    findings.push(finding(pathSeg('blocks', Math.max(i, 0)), 'cycle-without-buffer',
      `directed cycle ${cycle.join(' → ')} contains no queue/channel; the run will end in deadlock at runtime (engine § 4.6)`, 'warning'));
  }
  return findings;
}
