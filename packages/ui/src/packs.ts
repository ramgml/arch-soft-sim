// ExtensionPack import & persistence (data-model § 8) — user packs arrive as
// uploaded documents (Library file picker or drag-and-drop), are classified
// onto the § 1 pack layout (classifyPackDocuments) and validated by the schema
// loader (loadContent → loadPacks). Import is atomic: any finding rejects the
// pack and neither the registry nor the persisted state changes. Installed
// packs persist in localStorage (the `praxis.sandbox.v1` precedent) and
// re-register on every page load; removal persists too (a tombstone keeps a
// removed bundled pack out after reload).
import { classifyPackDocuments, finding, loadContent, unpackNpmPack, validateScenario } from '@praxis/schema';
import type { ContentFile, Finding, LoadedContent, PackDocument } from '@praxis/schema';
import { BASE_FILES, applyContent } from './content';

export const PACKS_KEY = 'praxis.packs.v1';

/** One installed pack: its uploaded documents as `packs/<packId>/…` files. */
export interface InstalledPack {
  packId: string;
  files: ContentFile[];
  /** Quarantine mark (mc-51): the pack failed its boot-time registration — the files stay persisted, only loading is withheld. */
  broken?: boolean;
  /** Why the pack is quarantined — shown in the Library panel; also the recovery hint (re-import or remove). */
  findings?: Finding[];
}

