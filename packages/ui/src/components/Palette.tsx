// Palette sidebar — one add-block button per allowed block type of the open
// workspace (data-model § 6 rule 5, § 12): a level offers the union of its
// track's palettes from the loaded CONTENT (core palettes + loaded pack
// palettes), the sandbox offers mode → categories (§ 2/§ 6) plus the union of
// the loaded packs' palettes (see palette.ts).
// Under an active language profile (§ 9) the button shows the profile term and
// the tooltip names the abstraction with the term and hint (glossary § 2).
// A glossary term pick (mc-21) highlights the related buttons and dims the rest.
import type { BlockDecl } from '@praxis/schema';
import { useStore } from '../store';
import { paletteBlockDecl, workspacePaletteTypes } from '../palette';
import { BLOCK_ABSTRACTION, blockLabel, blockTooltip } from '../profiles';
import { useT } from '../i18n';

export function Palette() {
  const t = useT();
  const addBlock = useStore((s) => s.addBlock);
  const profileId = useStore((s) => s.profileId);
  const paletteHit = useStore((s) => s.paletteHit);
  const scenario = useStore((s) => s.scenario);
  // re-render on pack import/removal — the palette reads CONTENT at render
  useStore((s) => s.contentVersion);
  const allowed = workspacePaletteTypes(scenario)
    .map((type) => paletteBlockDecl(type))
    .filter((b): b is BlockDecl => b !== undefined);
  const anyHit = allowed.some((b) => BLOCK_ABSTRACTION[b.id] === paletteHit);
  return (
    <nav className="palette" aria-label={t('palette.label')}>
      <h3>{t('palette.title')}</h3>
      {allowed.map((b) => {
        const hit = BLOCK_ABSTRACTION[b.id] === paletteHit;
        // catalog hint pair (EN + RU, mc-38) plus the profile term line under an active profile
        const title = [b.doc, b.docRu, blockTooltip(profileId, b.id)].filter(Boolean).join('\n');
        return (
          <button
            key={b.id}
            data-testid={`palette-${b.id}`}
            className={hit ? 'palette-hit' : anyHit ? 'palette-dim' : undefined}
            onClick={() => addBlock(b.id)}
            title={title}
          >
            {blockLabel(profileId, b.id)}
          </button>
        );
      })}
      {/* port names `out`/`in` are ids — only the words around them translate */}
      <p className="palette-hint">
        {t('palette.hint1')} <b>out</b> {t('palette.hint2')} <b>in</b> {t('palette.hint3')}
      </p>
    </nav>
  );
}
