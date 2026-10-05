/**
 * Toolbar component — top bar with mode selector, actions, and import/export.
 */

import React, { useRef, useState } from 'react';
import { useCanvasStore } from '../store/canvasStore';

const MODES: { id: string; label: string }[] = [
  { id: 'concurrency', label: 'Concurrency' },
  { id: 'async', label: 'Async' },
  { id: 'queues', label: 'Queues' },
  { id: 'system', label: 'System' },
  { id: 'ddd', label: 'DDD' },
  { id: 'clean', label: 'Clean' },
];

export function Toolbar() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showMetadata, setShowMetadata] = useState(false);

  const {
    activeMode,
    setMode,
    blocks,
    edges,
    parameters,
    objective,
    validationIssues,
    scenarioId,
    scenarioTitle,
    scenarioTitleRu,
    scenarioKind,
    scenarioTrack,
    scenarioDifficulty,
    scenarioVersion,
    scenarioSeed,
    setScenarioId,
    setScenarioTitle,
    setScenarioTitleRu,
    setScenarioKind,
    setScenarioTrack,
    setScenarioDifficulty,
    setScenarioVersion,
    setScenarioSeed,
    exportYaml,
    importYaml,
    clearSelection,
  } = useCanvasStore();

  const handleExport = () => {
    const yaml = exportYaml();
    const blob = new Blob([yaml], { type: 'text/yaml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${scenarioId}.yaml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const yaml = event.target?.result as string;
        importYaml(yaml);
      } catch (err) {
        alert(`Failed to import: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    reader.readAsText(file);

    // Reset input
    e.target.value = '';
  };

  const handleCopyToClipboard = () => {
    const yaml = exportYaml();
    navigator.clipboard.writeText(yaml).then(
      () => alert('YAML copied to clipboard!'),
      () => alert('Failed to copy to clipboard')
    );
  };

  const errorCount = validationIssues.filter((i) => i.type === 'error').length;
  const warningCount = validationIssues.filter((i) => i.type === 'warning').length;

  return (
    <div style={styles.container}>
      {/* Logo */}
      <div style={styles.logo}>Praxis</div>

      {/* Mode selector */}
      <div style={styles.modeSelector}>
        {MODES.map((mode) => (
          <button
            key={mode.id}
            style={{
              ...styles.modeBtn,
              backgroundColor: activeMode === mode.id ? '#4a90d9' : 'transparent',
              color: activeMode === mode.id ? '#ffffff' : '#8888aa',
            }}
            onClick={() => setMode(mode.id)}
          >
            {mode.label}
          </button>
        ))}
      </div>

      {/* Actions */}
      <div style={styles.actions}>
        {/* Validation status */}
        <div style={styles.validationStatus}>
          {errorCount > 0 && (
            <span style={styles.errorBadge}>
              {errorCount} error{errorCount !== 1 ? 's' : ''}
            </span>
          )}
          {warningCount > 0 && (
            <span style={styles.warningBadge}>
              {warningCount} warning{warningCount !== 1 ? 's' : ''}
            </span>
          )}
          {errorCount === 0 && warningCount === 0 && (
            <span style={styles.validBadge}>✓ Valid</span>
          )}
        </div>

        {/* Metadata button */}
        <button
          style={styles.actionBtn}
          onClick={() => setShowMetadata(!showMetadata)}
          title="Edit scenario metadata"
        >
          ⚙️
        </button>

        {/* Import/Export */}
        <button style={styles.actionBtn} onClick={handleImport} title="Import YAML">
          📂
        </button>
        <button style={styles.actionBtn} onClick={handleExport} title="Export YAML">
          💾
        </button>
        <button style={styles.actionBtn} onClick={handleCopyToClipboard} title="Copy YAML to clipboard">
          📋
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".yaml,.yml"
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />
      </div>

      {/* Metadata modal */}
      {showMetadata && (
        <div style={styles.metadataOverlay} onClick={() => setShowMetadata(false)}>
          <div style={styles.metadataModal} onClick={(e) => e.stopPropagation()}>
            <h3 style={styles.metadataTitle}>Scenario Metadata</h3>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Kind:</label>
              <select
                value={scenarioKind}
                onChange={(e) => setScenarioKind(e.target.value as 'Level' | 'SandboxScenario')}
                style={styles.metadataSelect}
              >
                <option value="Level">Level</option>
                <option value="SandboxScenario">Sandbox</option>
              </select>
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>ID:</label>
              <input
                type="text"
                value={scenarioId}
                onChange={(e) => setScenarioId(e.target.value)}
                style={styles.metadataInput}
              />
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Title (EN):</label>
              <input
                type="text"
                value={scenarioTitle}
                onChange={(e) => setScenarioTitle(e.target.value)}
                style={styles.metadataInput}
              />
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Title (RU):</label>
              <input
                type="text"
                value={scenarioTitleRu}
                onChange={(e) => setScenarioTitleRu(e.target.value)}
                style={styles.metadataInput}
              />
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Track:</label>
              <select
                value={scenarioTrack}
                onChange={(e) => setScenarioTrack(e.target.value)}
                style={styles.metadataSelect}
              >
                <option value="runtime">Runtime</option>
                <option value="system-design">System Design</option>
                <option value="architecture">Architecture</option>
              </select>
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Difficulty:</label>
              <input
                type="number"
                min={1}
                max={5}
                value={scenarioDifficulty}
                onChange={(e) => setScenarioDifficulty(parseInt(e.target.value) || 1)}
                style={styles.metadataInput}
              />
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Version:</label>
              <input
                type="number"
                min={1}
                value={scenarioVersion}
                onChange={(e) => setScenarioVersion(parseInt(e.target.value) || 1)}
                style={styles.metadataInput}
              />
            </div>

            <div style={styles.metadataField}>
              <label style={styles.metadataLabel}>Seed:</label>
              <input
                type="number"
                min={0}
                value={scenarioSeed || ''}
                onChange={(e) => setScenarioSeed(e.target.value ? parseInt(e.target.value) : undefined)}
                style={styles.metadataInput}
                placeholder="Random"
              />
            </div>

            <div style={styles.metadataActions}>
              <button
                style={styles.metadataCloseBtn}
                onClick={() => setShowMetadata(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'center',
    padding: '8px 16px',
    backgroundColor: '#16213e',
    borderBottom: '1px solid #333366',
    gap: 16,
    position: 'relative',
  },
  logo: {
    fontSize: 18,
    fontWeight: 700,
    color: '#4a90d9',
    marginRight: 16,
  },
  modeSelector: {
    display: 'flex',
    gap: 4,
  },
  modeBtn: {
    padding: '6px 12px',
    fontSize: 12,
    border: '1px solid #333366',
    borderRadius: 4,
    cursor: 'pointer',
    transition: 'all 0.2s',
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    marginLeft: 'auto',
  },
  validationStatus: {
    display: 'flex',
    gap: 8,
  },
  errorBadge: {
    padding: '4px 8px',
    backgroundColor: '#e85858',
    borderRadius: 4,
    fontSize: 11,
    color: '#ffffff',
    fontWeight: 500,
  },
  warningBadge: {
    padding: '4px 8px',
    backgroundColor: '#e8a838',
    borderRadius: 4,
    fontSize: 11,
    color: '#ffffff',
    fontWeight: 500,
  },
  validBadge: {
    padding: '4px 8px',
    backgroundColor: '#50c878',
    borderRadius: 4,
    fontSize: 11,
    color: '#ffffff',
    fontWeight: 500,
  },
  actionBtn: {
    padding: '6px 10px',
    fontSize: 16,
    backgroundColor: 'transparent',
    border: '1px solid #333366',
    borderRadius: 4,
    cursor: 'pointer',
    transition: 'all 0.2s',
  },
  metadataOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  metadataModal: {
    backgroundColor: '#1a1a2e',
    border: '1px solid #333366',
    borderRadius: 8,
    padding: 24,
    width: 400,
    maxHeight: '80vh',
    overflow: 'auto',
  },
  metadataTitle: {
    margin: '0 0 20px 0',
    fontSize: 16,
    fontWeight: 600,
    color: '#e0e0e0',
  },
  metadataField: {
    marginBottom: 12,
  },
  metadataLabel: {
    display: 'block',
    fontSize: 12,
    color: '#8888aa',
    marginBottom: 4,
  },
  metadataInput: {
    width: '100%',
    padding: '8px 12px',
    fontSize: 12,
    backgroundColor: '#16213e',
    border: '1px solid #333366',
    borderRadius: 4,
    color: '#e0e0e0',
    outline: 'none',
    boxSizing: 'border-box',
  },
  metadataSelect: {
    width: '100%',
    padding: '8px 12px',
    fontSize: 12,
    backgroundColor: '#16213e',
    border: '1px solid #333366',
    borderRadius: 4,
    color: '#e0e0e0',
    outline: 'none',
  },
  metadataActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    marginTop: 20,
  },
  metadataCloseBtn: {
    padding: '8px 16px',
    fontSize: 12,
    backgroundColor: '#4a90d9',
    border: 'none',
    borderRadius: 4,
    color: '#ffffff',
    cursor: 'pointer',
    fontWeight: 500,
  },
};