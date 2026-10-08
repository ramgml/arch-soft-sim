// PixiJS v8 canvas — blocks (120×48), ports (12 px hit radius), edges with
// arrowheads, drag/wire/select/delete interactions, rubber band and playback
// dots. The scene (world 1280×800) lives in a `world` container with a
// pan+zoom camera (task 59): wheel zooms to the cursor (0.5–2), dragging
// empty space pans, +/-/fit/reset controls sit above the canvas. The camera
// opens at the content fit and re-fits on window resize until the user pans
// or zooms (task 76) — the whole scenario is visible without manual zooming
// on narrow viewports, and at the e2e viewport the fit resolves to the
// identity camera (screen px == world px) the coordinate-based specs rely on
// (see the playwright.config.ts layout comment). Everything
// geometric (hit testing, drags, wires, stickers) works in world coordinates
// via `world.toLocal(ev.global)`; the camera never reaches the store. An
// empty-space left press is always the pan gesture first (mc-78): a Storm
// sticker drops only on a plain click (press + release within 5 px, sticker
// mode armed), never on a drag.
// Hit testing is geometric and single-dispatch (port > edge > block > empty)
// so overlapping hit areas resolve deterministically.
import { useEffect, useRef, useState } from 'react';
import { Application, Container, FillGradient, Graphics, Text } from 'pixi.js';
import type { FederatedPointerEvent } from 'pixi.js';
import { blockDecl } from '@praxis/schema';
import { CONTENT } from '../content';
import type { BlockDecl, PortId } from '@praxis/schema';
import { t, useT } from '../i18n';
import { useStore } from '../store';
import { registerLevelHints } from '../hints';
import { blockHeat, heatColor } from '../heat';
import { playback } from '../playback';
import { blockLabel, blockTooltip } from '../profiles';
import { checkViolations } from '../violations';
import { BLOCK_H, BLOCK_W, blockHit, edgeHit, portHit, portPos } from '../geometry';
import { IDENTITY, fitContent, zoomAt, zoomCenter, type Rect, type View } from '../camera';

/** Block decl for rendering/hit-testing: core catalog (§ 3) or a loaded pack
 *  decl (§ 8 presets registered by the content loader under `<packId>/<id>`). */
const declOf = (type: string): BlockDecl | undefined => blockDecl(type) ?? CONTENT.ctx.blockTypes.get(type);

/** Block rects (world px) of the current scenario — the content the auto-fit
 *  camera (task 76) keeps visible. Edges and highlights stay inside them. */
const contentRects = (): Rect[] =>
  (useStore.getState().scenario?.blocks ?? []).map((b) => ({ x: b.x, y: b.y, w: BLOCK_W, h: BLOCK_H }));

const CANVAS_W = 1280;
const CANVAS_H = 800;

/** mc-78: click-vs-drag threshold (screen px). An empty-canvas left press is
 *  ALWAYS a pan gesture first; only a release without a drag past this
 *  threshold counts as the explicit click that drops a Storm sticker. */
const CLICK_DRAG_PX = 5;

const COLORS = {
  bg: 0xf6f8fc,
  blockFill: 0xffffff,
  blockFillSelected: 0xecfeff,
  blockStroke: 0x334155,
  blockStrokeSelected: 0x0891b2,
  edge: 0x94a3b8,
  edgeSelected: 0xdc2626,
  /** violating edge highlight (engine § 8.3 details / data-model § 7) */
  edgeViolation: 0xdc2626,
  dot: 0x0891b2,
  wire: 0x0891b2,
  faultStroke: 0xdc2626,
  /** deadlock wait-for cycle highlight (engine § 7 diagnostics, task 74) */
  deadlockStroke: 0xf59e0b,
  label: 0x0f172a,
  portStroke: 0xffffff,
};

/** mc-63 category accents (presentation only — hit tests stay geometric):
 *  the capsule + glyph + stroke make blocks distinguishable at a distance. */
const CATEGORY_COLOR: Record<string, number> = {
  concurrency: 0x16a34a,
  queues: 0xd97706,
  async: 0x7c3aed,
  system: 0x0891b2,
  ddd: 0xea580c,
  clean: 0xe11d48,
};

const CATEGORY_GLYPH: Record<string, string> = {
  concurrency: '⚙',
  queues: '☰',
  async: '↻',
  system: '⬡',
  ddd: '◈',
  clean: '⌘',
};

const categoryColor = (category: string | undefined): number => CATEGORY_COLOR[category ?? ''] ?? 0x64748b;

const PORT_FILL: Record<PortId, number> = {
  in: 0x16a34a,
  out: 0x2563eb,
  fail: 0xdc2626,
  miss: 0xd97706,
  dlq: 0x7c3aed,
};

