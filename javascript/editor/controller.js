/**
 * Character Editor Controller
 * Manages the modal lifecycle, tools, and event bridging for the paint editor.
 */
import { CHARSET } from '../../constants.js';
import { state, persistState } from '../core/state.js';
import { getRoom } from '../gallery/service.js';
import * as DrawingPrimitives from './drawing-primitives.js';
import * as FillAlgorithms from './fill-algorithms.js';
import * as SpecialtyBrushes from './specialty-brushes.js';
import * as TransformOps from './transform-ops.js';
import * as Renderer from '../ui/renderer.js';
import * as NibEditor from './nib-editor.js';
import { showError, logError } from '../utils/security.js';
import { formatCharacterLabel } from '../utils/unicode.js';

let lastActiveElement = null;

/**
 * Opens the editor for a specific character
 */
export function open(ch, onSave) {
  try {
    // Hide main content to simulate a separate screen
    const container = document.querySelector('.container');
    if (container) container.style.display = 'none';

    lastActiveElement = document.activeElement;
    state.editor.currentChar = ch;
    
    // Ensure the character pattern exists and is correctly formatted
    if (!Array.isArray(state.currentFont[ch])) {
      state.currentFont[ch] = new Array(state.gridWidth * state.gridHeight).fill(0);
    }
    
    // Create a working copy for the session
    state.editor.currentPattern = [...state.currentFont[ch]].map(v => {
      if (typeof v === 'boolean') return v ? 1 : 0;
      return Number(v) || 0;
    });

    state.editor.history.clear();
    state.editor.history.push(state.editor.currentPattern, 'Initial state');

    const modal = document.getElementById('editorModal');
    const mc = document.getElementById('modalChar');
    if (!modal || !mc) return;
    
    mc.textContent = formatCharacterLabel(ch);
    mc.title = ch;

    const widthInput = document.getElementById('charWidthInput');
    if (widthInput) {
      widthInput.value = state.fontWidths[ch] || state.gridWidth;
      widthInput.oninput = (e) => {
        const cur = state.editor.currentChar;
        if (cur) {
          state.fontWidths[cur] = parseInt(e.target.value) || state.gridWidth;
          Renderer.renderPreviewCanvas();
          Renderer.renderEditorGrid();
        }
      };
    }
    
    Renderer.renderPalette(
      (idx) => { state.editor.primaryColor = idx; Renderer.updateColorPreviews(); },
      (idx) => { state.editor.secondaryColor = idx; Renderer.updateColorPreviews(); }
    );

    // FIX: Clear the preset dropdown when the editor opens so it doesn't
    // falsely show "Pico-8" (or another preset name) when a font-embedded
    // custom palette is active. The swatch bar already reflects the correct
    // state.editor.palette; only the dropdown label needs clearing.
    const presetSelectInEditor = document.getElementById('palettePresetSelect');
    if (presetSelectInEditor) presetSelectInEditor.value = '';

    Renderer.renderEditorGrid();
    
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');

    // Real-time presence: mark user as editing this font
    getRoom().then(socket => {
        if (socket.presence && typeof socket.presence.update === 'function') {
            socket.presence.update({ editing_font_id: state.fontOrigin?.id || 'local-unsaved' });
        }
    });

    // Zoom to fit by default if not previously set by the user
    if (state.editor.zoom === null) {
      zoomToFit();
    } else {
      applyZoom();
    }
    updateHistoryButtons();
    
    const saveBtn = document.getElementById('saveCharBtn');
    if (saveBtn) {
      saveBtn.onclick = () => {
        state.currentFont[state.editor.currentChar] = [...state.editor.currentPattern];
        onSave();
        close();
      };
      saveBtn.focus();
    }

    setupEvents();
  } catch (e) {
    logError('EditorController.open', e);
  }
}

/**
 * Saves current glyph and jumps to the next one in the charset
 */
