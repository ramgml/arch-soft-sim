// Library — one card per loaded track listing its levels, plus the Sandbox card.
import { CONTENT } from '../content';
import { useStore } from '../store';

export function Library() {
  const openLevel = useStore((s) => s.openLevel);
  const openSandbox = useStore((s) => s.openSandbox);
  const openGlossary = useStore((s) => s.openGlossary);
  return (
    <div className="library">
      <div className="toolbar">
        <h1>Praxis — Architecture &amp; Software Simulation</h1>
        <button data-testid="open-glossary" onClick={openGlossary}>
          Glossary
        </button>
      </div>
      <p className="muted">Build block graphs, run the deterministic simulation, hit the objectives.</p>
      {[...CONTENT.tracks.values()].map((track) => (
        <section key={track.metadata.id} className="card" data-testid={`track-${track.metadata.id}`}>
          <h2>{track.metadata.title}</h2>
          {track.metadata.titleRu && <p className="muted">{track.metadata.titleRu}</p>}
          <ul className="level-list">
            {track.levels.map((levelId) => {
              const level = CONTENT.levels.get(levelId);
              return (
                <li key={levelId}>
                  <button data-testid={`level-${levelId}`} onClick={() => openLevel(levelId)}>
                    {level ? level.metadata.title : levelId}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <section
        className="card clickable"
        data-testid="sandbox-card"
        onClick={openSandbox}
        role="button"
        aria-label="Open sandbox"
      >
        <h2>Sandbox</h2>
        <p className="muted">Free building: define your own parameters and objectives, wire blocks, run.</p>
        <button onClick={openSandbox}>Open sandbox</button>
      </section>
    </div>
  );
}