/** Counterpart actions closing an outage window (down↔up, start↔end). */
const FAULT_COUNTERPART: Partial<Record<string, string>> = {
  'service-down': 'service-up',
  'partition-start': 'partition-end',
  'replica-down': 'replica-up',
};

/** Targets with a fault in effect at virtual time `vt`: a fault is active from
 *  its `at` until the counterpart action on the same target (if any), then
 *  sticky to the end of playback. Scenario-driven — independent of the log. */
export function activeFaultTargets(faults: readonly { at: number; action: string; target: string }[], vt: number): string[] {
  const active: string[] = [];
  for (const f of faults) {
    if (vt < f.at) continue;
    const counterpart = FAULT_COUNTERPART[f.action];
    const end = counterpart
      ? faults.find((o) => o.target === f.target && o.action === counterpart && o.at > f.at)?.at
      : undefined;
    if (end === undefined || vt < end) active.push(f.target);
  }
  return active;
}

function edgeArrow(g: Graphics, x2: number, y2: number, angle: number, color: number): void {
  const len = 10;
  const spread = 0.45;
  g.poly([
    x2,
    y2,
    x2 - len * Math.cos(angle - spread),
    y2 - len * Math.sin(angle - spread),
    x2 - len * Math.cos(angle + spread),
    y2 - len * Math.sin(angle + spread),
  ]).fill(color);
}