export function jumpNext() {
  const chars = Array.from(state.activeCharsetString || CHARSET);
  const idx = chars.indexOf(state.editor.currentChar);
  if (idx === -1) return;
  
  // Save current
  state.currentFont[state.editor.currentChar] = [...state.editor.currentPattern];
  
  const nextIdx = (idx + 1) % chars.length;
  const nextChar = chars[nextIdx];
  
  // Transition to next char without closing modal
  state.editor.currentChar = nextChar;
  const nextCharLabel = document.getElementById('modalChar');
  if (nextCharLabel) {
    nextCharLabel.textContent = formatCharacterLabel(nextChar);
    nextCharLabel.title = nextChar;
  }
  
  if (!Array.isArray(state.currentFont[nextChar])) {
    state.currentFont[nextChar] = new Array(state.gridWidth * state.gridHeight).fill(0);
  }
  
  state.editor.currentPattern = [...state.currentFont[nextChar]].map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : (Number(v) || 0)));
  state.editor.history.clear();
  state.editor.history.push(state.editor.currentPattern, 'Jumped to character');

  const widthInput = document.getElementById('charWidthInput');
  if (widthInput) widthInput.value = state.fontWidths[nextChar] || state.gridWidth;

  Renderer.renderEditorGrid();
  Renderer.renderPreviewCanvas();
  persistState();
}

/**
 * Saves current glyph and jumps to the previous one in the charset
 */
export function jumpPrev() {
  const chars = Array.from(state.activeCharsetString || CHARSET);
  const idx = chars.indexOf(state.editor.currentChar);
  if (idx === -1) return;
  
  // Save current
  state.currentFont[state.editor.currentChar] = [...state.editor.currentPattern];
  
  // Cycle back: if idx is 0, (0 - 1 + length) % length = last index
  const prevIdx = (idx - 1 + chars.length) % chars.length;
  const prevChar = chars[prevIdx];
  
  // Transition to prev char
  state.editor.currentChar = prevChar;
  const prevCharLabel = document.getElementById('modalChar');
  if (prevCharLabel) {
    prevCharLabel.textContent = formatCharacterLabel(prevChar);
    prevCharLabel.title = prevChar;
  }
  
  if (!Array.isArray(state.currentFont[prevChar])) {
    state.currentFont[prevChar] = new Array(state.gridWidth * state.gridHeight).fill(0);
  }
  
  state.editor.currentPattern = [...state.currentFont[prevChar]].map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : (Number(v) || 0)));
  state.editor.history.clear();
  state.editor.history.push(state.editor.currentPattern, 'Jumped to character');

  const widthInput = document.getElementById('charWidthInput');
  if (widthInput) widthInput.value = state.fontWidths[prevChar] || state.gridWidth;

  Renderer.renderEditorGrid();
  Renderer.renderPreviewCanvas();
  persistState();
}

/**
 * Closes the editor modal
 */
export function close() {
  state.editor.currentChar = '';
  state.editor.currentPattern = null;
  state.editor.history.clear();

  // Clear editing status in presence
  getRoom().then(socket => {
      if (socket.presence && typeof socket.presence.update === 'function') {
          socket.presence.update({ editing_font_id: null });
      }
  });

  const modal = document.getElementById('editorModal');
  if (modal) {
    modal.classList.remove('show');
    modal.setAttribute('aria-hidden', 'true');
  }
  // Reveal main content
  const container = document.querySelector('.container');
  if (container) container.style.display = '';

  if (lastActiveElement) lastActiveElement.focus();
  stopSpray();
}

/**
 * Sets the active drawing tool
 */
export function setTool(tool) {
  state.editor.currentTool = tool;
  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  });
  
  const sizeOptions = document.getElementById('sizeOptions');
  const shapeOpts = document.getElementById('shapeFillOptions');
  const gradientOpts = document.getElementById('gradientOptions');
  
  const isDrawTool = ['pencil', 'brush', 'eraser', 'spray', 'crayon', 'line', 'rect', 'circle', 'oval', 'drip', 'gradientBrush', 'textureFill', 'maskBrush'].includes(tool);
  if (sizeOptions) sizeOptions.style.display = isDrawTool ? 'flex' : 'none';

  const editNibBtn = document.getElementById('editNibBtn');
  if (editNibBtn) editNibBtn.style.display = (isDrawTool && state.editor.brushShape === 'custom') ? 'block' : 'none';
  
  const isSpray = tool === 'spray';
  document.querySelectorAll('.spray-only').forEach(el => el.style.display = isSpray ? 'block' : 'none');
  
  const maskOpts = document.getElementById('maskToolOptions');
  if (maskOpts) {
    maskOpts.style.display = (tool === 'maskBrush') ? 'block' : 'none';
    if (tool === 'maskBrush') Renderer.renderMaskPalette();
  }

  const isLineOrShape = ['line', 'rect', 'circle', 'oval'].includes(tool);
  document.querySelectorAll('.line-width-only').forEach(el => el.style.display = isLineOrShape ? 'block' : 'none');

  const isShape = ['rect', 'circle', 'oval'].includes(tool);
  if (shapeOpts) shapeOpts.style.display = isShape ? 'flex' : 'none';

  const isGradientOrTexture = ['gradient', 'gradientBrush', 'textureFill'].includes(tool);
  if (gradientOpts) {
    gradientOpts.style.display = isGradientOrTexture ? 'flex' : 'none';
    if (isGradientOrTexture) refreshGradientStops();
  }
}

