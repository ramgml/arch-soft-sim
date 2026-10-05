/**
 * Main application component for Praxis scenario builder.
 */

import React, { useCallback, useEffect } from 'react';
import { Canvas } from './components/Canvas';
import { Palette } from './components/Palette';
import { Inspector } from './components/Inspector';
import { Toolbar } from './components/Toolbar';
import { ValidationPanel } from './components/ValidationPanel';
import { useCanvasStore } from './store/canvasStore';

export function App() {
  const { activeMode, setMode, validationIssues } = useCanvasStore();

  return (
    <div style={styles.container}>
      {/* Top toolbar */}
      <Toolbar />

      {/* Main content area */}
      <div style={styles.main}>
        {/* Left: Block palette */}
        <Palette mode={activeMode} />

        {/* Center: Canvas */}
        <div style={styles.canvasWrapper}>
          <Canvas />
        </div>

        {/* Right: Inspector */}
        <Inspector />
      </div>

      {/* Bottom: Validation panel */}
      {validationIssues.length > 0 && <ValidationPanel />}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    width: '100vw',
    backgroundColor: '#1a1a2e',
    color: '#e0e0e0',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  },
  main: {
    display: 'flex',
    flex: 1,
    overflow: 'hidden',
  },
  canvasWrapper: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
};