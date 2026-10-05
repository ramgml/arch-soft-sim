// Palette sidebar — one add-block button per allowed block type for the
// scenario mode (data-model § 6 mode → categories table over the 20 core types).
import { CORE_BLOCKS, MODE_CATEGORIES } from '@praxis/schema';
import { useStore } from '../store';

export function Palette({ mode }: { mode: string }) {
  const addBlock = useStore((s) => s.addBlock);
  const categories = MODE_CATEGORIES[mode] ?? [];
  const allowed = CORE_BLOCKS.filter((b) => categories.includes(b.category));
  return (
    <nav className="palette" aria-label="Block palette">
      <h3>Blocks</h3>
      {allowed.map((b) => (
        <button key={b.id} data-testid={`palette-${b.id}`} onClick={() => addBlock(b.id)} title={`Add ${b.id}`}>
          {b.id}
        </button>
      ))}
      <p className="palette-hint">
        Click a block to add it. Click an <b>out</b> port, then an <b>in</b> port to wire. Drag to move. Del removes selection.
      </p>
    </nav>
  );
}