/**
 * Applies a one-time operation to the pattern (Invert, Flip, etc.)
 */
export function applyOperation(op) {
  if (!state.editor.currentPattern) return;
  const pat = state.editor.currentPattern;
  let applied = false;
  
  switch (op) {
    case 'invert':
      for (let i = 0; i < pat.length; i++) pat[i] = (pat[i] ? 0 : 1);
      applied = true;
      break;
    case 'outline':
      const original = [...pat];
      const gw = state.gridWidth, gh = state.gridHeight;
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          const idx = y * gw + x;
          if (original[idx]) {
            pat[idx] = 0;
          } else {
            const hasNeighbor = [[x-1,y],[x+1,y],[x,y-1],[x,y+1]].some(([nx, ny]) => 
              nx >= 0 && nx < gw && ny >= 0 && ny < gh && original[ny * gw + nx]
            );
            pat[idx] = hasNeighbor ? 1 : 0;
          }
        }
      }
      applied = true;
      break;
    case 'mirrorH':
      state.editor.currentPattern = TransformOps.mirrorH(pat, state.gridWidth, state.gridHeight);
      applied = true;
      break;
    case 'mirrorV':
      state.editor.currentPattern = TransformOps.mirrorV(pat, state.gridWidth, state.gridHeight);
      applied = true;
      break;
    case 'rotate90':
      if (state.gridWidth !== state.gridHeight) return showError("Requires square grid");
      state.editor.currentPattern = TransformOps.rotate90CW(pat, state.gridWidth, state.gridHeight);
      applied = true;
      break;
    case 'rotate90Left':
      if (state.gridWidth !== state.gridHeight) return showError("Requires square grid");
      state.editor.currentPattern = TransformOps.rotate90CCW(pat, state.gridWidth, state.gridHeight);
      applied = true;
      break;
    case 'rmEven':
      for (let y = 1; y < state.gridHeight; y += 2) 
        for (let x = 0; x < state.gridWidth; x++) pat[y * state.gridWidth + x] = 0;
      applied = true;
      break;
    case 'rmOdd':
      for (let y = 0; y < state.gridHeight; y += 2) 
        for (let x = 0; x < state.gridWidth; x++) pat[y * state.gridWidth + x] = 0;
      applied = true;
      break;
    case 'nudge':
      document.getElementById('charNudgeModal').classList.add('show');
      break;
    case 'autoNudgeLeft':
      state.editor.currentPattern = TransformOps.autoNudgeLeft(pat, state.gridWidth, state.gridHeight);
      applied = true;
      break;
    case 'trimWidth':
      trimWidthToContent();
      applied = false; 
      break;
    case 'removeTrim':
      state.fontWidths[state.editor.currentChar] = state.gridWidth;
      const widthInput = document.getElementById('charWidthInput');
      if (widthInput) widthInput.value = state.gridWidth;
      applied = false;
      Renderer.renderEditorGrid();
      Renderer.renderPreviewCanvas();
      break;
    case 'replaceColor':
      window.dispatchEvent(new CustomEvent('triggerReplaceColor', { detail: { scope: 'char' } }));
      applied = false;
      break;
  }
  
  if (applied) {
    state.editor.history.push(state.editor.currentPattern, op);
    Renderer.renderEditorGrid();
  }
}

/**
 * Trims the advance width of the character to the rightmost non-empty pixel.
 */