export function CanvasHost() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  // hover tooltip (mc-20): abstraction + active profile term for the block
  // under the pointer; positioned in canvas CSS px (`ev.global` is the
  // renderer's screen space — the world camera does not affect it)
  const [tooltip, setTooltip] = useState<{ x: number; y: number; text: string } | null>(null);
  // a11y (task 84): aria-live status of the keyboard canvas path — what the
  // arrow/Enter/Delete keys just did, announced without moving focus
  const [a11yStatus, setA11yStatus] = useState('');
  // camera (task 59): mirrored into React state for the controls overlay;
  // the Pixi handlers read `viewRef` so listeners never see a stale closure
  const [view, setView] = useState<View>(IDENTITY);
  const viewRef = useRef<View>(IDENTITY);
  // task 76: the last view the auto-fit applied (open / resize). While the
  // current view is still that object the camera is auto-managed and window
  // resizes re-fit; once the user pans/zooms the view is theirs.
  const autoViewRef = useRef<View | null>(null);
  const worldRef = useRef<Container | null>(null);
  const appRef = useRef<Application | null>(null);
  const applyView = (v: View): void => {
    viewRef.current = v;
    const w = worldRef.current;
    if (w) {
      w.position.set(v.x, v.y);
      w.scale.set(v.scale, v.scale);
    }
    setView(v);
  };
  const zoomBy = (factor: number): void => {
    const app = appRef.current;
    if (!app) return;
    applyView(zoomCenter(viewRef.current, app.screen.width, app.screen.height, factor));
  };
  /** Content fit (task 76): the whole scenario in view, never magnified past
   *  1:1 — and kept at the identity camera while everything is already
   *  visible at 1:1 (the coordinate-click e2e contract). The same fit the
   *  camera opens with: ⤢ always means “show me everything”. */
  const fit = (): void => {
    const app = appRef.current;
    if (!app) return;
    const v = fitContent(app.screen.width, app.screen.height, contentRects());
    autoViewRef.current = v;
    applyView(v);
  };

  useEffect(() => {
    let disposed = false;
    let teardown: (() => void) | null = null;

    (async () => {
      // responsive host (task 59): the renderer fills the flex-grown host;
      // ResizeObserver below keeps it in sync on window resizes
      const host = hostRef.current!;
      const box = host.getBoundingClientRect();
      const app = new Application();
      await app.init({
        width: Math.max(1, Math.round(box.width)) || CANVAS_W,
        height: Math.max(1, Math.round(box.height)) || CANVAS_H,
        background: COLORS.bg,
        antialias: true,
        resizeTo: host,
      });
      if (disposed || !hostRef.current) {
        app.destroy({ removeView: true }, { children: true });
        return;
      }
      appRef.current = app;

      const canvas = app.canvas;
      canvas.style.display = 'block';
      canvas.style.touchAction = 'none';
      canvas.setAttribute('data-testid', 'canvas');
      // a11y (task 84): the canvas is a keyboard-reachable widget — role,
      // label and a tab stop on the canvas element itself; the arrow-key
      // block navigation below is what the label describes
      canvas.setAttribute('role', 'application');
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-label', t(useStore.getState().locale, 'canvas.a11yLabel'));
      hostRef.current.appendChild(canvas);

      const world = new Container();
      const edgeLayer = new Container();
      const blockLayer = new Container();
      const overlayLayer = new Container();
      app.stage.addChild(world);
      world.addChild(edgeLayer, blockLayer, overlayLayer);
      app.stage.eventMode = 'static';
      app.stage.hitArea = app.screen;
      worldRef.current = world;
      // the camera opens at the content fit (task 76) — the whole scenario is
      // visible without manual zooming. At the e2e viewport (see the
      // playwright.config.ts layout comment) every authored level is already
      // inside the canvas at 1:1, so the fit resolves to the identity camera
      // (CSS px == world px) and coordinate-based clicks keep working
      // without any reset preamble.
      fit();

      // wheel zoom to the cursor: a native non-passive listener so
      // preventDefault reliably stops the page from scrolling
      const onWheel = (e: WheelEvent): void => {
        e.preventDefault();
        applyView(zoomAt(viewRef.current, e.offsetX, e.offsetY, e.deltaY < 0 ? 1.1 : 1 / 1.1));
      };
      canvas.addEventListener('wheel', onWheel, { passive: false });
      // ---- keyboard path (a11y): arrows move the block selection, Enter
      // selects the first block, Delete/Backspace removes the selected one.
      // The hover tooltip and the aria-live status follow the keyboard focus,
      // so the information pointer hover shows is reachable without a mouse.
      const onKeyDown = (e: KeyboardEvent): void => {
        const st = useStore.getState();
        const sc = st.scenario;
        if (!sc || sc.blocks.length === 0) return;
        const ids = sc.blocks.map((b) => b.id);
        const sel = st.selection?.kind === 'block' ? st.selection.id : null;
        const idx = sel ? ids.indexOf(sel) : -1;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          // a BLOCK selection is ours to delete; an edge selection (or none)
          // stays with the workspace hotkey — let the event bubble
          if (sel) {
            e.preventDefault();
            // the workspace hotkey listens on window — keep the deletion single
            e.stopPropagation();
            const b = sc.blocks.find((bl) => bl.id === sel)!;
            setTooltip(null);
            st.deleteSelection();
            setA11yStatus(t(st.locale, 'canvas.a11yDeleted', { text: blockTooltip(st.profileId, b.type) }));
          }
          return;
        }
        let next: string | null = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = ids[(idx + 1) % ids.length];
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = ids[(idx - 1 + ids.length) % ids.length];
        else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!sel) next = ids[0];
        } else return;
        if (!next) return;
        e.preventDefault();
        st.select({ kind: 'block', id: next });
        const b = sc.blocks.find((bl) => bl.id === next)!;
        const text = blockTooltip(st.profileId, b.type);
        // the same hover tooltip, pinned at the block's screen position
        const v = viewRef.current;
        setTooltip({ x: b.x * v.scale + v.x + 14, y: b.y * v.scale + v.y + 14, text });
        setA11yStatus(t(st.locale, 'canvas.a11ySelected', { text }));
      };
      canvas.addEventListener('keydown', onKeyDown);
      const ro = new ResizeObserver(() => {
        app.resize();
        app.stage.hitArea = app.screen;
        // task 76: re-fit on window resize while the camera is still
        // auto-managed, so the scene never ends up hidden under the right
        // panel when the window narrows; a manual pan/zoom stays put (the ⤢
        // fit button is one click away).
        if (autoViewRef.current === viewRef.current) fit();
      });
      ro.observe(host);

      const rubber = new Graphics();
      const dots = new Graphics();
      const faultG = new Graphics();
      // mc-63: hover ring — one shared stroke, redrawn per frame from the
      // hovered block id (blocks move, the ring follows)
      const hoverRing = new Graphics();
      overlayLayer.addChild(rubber, dots, faultG, hoverRing);

      // mc-63: card volume — a shared vertical white→slate gradient (local
      // texture space; every card spans the same 0..BLOCK_H local height)
      const blockGradient = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 0, y: BLOCK_H } });
      blockGradient.addColorStop(0, '#ffffff');
      blockGradient.addColorStop(1, '#f1f5f9');
      const shadows = new Map<string, Graphics>();
      let hoveredId: string | null = null;
      let draggedShadowId: string | null = null;

      let drag: { id: string; dx: number; dy: number } | null = null;
      // camera pan in progress: pointer start (screen px) + camera origin
      let pan: { sx: number; sy: number; ox: number; oy: number } | null = null;
      // mc-78: pending sticker intent of an empty-canvas press — world point to
      // drop at + screen point the press started at (movement cancels it)
      let sticker: { x: number; y: number; sx: number; sy: number } | null = null;
      const cursor = { x: 0, y: 0 };
      let renderedViolations = 0;

      /** `ev.global` (renderer screen px) → world coordinates under the camera. */
      const toWorld = (ev: FederatedPointerEvent): { x: number; y: number } => world.toLocal(ev.global);

      const render = () => {
        for (const layer of [edgeLayer, blockLayer]) {
          for (const child of layer.removeChildren()) child.destroy({ children: true });
        }
        shadows.clear();
        renderedViolations = 0;
        const { scenario, selection, profileId, objectives, heat } = useStore.getState();
        if (!scenario) return;
        // mc-62 heat map: derived from the already-delivered run log — no
        // engine calls, no recomputation of the simulation
        currentHeat = heat ? blockHeat(useStore.getState().events) : null;
        const byId = new Map(scenario.blocks.map((b) => [b.id, b]));
        // check-rule report (§ 8.3 details): violating edges are highlighted
        const violating = new Set(checkViolations(objectives).map((d) => d.edgeId));

        // ---- edges: straight source-port → target-in lines + arrowhead
        for (const edge of scenario.edges) {
          const from = byId.get(edge.from.block);
          const to = byId.get(edge.to.block);
          if (!from || !to) continue;
          const p1 = portPos(from, edge.from.port);
          const p2 = portPos(to, edge.to.port);
          const selected = selection?.kind === 'edge' && selection.id === edge.id;
          const violated = violating.has(edge.id);
          if (violated) renderedViolations += 1;
          const color = selected ? COLORS.edgeSelected : violated ? COLORS.edgeViolation : COLORS.edge;
          const g = new Graphics();
          g.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y).stroke({ width: selected || violated ? 3 : 1.5, color });
          edgeArrow(g, p2.x, p2.y, Math.atan2(p2.y - p1.y, p2.x - p1.x), color);
          edgeLayer.addChild(g);
        }

        // ---- blocks + ports (visual only; hits are resolved geometrically)
        for (const b of scenario.blocks) {
          const selected = selection?.kind === 'block' && selection.id === b.id;
          const cat = categoryColor(declOf(b.type)?.category);
          const c = new Container();
          c.position.set(b.x, b.y);

          // fake soft shadow: two stacked offset round rects (no filters —
          // per-block blur filters would be too heavy for 60fps replays)
          const shadow = new Graphics();
          shadow.roundRect(0, 4, BLOCK_W, BLOCK_H, 10).fill({ color: 0x0f172a, alpha: 0.1 });
          shadow.roundRect(0, 2, BLOCK_W, BLOCK_H, 10).fill({ color: 0x0f172a, alpha: 0.08 });
          c.addChild(shadow);
          shadows.set(b.id, shadow);

          // card: vertical white→slate gradient (cheap volume) + category
          // stroke — shape is a rounded rect, but the GEOMETRY hit test
          // (blockHit) still sees the plain 120×48 rect: presentation only
          const card = new Graphics();
          card
            .roundRect(0, 0, BLOCK_W, BLOCK_H, 8)
            .fill(selected ? COLORS.blockFillSelected : blockGradient)
            .stroke({ width: selected ? 2.5 : 1.5, color: selected ? COLORS.blockStrokeSelected : cat, alpha: selected ? 1 : 0.85 });
          c.addChild(card);

          // selected glow ring (cheap: wide translucent stroke behind nothing)
          if (selected) {
            const glow = new Graphics();
            glow.roundRect(-2.5, -2.5, BLOCK_W + 5, BLOCK_H + 5, 10).stroke({ width: 4, color: COLORS.blockStrokeSelected, alpha: 0.3 });
            c.addChild(glow);
          }

          // mc-62 heat map: translucent green→red fill over the card by the
          // block's utilization share (§ 5.2); blocks that never started a
          // task keep the base look. Under capsule/label — always readable.
          const heatValue = currentHeat?.[b.id];
          if (heatValue !== undefined) {
            const heatG = new Graphics();
            heatG.roundRect(3, 3, BLOCK_W - 6, BLOCK_H - 6, 6).fill({ color: heatColor(heatValue), alpha: 0.45 });
            c.addChild(heatG);
          }

          // category capsule + glyph before the title — the at-a-distance
          // category signal (data-model § 3 categories)
          const capsule = new Graphics();
          capsule.roundRect(7, 6, 4, BLOCK_H - 12, 2).fill(cat);
          c.addChild(capsule);
          const glyph = new Text({
            text: CATEGORY_GLYPH[declOf(b.type)?.category ?? ''] ?? '',
            style: { fontFamily: 'system-ui, sans-serif', fontSize: 10, fill: cat },
          });
          glyph.anchor.set(0, 0.5);
          glyph.position.set(15, BLOCK_H / 2);
          c.addChild(glyph);

          const label = new Text({
            text: b.label ?? blockLabel(profileId, b.type),
            style: {
              fontFamily: 'system-ui, sans-serif',
              fontSize: 11,
              fill: COLORS.label,
              align: 'center',
              wordWrap: true,
              wordWrapWidth: BLOCK_W - 12,
              breakWords: true,
            },
          });
          label.anchor.set(0.5);
          label.position.set(BLOCK_W / 2 + 8, BLOCK_H / 2);
          c.addChild(label);

          const decl = declOf(b.type);
          if (decl) {
            for (const port of decl.ports) {
              const abs = portPos(b, port);
              const pg = new Graphics();
              // "jack" look: colored fill under a white ring
              pg.circle(abs.x - b.x, abs.y - b.y, 5.5).fill(PORT_FILL[port]).stroke({ width: 2, color: COLORS.portStroke });
              c.addChild(pg);
            }
          }
          blockLayer.addChild(c);
        }
      };

      // ---- single-dispatch pointer interactions (deterministic priority)
      app.stage.on('pointerdown', (ev: FederatedPointerEvent) => {
        // middle button pans from anywhere, even over blocks and edges
        if (ev.button === 1) {
          pan = { sx: ev.global.x, sy: ev.global.y, ox: viewRef.current.x, oy: viewRef.current.y };
          return;
        }
        const st = useStore.getState();
        const sc = st.scenario;
        if (!sc) return;
        const pt = toWorld(ev);
        const hitPort = portHit(sc.blocks, pt, (type) => declOf(type)?.ports ?? []);
        if (hitPort) {
          if (hitPort.port === 'out') {
            // task 77: the rubber band starts at the out-port — seed the
            // cursor at the port center so it never stretches to the world
            // origin (0, 0) before the gesture's first pointermove
            const from = sc.blocks.find((b) => b.id === hitPort.blockId);
            if (from) {
              const p = portPos(from, 'out');
              cursor.x = p.x;
              cursor.y = p.y;
            }
            st.startWire(hitPort.blockId);
          } else if (hitPort.port === 'in' && st.pendingWire && st.pendingWire.blockId !== hitPort.blockId) {
            st.completeWire(hitPort.blockId);
          } else {
            st.select({ kind: 'block', id: hitPort.blockId });
          }
          return;
        }
        const byId = new Map(sc.blocks.map((b) => [b.id, b]));
        const hitEdge = edgeHit(sc.edges, byId, pt);
        if (hitEdge) {
          st.select({ kind: 'edge', id: hitEdge });
          return;
        }
        const blockId = blockHit(sc.blocks, pt);
        if (blockId) {
          // task 77: starting a drag supersedes a pending wire gesture —
          // otherwise the wire would survive the drag and complete later
          st.cancelWire();
          // mc-60: the whole drag collapses into one undo step
          useStore.getState().beginEdit();
          const b = byId.get(blockId)!;
          st.select({ kind: 'block', id: blockId });
          drag = { id: blockId, dx: pt.x - b.x, dy: pt.y - b.y };
          return;
        }
        // mc-78: the empty-space left drag is ALWAYS the pan gesture — the
        // base canvas gesture is never taken away, Storm or not. The sticker
        // mode (Storm, announced by the on-canvas indicator) claims only a
        // plain click — press + release without a drag past CLICK_DRAG_PX,
        // decided on pointerup — so pan attempts never litter the scene
        // (each stray sticker used to be its own undo step).
        sticker = st.storm && !st.pendingWire ? { x: pt.x, y: pt.y, sx: ev.global.x, sy: ev.global.y } : null;
        st.select(null);
        st.cancelWire();
        // empty left-drag pans the camera
        pan = { sx: ev.global.x, sy: ev.global.y, ox: viewRef.current.x, oy: viewRef.current.y };
      });
      app.stage.on('pointermove', (ev: FederatedPointerEvent) => {
        // the rubber band is drawn inside the world container — track the
        // cursor in world coordinates (screen px == world px only while the
        // camera sits at identity)
        const wpt = toWorld(ev);
        cursor.x = wpt.x;
        cursor.y = wpt.y;
        if (pan) {
          setTooltip(null);
          // mc-78: any real movement turns the gesture into a pan — the click
          // that would drop a sticker dies with it
          if (sticker && Math.hypot(ev.global.x - sticker.sx, ev.global.y - sticker.sy) > CLICK_DRAG_PX) sticker = null;
          applyView({ scale: viewRef.current.scale, x: pan.ox + (ev.global.x - pan.sx), y: pan.oy + (ev.global.y - pan.sy) });
          return;
        }
        if (drag) {
          setTooltip(null);
          const pt = toWorld(ev);
          // clamped to the world on all sides — a block can never be parked
          // outside the 1280×800 scene (task 59)
          useStore.getState().moveBlock(
            drag.id,
            Math.min(Math.max(0, Math.round(pt.x - drag.dx)), CANVAS_W - BLOCK_W),
            Math.min(Math.max(0, Math.round(pt.y - drag.dy)), CANVAS_H - BLOCK_H),
          );
          return;
        }
        // hover tooltip: abstraction + profile term of the block under the pointer
        const sc = useStore.getState().scenario;
        if (!sc) return;
        const hit = blockHit(sc.blocks, toWorld(ev));
        hoveredId = hit;
        if (!hit) {
          setTooltip(null);
          return;
        }
        const b = sc.blocks.find((bl) => bl.id === hit)!;
        // mc-62: in heat mode the tooltip carries the block's utilization
        const util = currentHeat !== null && hit in currentHeat
          ? t(useStore.getState().locale, 'canvas.util', { percent: Math.round(currentHeat[hit] * 100) })
          : '';
        setTooltip({ x: ev.global.x + 14, y: ev.global.y + 14, text: blockTooltip(useStore.getState().profileId, b.type) + util });
      });
      app.stage.on('pointerleave', () => {
        hoveredId = null;
        setTooltip(null);
      });
      const endDrag = () => {
        drag = null;
        pan = null;
        sticker = null;
        useStore.getState().commitEdit();
      };
      // mc-78: a sticker drops on the RELEASE of a plain click (press + release
      // without a drag past CLICK_DRAG_PX) while the sticker mode is armed —
      // the explicit action the on-canvas indicator announces. A release
      // outside the stage is not a canvas click and drops nothing.
      app.stage.on('pointerup', () => {
        if (sticker) {
          const st = useStore.getState();
          if (st.storm && !st.pendingWire) st.stormPlace(sticker.x, sticker.y);
        }
        endDrag();
      });
      app.stage.on('pointerupoutside', endDrag);

      // ---- per-frame: playback dots + fault highlights + pending-wire rubber band
      app.ticker.add(() => {
        playback.tick(app.ticker.deltaMS);
        // the replay completing (or stepping to the end of the log) flips
        // playback.playing — mirror it so the RunControls Play/Pause label
        // does not drift out of sync with the controller
        if (useStore.getState().playing !== playback.playing) {
          useStore.setState({ playing: playback.playing });
        }
        dots.clear();
        for (const d of playback.dots()) {
          dots.circle(d.x, d.y, 4).fill(COLORS.dot);
        }
        faultG.clear();
        const { pendingWire, scenario, diagnostics } = useStore.getState();
        if (scenario) {
          for (const id of activeFaultTargets(scenario.faults, playback.virtualTime)) {
            const b = scenario.blocks.find((bl) => bl.id === id);
            if (!b) continue;
            faultG.rect(b.x - 3, b.y - 3, BLOCK_W + 6, BLOCK_H + 6).stroke({ width: 2.5, color: COLORS.faultStroke, alpha: 0.9 });
          }
          // task 74 DoD 1: after a deadlock final the wait-for cycle highlights
          // — its resource blocks (edge blockId) and any participant that is a
          // block — complementing the RunInspector participant list
          const deadlock = diagnostics?.deadlock;
          if (deadlock) {
            const ids = new Set([...deadlock.waitForEdges.map((e) => e.blockId), ...deadlock.participants]);
            for (const id of ids) {
              const b = scenario.blocks.find((bl) => bl.id === id);
              if (!b) continue;
              faultG.rect(b.x - 3, b.y - 3, BLOCK_W + 6, BLOCK_H + 6).stroke({ width: 2.5, color: COLORS.deadlockStroke, alpha: 0.9 });
            }
          }
        }
        rubber.clear();
        if (pendingWire && scenario) {
          const from = scenario.blocks.find((b) => b.id === pendingWire.blockId);
          if (from) {
            const p = portPos(from, 'out');
            rubber.moveTo(p.x, p.y).lineTo(cursor.x, cursor.y).stroke({ width: 2, color: COLORS.wire });
          }
        }
        // mc-63 hover: accent ring around the block under the cursor
        // (suppressed while dragging — the dragged card carries its own lift)
        hoverRing.clear();
        const hovered = hoveredId && !drag ? scenario?.blocks.find((bl) => bl.id === hoveredId) : undefined;
        if (hovered) {
          hoverRing
            .roundRect(hovered.x - 2, hovered.y - 2, BLOCK_W + 4, BLOCK_H + 4, 10)
            .stroke({ width: 2, color: COLORS.blockStrokeSelected, alpha: 0.9 });
        }
        // mc-63 drag: the dragged card's shadow deepens — "lifted card" effect;
        // only the two affected shadows are redrawn on drag start/end
        const dragId = drag?.id ?? null;
        if (dragId !== draggedShadowId) {
          for (const id of [draggedShadowId, dragId]) {
            const sh = id ? shadows.get(id) : undefined;
            if (!sh) continue;
            sh.clear();
            if (id === dragId) {
              sh.roundRect(0, 8, BLOCK_W, BLOCK_H, 10).fill({ color: 0x0f172a, alpha: 0.14 });
              sh.roundRect(0, 5, BLOCK_W, BLOCK_H, 10).fill({ color: 0x0f172a, alpha: 0.11 });
            } else {
              sh.roundRect(0, 4, BLOCK_W, BLOCK_H, 10).fill({ color: 0x0f172a, alpha: 0.1 });
              sh.roundRect(0, 2, BLOCK_W, BLOCK_H, 10).fill({ color: 0x0f172a, alpha: 0.08 });
            }
          }
          draggedShadowId = dragId;
        }
      });

      // ---- re-render scene on state changes (run reports re-style edges)
      let prevScenario: unknown;
      let prevHeat: unknown;
      let currentHeat: Record<string, number> | null = null;
      let prevSelection: unknown;
      let prevWire: unknown;
      let prevProfile: unknown;
      let prevObjectives: unknown;
      let prevRoute: unknown = useStore.getState().route;
      let prevLocale = useStore.getState().locale;
      const sync = () => {
        const s = useStore.getState();
        // task 76: a scenario load that does not remount the canvas (import/
        // share/open while the workspace stays up) re-fits — “on open”
        // semantics; scenario EDITS keep the camera
        if (s.route !== prevRoute) {
          prevRoute = s.route;
          fit();
        }
        // a11y: the canvas label follows a live UI-locale switch
        if (s.locale !== prevLocale) {
          prevLocale = s.locale;
          canvas.setAttribute('aria-label', t(s.locale, 'canvas.a11yLabel'));
        }
        if (
          s.scenario !== prevScenario ||
          s.selection !== prevSelection ||
          s.pendingWire !== prevWire ||
          s.profileId !== prevProfile ||
          s.objectives !== prevObjectives ||
          s.heat !== prevHeat
        ) {
          prevScenario = s.scenario;
          prevSelection = s.selection;
          prevWire = s.pendingWire;
          prevProfile = s.profileId;
          prevObjectives = s.objectives;
          prevHeat = s.heat;
          render();
        }
      };
      const unsubscribe = useStore.subscribe(sync);
      render();

      // debug/e2e helper: counts of rendered Pixi nodes vs scenario graph
      (window as unknown as Record<string, unknown>).__praxis = {
        renderedBlocks: () => blockLayer.children.length,
        scenarioBlocks: () => useStore.getState().scenario?.blocks.length ?? 0,
        scenarioEdges: () => useStore.getState().scenario?.edges.length ?? 0,
        blocksOrder: () => useStore.getState().scenario?.blocks.map((b) => b.id) ?? [],
        // effective run seed — `scenario.seed ?? seed` (store.run resolution)
        seed: () => useStore.getState().scenario?.seed ?? useStore.getState().seed,
        edgeList: () => useStore.getState().scenario?.edges.map((e) => ({ from: e.from.block, to: e.to.block })) ?? [],
        // mc-60: undo/redo stack sizes + open-gesture flag
        history: () => {
          const s = useStore.getState();
          return { undo: s.undoStack.length, redo: s.redoStack.length, gesture: s.gestureBefore !== null };
        },
        pendingWire: () => useStore.getState().pendingWire,
        // task 77: the pending-wire rubber band as the ticker draws it —
        // `from` is the out-port center, `to` the live cursor (world coords);
        // e2e asserts the band starts at the port, never at the world origin
        rubberBand: () => {
          const s = useStore.getState();
          const from = s.pendingWire ? s.scenario?.blocks.find((b) => b.id === s.pendingWire!.blockId) : undefined;
          return s.pendingWire && from ? { from: portPos(from, 'out'), to: { x: cursor.x, y: cursor.y } } : null;
        },
        selection: () => useStore.getState().selection,
        // mc-62 heat map: current per-block utilization overlay (null = off)
        heat: () => currentHeat,
        // run summary metrics (engine § 5.2), e.g. completed_tasks after a run
        metrics: () => useStore.getState().metrics,
        // playback replay state (§ 6.1): dot positions on the canvas and the
        // replay's current virtual time — e2e observes the animation here
        dots: () => playback.dots(),
        virtualTime: () => playback.virtualTime,
        // a placed block's effective params (catalog defaults + sandbox edits)
        blockParams: (id: string) => useStore.getState().scenario?.blocks.find((b) => b.id === id)?.params ?? null,
        faultActive: () => {
          const s = useStore.getState();
          return s.scenario ? activeFaultTargets(s.scenario.faults, playback.virtualTime) : [];
        },
        // check-rule report (§ 8.3 details): violating edge ids from the store
        // vs how many of them the canvas actually renders with the highlight
        violatingEdges: () => checkViolations(useStore.getState().objectives).map((d) => d.edgeId),
        renderedViolatingEdges: () => renderedViolations,
        blockPos: (id: string) => {
          const b = useStore.getState().scenario?.blocks.find((bl) => bl.id === id);
          return b ? { x: b.x, y: b.y } : null;
        },
        // task 83: the hints.ts pack seam (registerLevelHints) — e2e registers
        // pack-level hints at runtime the same way a loaded pack's UI does
        registerLevelHints,
        // camera (task 59): current view, identity reset and content fit for
        // e2e — coordinate clicks assume the identity camera
        view: () => viewRef.current,
        resetView: () => applyView(IDENTITY),
        fitView: () => fit(),
      };

      teardown = () => {
        ro.disconnect();
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('keydown', onKeyDown);
        unsubscribe();
        // a drag cut short by unmount still leaves at most one history entry
        useStore.getState().commitEdit();
        app.destroy({ removeView: true }, { children: true });
        appRef.current = null;
        worldRef.current = null;
      };
    })();

    return () => {
      disposed = true;
      teardown?.();
      teardown = null;
    };
  }, []);

  const heatOn = useStore((s) => s.heat);
  // task 79: the heat overlay derives from the run log — stale once the
  // scenario is edited under that run
  const heatStale = useStore((s) => s.resultsStale);
  const toggleHeat = useStore((s) => s.toggleHeat);
  // mc-78: the sticker mode announces itself on the canvas — a dedicated
  // placement mode only counts as explicit if it is VISIBLE while it is armed
  const stormOn = useStore((s) => s.storm);
  const ct = useT();
  return (
    <div id="canvas-host" ref={hostRef} className="canvas-host">
      <div className="canvas-controls" data-testid="canvas-controls">
        <button
          type="button"
          data-testid="heat-toggle"
          aria-pressed={heatOn}
          title={ct('canvas.heatTitle')}
          onClick={toggleHeat}
        >
          {ct('canvas.heat')}
        </button>
        <button type="button" aria-label={ct('canvas.zoomIn')} data-testid="zoom-in" onClick={() => zoomBy(1.25)}>
          +
        </button>
        <button type="button" aria-label={ct('canvas.zoomOut')} data-testid="zoom-out" onClick={() => zoomBy(1 / 1.25)}>
          −
        </button>
        <button type="button" aria-label={ct('canvas.fit')} data-testid="zoom-fit" onClick={fit}>
          ⤢
        </button>
        <button type="button" aria-label={ct('canvas.reset')} data-testid="zoom-reset" onClick={() => applyView(IDENTITY)}>
          1:1
        </button>
        <span className="canvas-zoom" data-testid="zoom-level">
          {Math.round(view.scale * 100)}%
        </span>
        {heatOn && (
          <span className="heat-legend" data-testid="heat-legend" data-stale={String(heatStale)}>
            <span>{ct('canvas.idle')}</span>
            <span className="heat-legend-bar" aria-hidden="true" />
            <span>{ct('canvas.hot')}</span>
          </span>
        )}
      </div>
      {/* mc-78: the pan cheat-sheet is always on screen (LMB drag, middle
          button, wheel) and the armed sticker mode shows its own indicator.
          `pointer-events: none` (like the tooltip below) is load-bearing: the
          overlay must never eat a canvas gesture. */}
      <div className="canvas-hints">
        <div className="pan-hint" data-testid="pan-hint">
          {ct('canvas.panHint')}
        </div>
        {stormOn && (
          <div className="storm-indicator" data-testid="storm-indicator">
            <strong>✎ {ct('canvas.stormBadge')}</strong>
            <span className="muted">{ct('canvas.stormHint')}</span>
          </div>
        )}
      </div>
      {tooltip && (
        <div className="block-tooltip" data-testid="block-tooltip" style={{ left: tooltip.x, top: tooltip.y }}>
          {tooltip.text}
        </div>
      )}
      {/* a11y (task 84): keyboard/screen-reader status of the canvas path */}
      <div className="sr-only" role="status" data-testid="canvas-a11y-status">
        {a11yStatus}
      </div>
    </div>
  );
}
