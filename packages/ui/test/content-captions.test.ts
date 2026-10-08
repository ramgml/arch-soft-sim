// Content-caption parity (task DoD 3, «Инспектор/подписи параметров локализованы
// en+ru» + «сабтайтл трека не дублирует чужую локаль»): the Inspector renders
// `parameters[]` captions and the Library renders the track subtitle strictly
// per active locale, so the bundled content must carry BOTH halves of every
// pair — `label`/`labelRu` on scenario parameters, `description`/`descriptionRu`
// on Track manifests. A missing half would either fall back to the other
// locale's text (params) or drop the subtitle entirely (tracks) — both are
// authoring defects this test pins.
import { describe, expect, it } from 'vitest';
import { CONTENT } from '../src/content';

describe('bundled content captions are en+ru pairs', () => {
  it('every scenario parameter carries label + labelRu (distinct texts)', () => {
    let seen = 0;
    for (const [id, level] of CONTENT.levels) {
      for (const p of level.parameters) {
        seen++;
        expect(p.label.trim(), `${id}#${p.id}: label non-empty`).toBeTruthy();
        expect(p.labelRu?.trim(), `${id}#${p.id}: labelRu non-empty`).toBeTruthy();
        expect(p.labelRu, `${id}#${p.id}: labelRu is a translation, not a copy`).not.toBe(p.label);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('every Track manifest carries description + descriptionRu (distinct texts)', () => {
    expect(CONTENT.tracks.size).toBeGreaterThan(0);
    for (const [id, track] of CONTENT.tracks) {
      expect(track.metadata.description?.trim(), `${id}: description non-empty`).toBeTruthy();
      expect(track.metadata.descriptionRu?.trim(), `${id}: descriptionRu non-empty`).toBeTruthy();
      expect(track.metadata.descriptionRu, `${id}: descriptionRu is a translation, not a copy`).not.toBe(
        track.metadata.description,
      );
    }
  });

  it('the ru half of every pair is actually Russian (Cyrillic in)', () => {
    const cyrillic = /[А-Яа-яЁё]/;
    for (const [id, level] of CONTENT.levels) {
      for (const p of level.parameters) {
        if (p.labelRu) expect(p.labelRu, `${id}#${p.id}: labelRu`).toMatch(cyrillic);
      }
    }
    for (const [id, track] of CONTENT.tracks) {
      if (track.metadata.descriptionRu) expect(track.metadata.descriptionRu, `${id}: descriptionRu`).toMatch(cyrillic);
    }
  });
});