function trimWidthToContent() {
  const pat = state.editor.currentPattern;
  if (!pat) return;
  const gw = state.gridWidth;
  const gh = state.gridHeight;
  let maxW = 0;
  
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      if (pat[y * gw + x] !== 0) {
        if (x + 1 > maxW) maxW = x + 1;
      }
    }
  }
  
  // Update state and UI
  const finalWidth = maxW || 1; // Minimum width of 1
  state.fontWidths[state.editor.currentChar] = finalWidth;
  const widthInput = document.getElementById('charWidthInput');
  if (widthInput) widthInput.value = finalWidth;
  
  Renderer.renderEditorGrid();
  Renderer.renderPreviewCanvas();
}

/**
 * Handles character-level undo/redo
 */
export function undo() {
  const prev = state.editor.history.undo();
  if (prev) { state.editor.currentPattern = prev; Renderer.renderEditorGrid(); }
}
export function redo() {
  const next = state.editor.history.redo();
  if (next) { state.editor.currentPattern = next; Renderer.renderEditorGrid(); }
}

export function zoomToFit() {
  const viewport = document.querySelector('.editor-viewport');
  if (!viewport) return;
  const vw = viewport.clientWidth - 40;
  const vh = viewport.clientHeight - 40;
  const cw = state.gridWidth * 32;
  const ch = state.gridHeight * 32;
  if (cw > 0 && ch > 0) {
    const fitZoom = Math.min(vw / cw, vh / ch);
    state.editor.zoom = Math.max(0.1, Math.min(20, Math.floor(fitZoom * 10) / 10));
    state.editor.panOffset = { x: 0, y: 0 };
    applyZoom();
  }
}

function applyZoom() {
  const z = state.editor.zoom || 4;
  const grid = document.getElementById('editorGrid');
  if (grid) {
    grid.style.transform = `translate(${state.editor.panOffset.x}px, ${state.editor.panOffset.y}px) scale(${z})`;
  }
  
  const slider = document.getElementById('editorZoom');
  const input = document.getElementById('editorZoomValue');
  if (slider && parseFloat(slider.value) !== z) slider.value = z;
  if (input && parseFloat(input.value) !== z) input.value = z;
}

function updateHistoryButtons() {
  const undoBtn = document.getElementById('charUndoBtn');
  const redoBtn = document.getElementById('charRedoBtn');
  if (undoBtn) undoBtn.disabled = !state.editor.history.canUndo();
  if (redoBtn) redoBtn.disabled = !state.editor.history.canRedo();
}

export function refreshGradientStops() {
  const gType = document.getElementById('gradientTypeSelect')?.value;
  const stopsContainer = document.getElementById('gradientStopsContainer');
  const addStopBtn = document.getElementById('addGradientStopBtn');
  
  const showStops = gType !== 'pattern';
  if (stopsContainer) stopsContainer.style.display = showStops ? 'flex' : 'none';
  if (addStopBtn) addStopBtn.style.display = showStops ? 'block' : 'none';

  Renderer.renderGradientStops(
    (idx) => { 
      state.editor.gradientStops[idx] = state.editor.primaryColor; 
      refreshGradientStops(); 
    },
    (idx) => { 
      state.editor.gradientStops.splice(idx, 1); 
      refreshGradientStops(); 
    }
  );
}

// Internal Event Handling
function getCanvasPos(e) {
  const canvas = document.getElementById('mainEditorCanvas');
  if (!canvas) return { x: 0, y: 0 };
  const rect = canvas.getBoundingClientRect();
  const relX = (e.clientX - rect.left) / rect.width;
  const relY = (e.clientY - rect.top) / rect.height;
  return { 
    x: Math.max(0, Math.min(state.gridWidth - 1, Math.floor(relX * state.gridWidth))), 
    y: Math.max(0, Math.min(state.gridHeight - 1, Math.floor(relY * state.gridHeight))) 
  };
}

