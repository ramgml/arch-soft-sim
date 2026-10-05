/**
 * Inspector component — parameter editing for selected blocks.
 *
 * Controls are generated dynamically from block param specs.
 * Supports int, float, bool, enum, and string types.
 * Also supports $param bindings.
 */

import React, { useMemo } from 'react';
import { useCanvasStore } from '../store/canvasStore';
import { getBlockEntry } from '../utils/blockCatalog';
import type { ParamSpec, ScenarioParameter } from '../types';

export function Inspector() {
  const {
    blocks,
    edges,
    parameters,
    selectedBlockId,
    selectedEdgeId,
    updateBlockParams,
    updateBlockLabel,
    updateParameter,
    addParameter,
    removeParameter,
    getBlockById,
  } = useCanvasStore();

  const selectedBlock = selectedBlockId ? getBlockById(selectedBlockId) : null;
  const selectedEdge = selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) : null;
  const catalog = selectedBlock ? getBlockEntry(selectedBlock.type) : null;

  // Get $param bindings for the selected block
  const bindings = useMemo(() => {
    if (!selectedBlock) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(selectedBlock.params)) {
      if (typeof value === 'string' && value.startsWith('$')) {
        result[key] = value;
      }
    }
    return result;
  }, [selectedBlock]);

  const handleParamChange = (paramName: string, value: number | boolean | string) => {
    if (!selectedBlock) return;
    updateBlockParams(selectedBlock.id, {
      ...selectedBlock.params,
      [paramName]: value,
    });
  };

  const handleBindingChange = (paramName: string, paramId: string) => {
    if (!selectedBlock) return;
    const value = paramId ? `$${paramId}` : (catalog?.params[paramName]?.default ?? 0);
    updateBlockParams(selectedBlock.id, {
      ...selectedBlock.params,
      [paramName]: value,
    });
  };

  const handleLabelChange = (label: string) => {
    if (!selectedBlock) return;
    updateBlockLabel(selectedBlock.id, label);
  };

  const renderParamControl = (paramName: string, spec: ParamSpec, currentValue: number | boolean | string) => {
    const isBound = typeof currentValue === 'string' && currentValue.startsWith('$');

    switch (spec.type) {
      case 'int':
      case 'float':
        if (isBound) {
          return (
            <div style={styles.bindingDisplay}>
              <span style={styles.bindingBadge}>{currentValue}</span>
              <button
                style={styles.clearBindingBtn}
                onClick={() => handleBindingChange(paramName, '')}
              >
                ×
              </button>
            </div>
          );
        }
        return (
          <div style={styles.paramRow}>
            <input
              type="range"
              min={Array.isArray(spec.range) ? spec.range[0] : 0}
              max={Array.isArray(spec.range) ? spec.range[1] : 1000000}
              step={spec.step || (spec.type === 'float' ? 0.1 : 1)}
              value={typeof currentValue === 'number' ? currentValue : Number(spec.default)}
              onChange={(e) => handleParamChange(paramName, parseFloat(e.target.value))}
              style={styles.slider}
            />
            <input
              type="number"
              min={Array.isArray(spec.range) ? spec.range[0] : undefined}
              max={Array.isArray(spec.range) ? spec.range[1] : undefined}
              step={spec.step || (spec.type === 'float' ? 0.1 : 1)}
              value={typeof currentValue === 'number' ? currentValue : Number(spec.default)}
              onChange={(e) => handleParamChange(paramName, parseFloat(e.target.value) || 0)}
              style={styles.numberInput}
            />
          </div>
        );

      case 'bool':
        if (isBound) {
          return (
            <div style={styles.bindingDisplay}>
              <span style={styles.bindingBadge}>{currentValue}</span>
              <button
                style={styles.clearBindingBtn}
                onClick={() => handleBindingChange(paramName, '')}
              >
                ×
              </button>
            </div>
          );
        }
        return (
          <label style={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={typeof currentValue === 'boolean' ? currentValue : Boolean(spec.default)}
              onChange={(e) => handleParamChange(paramName, e.target.checked)}
            />
            <span>{typeof currentValue === 'boolean' ? currentValue : Boolean(spec.default) ? 'True' : 'False'}</span>
          </label>
        );

      case 'enum':
        if (isBound) {
          return (
            <div style={styles.bindingDisplay}>
              <span style={styles.bindingBadge}>{currentValue}</span>
              <button
                style={styles.clearBindingBtn}
                onClick={() => handleBindingChange(paramName, '')}
              >
                ×
              </button>
            </div>
          );
        }
        return (
          <select
            value={typeof currentValue === 'string' ? currentValue : String(spec.default)}
            onChange={(e) => handleParamChange(paramName, e.target.value)}
            style={styles.select}
          >
            {Array.isArray(spec.range) &&
              spec.range.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
          </select>
        );

      case 'string':
        if (isBound) {
          return (
            <div style={styles.bindingDisplay}>
              <span style={styles.bindingBadge}>{currentValue}</span>
              <button
                style={styles.clearBindingBtn}
                onClick={() => handleBindingChange(paramName, '')}
              >
                ×
              </button>
            </div>
          );
        }
        return (
          <input
            type="text"
            value={typeof currentValue === 'string' ? currentValue : String(spec.default)}
            onChange={(e) => handleParamChange(paramName, e.target.value)}
            style={styles.textInput}
          />
        );

      default:
        return null;
    }
  };

  return (
    <div style={styles.container}>
      <h3 style={styles.title}>Inspector</h3>
      <div style={styles.content}>
        {selectedBlock ? (
          <>
            {/* Block info */}
            <div style={styles.section}>
              <div style={styles.sectionTitle}>Block</div>
              <div style={styles.infoRow}>
                <span style={styles.infoLabel}>Type:</span>
                <span style={styles.infoValue}>{selectedBlock.type}</span>
              </div>
              <div style={styles.infoRow}>
                <span style={styles.infoLabel}>ID:</span>
                <span style={styles.infoValue}>{selectedBlock.id}</span>
              </div>
              <div style={styles.infoRow}>
                <span style={styles.infoLabel}>Label:</span>
                <input
                  type="text"
                  value={selectedBlock.label}
                  onChange={(e) => handleLabelChange(e.target.value)}
                  style={styles.textInput}
                />
              </div>
            </div>

            {/* Ports */}
            {catalog && catalog.ports.length > 0 && (
              <div style={styles.section}>
                <div style={styles.sectionTitle}>Ports</div>
                <div style={styles.portsList}>
                  {catalog.ports.map((port) => (
                    <div key={port} style={styles.portItem}>
                      <span
                        style={{
                          ...styles.portDot,
                          backgroundColor: port === 'in' ? '#e8a838' : '#4a90d9',
                        }}
                      />
                      <span style={styles.portName}>{port}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Parameters */}
            {catalog && Object.keys(catalog.params).length > 0 && (
              <div style={styles.section}>
                <div style={styles.sectionTitle}>Parameters</div>
                {Object.entries(catalog.params).map(([paramName, spec]) => (
                  <div key={paramName} style={styles.paramGroup}>
                    <div style={styles.paramHeader}>
                      <span style={styles.paramName}>{paramName}</span>
                      <span style={styles.paramType}>{spec.type}</span>
                      <button
                        style={styles.bindBtn}
                        onClick={() => {
                          const paramId = prompt('Enter parameter ID to bind (or empty to unbind):');
                          if (paramId !== null) {
                            handleBindingChange(paramName, paramId);
                          }
                        }}
                        title="Bind to scenario parameter"
                      >
                        $
                      </button>
                    </div>
                    {renderParamControl(paramName, spec, selectedBlock.params[paramName] ?? spec.default)}
                  </div>
                ))}
              </div>
            )}

            {/* Scenario parameters bound to this block */}
            {Object.keys(bindings).length > 0 && (
              <div style={styles.section}>
                <div style={styles.sectionTitle}>Bound Parameters</div>
                {Object.entries(bindings).map(([paramName, binding]) => {
                  const paramId = binding.slice(1);
                  const param = parameters.find((p) => p.id === paramId);
                  return (
                    <div key={paramName} style={styles.bindingInfo}>
                      <span style={styles.bindingName}>{paramName}</span>
                      <span style={styles.bindingArrow}>→</span>
                      <span style={styles.bindingTarget}>
                        {param ? `${param.label} (${param.type})` : paramId}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : selectedEdge ? (
          <div style={styles.section}>
            <div style={styles.sectionTitle}>Edge</div>
            <div style={styles.infoRow}>
              <span style={styles.infoLabel}>ID:</span>
              <span style={styles.infoValue}>{selectedEdge.id}</span>
            </div>
            <div style={styles.infoRow}>
              <span style={styles.infoLabel}>From:</span>
              <span style={styles.infoValue}>
                {selectedEdge.fromBlock}:{selectedEdge.fromPort}
              </span>
            </div>
            <div style={styles.infoRow}>
              <span style={styles.infoLabel}>To:</span>
              <span style={styles.infoValue}>
                {selectedEdge.toBlock}:{selectedEdge.toPort}
              </span>
            </div>
            <div style={styles.infoRow}>
              <span style={styles.infoLabel}>Delay (µs):</span>
              <input
                type="number"
                min={0}
                value={selectedEdge.delay}
                onChange={(e) => {
                  // Update edge delay
                }}
                style={styles.numberInput}
              />
            </div>
          </div>
        ) : (
          <div style={styles.emptyState}>
            <div style={styles.emptyIcon}>📋</div>
            <div style={styles.emptyText}>Select a block or edge to inspect</div>
          </div>
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    width: 280,
    backgroundColor: '#1a1a2e',
    borderLeft: '1px solid #333366',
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
    padding: 12,
  },
  section: {
    marginBottom: 16,
    paddingBottom: 12,
    borderBottom: '1px solid #333366',
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: 600,
    color: '#8888aa',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  infoRow: {
    display: 'flex',
    alignItems: 'center',
    marginBottom: 6,
  },
  infoLabel: {
    fontSize: 12,
    color: '#8888aa',
    width: 80,
    flexShrink: 0,
  },
  infoValue: {
    fontSize: 12,
    color: '#e0e0e0',
  },
  portsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  portItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  portDot: {
    width: 10,
    height: 10,
    borderRadius: '50%',
  },
  portName: {
    fontSize: 12,
    color: '#e0e0e0',
  },
  paramGroup: {
    marginBottom: 12,
    padding: 8,
    backgroundColor: '#16213e',
    borderRadius: 4,
  },
  paramHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  paramName: {
    fontSize: 12,
    fontWeight: 500,
    color: '#e0e0e0',
  },
  paramType: {
    fontSize: 10,
    color: '#8888aa',
    backgroundColor: '#333366',
    padding: '2px 6px',
    borderRadius: 3,
  },
  paramRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },
  slider: {
    flex: 1,
    height: 4,
    WebkitAppearance: 'none',
    appearance: 'none',
    background: '#333366',
    borderRadius: 2,
    outline: 'none',
  },
  numberInput: {
    width: 70,
    padding: '4px 8px',
    fontSize: 12,
    backgroundColor: '#1a1a2e',
    border: '1px solid #333366',
    borderRadius: 4,
    color: '#e0e0e0',
    outline: 'none',
  },
  select: {
    width: '100%',
    padding: '6px 8px',
    fontSize: 12,
    backgroundColor: '#1a1a2e',
    border: '1px solid #333366',
    borderRadius: 4,
    color: '#e0e0e0',
    outline: 'none',
  },
  textInput: {
    width: '100%',
    padding: '6px 8px',
    fontSize: 12,
    backgroundColor: '#1a1a2e',
    border: '1px solid #333366',
    borderRadius: 4,
    color: '#e0e0e0',
    outline: 'none',
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
    color: '#e0e0e0',
    cursor: 'pointer',
  },
  bindingDisplay: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  bindingBadge: {
    padding: '4px 8px',
    backgroundColor: '#4a90d9',
    borderRadius: 4,
    fontSize: 12,
    color: '#ffffff',
    fontWeight: 500,
  },
  clearBindingBtn: {
    padding: '2px 6px',
    backgroundColor: '#e85858',
    border: 'none',
    borderRadius: 4,
    color: '#ffffff',
    cursor: 'pointer',
    fontSize: 12,
  },
  bindBtn: {
    padding: '2px 8px',
    backgroundColor: '#4a90d9',
    border: 'none',
    borderRadius: 4,
    color: '#ffffff',
    cursor: 'pointer',
    fontSize: 12,
    fontWeight: 600,
  },
  bindingInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 0',
  },
  bindingName: {
    fontSize: 12,
    color: '#e0e0e0',
  },
  bindingArrow: {
    color: '#4a90d9',
  },
  bindingTarget: {
    fontSize: 12,
    color: '#4a90d9',
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    height: 200,
    color: '#8888aa',
  },
  emptyIcon: {
    fontSize: 32,
    marginBottom: 8,
  },
  emptyText: {
    fontSize: 12,
  },
};