/** Persisted pack state: installed packs + tombstones for deleted bundled packs. */
export interface PacksState {
  installed: InstalledPack[];
  /** `packId`s of bundled `content/packs/` packs the user removed — kept out of the registry. */
  removed: string[];
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function safeStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function emptyPacksState(): PacksState {
  return { installed: [], removed: [] };
}

/** Tolerant reader — corrupted or outdated payloads degrade to an empty state. */
export function readPacksState(storage: StorageLike | null): PacksState {
  if (!storage) return emptyPacksState();
  try {
    const raw = storage.getItem(PACKS_KEY);
    if (!raw) return emptyPacksState();
    const doc = JSON.parse(raw) as { installed?: unknown; removed?: unknown };
    const installed: InstalledPack[] = [];
    for (const entry of Array.isArray(doc.installed) ? doc.installed : []) {
      const e = entry as { packId?: unknown; files?: unknown; broken?: unknown; findings?: unknown };
      if (typeof e.packId !== 'string' || !Array.isArray(e.files)) continue;
      const files: ContentFile[] = [];
      for (const f of e.files) {
        const file = f as { path?: unknown; text?: unknown };
        if (typeof file.path === 'string' && typeof file.text === 'string') files.push({ path: file.path, text: file.text });
      }
      const pack: InstalledPack = { packId: e.packId, files };
      if (e.broken === true) {
        pack.broken = true;
        // stored only next to `broken` — the Library panel reads them for the
        // quarantine reason; malformed entries degrade to a bare broken mark
        if (Array.isArray(e.findings)) {
          pack.findings = e.findings.filter(
            (f): f is Finding =>
              typeof f === 'object' && f !== null && typeof (f as Finding).path === 'string' && typeof (f as Finding).rule === 'string' && typeof (f as Finding).message === 'string',
          );
        }
      }
      installed.push(pack);
    }
    const removed = (Array.isArray(doc.removed) ? doc.removed : []).filter((x): x is string => typeof x === 'string');
    return { installed, removed };
  } catch {
    return emptyPacksState();
  }
}

export function writePacksState(storage: StorageLike | null, state: PacksState): void {
  if (!storage) return;
  try {
    storage.setItem(PACKS_KEY, JSON.stringify(state));
  } catch {
    // storage full/unavailable — keep the session usable
  }
}

/** The parts of an upload the import path needs (browser `File` conforms). */
export interface UploadFile {
  name: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Result of reading an upload batch: the documents plus per-file read
 *  failures (task 83 #4) as `pack-read` findings — reading never throws, so a
 *  corrupt `.tgz` or a runtime without `DecompressionStream` cannot die
 *  silently in the console; the import pipeline surfaces the findings. */
export interface PackReadResult {
  docs: PackDocument[];
  findings: Finding[];
}

/**
 * Uploads → pack documents: an `.tgz`/`.tar.gz` npm pack tarball unpacks to the
 * same flat document list as loose files (Phase 4 npm distribution — the built
 * tarball installs without a CDN, architecture § 5). A file that cannot be
 * read (bad gzip bytes, no `DecompressionStream`, an unreadable `File`) yields
 * a `pack-read` finding instead of rejecting the whole batch.
 */
export async function documentsOf(files: readonly UploadFile[]): Promise<PackReadResult> {
  const docs: PackDocument[] = [];
  const findings: Finding[] = [];
  for (const file of files) {
    try {
      if (/\.(?:tgz|tar\.gz)$/i.test(file.name)) {
        docs.push(...(await unpackNpmPack(new Uint8Array(await file.arrayBuffer()))));
      } else {
        docs.push({ name: file.name, text: await file.text() });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message || err.name : String(err);
      findings.push(finding(file.name, 'pack-read', message));
    }
  }
  return { docs, findings };
}

/** `packs/<packId>/…` → packId; core content → null. */
function packIdOf(path: string): string | null {
  return path.startsWith('packs/') ? path.split('/')[1] ?? null : null;
}

/** Base minus packs removed or replaced by an install. */
function baseFiles(base: readonly ContentFile[], state: PacksState): ContentFile[] {
  const dropped = new Set([...state.removed, ...state.installed.map((p) => p.packId)]);
  return base.filter((f) => {
    const id = packIdOf(f.path);
    return id === null || !dropped.has(id);
  });
}

/** Base minus packs removed or replaced by an install, plus the installed pack files. */
export function effectiveFiles(base: readonly ContentFile[], state: PacksState): ContentFile[] {
  const files = baseFiles(base, state);
  for (const pack of state.installed) files.push(...pack.files);
  return files;
}

export interface RebuildResult {
  content?: LoadedContent;
  state: PacksState;
  findings: Finding[];
}

/**
 * Rebuilds the whole registry from base + installed packs. Installed packs
 * register one at a time in install order (= topological order — a pack can
 * only install after its `requiresPack` dependencies, § 8). A pack that no
 * longer loads is **quarantined**, not deleted (mc-51): the entry keeps its
 * files and carries `broken: true` + the findings — uploaded bytes are often
 * the only copy. Dependents of a quarantined pack quarantine too (their
 * `requiresPack` does not resolve), with their files preserved, so re-import
 * of the failed pack heals the whole chain on the next rebuild. A base/core
 * load failure is nobody's pack fault — the state comes back untouched.
 */
export function rebuildRegistry(base: readonly ContentFile[], state: PacksState): RebuildResult {
  const findings: Finding[] = [];
  let files = baseFiles(base, state);
  const first = loadContent(files);
  findings.push(...first.findings);
  if (!first.content) return { state, findings };
  let content = first.content;
  const kept: InstalledPack[] = [];
  for (const pack of state.installed) {
    const res = loadContent([...files, ...pack.files]);
    if (!res.content) {
      findings.push(...res.findings);
      kept.push({ ...pack, broken: true, findings: res.findings });
      continue;
    }
    // loads again → quarantine clears (dependency re-imported, skew fixed)
    kept.push({ packId: pack.packId, files: pack.files });
    files = [...files, ...pack.files];
    content = res.content;
  }
  return { content, state: { installed: kept, removed: state.removed }, findings };
}

/** Re-registers persisted packs before first render; returns the load findings. */
export function restoreInstalledPacks(storage: StorageLike | null = safeStorage()): Finding[] {
  const state = readPacksState(storage);
  if (state.installed.length === 0 && state.removed.length === 0) return [];
  const res = rebuildRegistry(BASE_FILES, state);
  if (res.content) applyContent(res.content);
  // persist whenever the derived state differs — quarantines, heals, anything;
  // file bytes are never dropped here (mc-51: restore must not erase packs)
  if (JSON.stringify(res.state) !== JSON.stringify(state)) writePacksState(storage, res.state);
  return res.findings;
}

/** Installed packs currently quarantined — the Library panel's broken list. */
export function quarantinedPacks(storage: StorageLike | null = safeStorage()): InstalledPack[] {
  return readPacksState(storage).installed.filter((p) => p.broken === true);
}

export interface PackImportResult {
  ok: boolean;
  packId: string | null;
  /** Unchanged input state when `ok` is false — nothing is registered (§ 8). */
  state: PacksState;
  content?: LoadedContent;
  findings: Finding[];
}

/**
 * § 8 runtime import: classify the uploaded documents, then register the pack
 * against the already-loaded content (`loadedPacks` = registered pack ids).
 * Atomic: on any finding nothing is registered and `state` comes back
 * unchanged. "A loaded pack cannot be displaced" — an id conflict rejects the
 * new pack (loaded content wins).
 */
export function importPack(
  docs: readonly PackDocument[],
  base: readonly ContentFile[],
  state: PacksState,
  loadedPacks: ReadonlySet<string>,
): PackImportResult {
  const classified = classifyPackDocuments(docs);
  const findings = [...classified.findings];
  const packId = classified.packId;
  const fail = (): PackImportResult => ({ ok: false, packId, state, findings });
  if (findings.some((f) => f.severity === 'error') || packId === null) return fail();
  const files = classified.files.map((f) => ({ path: `packs/${packId}/${f.path}`, text: f.text }));
  // A quarantined entry may be displaced by a re-import (mc-51 recovery path):
  // it contributes nothing to the registry, so replacing it in place cannot
  // displace loaded content. A healthy loaded pack still cannot.
  const existing = state.installed.find((p) => p.packId === packId);
  if (loadedPacks.has(packId) || (existing !== undefined && existing.broken !== true)) {
    findings.push(finding('pack.yaml', 'id-uniqueness', `pack "${packId}" is already loaded — a loaded pack cannot be displaced (§ 8)`));
    return fail();
  }
  const installed = existing
    ? state.installed.map((p) => (p === existing ? { packId, files } : p))
    : [...state.installed, { packId, files }];
  const candidate: PacksState = { installed, removed: state.removed };
  const res = rebuildRegistry(base, candidate);
  findings.push(...res.findings);
  // quarantined again (bad re-import bytes) → nothing changed: the old
  // quarantine, with its original findings, stays in place (§ 8 atomicity)
  const registered = res.content !== undefined && res.state.installed.some((p) => p.packId === packId && p.broken !== true);
  if (!registered || !res.content) return fail();

  // § 8: "Pack files additionally pass the validation rules of § 6" — level
  // graphs validate against the rebuilt context; errors reject the pack too.
  const levelFindings: Finding[] = [];
  for (const [id, level] of res.content.levels) {
    if (!id.startsWith(`${packId}/`)) continue;
    levelFindings.push(...validateScenario(level, res.content.ctx).map((f) => ({ ...f, path: `${id}: ${f.path}` })));
  }
  findings.push(...levelFindings);
  if (levelFindings.some((f) => f.severity === 'error')) return fail();

  return { ok: true, packId, state: res.state, content: res.content, findings };
}

export interface PackRemovalResult {
  ok: boolean;
  state: PacksState;
  content?: LoadedContent;
  findings: Finding[];
}

/**
 * Removes a pack from the registry and persists the removal: installed packs
 * are uninstalled, bundled packs get a tombstone so they stay out after reload.
 */
export function uninstallPack(packId: string, base: readonly ContentFile[], state: PacksState): PackRemovalResult {
  const bundled = base.some((f) => packIdOf(f.path) === packId);
  const installed = state.installed.some((p) => p.packId === packId);
  if (!bundled && !installed) {
    return {
      ok: false,
      state,
      findings: [finding(`packs/${packId}/pack.yaml`, 'schema', `pack "${packId}" is not registered`)],
    };
  }
  const next: PacksState = {
    installed: state.installed.filter((p) => p.packId !== packId),
    removed: bundled && !state.removed.includes(packId) ? [...state.removed, packId] : state.removed,
  };
  const res = rebuildRegistry(base, next);
  return { ok: res.content !== undefined, state: res.content !== undefined ? res.state : state, content: res.content, findings: res.findings };
}
