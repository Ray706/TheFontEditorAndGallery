/**
 * Rendering Engine for Editor and Previews
 */
import { CHARSET, PALETTES } from '../../constants.js';
import { state } from '../core/state.js';
import { CanvasPool } from './canvas-pool.js';
import { formatCharacterLabel } from '../utils/unicode.js';

// Internal buffer for the character editor to avoid flickering
let editorBufferCanvas = document.createElement('canvas');
let editorBufferCtx = editorBufferCanvas.getContext('2d');

/**
 * Gets a CSS color string from a palette index or boolean
 * @param {number|boolean} val 
 * @returns {string}
 */
export function getColor(val) {
  // Resolve palette with priority: state.editor.palette > PICO-8
  // We use a fresh reference to state.editor.palette to ensure reactivity on load
  const activePalette = state.editor?.palette;
  const palette = (Array.isArray(activePalette) && activePalette.length > 0) 
    ? activePalette 
    : PALETTES.pico8;
    
  // Coerce any input value to a numeric index. Index 0 is always transparent.
  let idx = 0;
  if (val === true || val === 'true') {
    idx = 1;
  } else if (val === false || val === 'false' || val === null || val === undefined || val === 0 || val === '0') {
    idx = 0;
  } else {
    idx = parseInt(val, 10);
  }

  if (idx === 0 || isNaN(idx)) return 'transparent';
  
  // Direct palette lookup
  if (idx < palette.length) {
    const col = palette[idx];
    if (col) return col;
  }
  
  // Direct palette lookup
  if (idx < palette.length) {
    const col = palette[idx];
    if (col) return col;
  }
  
  // If index is out of bounds (common during transitions or with corrupted data),
  // fallback to black (index 1) for indices > 0, otherwise transparent.
  return (idx > 0) ? (palette[1] || '#000000') : 'transparent';
}

/**
 * Renders the color palette in the editor
 */
export function renderPalette(onColorClick, onColorRightClick) {
  const grid = document.getElementById('paletteGrid');
  if(!grid) return;
  grid.innerHTML = '';
  const palette = state.editor.palette || PALETTES.pico8;
  palette.forEach((color, idx) => {
    const div = document.createElement('div');
    div.className = 'palette-color';
    if (idx === 0) {
        // Visual indicator that Index 0 is transparent/background
        div.style.background = 'repeating-conic-gradient(#ccc 0% 25%, #eee 0% 50%) 50% / 8px 8px';
        div.title = "Transparent / Background (Index 0)";
    } else {
        div.style.background = color;
    }
    div.addEventListener('click', () => onColorClick(idx));
    div.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      onColorRightClick(idx);
    });
    grid.appendChild(div);
  });
  updateColorPreviews();
}

/**
 * Updates the foreground/background color previews in the editor
 */
export function updateColorPreviews() {
  const p = document.getElementById('primaryColorPreview');
  const s = document.getElementById('secondaryColorPreview');
  const palette = state.editor.palette || PALETTES.pico8;
  if(p) p.style.background = palette[state.editor.primaryColor] || '#000';
  if(s) s.style.background = palette[state.editor.secondaryColor] || 'transparent';
  if (state.editor.currentTool === 'maskBrush') {
    renderMaskPalette();
  }
}

/**
 * Renders the small palette in the mask brush options
 */
export function renderMaskPalette() {
  const grid = document.getElementById('maskPaletteGrid');
  if(!grid) return;
  grid.innerHTML = '';
  const palette = state.editor.palette || PALETTES.pico8;
  palette.forEach((color, idx) => {
    const div = document.createElement('div');
    div.className = 'palette-color';
    div.style.background = color;
    div.style.height = '18px';
    div.style.border = idx === state.editor.maskColor ? '2px solid #2962ff' : '11px solid rgba(0,0,0,0.1)';
    div.onclick = () => {
        state.editor.maskColor = idx;
        renderMaskPalette();
    };
    grid.appendChild(div);
  });
}

/**
 * Renders the gradient stop list in the editor options
 */
