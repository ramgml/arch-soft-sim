// Palette sidebar — one add-block button per allowed block type for the
// scenario mode (data-model § 6 mode → categories table over the 20 core types).
// Under an active language profile (§ 9) the button shows the profile term and
// the tooltip names the abstraction with the term and hint (glossary § 2).
import { CORE_BLOCKS, MODE_CATEGORIES } from '@praxis/schema';
import { useStore } from '../store';
import { blockLabel, blockTooltip } from '../profiles';

export function Palette({ mode }: { mode: string }) {
  const addBlock = useStore((s) => s.addBlock);
  const profileId = useStore((s) => s.profileId);
  const categories = MODE_CATEGORIES[mode] ?? [];
  const allowed = CORE_BLOCKS.filter((b) => categories.includes(b.category));
  return (
    <nav className="palette" aria-label="Block palette">
      <h3>Blocks</h3>
      {allowed.map((b) => (
        <button key={b.id} data-testid={`palette-${b.id}`} onClick={() => addBlock(b.id)} title={blockTooltip(profileId, b.id)}>
          {blockLabel(profileId, b.id)}
        </button>
      ))}
      <p className="palette-hint">
        Click a block to add it. Click an <b>out</b> port, then an <b>in</b> port to wire. Drag to move. Del removes selection.
      </p>
    </nav>
  );
}
