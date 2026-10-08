// A11y style contract (task 84: «A11y: клавиатурный доступ, контраст,
// prefers-reduced-motion») — the CSS half of the DoD, pinned machine-checkably:
// (1) every audited text color clears WCAG AA 4.5:1 against its effective
// background (flat tint or every gradient stop of a white-on-gradient surface);
// (2) the `prefers-reduced-motion` block really kills the infinite status
// pulse, the victory confetti and the hover transforms;
// (3) the shared `:focus-visible` ring covers cards and role=button.
// The behavioral half (tab order, keyboard canvas path, aria-labels, live
// hint) lives in e2e/a11y.spec.ts.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/styles.css'), 'utf8');

// ---- tiny CSS reader ------------------------------------------------------

/** Body of a top-level rule written as its own line: `selector { … }`. */
function ruleBody(selector: string): string {
  const at = CSS.indexOf(`\n${selector} {`);
  expect(at, `rule "${selector}" present`).toBeGreaterThanOrEqual(0);
  return braceBody(CSS.indexOf('{', at));
}

/** Text between the `{` at `open` and its matching `}`. */
function braceBody(open: number): string {
  let depth = 0;
  for (let i = open; i < CSS.length; i++) {
    if (CSS[i] === '{') depth += 1;
    else if (CSS[i] === '}') {
      depth -= 1;
      if (depth === 0) return CSS.slice(open + 1, i);
    }
  }
  throw new Error('unbalanced braces in styles.css');
}

/** `prop: value` pairs of a rule body (comments stripped — they may carry
 *  ':'/';' that would poison the naive split). */
function decls(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim().replace(/\s+/g, ' ');
  }
  return out;
}

const ROOT = decls(ruleBody(':root'));

/** var(--x) expansion against the :root custom properties. */
function resolve(value: string): string {
  return value.replace(/var\((--[\w-]+)\)/g, (_m, name: string) => {
    expect(ROOT[name], `custom property ${name} defined`).toBeTruthy();
    return resolve(ROOT[name]);
  });
}

// ---- color math (WCAG 2.x relative luminance) -----------------------------

type RGB = [number, number, number];

function parseColor(raw: string): { rgb: RGB; alpha: number } {
  const s = raw.trim();
  if (s.startsWith('#')) {
    const hex = s.length === 4 ? s.slice(1).split('').map((c) => c + c).join('') : s.slice(1);
    return {
      rgb: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB,
      alpha: 1,
    };
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!m) throw new Error(`unsupported color: ${raw}`);
  const [nums, alpha] = m[1].split('/');
  const parts = nums.trim().split(/[,\s]+/).map(Number);
  return { rgb: [parts[0], parts[1], parts[2]], alpha: alpha === undefined ? 1 : Number(alpha) };
}

/** Composite `fg` (with alpha) over opaque `bg`. */
function over(fg: { rgb: RGB; alpha: number }, bg: RGB): RGB {
  return fg.rgb.map((c, i) => c * fg.alpha + bg[i] * (1 - fg.alpha)) as RGB;
}

function luminance([r, g, b]: RGB): number {
  const f = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Contrast of a (possibly translucent) text color on a (possibly translucent)
 *  background stacked over the white panel. */
function textOn(fgRaw: string, bgRaw: string): number {
  const bg = over(parseColor(bgRaw), [255, 255, 255]);
  const fg = over(parseColor(fgRaw), bg);
  return contrast(fg, bg);
}

/** Stops of a `linear-gradient(angle, c1, c2, …)` value (after var() expansion). */
function gradientStops(value: string): string[] {
  const m = /linear-gradient\(([^)]*)\)/.exec(value);
  expect(m, `gradient in "${value}"`).not.toBeNull();
  return m![1]
    .split(',')
    .slice(1)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** The color of one rule (var-resolved) vs the worst stop of its gradient. */
function worstGradientText(rule: string, colorRule = rule): number {
  const d = decls(ruleBody(rule));
  const bg = resolve(d.background ?? d.backgroundImage ?? '');
  const fg = resolve(decls(ruleBody(colorRule)).color ?? '#fff');
  return Math.min(...gradientStops(bg).map((stop) => textOn(fg, stop)));
}

// ---- the contract ---------------------------------------------------------

describe('a11y style contract (task 84)', () => {
  it('colored small text clears 4.5:1 on its effective background', () => {
    const cases: { rule: string; bg: string; note: string }[] = [
      { rule: '.diff', bg: '#ffffff', note: 'difficulty dots (9px)' },
      { rule: '.hud-chip', bg: 'rgb(8 145 178 / 0.08)', note: 'hud chip' },
      { rule: '.hud-chip.diff-chip', bg: 'rgb(217 119 6 / 0.08)', note: 'difficulty hud chip' },
      { rule: '.objectives-count', bg: 'rgb(8 145 178 / 0.1)', note: 'objectives count' },
      { rule: '.status', bg: '#f1f5f9', note: 'run status chip' },
    ];
    for (const { rule, bg, note } of cases) {
      const d = decls(ruleBody(rule));
      expect(d.color, `${rule} has a text color`).toBeTruthy();
      const ratio = textOn(resolve(d.color), bg);
      expect(ratio, `${note} (${rule}): ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('white text on the primary/banner gradients clears 4.5:1 at every stop', () => {
    // gradient surfaces with their own #fff text
    for (const rule of [
      'button.primary',
      '.canvas-controls button[aria-pressed=\'true\']',
      '.toolbar button.storm-on',
      '.banner',
    ]) {
      const ratio = worstGradientText(rule);
      expect(ratio, `${rule} white-on-gradient: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
    // .banner-pending paints over .banner and inherits its white text
    const pending = worstGradientText('.banner-pending', '.banner');
    expect(pending, `.banner-pending white-on-gradient: ${pending.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  });

  it('the completion badge ribbon text clears 4.5:1 on the gold gradient', () => {
    const d = decls(ruleBody('.badge'));
    const stops = gradientStops(resolve(d.background));
    for (const stop of stops) {
      const ratio = textOn(resolve(d.color), stop);
      expect(ratio, `.badge on ${stop}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('prefers-reduced-motion kills the pulse, the confetti and the transforms', () => {
    const body = braceBody(CSS.indexOf('\n@media (prefers-reduced-motion: reduce) {'));
    expect(body).toContain('animation-iteration-count: 1');
    expect(body).toContain('animation-duration: 0.01ms');
    // the infinite status pulse and the victory confetti specifically
    expect(body.replace(/\s+/g, ' ')).toContain('.confetti { display: none; }');
    expect(body.replace(/\s+/g, ' ')).toContain('transform: none;');
  });

  it('the focus-visible ring covers cards and role=button widgets', () => {
    const focusRules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map((m) => ({ selector: m[1], body: m[2] }))
      .filter((r) => r.selector.includes(':focus-visible'));
    const selectors = focusRules.map((r) => r.selector).join('\n');
    expect(selectors).toContain('.card:focus-visible');
    expect(selectors).toContain("[role='button']:focus-visible");
    for (const r of focusRules) expect(r.body, 'focus ring is a real outline').toContain('outline:');
  });
});
