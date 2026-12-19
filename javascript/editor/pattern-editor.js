/**
 * Pattern Editor Module
 * Manages the sub-editor for pattern-based flood fills.
 */
import { state } from '../core/state.js';
import { PALETTES } from '../../constants.js';
import * as FillAlgorithms from './fill-algorithms.js';
import { getColor } from '../ui/renderer.js';

let selectedColor = 1;

function renderPatternPalette() {
    const grid = document.getElementById('patternPalette');
    if (!grid) return;
    grid.innerHTML = '';
    const palette = state.editor.palette || PALETTES.pico8;
    palette.forEach((color, idx) => {
        const div = document.createElement('div');
        div.className = 'palette-color';
        div.style.background = color;
        div.style.border = idx === selectedColor ? '2px solid #2962ff' : '1px solid rgba(0,0,0,0.1)';
        div.onclick = () => {
            selectedColor = idx;
            renderPatternPalette();
        };
        grid.appendChild(div);
    });
}

/**
 * Renders the interactive pattern grid in the pattern editor modal.
 */
export function renderPatternGrid() {
  const grid = document.getElementById('patternGrid');
  if (!grid) return;
  renderPatternPalette();
  const p = state.editor.fillPattern;
  grid.style.setProperty('--grid-size', p.width);
  
  const pixelSizePx = Math.max(4, Math.min(32, Math.floor(400 / p.width)));
  grid.style.width = `${p.width * pixelSizePx}px`;
  grid.style.height = `${p.height * pixelSizePx}px`;
  grid.style.gap = p.width > 32 ? '1px' : '2px';
  grid.innerHTML = '';

  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const idx = y * p.width + x;
      const cell = document.createElement('div');
      cell.className = 'editor-pixel';
      cell.style.background = getColor(p.pixels[idx]);
      cell.style.aspectRatio = '1/1';
      cell.addEventListener('click', () => {
        const tool = document.getElementById('patternToolSelect').value;
        if (tool === 'cell') {
          p.pixels[idx] = selectedColor;
          renderPatternGrid();
        } else if (tool === 'fill') {
          FillAlgorithms.floodFill(x, y, selectedColor, p.pixels, p.width, p.height);
          renderPatternGrid();
        } else if (tool === 'picker') {
          selectedColor = p.pixels[idx];
          renderPatternPalette();
          document.getElementById('patternToolSelect').value = 'cell';
        }
      });
      grid.appendChild(cell);
    }
  }
}

/**
 * Applies a transformation to the current fill pattern.
 */
export function applyPatternTool(tool) {
  const p = state.editor.fillPattern;
  const idx = (x, y) => y * p.width + x;
  let changed = false;

  switch (tool) {
    case 'clear':
      p.pixels.fill(0);
      changed = true;
      break;
    case 'rotate90':
      if (p.width !== p.height) break;
      const rotated = new Array(p.pixels.length).fill(false);
      for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
        rotated[idx(p.width - 1 - y, x)] = p.pixels[idx(x, y)];
      }
      p.pixels = rotated;
      changed = true;
      break;
    case 'mirrorH':
      for (let y = 0; y < p.height; y++) for (let x = 0; x < Math.floor(p.width / 2); x++) {
        const l = idx(x, y), r = idx(p.width - 1 - x, y);
        [p.pixels[l], p.pixels[r]] = [p.pixels[r], p.pixels[l]];
      }
      changed = true;
      break;
    case 'mirrorV':
      for (let x = 0; x < p.width; x++) for (let y = 0; y < Math.floor(p.height / 2); y++) {
        const t = idx(x, y), b = idx(x, p.height - 1 - y);
        [p.pixels[t], p.pixels[b]] = [p.pixels[b], p.pixels[t]];
      }
      changed = true;
      break;
    case 'nudge':
      document.getElementById('patternNudgeModal').classList.add('show');
      break;
  }
  
  if (changed) {
    renderPatternGrid();
    document.getElementById('patternToolSelect').value = 'cell';
  }
}

/**
 * Sets new dimensions for the fill pattern.
 */
export function setPatternSize() {
  const w = parseInt(document.getElementById('patternWidth').value, 10) || 1;
  const h = parseInt(document.getElementById('patternHeight').value, 10) || 1;
  const newWidth = Math.max(1, Math.min(state.gridWidth, w));
  const newHeight = Math.max(1, Math.min(state.gridHeight, h));
  
  const oldPixels = state.editor.fillPattern.pixels;
  const oldWidth = state.editor.fillPattern.width;
  const oldHeight = state.editor.fillPattern.height;
  
  const newPixels = new Array(newWidth * newHeight).fill(false);
  for (let y = 0; y < Math.min(newHeight, oldHeight); y++) {
    for (let x = 0; x < Math.min(newWidth, oldWidth); x++) {
      newPixels[y * newWidth + x] = oldPixels[y * oldWidth + x];
    }
  }
  
  state.editor.fillPattern.width = newWidth;
  state.editor.fillPattern.height = newHeight;
  state.editor.fillPattern.pixels = newPixels;
  renderPatternGrid();
}

/**
 * Nudges the pattern in a direction.
 */
export function confirmPatternNudge() {
  const amount = parseInt(document.getElementById('patternNudgeAmountInput').value, 10) || 0;
  const dir = document.getElementById('patternNudgeDirectionSelect').value;
  const p = state.editor.fillPattern;
  const next = new Array(p.pixels.length).fill(false);
  
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      if (p.pixels[y * p.width + x]) {
        let nx = x, ny = y;
        if (dir === 'up') ny -= amount; else if (dir === 'down') ny += amount;
        else if (dir === 'left') nx -= amount; else if (dir === 'right') nx += amount;
        if (nx >= 0 && nx < p.width && ny >= 0 && ny < p.height) next[ny * p.width + nx] = true;
      }
    }
  }
  p.pixels = next;
  renderPatternGrid();
  document.getElementById('patternNudgeModal').classList.remove('show');
}