function handleDraw(e) {
  const pos = getCanvasPos(e);
  const { startPos, lastPos, currentTool, primaryColor, secondaryColor, tempPattern } = state.editor;
  const color = e.buttons === 2 ? secondaryColor : primaryColor;

  if (currentTool === 'pan') {
    const dx = (e.clientX - state.editor.mouseStart.clientX);
    const dy = (e.clientY - state.editor.mouseStart.clientY);
    state.editor.panOffset.x = state.editor.panStart.x + dx;
    state.editor.panOffset.y = state.editor.panStart.y + dy;
    applyZoom();
    return;
  }

  if (currentTool === 'baseline') {
    state.baseline = pos.y;
    Renderer.renderEditorGrid();
    // Persist change font-wide and refresh main page previews
    window.dispatchEvent(new CustomEvent('refreshFontPreview'));
    persistState();
    return;
  }
  
  if (['pencil', 'brush', 'eraser', 'crayon', 'drip', 'gradientBrush', 'noise', 'textureFill', 'maskBrush'].includes(currentTool)) {
    const drawColor = currentTool === 'eraser' ? 0 : color;
    const shape = currentTool === 'pencil' ? 'square' : state.editor.brushShape;
    
    const draw = (x0, y0, x1, y1) => {
        const maskColor = (currentTool === 'maskBrush') ? state.editor.maskColor : null;
        
        DrawingPrimitives.drawInterpolatedLine(
          x0, y0, x1, y1, drawColor, state.editor.brushSize, tempPattern, 
          state.gridWidth, state.gridHeight, shape, currentTool, 
          { 
            maskColor: maskColor,
            crayonPattern: state.editor.crayonPattern,
            nibPattern: state.editor.nibPattern,
            drawDrip: SpecialtyBrushes.drawDrip,
            drawGradientPoint: (x, y, size, pat, gw, gh) => {
              const type = document.getElementById('gradientTypeSelect')?.value || 'linear-v';
              if (type.startsWith('tex-')) {
                 FillAlgorithms.drawTextureAt(x, y, size, pat, gw, gh, type.replace('tex-', ''), state.editor.gradientStops);
              } else if (type.startsWith('dither-')) {
                 FillAlgorithms.drawTextureAt(x, y, size, pat, gw, gh, type.replace('dither-', ''), state.editor.gradientStops);
              } else {
                 SpecialtyBrushes.drawGradientPoint(x, y, size, pat, gw, gh, type, state.editor.gradientStops);
              }
            },
            drawNoise: (x, y, color, size, pat, gw, gh) => {
              SpecialtyBrushes.drawNoise(x, y, color, size, pat, gw, gh, 0.4);
            },
            drawTexture: (x, y, size, pat, gw, gh) => {
                const gType = document.getElementById('gradientTypeSelect')?.value || 'pattern';
                if (gType !== 'pattern' && (gType.startsWith('tex-') || gType.startsWith('dither-'))) {
                    FillAlgorithms.drawTextureAt(x, y, size, pat, gw, gh, gType.replace(/^tex-|dither-/, ''), state.editor.gradientStops);
                } else {
                    const p = state.editor.fillPattern;
                    const r = (size - 1) / 2;
                    for (let dy = Math.floor(-r); dy <= Math.ceil(r); dy++) {
                        for (let dx = Math.floor(-r); dx <= Math.ceil(r); dx++) {
                            const nx = x + dx, ny = y + dy;
                            if (nx >= 0 && nx < gw && ny >= 0 && ny < gh) {
                                let inside = (shape === 'round') ? (Math.sqrt(dx*dx + dy*dy) <= r + 0.1) : true;
                                if (inside) pat[ny * gw + nx] = p.pixels[(ny % p.height) * p.width + (nx % p.width)];
                            }
                        }
                    }
                }
            }
          }
        );
    };

    draw(lastPos.x, lastPos.y, pos.x, pos.y);
    if (window.navigator.vibrate && pos.x !== lastPos.x) window.navigator.vibrate(2);
    
    const { h, v } = state.editor.symmetry;
    const midX = (state.gridWidth - 1) / 2;
    const midY = (state.gridHeight - 1) / 2;
    if (h) draw(Math.round(2*midX - lastPos.x), lastPos.y, Math.round(2*midX - pos.x), pos.y);
    if (v) draw(lastPos.x, Math.round(2*midY - lastPos.y), pos.x, Math.round(2*midY - pos.y));
    if (h && v) draw(Math.round(2*midX - lastPos.x), Math.round(2*midY - lastPos.y), Math.round(2*midX - pos.x), Math.round(2*midY - pos.y));

    state.editor.lastPos = pos;
  } else if (currentTool === 'picker') {
    const picked = tempPattern[pos.y * state.gridWidth + pos.x];
    if (e.buttons === 2) state.editor.secondaryColor = picked;
    else state.editor.primaryColor = picked;
    Renderer.updateColorPreviews();
    return;
  } else if (currentTool === 'fill') {
    FillAlgorithms.floodFill(pos.x, pos.y, color, tempPattern, state.gridWidth, state.gridHeight);
  } else if (currentTool === 'crayon' && state.editor.isDrawing) {
     // Tool specifically handles its own stamp if needed, but drawing line is already covered
  } else if (currentTool === 'textureFill') {
    const gType = document.getElementById('gradientTypeSelect')?.value || 'pattern';
    if (gType === 'pattern') {
       FillAlgorithms.floodFillPattern(pos.x, pos.y, tempPattern, state.gridWidth, state.gridHeight, state.editor.fillPattern);
    } else if (gType.startsWith('tex-') || gType.startsWith('dither-')) {
       FillAlgorithms.floodFillTexture(pos.x, pos.y, tempPattern, state.gridWidth, state.gridHeight, gType.replace(/^tex-|dither-/, ''), state.editor.gradientStops);
    } else {
       FillAlgorithms.floodFillGradient(pos.x, pos.y, tempPattern, state.gridWidth, state.gridHeight, gType, state.editor.gradientStops);
    }
  } else if (currentTool === 'gradient') {
    const gType = document.getElementById('gradientTypeSelect')?.value || 'linear-v';
    if (gType.startsWith('tex-') || gType.startsWith('dither-')) {
       FillAlgorithms.floodFillTexture(pos.x, pos.y, tempPattern, state.gridWidth, state.gridHeight, gType.replace(/^tex-|dither-/, ''), state.editor.gradientStops);
    } else {
       FillAlgorithms.floodFillGradient(pos.x, pos.y, tempPattern, state.gridWidth, state.gridHeight, gType, state.editor.gradientStops);
    }
  } else if (['line', 'rect', 'circle', 'oval'].includes(currentTool)) {
    state.editor.tempPattern = [...state.editor.currentPattern];
    const opts = { width: state.editor.lineWidth, mode: state.editor.shapeFill, secondaryColor };
    if (currentTool === 'line') DrawingPrimitives.drawLine(startPos.x, startPos.y, pos.x, pos.y, color, state.editor.tempPattern, state.gridWidth, state.gridHeight, state.editor.lineWidth, state.editor.brushShape);
    else if (currentTool === 'rect') DrawingPrimitives.drawRect(startPos.x, startPos.y, pos.x, pos.y, color, state.editor.tempPattern, state.gridWidth, state.gridHeight, opts);
    else if (currentTool === 'circle') DrawingPrimitives.drawCircle(startPos.x, startPos.y, pos.x, pos.y, color, state.editor.tempPattern, state.gridWidth, state.gridHeight, opts);
    else if (currentTool === 'oval') DrawingPrimitives.drawOval(startPos.x, startPos.y, pos.x, pos.y, color, state.editor.tempPattern, state.gridWidth, state.gridHeight, opts);
  }
  
  Renderer.renderEditorGrid(state.editor.tempPattern);
}

