/**
 * ValidationPanel component — displays validation issues.
 */

import React from 'react';
import { useCanvasStore } from '../store/canvasStore';

export function ValidationPanel() {
  const { validationIssues, selectBlock, selectEdge } = useCanvasStore();

  if (validationIssues.length === 0) return null;

  const handleClick = (issue: { blockId?: string; edgeId?: string }) => {
    if (issue.blockId) {
      selectBlock(issue.blockId);
    } else if (issue.edgeId) {
      selectEdge(issue.edgeId);
    }
  };

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <span style={styles.title}>Validation Issues</span>
        <span style={styles.count}>{validationIssues.length} issue{validationIssues.length !== 1 ? 's' : ''}</span>
      </div>
      <div style={styles.list}>
        {validationIssues.map((issue) => (
          <div
            key={issue.id}
            style={{
              ...styles.item,
              borderLeft: issue.type === 'error' ? '3px solid #e85858' : '3px solid #e8a838',
              cursor: issue.blockId || issue.edgeId ? 'pointer' : 'default',
            }}
            onClick={() => handleClick(issue)}
          >
            <span
              style={{
                ...styles.badge,
                backgroundColor: issue.type === 'error' ? '#e85858' : '#e8a838',
              }}
            >
              {issue.type}
            </span>
            <span style={styles.message}>{issue.message}</span>
            {issue.blockId && (
              <span style={styles.location}>Block: {issue.blockId}</span>
            )}
            {issue.edgeId && (
              <span style={styles.location}>Edge: {issue.edgeId}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    backgroundColor: '#16213e',
    borderTop: '1px solid #333366',
    maxHeight: 200,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '8px 16px',
    borderBottom: '1px solid #333366',
  },
  title: {
    fontSize: 12,
    fontWeight: 600,
    color: '#e0e0e0',
  },
  count: {
    fontSize: 11,
    color: '#8888aa',
  },
  list: {
    overflow: 'auto',
    padding: 8,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 10px',
    marginBottom: 4,
    backgroundColor: '#1a1a2e',
    borderRadius: 4,
  },
  badge: {
    padding: '2px 6px',
    borderRadius: 3,
    fontSize: 10,
    fontWeight: 600,
    color: '#ffffff',
    textTransform: 'uppercase',
  },
  message: {
    flex: 1,
    fontSize: 12,
    color: '#e0e0e0',
  },
  location: {
    fontSize: 11,
    color: '#8888aa',
  },
};