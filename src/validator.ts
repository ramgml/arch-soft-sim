/**
 * Scenario validator — implements data-model § 6 validation rules.
 *
 * A scenario is valid iff all rules pass.
 * Violations are reported as {path, rule, message} (§ 6 requirement).
 */
import type { Scenario, ValidationError } from './schema/scenario.js';
import {
  BLOCK_CATALOG,
  CORE_METRICS,
  CORE_CHECK_RULES,
  CORE_TRACK_IDS,
  CORE_MODES,
  TRACK_MODES,
  MODE_CATEGORIES,
  getBlockEntry,
  isBlockTypeId,
  isNamespacedId,
  type BlockCategory,
  type CoreMode,
  type CoreTrackId,
} from './schema/catalog.js';

// ─── Public API ─────────────────────────────────────────────────────────────

export interface ValidateOptions {
  /** Pack-provided block type ids (for sandbox validation) */
  packBlockTypes?: Set<string>;
  /** Pack-provided palette block type unions (for sandbox validation) */
  packPaletteBlocks?: Set<string>;
  /** Loaded track manifests (for resolving track modes and palettes) */
  tracks?: Map<string, { modes: string[]; palettes?: string[] }>;
  /** Loaded palette manifests (for resolving palette blocks) */
  palettes?: Map<string, { blocks: string[] }>;
}

/**
 * Validate a scenario document against data-model § 6 rules.
 * Returns the list of violations (empty = valid).
 */