export function renderGradientStops(onStopUpdate, onStopRemove) {
  const container = document.getElementById('gradientStopsContainer');
  if (!container) return;
  container.innerHTML = '';
  const palette = state.editor.palette || PALETTES.pico8;
  
  state.editor.gradientStops.forEach((colorIdx, i) => {
    const stopDiv = document.createElement('div');
    stopDiv.style.cssText = 'display:flex; align-items:center; gap:4px; padding:2px; border:1px solid #ddd; background:#f9f9f9;';
    
    const colorBox = document.createElement('div');
    colorBox.style.cssText = 'width:24px; height:24px; flex-shrink:0; border:1px solid #000; cursor:pointer;';
    colorBox.style.background = palette[colorIdx] || '#000';
    colorBox.title = 'Click to set to primary color';
    colorBox.addEventListener('click', () => {
      if (typeof onStopUpdate === 'function') onStopUpdate(i);
    });
    
    const spacer = document.createElement('div');
    spacer.style.flex = '1';

    const removeBtn = document.createElement('button');
    removeBtn.textContent = '×';
    removeBtn.style.cssText = 'padding:2px 8px; font-size:12px; background:#f44336; color:#fff; border:none; cursor:pointer;';
    removeBtn.disabled = state.editor.gradientStops.length <= 1;
    removeBtn.addEventListener('click', () => {
      if (typeof onStopRemove === 'function') onStopRemove(i);
    });

    stopDiv.append(colorBox, spacer, removeBtn);
    container.appendChild(stopDiv);
  });
}

/**
 * Renders the main character list preview (the "Grid" of characters)
 */
export function renderFontPreview(onCharClick) {
  try {
    const cont = document.getElementById('charsContainer');
    const wrap = document.getElementById('fontPreview');
    if (!cont || !wrap) return;
    
    // Cleanup existing canvases to prevent memory leaks and improve performance
    cont.querySelectorAll('canvas').forEach(c => CanvasPool.release(c));
    cont.innerHTML = '';

    const activeCharset = state.activeCharsetString || CHARSET;

    for (const c of activeCharset) {
      const charDiv = document.createElement('div'); 
      charDiv.className = 'char-item';
      
      const label = document.createElement('div'); 
      label.className = 'char-label'; 
      label.textContent = formatCharacterLabel(c);
      label.title = c;
      
      const canvas = CanvasPool.get();
      const previewWidth = 80;
      const aspect = state.pixelAspectRatio || 1.0;
      const previewHeight = Math.round(previewWidth * (state.gridHeight / (state.gridWidth * aspect)));
      
      canvas.width = Math.round(state.gridWidth * aspect);
      canvas.height = state.gridHeight;
      canvas.style.width = `${previewWidth}px`;
      canvas.style.height = `${previewHeight}px`;
      canvas.style.border = '1px solid #eee';
      canvas.style.background = '#fff';
      canvas.style.imageRendering = 'pixelated';
      canvas.style.display = 'block';
      canvas.style.backgroundColor = '#fff';

      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, state.gridWidth, state.gridHeight);
      
      // Draw subtle background grid to visually indicate canvas size changes
      ctx.fillStyle = 'rgba(0,0,0,0.04)';
      for (let y = 0; y < state.gridHeight; y++) {
        for (let x = 0; x < state.gridWidth; x++) {
          if ((x + y) % 2 === 0) ctx.fillRect(x, y, 1, 1);
        }
      }
      
      const pat = state.currentFont[c] || [];
      for (let y = 0; y < state.gridHeight; y++) {
        for (let x = 0; x < state.gridWidth; x++) {
          const val = pat[y * state.gridWidth + x];
          if (val !== 0 && val !== false && val !== undefined && val !== null) {
            ctx.fillStyle = getColor(val);
            ctx.fillRect(x * aspect, y, aspect, 1);
          }
        }
      }
      
      charDiv.append(label, canvas); 
      if (onCharClick) {
        charDiv.addEventListener('click', () => onCharClick(c));
      }
      cont.appendChild(charDiv);
    }
  } catch (e) {
    console.error('[Renderer] Error in renderFontPreview:', e);
  }
}

/**
 * Renders the primary character editor grid
 * @param {Array} patternToUse - Optional specific pattern to draw (e.g. while dragging)
 */