function startSpray(pos, color) {
  stopSpray();
  state.editor.sprayInterval = setInterval(() => {
    const p = state.editor.lastPos || pos;
    SpecialtyBrushes.drawSpray(p.x, p.y, color, state.editor.tempPattern, state.editor.brushSize * 1.5, state.editor.sprayFlow, state.gridWidth, state.gridHeight);
    Renderer.renderEditorGrid(state.editor.tempPattern);
  }, 50);
}

function stopSpray() {
  if (state.editor.sprayInterval) { clearInterval(state.editor.sprayInterval); state.editor.sprayInterval = null; }
}

function setupEvents() {
  const canvas = document.getElementById('mainEditorCanvas');
  if (!canvas) return;

  canvas.onmousedown = (e) => {
    if (typeof e.preventDefault === 'function') e.preventDefault();
    
    const pos = getCanvasPos(e);
    
    // Legacy support for Alt + click/drag to adjust baseline
    if (e.altKey) {
        state.baseline = Math.max(0, Math.min(state.gridHeight - 1, pos.y));
        Renderer.renderEditorGrid();
        return;
    }

    state.editor.isDrawing = true;
    state.editor.startPos = pos;
    state.editor.lastPos = pos;
    state.editor.mouseStart = { clientX: e.clientX, clientY: e.clientY };
    state.editor.panStart = { ...state.editor.panOffset };
    state.editor.tempPattern = [...state.editor.currentPattern];
    if (state.editor.currentTool === 'crayon') state.editor.crayonPattern = SpecialtyBrushes.generateCrayonPattern();
    if (state.editor.currentTool === 'spray') startSpray(pos, e.buttons === 2 ? state.editor.secondaryColor : state.editor.primaryColor);
    else handleDraw(e);
  };

  const moveHandler = (e) => {
    if (!state.editor.isDrawing) return;
    const pos = getCanvasPos(e);
    if (state.editor.currentTool === 'spray') state.editor.lastPos = pos;
    else handleDraw(e);
  };

  const endHandler = () => {
    if (!state.editor.isDrawing) return;
    state.editor.isDrawing = false;
    stopSpray();
    state.editor.currentPattern = [...state.editor.tempPattern];
    state.editor.history.push(state.editor.currentPattern, state.editor.currentTool);
    updateHistoryButtons();
    Renderer.renderEditorGrid();
  };

  window.onmousemove = moveHandler;
  window.onmouseup = endHandler;
  
  let lastTouchDist = 0;

  canvas.ontouchstart = (e) => { 
    if (e.touches.length === 2) {
      // Start pinch
      state.editor.isDrawing = false;
      stopSpray();
      lastTouchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    } else {
      if (e.cancelable) e.preventDefault(); 
      canvas.onmousedown(e.touches[0]); 
    }
  };

  window.ontouchmove = (e) => { 
    if (e.touches.length === 2) {
      // Handle pinch zoom
      if (e.cancelable) e.preventDefault();
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      if (lastTouchDist > 0) {
        const delta = (dist - lastTouchDist) / 50;
        const newZoom = Math.max(0.1, Math.min(20, (state.editor.zoom || 4) + delta));
        state.editor.zoom = Math.round(newZoom * 10) / 10;
        applyZoom();
      }
      lastTouchDist = dist;
    } else if (state.editor.isDrawing) {
      moveHandler(e.touches[0]); 
    }
  };

  window.ontouchend = (e) => {
    if (e.touches.length < 2) lastTouchDist = 0;
    endHandler();
  };

  // Sync state with UI on changes
  const slider = document.getElementById('editorZoom');
  const input = document.getElementById('editorZoomValue');
  
  const onZoomChange = (val) => {
    state.editor.zoom = Math.max(0.1, Math.min(20, parseFloat(val) || 1));
    applyZoom();
    // Persist zoom setting
    persistState();
  };

  if (slider) slider.oninput = (e) => onZoomChange(e.target.value);
  if (input) input.onchange = (e) => onZoomChange(e.target.value);
  document.getElementById('zoomToFitBtn')?.addEventListener('click', () => zoomToFit());

  const shapeSelect = document.getElementById('toolShapeSelect');
  if (shapeSelect) {
      shapeSelect.value = state.editor.brushShape;
      shapeSelect.onchange = (e) => {
          state.editor.brushShape = e.target.value;
          const eb = document.getElementById('editNibBtn');
          if (eb) eb.style.display = (e.target.value === 'custom') ? 'block' : 'none';
          persistState();
      };
  }

  document.getElementById('editNibBtn')?.addEventListener('click', () => NibEditor.open());
  document.getElementById('setNibSizeBtn')?.addEventListener('click', () => NibEditor.setSize());
  document.getElementById('saveNibBtn')?.addEventListener('click', () => {
    document.getElementById('nibModal').classList.remove('show');
    persistState();
  });

  const symHCheck = document.getElementById('symHCheck');
  const symVCheck = document.getElementById('symVCheck');
  if (symHCheck) {
      symHCheck.checked = state.editor.symmetry.h;
      symHCheck.onchange = (e) => { state.editor.symmetry.h = e.target.checked; persistState(); };
  }
  if (symVCheck) {
      symVCheck.checked = state.editor.symmetry.v;
      symVCheck.onchange = (e) => { state.editor.symmetry.v = e.target.checked; persistState(); };
  }

  state.editor.history.onUpdate = updateHistoryButtons;
}