export function validateScenario(
  scenario: Scenario,
  opts: ValidateOptions = {}
): ValidationError[] {
  const errors: ValidationError[] = [];

  // ── Rule 1: block ids unique ──────────────────────────────────────────────
  const blockIds = new Map<string, number[]>();
  scenario.blocks.forEach((b, i) => {
    const arr = blockIds.get(b.id) ?? [];
    arr.push(i);
    blockIds.set(b.id, arr);
  });
  for (const [id, indices] of blockIds) {
    if (indices.length > 1) {
      errors.push({
        path: `blocks[${indices.slice(1).join(',')}]`,
        rule: 'unique-block-id',
        message: `duplicate block id "${id}"`,
      });
    }
  }

  // ── Rule 1 (cont): edge ids unique ────────────────────────────────────────
  const edgeIds = new Map<string, number[]>();
  scenario.edges.forEach((e, i) => {
    const arr = edgeIds.get(e.id) ?? [];
    arr.push(i);
    edgeIds.set(e.id, arr);
  });
  for (const [id, indices] of edgeIds) {
    if (indices.length > 1) {
      errors.push({
        path: `edges[${indices.slice(1).join(',')}]`,
        rule: 'unique-edge-id',
        message: `duplicate edge id "${id}"`,
      });
    }
  }

  // ── Build block index ─────────────────────────────────────────────────────
  const blockIndex = new Map(scenario.blocks.map((b) => [b.id, b]));

  // ── Rule 2: edge references + port arity ──────────────────────────────────
  // Track outgoing edges per (block, port) for arity checks
  const outgoing = new Map<string, number[]>();
  // Track incoming edges per block for 'in' port merge
  const incomingIn = new Map<string, number[]>();

  for (let i = 0; i < scenario.edges.length; i++) {
    const edge = scenario.edges[i];
    const fromBlock = blockIndex.get(edge.from.block);
    const toBlock = blockIndex.get(edge.to.block);

    if (!fromBlock) {
      errors.push({
        path: `edges[${i}].from.block`,
        rule: 'edge-block-exists',
        message: `source block "${edge.from.block}" does not exist`,
      });
      continue;
    }
    if (!toBlock) {
      errors.push({
        path: `edges[${i}].to.block`,
        rule: 'edge-block-exists',
        message: `target block "${edge.to.block}" does not exist`,
      });
      continue;
    }

    const fromEntry = getBlockEntry(fromBlock.type);
    const toEntry = getBlockEntry(toBlock.type);

    // Validate source port
    if (fromEntry && !fromEntry.ports.includes(edge.from.port as any)) {
      errors.push({
        path: `edges[${i}].from.port`,
        rule: 'port-declared',
        message: `block "${fromBlock.type}" does not declare port "${edge.from.port}"`,
      });
    }

    // Validate target port — must be 'in'
    if (edge.to.port !== 'in') {
      errors.push({
        path: `edges[${i}].to.port`,
        rule: 'target-port-in',
        message: `target port must be "in", got "${edge.to.port}"`,
      });
    }
    if (toEntry && !toEntry.ports.includes('in' as any)) {
      errors.push({
        path: `edges[${i}].to.port`,
        rule: 'port-declared',
        message: `block "${toBlock.type}" does not declare port "in"`,
      });
    }

    // Track outgoing for arity
    const outKey = `${edge.from.block}:${edge.from.port}`;
    const outArr = outgoing.get(outKey) ?? [];
    outArr.push(i);
    outgoing.set(outKey, outArr);

    // Track incoming 'in'
    const inArr = incomingIn.get(edge.to.block) ?? [];
    inArr.push(i);
    incomingIn.set(edge.to.block, inArr);
  }

  // Port arity (§ 4): out — exactly 1 (except load-balancer ≥2); fail/miss/dlq — 0..1
  for (const [blockId, block] of blockIndex) {
    const entry = getBlockEntry(block.type);
    if (!entry) continue; // pack types: skip arity check

    for (const port of entry.ports) {
      const key = `${blockId}:${port}`;
      const count = (outgoing.get(key) ?? []).length;

      if (port === 'out') {
        if (block.type === 'load-balancer') {
          if (count < 2 && count !== 0) {
            errors.push({
              path: `blocks(${blockId}).out`,
              rule: 'port-arity-out',
              message: `load-balancer requires ≥2 outgoing edges on "out", got ${count}`,
            });
          }
        } else {
          if (count > 1) {
            errors.push({
              path: `blocks(${blockId}).out`,
              rule: 'port-arity-out',
              message: `block "${block.type}" must have exactly 1 outgoing edge on "out", got ${count}`,
            });
          }
        }
      }

      if ((port === 'fail' || port === 'miss' || port === 'dlq') && count > 1) {
        errors.push({
          path: `blocks(${blockId}).${port}`,
          rule: `port-arity-${port}`,
          message: `port "${port}" allows at most 1 outgoing edge, got ${count}`,
        });
      }
    }
  }

  // ── Rule 3: param ranges after $param resolution ──────────────────────────
  const paramDefaults = new Map<string, number | boolean | string>();
  for (const p of scenario.parameters) {
    paramDefaults.set(p.id, p.default as number | boolean | string);
  }

  for (let bi = 0; bi < scenario.blocks.length; bi++) {
    const block = scenario.blocks[bi];
    const entry = getBlockEntry(block.type);
    if (!entry) continue; // pack types: skip range check (registered types validate their own)

    for (const [paramName, spec] of Object.entries(entry.params)) {
      let value = block.params[paramName];

      // Resolve $binding
      if (typeof value === 'string' && value.startsWith('$')) {
        const paramId = value.slice(1);
        const resolved = paramDefaults.get(paramId);
        if (resolved !== undefined) {
          value = resolved;
        } else {
          errors.push({
            path: `blocks[${bi}].params.${paramName}`,
            rule: 'param-binding-resolve',
            message: `binding "$${paramId}" does not match any parameter id`,
          });
          continue;
        }
      }

      if (value === undefined) continue; // uses default

      // Type check
      if (spec.type === 'int' || spec.type === 'float') {
        if (typeof value !== 'number') {
          errors.push({
            path: `blocks[${bi}].params.${paramName}`,
            rule: 'param-type',
            message: `expected ${spec.type}, got ${typeof value}`,
          });
          continue;
        }
        if (spec.type === 'int' && !Number.isInteger(value)) {
          errors.push({
            path: `blocks[${bi}].params.${paramName}`,
            rule: 'param-type',
            message: `expected integer, got float ${value}`,
          });
        }
        // Range check
        if (spec.range && Array.isArray(spec.range)) {
          const [min, max] = spec.range;
          if (value < min || value > max) {
            errors.push({
              path: `blocks[${bi}].params.${paramName}`,
              rule: 'param-range',
              message: `value ${value} outside range [${min}, ${max}]`,
            });
          }
        }
      } else if (spec.type === 'bool') {
        if (typeof value !== 'boolean') {
          errors.push({
            path: `blocks[${bi}].params.${paramName}`,
            rule: 'param-type',
            message: `expected boolean, got ${typeof value}`,
          });
        }
      } else if (spec.type === 'enum') {
        if (typeof value !== 'string') {
          errors.push({
            path: `blocks[${bi}].params.${paramName}`,
            rule: 'param-type',
            message: `expected string enum, got ${typeof value}`,
          });
        } else if (spec.range && Array.isArray(spec.range)) {
          const enumValues = spec.range as unknown as readonly string[];
          if (!enumValues.includes(value)) {
            errors.push({
              path: `blocks[${bi}].params.${paramName}`,
              rule: 'param-range',
              message: `value "${value}" not in enum [${enumValues.join(', ')}]`,
            });
          }
        }
      }
    }
  }

  // Parameter self-validation (min/max)
  for (let pi = 0; pi < scenario.parameters.length; pi++) {
    const p = scenario.parameters[pi];
    if (p.type === 'int' || p.type === 'float') {
      if (p.min !== undefined && p.max !== undefined && p.min > p.max) {
        errors.push({
          path: `parameters[${pi}]`,
          rule: 'param-range',
          message: `min (${p.min}) > max (${p.max})`,
        });
      }
      if (typeof p.default === 'number') {
        if (p.min !== undefined && p.default < p.min) {
          errors.push({
            path: `parameters[${pi}].default`,
            rule: 'param-range',
            message: `default ${p.default} < min ${p.min}`,
          });
        }
        if (p.max !== undefined && p.default > p.max) {
          errors.push({
            path: `parameters[${pi}].default`,
            rule: 'param-range',
            message: `default ${p.default} > max ${p.max}`,
          });
        }
      }
    }
    if (p.type === 'enum' && p.enum && p.enum.length > 0) {
      if (typeof p.default === 'string' && !p.enum.includes(p.default) && !Array.isArray(p.default)) {
        errors.push({
          path: `parameters[${pi}].default`,
          rule: 'param-range',
          message: `default "${p.default}" not in enum values`,
        });
      }
    }
  }

  // ── Rule 4: Level requires non-empty objective ────────────────────────────
  if (scenario.kind === 'Level' && scenario.objective.length === 0) {
    errors.push({
      path: 'objective',
      rule: 'level-objective-required',
      message: 'kind: Level requires a non-empty objective',
    });
  }

  // ── Rule 5: Level requires resolvable track; mode must be in track's modes; blocks must be in allowed types ──
  if (scenario.kind === 'Level') {
    if (!scenario.metadata.track) {
      errors.push({
        path: 'metadata.track',
        rule: 'level-track-required',
        message: 'kind: Level requires metadata.track',
      });
    } else {
      const trackId = scenario.metadata.track;
      const isCore = (CORE_TRACK_IDS as readonly string[]).includes(trackId);

      if (!isCore && !isNamespacedId(trackId)) {
        errors.push({
          path: 'metadata.track',
          rule: 'track-resolvable',
          message: `track "${trackId}" is not a valid track id`,
        });
      }

      // Resolve track modes
      let allowedModes: readonly string[];
      let allowedCategories: readonly BlockCategory[] | null = null;

      if (isCore) {
        allowedModes = TRACK_MODES[trackId as CoreTrackId];
        // Core tracks: block types via mode→categories table
        const mode = scenario.metadata.mode as CoreMode;
        allowedCategories = MODE_CATEGORIES[mode] ?? null;
      } else {
        // Pack track: look up from opts.tracks
        const trackData = opts.tracks?.get(trackId);
        if (!trackData) {
          errors.push({
            path: 'metadata.track',
            rule: 'track-resolvable',
            message: `track "${trackId}" is not loaded`,
          });
          allowedModes = [];
        } else {
          allowedModes = trackData.modes;
          // Pack tracks: block types via palette union
          if (trackData.palettes) {
            const allBlocks = new Set<string>();
            for (const paletteId of trackData.palettes) {
              const palette = opts.palettes?.get(paletteId);
              if (palette) {
                for (const b of palette.blocks) allBlocks.add(b);
              }
            }
            // Store for later check
            (scenario as any).__packAllowedBlocks = allBlocks;
          }
        }
      }

      // Mode validation
      if (allowedModes.length > 0 && !allowedModes.includes(scenario.metadata.mode)) {
        errors.push({
          path: 'metadata.mode',
          rule: 'track-mode',
          message: `mode "${scenario.metadata.mode}" is not allowed for track "${trackId}"`,
        });
      }

      // Block type validation for core tracks (via mode→categories)
      if (allowedCategories) {
        for (let bi = 0; bi < scenario.blocks.length; bi++) {
          const block = scenario.blocks[bi];
          if (isNamespacedId(block.type)) continue; // pack types skip core check
          const entry = getBlockEntry(block.type);
          if (!entry) continue; // unknown type: caught elsewhere or is a pack primitive
          if (!(allowedCategories as readonly string[]).includes(entry.category)) {
            errors.push({
              path: `blocks[${bi}].type`,
              rule: 'block-type-allowed',
              message: `block type "${block.type}" (category: ${entry.category}) not allowed in mode "${scenario.metadata.mode}"`,
            });
          }
        }
      }
    }
  }

  // ── Rule 6: Sandbox block type validation ─────────────────────────────────
  if (scenario.kind === 'SandboxScenario') {
    const mode = scenario.metadata.mode as CoreMode;
    const allowedCategories = MODE_CATEGORIES[mode];
    if (!allowedCategories) {
      errors.push({
        path: 'metadata.mode',
        rule: 'sandbox-mode',
        message: `unknown mode "${mode}" for sandbox`,
      });
    } else {
      for (let bi = 0; bi < scenario.blocks.length; bi++) {
        const block = scenario.blocks[bi];
        if (isNamespacedId(block.type)) {
          // Pack type: must be in pack palette union
          const packAllowed = (scenario as any).__packAllowedBlocks as Set<string> | undefined;
          if (packAllowed && !packAllowed.has(block.type)) {
            const packLoaded = opts.packPaletteBlocks?.has(block.type);
            if (!packLoaded) {
              errors.push({
                path: `blocks[${bi}].type`,
                rule: 'block-type-pack',
                message: `pack block type "${block.type}" is not in any loaded palette`,
              });
            }
          }
          continue;
        }
        const entry = getBlockEntry(block.type);
        if (!entry) continue;
        if (!(allowedCategories as readonly string[]).includes(entry.category)) {
          errors.push({
            path: `blocks[${bi}].type`,
            rule: 'block-type-allowed',
            message: `block type "${block.type}" (category: ${entry.category}) not allowed in mode "${scenario.metadata.mode}"`,
          });
        }
      }
    }
  }

  // ── Faults validation (§ 6 rule 6 tail) ───────────────────────────────────
  if (scenario.faults) {
    for (let fi = 0; fi < scenario.faults.length; fi++) {
      const fault = scenario.faults[fi];
      if (!blockIndex.has(fault.target)) {
        errors.push({
          path: `faults[${fi}].target`,
          rule: 'fault-target-exists',
          message: `fault target block "${fault.target}" does not exist`,
        });
      }
    }
  }

  // ── Objective validation ──────────────────────────────────────────────────
  for (let oi = 0; oi < scenario.objective.length; oi++) {
    const obj = scenario.objective[oi];
    if (obj.kind === 'metric') {
      const metricId = obj.metric.metric;
      const isCoreMetric = (CORE_METRICS as readonly string[]).includes(metricId);
      const isNamespacedMetric = isNamespacedId(metricId);
      if (!isCoreMetric && !isNamespacedMetric) {
        errors.push({
          path: `objective[${oi}].metric.metric`,
          rule: 'objective-metric-id',
          message: `unknown metric id "${metricId}"`,
        });
      }
    }
    if (obj.kind === 'check') {
      const ruleId = obj.rule;
      const isCoreRule = (CORE_CHECK_RULES as readonly string[]).includes(ruleId);
      const isNamespacedRule = isNamespacedId(ruleId);
      if (!isCoreRule && !isNamespacedRule) {
        errors.push({
          path: `objective[${oi}].rule`,
          rule: 'objective-check-rule',
          message: `unknown check rule "${ruleId}"`,
        });
      }
    }
  }

  return errors;
}