export function renderEditorGrid(patternToUse) {
  const mainCanvas = document.getElementById('mainEditorCanvas');
  const pat = patternToUse || state.editor.currentPattern;
  if (!mainCanvas || !pat) return;

  const ctx = mainCanvas.getContext('2d');
  const pixelSize = 32;
  const width = state.gridWidth * pixelSize;
  const height = state.gridHeight * pixelSize;

  if (mainCanvas.width !== width || mainCanvas.height !== height) {
    mainCanvas.width = width;
    mainCanvas.height = height;
  }

  // Update off-screen buffer dimensions
  if (editorBufferCanvas.width !== state.gridWidth || editorBufferCanvas.height !== state.gridHeight) {
    editorBufferCanvas.width = state.gridWidth;
    editorBufferCanvas.height = state.gridHeight;
  }

  // Draw pixel data into buffer
  editorBufferCtx.clearRect(0, 0, state.gridWidth, state.gridHeight);
  for (let y = 0; y < state.gridHeight; y++) {
    for (let x = 0; x < state.gridWidth; x++) {
      const val = pat[y * state.gridWidth + x];
      if (val !== 0 && val !== false) {
        editorBufferCtx.fillStyle = getColor(val);
        editorBufferCtx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Update Accessibility Grid (Hidden)
  const a11y = document.getElementById('a11yGrid');
  if (a11y) {
    a11y.innerHTML = '';
    const advWidth = state.fontWidths[state.editor.currentChar] || state.gridWidth;
    for (let i = 0; i < pat.length; i++) {
        const x = i % state.gridWidth;
        const y = Math.floor(i / state.gridWidth);
        if (x < advWidth) {
           const btn = document.createElement('button');
           btn.setAttribute('aria-label', `Pixel at ${x}, ${y}. Color index: ${pat[i]}`);
           a11y.appendChild(btn);
        }
    }
  }

  // Draw scaled background and data to main canvas
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, width, height);

  // Background checkerboard
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f0f0f0';
  for (let y = 0; y < state.gridHeight; y++) {
    for (let x = 0; x < state.gridWidth; x++) {
      if ((x + y) % 2 === 1) {
        ctx.fillRect(x * pixelSize, y * pixelSize, pixelSize, pixelSize);
      }
    }
  }

  // Composite the buffer
  ctx.drawImage(editorBufferCanvas, 0, 0, state.gridWidth, state.gridHeight, 0, 0, width, height);

  // Draw Baseline guide
  const baseLineY = (state.baseline + 1) * pixelSize;
  const isBaselineTool = state.editor.currentTool === 'baseline';
  ctx.strokeStyle = isBaselineTool ? 'rgba(255, 0, 0, 0.7)' : 'rgba(255, 0, 0, 0.3)';
  ctx.lineWidth = isBaselineTool ? 2.5 : 1.5;
  ctx.beginPath();
  ctx.moveTo(0, baseLineY);
  ctx.lineTo(width, baseLineY);
  ctx.stroke();

  // Draw Advance Width guide
  const advWidth = state.fontWidths[state.editor.currentChar] || state.gridWidth;
  ctx.fillStyle = 'rgba(41, 98, 255, 0.05)';
  ctx.fillRect(advWidth * pixelSize, 0, (state.gridWidth - advWidth) * pixelSize, height);
  ctx.strokeStyle = 'rgba(41, 98, 255, 0.3)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(advWidth * pixelSize, 0);
  ctx.lineTo(advWidth * pixelSize, height);
  ctx.stroke();

  // Draw structural grid lines
  ctx.strokeStyle = 'rgba(0,0,0,0.1)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let x = 0; x <= state.gridWidth; x++) {
    ctx.moveTo(x * pixelSize, 0);
    ctx.lineTo(x * pixelSize, height);
  }
  for (let y = 0; y <= state.gridHeight; y++) {
    ctx.moveTo(0, y * pixelSize);
    ctx.lineTo(width, y * pixelSize);
  }
  ctx.stroke();
}

/**
 * Renders the live text preview canvas with word wrapping
 */
export function renderPreviewCanvas() {
  const palette = state.editor.palette || PALETTES.pico8;
  const getColorLocal = (v) => {
    if (v === true) return palette[1] || '#000';
    if (v === false || v === 0) return null;
    return palette[v] || '#000';
  };
  
  try {
    const input = document.getElementById('previewText'); 
    const wrap = document.getElementById('previewCanvasWrap');
    if (!wrap || wrap.clientWidth <= 0) {
      if (wrap) wrap.innerHTML = '';
      return;
    }
    
    const charSp = Number(document.getElementById('charSpacing')?.value) || 2;
    const lineSp = Number(document.getElementById('lineSpacing')?.value) || 4;
    const wordSp = Number(document.getElementById('wordSpacing')?.value) || 8;
    const fontSize = Number(document.getElementById('fontSizeSelect')?.value) || 16;
    const text = String(input?.value || ''); 

    // Calculate scale and logical wrapping width
    const scale = Math.max(1, Math.floor(fontSize / state.gridHeight));
    const availableWidth = Math.max(200, wrap.clientWidth - 40); 
    const logicalMaxWidth = availableWidth / scale;

    const getWordWidth = (word) => {
        if (!word) return 0;
        let width = 0;
        const fontWidths = state.fontWidths || {};
        const chars = Array.from(word);
        chars.forEach((ch, charIndex) => {
            if (state.currentFont[ch]) {
                const cw = fontWidths[ch] || state.gridWidth;
                width += cw;
                if (charIndex < chars.length - 1) width += charSp;
            }
        });
        return width;
    };

    const finalLines = [];
    const initialLines = text.split('\\n'); 

    for(const initialLine of initialLines) {
        const words = initialLine.split(' ');
        let currentLine = '';
        let currentLineWidth = 0;

        for (const word of words) {
            const wordWidth = getWordWidth(word);
            if (currentLine.length > 0) {
                if (currentLineWidth + wordSp + wordWidth > logicalMaxWidth && currentLine !== '') {
                    finalLines.push({ text: currentLine, width: currentLineWidth });
                    currentLine = word;
                    currentLineWidth = wordWidth;
                } else {
                    currentLine += ' ' + word;
                    currentLineWidth += wordSp + wordWidth;
                }
            } else {
                currentLine = word;
                currentLineWidth = wordWidth;
            }
        }
        if (currentLine !== '') finalLines.push({ text: currentLine, width: currentLineWidth });
    }

    // Determine canvas dimensions. Expand width if any line is longer than the container.
    const maxLineWidth = Math.max(...finalLines.map(l => l.width), 0);
    const canvasLogicalWidth = Math.max(logicalMaxWidth, maxLineWidth);
    const canvasLogicalHeight = finalLines.length * state.gridHeight + Math.max(0, finalLines.length - 1) * lineSp;

    const kerning = state.kerning || {};
    const canvas = CanvasPool.get();
    canvas.width = Math.max(1, Math.ceil(canvasLogicalWidth * scale));
    canvas.height = Math.max(1, Math.ceil(canvasLogicalHeight * scale));
    
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    
    // Apply gallery background settings to the main preview canvas
    let bgStyle = '#ffffff';
    if (state.gallery.previewBgMode === 'black') bgStyle = '#000000';
    else if (state.gallery.previewBgMode === 'custom') bgStyle = state.gallery.previewBgColor;
    else if (state.gallery.previewBgMode === 'white') bgStyle = '#ffffff';
    
    ctx.fillStyle = bgStyle;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let y = 0;
    const fontWidths = state.fontWidths || {};
    state.editor.previewLayout = [];

    for (const lineObj of finalLines) {
      let x = 0;
      let prevChar = null;
      for (const ch of lineObj.text) {
        if (ch === ' ') {
          x += wordSp * scale;
          prevChar = null;
          continue;
        }
        
        // Apply kerning
        if (prevChar && kerning[prevChar + ch]) {
            x += kerning[prevChar + ch] * scale;
        }

        const pat = state.currentFont[ch];
        const cw = fontWidths[ch] || state.gridWidth;
        if (pat) {
          for (let r = 0; r < state.gridHeight; r++) {
            for (let c = 0; c < state.gridWidth; c++) {
              if (c >= cw) continue; // Respect variable width
              const val = pat[r * state.gridWidth + c];
              const col = getColorLocal(val);
              if (col) {
                ctx.fillStyle = col;
                ctx.fillRect(
                  Math.floor(x + c * scale), 
                  Math.floor(y + r * scale), 
                  scale, 
                  scale
                );
              }
            }
          }
          state.editor.previewLayout.push({
              char: ch, x: x, y: y,
              w: cw * scale, h: state.gridHeight * scale, scale: scale
          });
          x += (cw + charSp) * scale;
        }
        prevChar = ch;
      }
      y += (state.gridHeight + lineSp) * scale;
    }

    canvas.style.width = '100%';
    canvas.style.maxWidth = `${canvas.width}px`;
    canvas.style.height = 'auto';
    canvas.style.imageRendering = 'pixelated';
    
    const oldCanvas = wrap.querySelector('canvas');
    if (oldCanvas) CanvasPool.release(oldCanvas);
    
    wrap.innerHTML = '';
    wrap.appendChild(canvas);
  } catch (e) {
    console.error('[Renderer] Error in renderPreviewCanvas:', e);
  }
}
