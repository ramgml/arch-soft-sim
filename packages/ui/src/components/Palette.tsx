/**
 * Palette component — block type palette for drag-and-drop.
 *
 * Shows available blocks for the current mode, grouped by category.
 */

import React, { useMemo } from 'react';
import { getBlocksForMode, CATEGORY_COLORS } from '../utils/blockCatalog';
import type { BlockCategory, BlockCatalogEntry } from '../types';

interface PaletteProps {
  mode: string;
}

const CATEGORY_LABELS: Record<BlockCategory, string> = {
  concurrency: 'Concurrency',
  queues: 'Queues',
  async: 'Async',
  system: 'System',
  ddd: 'DDD',
  clean: 'Clean Architecture',
};

export function Palette({ mode }: PaletteProps) {
  const blocks = useMemo(() => getBlocksForMode(mode), [mode]);

  // Group by category
  const grouped = useMemo(() => {
    const groups: Record<string, BlockCatalogEntry[]> = {};
    for (const block of blocks) {
      if (!groups[block.category]) {
        groups[block.category] = [];
      }
      groups[block.category].push(block);
    }
    return groups;
  }, [blocks]);

  const handleDragStart = (e: React.DragEvent, type: string) => {
    e.dataTransfer.setData('blockType', type);
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <div style={styles.container}>
      <h3 style={styles.title}>Palette</h3>
      <div style={styles.content}>
        {Object.entries(grouped).map(([category, categoryBlocks]) => (
          <div key={category} style={styles.category}>
            <div
              style={{
                ...styles.categoryHeader,
                backgroundColor: `#${CATEGORY_COLORS[category as BlockCategory].toString(16).padStart(6, '0')}20`,
                borderLeft: `3px solid #${CATEGORY_COLORS[category as BlockCategory].toString(16).padStart(6, '0')}`,
              }}
            >
              {CATEGORY_LABELS[category as BlockCategory]}
            </div>
            <div style={styles.blocksList}>
              {categoryBlocks.map((block) => (
                <div
                  key={block.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, block.id)}
                  style={{
                    ...styles.blockItem,
                    borderLeft: `3px solid #${CATEGORY_COLORS[category as BlockCategory].toString(16).padStart(6, '0')}`,
                  }}
                >
                  <div style={styles.blockName}>{block.id}</div>
                  <div style={styles.blockPorts}>
                    {block.ports.map((p) => (
                      <span
                        key={p}
                        style={{
                          ...styles.portBadge,
                          backgroundColor: p === 'in' ? '#e8a838' : '#4a90d9',
                        }}
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    width: 240,
    backgroundColor: '#1a1a2e',
    borderRight: '1px solid #333366',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  title: {
    padding: '12px 16px',
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
    color: '#e0e0e0',
    borderBottom: '1px solid #333366',
    backgroundColor: '#16213e',
  },
  content: {
    flex: 1,
    overflow: 'auto',
    padding: 8,
  },
  category: {
    marginBottom: 12,
  },
  categoryHeader: {
    padding: '6px 10px',
    fontSize: 11,
    fontWeight: 600,
    color: '#e0e0e0',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  blocksList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  blockItem: {
    padding: '8px 10px',
    backgroundColor: '#16213e',
    borderRadius: 4,
    cursor: 'grab',
    transition: 'background-color 0.2s',
  },
  blockName: {
    fontSize: 12,
    fontWeight: 500,
    color: '#e0e0e0',
    marginBottom: 4,
  },
  blockPorts: {
    display: 'flex',
    gap: 4,
    flexWrap: 'wrap',
  },
  portBadge: {
    padding: '2px 6px',
    borderRadius: 3,
    fontSize: 10,
    color: '#ffffff',
    fontWeight: 500,
  },
};