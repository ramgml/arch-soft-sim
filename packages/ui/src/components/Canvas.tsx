/**
 * Canvas component — PixiJS-based scenario graph editor.
 *
 * Renders blocks as draggable nodes and edges as connections.
 * Supports drag-and-drop from palette, selection, and connection drawing.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as PIXI from 'pixi.js';
import { useCanvasStore } from '../store/canvasStore';
import { getBlockEntry, getBlockColor, CATEGORY_COLORS } from '../utils/blockCatalog';
import type { CanvasBlock, Port } from '../types';

const BLOCK_WIDTH = 160;
const BLOCK_HEIGHT = 80;
const PORT_RADIUS = 8;
const PORT_SPACING = 20;

export function Canvas() {
  const canvasRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<PIXI.Application | null>(null);
  const blocksContainerRef = useRef<PIXI.Container | null>(null);
  const edgesContainerRef = useRef<PIXI.Container | null>(null);
  const dragStateRef = useRef<{
    blockId: string | null;
    offsetX: number;
    offsetY: number;
  }>({ blockId: null, offsetX: 0, offsetY: 0 });
  const connectionStateRef = useRef<{
    fromBlock: string | null;
    fromPort: Port | null;
    line: PIXI.Graphics | null;
  }>({ fromBlock: null, fromPort: null, line: null });

  const {
    blocks,
    edges,
    selectedBlockId,
    selectedEdgeId,
    zoom,
    panX,
    panY,
    addBlock,
    removeBlock,
    duplicateBlock,
    updateBlockPosition,
    selectBlock,
    selectEdge,
    clearSelection,
    addEdge,
    removeEdge,
    setZoom,
    setPan,
  } = useCanvasStore();

  // Initialize PixiJS
  useEffect(() => {
    if (!canvasRef.current) return;

    const app = new PIXI.Application({
      width: canvasRef.current.clientWidth,
      height: canvasRef.current.clientHeight,
      backgroundColor: 0x16213e,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
    });

    canvasRef.current.appendChild(app.view as unknown as Node);
    appRef.current = app;

    // Create containers
    const edgesContainer = new PIXI.Container();
    const blocksContainer = new PIXI.Container();
    app.stage.addChild(edgesContainer);
    app.stage.addChild(blocksContainer);
    blocksContainerRef.current = blocksContainer;
    edgesContainerRef.current = edgesContainer;

    // Handle resize
    const handleResize = () => {
      if (!canvasRef.current) return;
      app.renderer.resize(canvasRef.current.clientWidth, canvasRef.current.clientHeight);
    };
    window.addEventListener('resize', handleResize);

    // Handle wheel for zoom
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      setZoom(zoom * delta);
    };
    canvasRef.current.addEventListener('wheel', handleWheel, { passive: false });

    // Handle click on empty space
    app.stage.eventMode = 'static';
    app.stage.hitArea = app.screen;
    app.stage.on('pointerdown', (e: PIXI.FederatedPointerEvent) => {
      if (e.target === app.stage) {
        clearSelection();
        // Cancel connection if in progress
        if (connectionStateRef.current.line) {
          edgesContainer.removeChild(connectionStateRef.current.line);
          connectionStateRef.current = { fromBlock: null, fromPort: null, line: null };
        }
      }
    });

    return () => {
      window.removeEventListener('resize', handleResize);
      canvasRef.current?.removeEventListener('wheel', handleWheel);
      app.destroy(true, { children: true });
    };
  }, []);

  // Render blocks and edges
  useEffect(() => {
    if (!blocksContainerRef.current || !edgesContainerRef.current) return;

    const blocksContainer = blocksContainerRef.current;
    const edgesContainer = edgesContainerRef.current;

    // Clear
    blocksContainer.removeChildren();
    edgesContainer.removeChildren();

    // Apply zoom and pan
    blocksContainer.scale.set(zoom);
    blocksContainer.position.set(panX, panY);
    edgesContainer.scale.set(zoom);
    edgesContainer.position.set(panX, panY);

    // Draw edges
    for (const edge of edges) {
      const fromBlock = blocks.find((b) => b.id === edge.fromBlock);
      const toBlock = blocks.find((b) => b.id === edge.toBlock);
      if (!fromBlock || !toBlock) continue;

      const fromCatalog = getBlockEntry(fromBlock.type);
      const toCatalog = getBlockEntry(toBlock.type);
      if (!fromCatalog || !toCatalog) continue;

      const fromPortIndex = fromCatalog.ports.indexOf(edge.fromPort);
      const toPortIndex = toCatalog.ports.indexOf(edge.toPort);
      if (fromPortIndex === -1 || toPortIndex === -1) continue;

      const fromX = fromBlock.x + BLOCK_WIDTH;
      const fromY = fromBlock.y + BLOCK_HEIGHT / 2 + (fromPortIndex - (fromCatalog.ports.length - 1) / 2) * PORT_SPACING;
      const toX = toBlock.x;
      const toY = toBlock.y + BLOCK_HEIGHT / 2 + (toPortIndex - (toCatalog.ports.length - 1) / 2) * PORT_SPACING;

      const graphics = new PIXI.Graphics();
      const isSelected = selectedEdgeId === edge.id;
      graphics.lineStyle(isSelected ? 3 : 2, isSelected ? 0x00ff00 : 0x4a90d9);

      // Draw bezier curve
      const midX = (fromX + toX) / 2;
      graphics.moveTo(fromX, fromY);
      graphics.bezierCurveTo(midX, fromY, midX, toY, toX, toY);

      // Make it interactive
      graphics.eventMode = 'static';
      graphics.cursor = 'pointer';
      // Use a simple rectangle hit area along the edge
      const minX = Math.min(fromX, toX);
      const minY = Math.min(fromY, toY);
      const maxX = Math.max(fromX, toX);
      const maxY = Math.max(fromY, toY);
      graphics.hitArea = new PIXI.Rectangle(minX - 10, minY - 10, maxX - minX + 20, maxY - minY + 20);

      graphics.on('pointerdown', (e: PIXI.FederatedPointerEvent) => {
        e.stopPropagation();
        selectEdge(edge.id);
      });

      edgesContainer.addChild(graphics);
    }

    // Draw blocks
    for (const block of blocks) {
      const blockContainer = new PIXI.Container();
      blockContainer.position.set(block.x, block.y);

      const catalog = getBlockEntry(block.type);
      const color = getBlockColor(block.type);
      const isSelected = selectedBlockId === block.id;

      // Block background
      const bg = new PIXI.Graphics();
      bg.beginFill(color, 0.9);
      bg.lineStyle(isSelected ? 3 : 1, isSelected ? 0x00ff00 : 0x333366);
      bg.drawRoundedRect(0, 0, BLOCK_WIDTH, BLOCK_HEIGHT, 8);
      bg.endFill();
      blockContainer.addChild(bg);

      // Block label
      const label = new PIXI.Text(block.label, {
        fontFamily: 'Arial',
        fontSize: 12,
        fill: 0xffffff,
        align: 'center',
      });
      label.anchor.set(0.5, 0.5);
      label.position.set(BLOCK_WIDTH / 2, BLOCK_HEIGHT / 2 - 10);
      blockContainer.addChild(label);

      // Block type
      const typeText = new PIXI.Text(block.type, {
        fontFamily: 'Arial',
        fontSize: 10,
        fill: 0xcccccc,
        align: 'center',
      });
      typeText.anchor.set(0.5, 0.5);
      typeText.position.set(BLOCK_WIDTH / 2, BLOCK_HEIGHT / 2 + 10);
      blockContainer.addChild(typeText);

      // Ports
      if (catalog) {
        catalog.ports.forEach((port, index) => {
          const isSource = port !== 'in';
          const portX = isSource ? BLOCK_WIDTH : 0;
          const portY = BLOCK_HEIGHT / 2 + (index - (catalog.ports.length - 1) / 2) * PORT_SPACING;

          const portGraphic = new PIXI.Graphics();
          portGraphic.beginFill(isSource ? 0x4a90d9 : 0xe8a838);
          portGraphic.drawCircle(portX, portY, PORT_RADIUS);
          portGraphic.endFill();
          portGraphic.eventMode = 'static';
          portGraphic.cursor = 'pointer';

          // Port hover
          portGraphic.on('pointerover', () => {
            portGraphic.tint = 0xffffff;
          });
          portGraphic.on('pointerout', () => {
            portGraphic.tint = 0xffffff;
          });

          // Port click for connection
          portGraphic.on('pointerdown', (e: PIXI.FederatedPointerEvent) => {
            e.stopPropagation();
            if (isSource) {
              // Start connection
              connectionStateRef.current = {
                fromBlock: block.id,
                fromPort: port,
                line: null,
              };
            } else if (connectionStateRef.current.fromBlock) {
              // Complete connection
              const success = addEdge(
                connectionStateRef.current.fromBlock,
                connectionStateRef.current.fromPort!,
                block.id,
                port
              );
              connectionStateRef.current = { fromBlock: null, fromPort: null, line: null };
            }
          });

          // Port tooltip
          const tooltip = new PIXI.Text(port, {
            fontFamily: 'Arial',
            fontSize: 10,
            fill: 0xffffff,
          });
          tooltip.position.set(portX + PORT_RADIUS + 4, portY - 6);
          tooltip.visible = false;
          portGraphic.on('pointerover', () => { tooltip.visible = true; });
          portGraphic.on('pointerout', () => { tooltip.visible = false; });

          blockContainer.addChild(portGraphic);
          blockContainer.addChild(tooltip);
        });
      }

      // Make block draggable
      blockContainer.eventMode = 'static';
      blockContainer.cursor = 'pointer';

      blockContainer.on('pointerdown', (e: PIXI.FederatedPointerEvent) => {
        e.stopPropagation();
        selectBlock(block.id);
        dragStateRef.current = {
          blockId: block.id,
          offsetX: e.global.x / zoom - block.x,
          offsetY: e.global.y / zoom - block.y,
        };
      });

      blocksContainer.addChild(blockContainer);
    }
  }, [blocks, edges, selectedBlockId, selectedEdgeId, zoom, panX, panY]);

  // Handle drag
  useEffect(() => {
    if (!appRef.current) return;

    const handlePointerMove = (e: PIXI.FederatedPointerEvent) => {
      if (dragStateRef.current.blockId) {
        const newX = e.global.x / zoom - dragStateRef.current.offsetX;
        const newY = e.global.y / zoom - dragStateRef.current.offsetY;
        updateBlockPosition(dragStateRef.current.blockId, newX, newY);
      }

      // Update connection line
      if (connectionStateRef.current.fromBlock && connectionStateRef.current.line) {
        const fromBlock = blocks.find((b) => b.id === connectionStateRef.current.fromBlock);
        if (fromBlock) {
          const line = connectionStateRef.current.line;
          line.clear();
          line.lineStyle(2, 0x4a90d9, 0.5);
          line.moveTo(fromBlock.x + BLOCK_WIDTH, fromBlock.y + BLOCK_HEIGHT / 2);
          line.lineTo(e.global.x / zoom, e.global.y / zoom);
        }
      }
    };

    const handlePointerUp = () => {
      dragStateRef.current = { blockId: null, offsetX: 0, offsetY: 0 };
    };

    appRef.current.stage.on('pointermove', handlePointerMove);
    appRef.current.stage.on('pointerup', handlePointerUp);

    return () => {
      appRef.current?.stage.off('pointermove', handlePointerMove);
      appRef.current?.stage.off('pointerup', handlePointerUp);
    };
  }, [blocks, zoom, updateBlockPosition]);

  // Handle drop from palette
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData('blockType');
      if (!type) return;

      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;

      const x = (e.clientX - rect.left - panX) / zoom;
      const y = (e.clientY - rect.top - panY) / zoom;

      addBlock(type, x, y);
    },
    [addBlock, zoom, panX, panY]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  // Handle keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedBlockId) {
          removeBlock(selectedBlockId);
        } else if (selectedEdgeId) {
          removeEdge(selectedEdgeId);
        }
      }
      if (e.key === 'd' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (selectedBlockId) {
          duplicateBlock(selectedBlockId);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedBlockId, selectedEdgeId, removeBlock, removeEdge, duplicateBlock]);

  return (
    <div
      ref={canvasRef}
      style={{
        width: '100%',
        height: '100%',
        cursor: 'grab',
      }}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
    />
  );
}