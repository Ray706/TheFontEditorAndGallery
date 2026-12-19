/**
 * File I/O and Export Module
 * Handles downloading different font formats and processing file imports.
 */
import { CHARSET, PALETTES } from '../../constants.js';
import { getCodePointList } from '../utils/unicode.js';
import { state, persistState } from '../core/state.js';
import { fontToBinary, binaryToFont, buildFontBuffer, buildOpentypeFontFromData, patternToSVG, fontToSVGMap, textToSVG, createWoff2, createWoff1 } from '../utils/codec.js';
import { normalizeRecord } from '../gallery/service.js';
import { logError, showError } from '../utils/security.js';
import * as Renderer from '../ui/renderer.js';

/**
 * Downloads a binary blob as a file
 */
export function downloadBlob(blob, filename) {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    // Delay removal and revocation to ensure browsers (especially Safari/mobile) 
    // have time to process the download request.
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  } catch (e) {
    logError('downloadBlob', e);
  }
}

/**
 * Exports the current font as a ZIP containing individual SVG files for each glyph
 */
export async function downloadGlyphSvgsZip() {
  try {
    if (typeof JSZip === 'undefined') return showError('JSZip not loaded');
    const zip = new JSZip();
    const folder = zip.folder("svgs");
    const fontName = (document.getElementById('fontName')?.value || 'font').replace(/[^a-z0-9_\-]+/gi, '_');

    const keys = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
    for (const char of keys) {
      const pat = state.currentFont[char];
      if (pat && pat.some(v => v !== 0 && v !== false)) {
        const svg = patternToSVG(pat, state.gridWidth, state.gridHeight, state.editor.palette);
        // Use a safe filename for special characters
        const safeChar = char.match(/[a-z0-9]/i) ? char : `char_${char.codePointAt(0)}`;
        folder.file(`${safeChar}.svg`, svg);
      }
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `${fontName}-svgs.zip`);
  } catch (e) {
    logError('downloadSvgsZip', e);
  }
}

/**
 * Exports the current font as a BIN file
 */
export function downloadCurrentBIN() {
  try {
    const bin = fontToBinary(state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, state.fontWidths, state.kerning);
    downloadBlob(new Blob([bin], { type: 'application/octet-stream' }), 'pixel-font.bin');
  } catch (e) {
    logError('downloadBIN', e);
  }
}

/**
 * Generates a Character Map PNG blob for the current font
 */
export function getFontMapBlob() {
  return new Promise((resolve) => {
    try {
      const allChars = Array.from(new Set([...getCodePointList(CHARSET), ...Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'))]));
      const cols = 16;
      const rows = Math.ceil(allChars.length / cols);
      
      const canvas = document.createElement('canvas');
      canvas.width = cols * state.gridWidth;
      canvas.height = rows * state.gridHeight;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      allChars.forEach((char, i) => {
        const xOffset = (i % cols) * state.gridWidth;
        const yOffset = Math.floor(i / cols) * state.gridHeight;
        const pat = state.currentFont[char];
        if (pat) {
          for (let r = 0; r < state.gridHeight; r++) {
            for (let c = 0; c < state.gridWidth; c++) {
              const val = pat[r * state.gridWidth + c];
              if (val !== 0 && val !== false) {
                ctx.fillStyle = Renderer.getColor(val);
                ctx.fillRect(xOffset + c, yOffset + r, 1, 1);
              }
            }
          }
        }
      });
      canvas.toBlob(resolve);
    } catch (e) {
      logError('getFontMapBlob', e);
      resolve(null);
    }
  });
}

/**
 * Generates a Preview text PNG blob for the current font
 */
export function getPreviewBlob() {
  return new Promise((resolve) => {
    try {
      const canvas = document.querySelector('#previewCanvasWrap canvas');
      if (!canvas) {
        showError('Preview canvas not available');
        return resolve(null);
      }
      canvas.toBlob(resolve);
    } catch (e) {
      logError('getPreviewBlob', e);
      resolve(null);
    }
  });
}

/**
 * Exports the current font as a Character Map PNG
 */
export async function downloadCurrentMapPNG() {
  const blob = await getFontMapBlob();
  if (blob) {
    const fontName = (document.getElementById('fontName').value || 'font').replace(/[^a-z0-9_\-]+/gi, '_');
    downloadBlob(blob, `${fontName}-map.png`);
  }
}

/**
 * Generates and downloads a DEF.MD file describing the PNG character map
 */
export function downloadCharacterMapDef() {
  try {
    const fontName = (document.getElementById('fontName')?.value || 'PixelFont').trim();
    const cols = 16;
    const fontKeys = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
    const chars = Array.from(new Set([...getCodePointList(CHARSET), ...fontKeys]));
    const rows = Math.ceil(chars.length / cols);
    const charWidths = state.fontWidths || {};

    let md = `# Sprite Sheet Definition: ${fontName}\n\n`;
    md += `## Global Metadata\n`;
    md += `- **Grid Width (Max)**: ${state.gridWidth}px\n`;
    md += `- **Grid Height**: ${state.gridHeight}px\n`;
    md += `- **Columns**: ${cols}\n`;
    md += `- **Rows**: ${rows}\n`;
    md += `- **Total Characters**: ${chars.length}\n`;
    md += `- **Sheet Dimensions**: ${cols * state.gridWidth}x${rows * state.gridHeight} px\n\n`;

    md += `## Character Mapping & Order\n`;
    md += `Characters are ordered from top-left to bottom-right, row by row.\n\n`;
    
    md += `| Index | Char | X (px) | Y (px) | Advance Width |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- |\n`;

    chars.forEach((char, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = col * state.gridWidth;
      const y = row * state.gridHeight;
      const advWidth = charWidths[char] !== undefined ? charWidths[char] : state.gridWidth;
      
      // Escape backticks and pipes for MD table safety
      let displayChar = char;
      if (displayChar === '`') displayChar = '\\`';
      if (displayChar === '|') displayChar = '\\|';
      
      md += `| ${i} | \`${displayChar}\` | ${x} | ${y} | ${advWidth} |\n`;
    });

    md += `\n## Usage for AI Agents\n`;
    md += `To extract a character sprite, find its index in the table above. `;
    md += `The bounding box for any character is \`[X, Y, Grid Width, Grid Height]\`. `;
    md += `Use the **Advance Width** to determine the proportional spacing when rendering strings.\n`;

    const blob = new Blob([md], { type: 'text/markdown' });
    const safeName = fontName.replace(/[^a-z0-9_\-]+/gi, '_');
    downloadBlob(blob, `${safeName}-map-def.md`);
  } catch (e) {
    logError('downloadCharacterMapDef', e);
  }
}

/**
 * Exports the current preview text as a PNG
 */
export async function downloadCurrentPreviewPNG() {
  const blob = await getPreviewBlob();
  if (blob) {
    const fontName = (document.getElementById('fontName').value || 'font').replace(/[^a-z0-9_\-]+/gi, '_');
    downloadBlob(blob, `${fontName}-preview.png`);
  }
}

/**
 * Downloads the current character in the editor as a color SVG
 */
export function downloadCurrentCharSVG() {
    if (!state.editor.currentChar || !state.editor.currentPattern) return;
    const svg = patternToSVG(state.editor.currentPattern, state.gridWidth, state.gridHeight, state.editor.palette);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const safeChar = state.editor.currentChar.match(/[a-z0-9]/i) ? state.editor.currentChar : `char_${state.editor.currentChar.codePointAt(0)}`;
    downloadBlob(blob, `${safeChar}.svg`);
}

/**
 * Downloads the current character in the editor as a color PNG
 */
export function downloadCurrentCharPNG() {
    if (!state.editor.currentChar || !state.editor.currentPattern) return;
    const canvas = document.createElement('canvas');
    canvas.width = state.gridWidth;
    canvas.height = state.gridHeight;
    const ctx = canvas.getContext('2d');
    
    state.editor.currentPattern.forEach((val, i) => {
        if (val !== 0 && val !== false) {
            ctx.fillStyle = Renderer.getColor(val);
            ctx.fillRect(i % state.gridWidth, Math.floor(i / state.gridWidth), 1, 1);
        }
    });

    canvas.toBlob((blob) => {
        const safeChar = state.editor.currentChar.match(/[a-z0-9]/i) ? state.editor.currentChar : `char_${state.editor.currentChar.codePointAt(0)}`;
        downloadBlob(blob, `${safeChar}.png`);
    });
}

/**
 * Downloads the full character map as a color SVG
 */
export function downloadCurrentColorSVG() {
    const svg = fontToSVGMap(state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, state.fontWidths);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const name = (document.getElementById('fontName')?.value || 'font').replace(/[^a-z0-9_\-]+/gi, '_');
    downloadBlob(blob, `${name}-map.svg`);
}

/**
 * Downloads the preview text as a color SVG
 */
export function downloadCurrentPreviewSVG() {
    const text = document.getElementById('previewText')?.value || '';
    const charSp = Number(document.getElementById('charSpacing')?.value) || 0;
    const lineSp = Number(document.getElementById('lineSpacing')?.value) || 0;
    const wordSp = Number(document.getElementById('wordSpacing')?.value) || 0;
    
    const svg = textToSVG(text, state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, charSp, lineSp, wordSp, state.fontWidths);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const name = (document.getElementById('fontName')?.value || 'font').replace(/[^a-z0-9_\-]+/gi, '_');
    downloadBlob(blob, `${name}-preview.svg`);
}

/**
 * Generates and downloads OTF/TTF/WOFF2
 */
export async function downloadCurrentFontFile(format = 'otf') {
  try {
    const ot = window.opentype || (typeof opentype !== 'undefined' ? opentype : null);
    if (!ot) return showError('OpenType.js not loaded. Please refresh or wait for the library to load.');
    
    const nameInput = document.getElementById('fontName');
    const name = (nameInput && nameInput.value) ? nameInput.value.trim() : 'PixelFont';
    // Color tables (COLR/CPAL/SVG/sbix) are included for web-optimized and bitmap formats.
    // TTF and OTF are exported as standard monochrome to ensure legacy system compatibility.
    const isColor = ['woff2', 'woff', 'sbix'].includes(format);
    
    // Provide visual feedback for long-running generation
    const isLarge = Object.keys(state.currentFont).length > 50;
    if (isLarge) {
      const overlay = document.getElementById('loadingOverlay');
      if (overlay) {
        document.getElementById('loadingText').textContent = `Generating ${format.toUpperCase()}...`;
        overlay.classList.add('show');
      }
    }

    // Standard OTF/TTF exports are monochrome. WOFF2 remains color.
    const buffer = buildFontBuffer(
      state.currentFont, state.gridWidth, state.gridHeight, 
      name, state.fontWidths, state.editor.palette, isColor, state.baseline,
      state.metadata, state.kerning, state.pixelAspectRatio,
      format === 'ttf' ? 'ttf' : 'otf'
    );

    const overlay = document.getElementById('loadingOverlay');
    if (overlay) overlay.classList.remove('show');

    if (!buffer) {
      return showError(`Failed to generate ${format.toUpperCase()} buffer. Check console for details.`);
    }
    
    const safe = name.replace(/[^a-z0-9_\-]+/gi, '_') || 'PixelFont';

    if (format === 'woff2') {
      try {
        const woff2Input = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        const woff2 = await createWoff2(woff2Input);
        downloadBlob(new Blob([woff2], { type: 'font/woff2' }), `${safe}.woff2`);
      } catch (err) {
        logError('woff2Compression', err);
        showError('Failed to encode to WOFF2. Defaulting to OTF.');
        downloadBlob(new Blob([buffer], { type: 'font/otf' }), `${safe}.otf`);
      }
    } else if (format === 'woff') {
      try {
        const woff = createWoff1(buffer);
        downloadBlob(new Blob([woff], { type: 'font/woff' }), `${safe}.woff`);
      } catch (err) {
        logError('woff1Compression', err);
        showError('Pako library needed for WOFF. Defaulting to OTF.');
        downloadBlob(new Blob([buffer], { type: 'font/otf' }), `${safe}.otf`);
      }
    } else {
      const mimeType = format === 'ttf' ? 'font/ttf' : 'font/otf';
      downloadBlob(new Blob([buffer], { type: mimeType }), `${safe}.${format}`);
    }
  } catch (e) {
    logError(`download${format.toUpperCase()}`, e);
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) overlay.classList.remove('show');
  }
}

/**
 * Imports glyphs from an OTF or TTF file
 */
export async function importOTF(file, pushHistory) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const ot = window.opentype || (typeof opentype !== 'undefined' ? opentype : null);
    if (!ot) throw new Error('OpenType.js not loaded');
    
    const font = ot.parse(arrayBuffer);
    const chars = getCodePointList(CHARSET);
    const newFont = {};
    const newWidths = {};
    
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = state.gridWidth;
    tempCanvas.height = state.gridHeight;
    const ctx = tempCanvas.getContext('2d');
    
    for (const char of chars) {
      const glyph = font.charToGlyph(char);
      if (!glyph || !glyph.unicode) continue;
      
      ctx.clearRect(0, 0, state.gridWidth, state.gridHeight);
      
      // Calculate scale to fit font into grid height
      const fontSize = state.gridHeight;
      const path = glyph.getPath(0, state.gridHeight * 0.8, fontSize);
      path.draw(ctx);
      
      const imgData = ctx.getImageData(0, 0, state.gridWidth, state.gridHeight).data;
      const pat = new Array(state.gridWidth * state.gridHeight).fill(0);
      let maxW = 0;
      
      for (let y = 0; y < state.gridHeight; y++) {
        for (let x = 0; x < state.gridWidth; x++) {
          const alpha = imgData[(y * state.gridWidth + x) * 4 + 3];
          if (alpha > 127) {
            pat[y * state.gridWidth + x] = 1;
            if (x + 1 > maxW) maxW = x + 1;
          }
        }
      }
      newFont[char] = pat;
      newWidths[char] = maxW || state.gridWidth;
    }
    
    state.currentFont = { ...state.currentFont, ...newFont };
    state.fontWidths = { ...state.fontWidths, ...newWidths };
    pushHistory(`Imported OTF/TTF: ${file.name}`);
    
    window.dispatchEvent(new CustomEvent('refreshFontPreview'));
  } catch (e) {
    logError('importOTF', e);
  }
}

/**
 * Imports glyphs from an AngelCode BMFont (.fnt + .png)
 */
export async function importBMFont(fntFile, pngFile, pushHistory) {
  try {
    const text = await fntFile.text();
    const url = URL.createObjectURL(pngFile);
    const img = new Image();
    
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    
    const lines = text.split('\n');
    const newFont = {};
    const newWidths = {};
    
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = state.gridWidth;
    tempCanvas.height = state.gridHeight;
    const ctx = tempCanvas.getContext('2d');
    
    for (const line of lines) {
      if (!line.startsWith('char ')) continue;
      
      const parts = line.split(/\s+/).reduce((acc, p) => {
        const [k, v] = p.split('=');
        if (k && v) acc[k] = parseInt(v);
        return acc;
      }, {});
      
      if (parts.id === undefined) continue;
      const char = String.fromCharCode(parts.id);
      
      ctx.clearRect(0, 0, state.gridWidth, state.gridHeight);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, parts.x, parts.y, parts.width, parts.height, 0, 0, state.gridWidth, state.gridHeight);
      
      const imgData = ctx.getImageData(0, 0, state.gridWidth, state.gridHeight).data;
      const pat = new Array(state.gridWidth * state.gridHeight).fill(0);
      
      for (let i = 0; i < pat.length; i++) {
        // BMFonts are often grayscale/alpha, we take alpha or lum
        const r = imgData[i*4], g = imgData[i*4+1], b = imgData[i*4+2], a = imgData[i*4+3];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (a > 127 || lum > 127) pat[i] = 1;
      }
      
      newFont[char] = pat;
      newWidths[char] = Math.min(state.gridWidth, parts.width);
    }
    
    state.currentFont = { ...state.currentFont, ...newFont };
    state.fontWidths = { ...state.fontWidths, ...newWidths };
    pushHistory(`Imported BMFont: ${fntFile.name}`);
    URL.revokeObjectURL(url);
    window.dispatchEvent(new CustomEvent('refreshFontPreview'));
  } catch (e) {
    logError('importBMFont', e);
  }
}

/**
 * Handles importing font files (BIN or JSON)
 */
export async function handleFileImport(file, pushHistory) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    
    let result = binaryToFont(bytes);
    
    if (!result) {
      try {
        const text = new TextDecoder().decode(bytes);
        const json = JSON.parse(text);
        if (json.font_data || json.bin_data || json.font || json.data) {
          const rec = normalizeRecord(json);
          result = { font: rec.font_data, width: rec.grid_width, height: rec.grid_height, palette: rec.palette };
        }
      } catch(e) {}
    }

    if (!result) throw new Error("Could not parse file. Ensure it is a valid .bin or .json font file.");
    
    state.gridWidth = result.width;
    state.gridHeight = result.height;
    
    // Ensure all imported pattern data is correctly typed to avoid rendering artifacts
    const sanitizedFont = {};
    for (const char in result.font) {
      const rawPat = result.font[char];
      if (Array.isArray(rawPat)) {
        sanitizedFont[char] = rawPat.map(v => {
          if (v === true || v === 1) return 1;
          if (v === false || v === 0 || v === null || v === undefined) return 0;
          const n = parseInt(v, 10);
          return isNaN(n) ? 0 : n;
        });
      }
    }
    state.currentFont = sanitizedFont;

    // Apply imported palette and immediately sync the entire palette UI.
    if (result.palette && Array.isArray(result.palette) && result.palette.length > 0) {
      state.editor.palette = [...result.palette];
      
      const presetSelect = document.getElementById('palettePresetSelect');
      if (presetSelect) {
        let foundPreset = '';
        for (const [name, colors] of Object.entries(PALETTES)) {
          if (colors.length === result.palette.length && 
              colors.every((c, i) => c.toLowerCase() === result.palette[i].toLowerCase())) {
            foundPreset = name;
            break;
          }
        }
        presetSelect.value = foundPreset;
      }

      state.editor.primaryColor = Math.min(1, result.palette.length - 1);
      state.editor.secondaryColor = 0;
    }

    // Force UI updates
    Renderer.renderPalette(
      (idx) => { state.editor.primaryColor = idx; Renderer.updateColorPreviews(); },
      (idx) => { state.editor.secondaryColor = idx; Renderer.updateColorPreviews(); }
    );
    Renderer.updateColorPreviews();

    const gwIn = document.getElementById('gridWidthInput');
    const ghIn = document.getElementById('gridHeightInput');
    if (gwIn) gwIn.value = result.width;
    if (ghIn) ghIn.value = result.height;
    
    pushHistory(`Imported ${file.name}`);
    
    // Trigger global font loading logic (detection, trim, etc) via shared event
    window.dispatchEvent(new CustomEvent('fontLoadedFromGallery', { detail: { 
      id: 'local-import',
      font_name: file.name, 
      font_data: state.currentFont, 
      fontWidths: result.fontWidths || {},
      baseline: state.baseline,
      grid_width: state.gridWidth,
      grid_height: state.gridHeight,
      palette: state.editor.palette
    }}));
  } catch (e) {
    logError('importFile', e);
  }
}

/**
 * Generates and downloads a standalone HTML/JS renderer with embedded glyphs
 */
export function downloadStandaloneHtmlComponent() {
  const name = document.getElementById('fontName')?.value || 'PixelFont';
  const palette = state.editor.palette;
  const glyphs = {};
  
  const keys = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
  for (const char of keys) {
    const pat = state.currentFont[char];
    if (pat && pat.some(v => v !== 0)) {
      glyphs[char] = {
        w: state.fontWidths[char] || state.gridWidth,
        d: pat
      };
    }
  }

  const html = `<!DOCTYPE html>
<html>
<head>
  <title>${name} Renderer</title>
  <style>
    body { font-family: sans-serif; padding: 20px; background: #eee; }
    #output { background: #fff; padding: 20px; border-radius: 8px; min-height: 100px; line-height: 0; }
    .controls { margin-bottom: 20px; display: flex; gap: 10px; }
    input { flex: 1; padding: 10px; font-size: 16px; border: 1px solid #ccc; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="controls">
    <input id="input" type="text" placeholder="Type here..." value="Hello ${name}!">
    <input id="scale" type="number" value="4" min="1" max="20" style="width: 60px">
  </div>
  <div id="output"></div>

  <script>
    const FONT = ${JSON.stringify({ name, palette, gridH: state.gridHeight, glyphs })};
    const input = document.getElementById('input');
    const scaleInput = document.getElementById('scale');
    const output = document.getElementById('output');

    function render() {
      const text = input.value;
      const s = parseInt(scaleInput.value) || 1;
      output.innerHTML = '';
      
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      
      let totalW = 0;
      for (const char of text) {
        if (char === ' ') { totalW += FONT.gridH; continue; }
        const g = FONT.glyphs[char];
        if (g) totalW += g.w + 1;
      }
      
      canvas.width = totalW * s;
      canvas.height = FONT.gridH * s;
      ctx.imageSmoothingEnabled = false;

      let x = 0;
      for (const char of text) {
        if (char === ' ') { x += FONT.gridH; continue; }
        const g = FONT.glyphs[char];
        if (g) {
          for (let r = 0; r < FONT.gridH; r++) {
            for (let c = 0; c < g.w; c++) {
              const val = g.d[r * ${state.gridWidth} + c];
              if (val) {
                ctx.fillStyle = FONT.palette[val];
                ctx.fillRect((x + c) * s, r * s, s, s);
              }
            }
          }
          x += g.w + 1;
        }
      }
      output.appendChild(canvas);
    }

    input.oninput = render;
    scaleInput.oninput = render;
    render();
  </script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html' });
  downloadBlob(blob, `${name.replace(/\s+/g, '_')}_component.html`);
  
  // Preview in new tab
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
}

/**
 * Generates and downloads AngelCode BMfont (.fnt + .png)
 */
export async function downloadBMFont() {
  try {
    const fontName = (document.getElementById('fontName')?.value || 'PixelFont').trim();
    const safeName = fontName.replace(/[^a-z0-9_\-]+/gi, '_');
    const cols = 16;
    const chars = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
    const gridW = state.gridWidth;
    const gridH = state.gridHeight;
    const fontWidths = state.fontWidths || {};

    // Generate PNG
    const mapBlob = await getFontMapBlob();
    if (!mapBlob) return;

    // Generate .fnt (Text format)
    let fnt = `info face="${fontName}" size=${gridH} bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0\n`;
    fnt += `common lineHeight=${gridH} base=${state.baseline + 1} scaleW=${cols * gridW} scaleH=${Math.ceil(chars.length / cols) * gridH} pages=1 packed=0 alphaChnl=1 redChnl=0 greenChnl=0 blueChnl=0\n`;
    fnt += `page id=0 file="${safeName}.png"\n`;
    fnt += `chars count=${chars.length}\n`;

    chars.forEach((char, i) => {
      const x = (i % cols) * gridW;
      const y = Math.floor(i / cols) * gridH;
      const adv = fontWidths[char] !== undefined ? fontWidths[char] : gridW;
      fnt += `char id=${char.codePointAt(0)} x=${x} y=${y} width=${gridW} height=${gridH} xoffset=0 yoffset=0 xadvance=${adv} page=0 chnl=15\n`;
    });

    if (typeof JSZip === 'undefined') {
        const url = URL.createObjectURL(new Blob([fnt], {type: 'text/plain'}));
        const a = document.createElement('a'); a.href = url; a.download = `${safeName}.fnt`; a.click();
        return;
    }

    const zip = new JSZip();
    zip.file(`${safeName}.fnt`, fnt);
    zip.file(`${safeName}.png`, mapBlob);
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, `${safeName}_bmfont.zip`);
  } catch (e) { logError('downloadBMFont', e); }
}

/**
 * Downloads a ZIP with the BIN file and a JS loader example.
 * Also opens a live functional preview in a new tab.
 */
export async function downloadBinLoaderZip() {
  if (typeof JSZip === 'undefined') return showError('JSZip not loaded');
  const name = document.getElementById('fontName')?.value || 'PixelFont';
  const zip = new JSZip();
  
  const bin = fontToBinary(state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, state.fontWidths, state.kerning);
  zip.file("font.bin", bin);
  
  const parserCode = `
  // Robust PXF parser (V12)
  function parsePXF(buf) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let off = 3; // Skip 'PXF'
    const version = buf[off++];
    const gridW = view.getUint16(off, false); off += 2;
    const gridH = view.getUint16(off, false); off += 2;
    const palSize = buf[off++];
    const palette = [];
    for(let i=0; i<palSize; i++) {
      const r = buf[off++].toString(16).padStart(2, '0');
      const g = buf[off++].toString(16).padStart(2, '0');
      const b = buf[off++].toString(16).padStart(2, '0');
      palette.push('#' + r + g + b);
    }
    const glyphCount = view.getUint16(off, false); off += 2;
    const glyphs = {};
    for(let i=0; i<glyphCount; i++) {
      const nameLen = buf[off++];
      const name = new TextDecoder().decode(buf.subarray(off, off + nameLen));
      off += nameLen;
      const charW = view.getUint16(off, false); off += 2;
      const dataLen = view.getUint16(off, false); off += 2;
      const data = buf.subarray(off, off + dataLen);
      off += dataLen;
      glyphs[name] = { w: charW, data };
    }
    const kerning = {};
    if (version >= 12 && off + 2 <= buf.length) {
      const kernCount = view.getUint16(off, false); off += 2;
      for(let i=0; i<kernCount; i++) {
        const pairLen = buf[off++];
        const pair = new TextDecoder().decode(buf.subarray(off, off + pairLen));
        off += pairLen;
        const offset = view.getInt16(off, false); off += 2;
        kerning[pair] = offset;
      }
    }
    return { gridW, gridH, palette, glyphs, kerning };
  }`;

  const loaderJs = `/**
 * Simple PXF (Pixel Font) Loader Example
 */
${parserCode}

async function loadFont(url) {
  const resp = await fetch(url);
  const buf = new Uint8Array(await resp.arrayBuffer());
  return parsePXF(buf);
}
`;

  const getTemplate = (dataSourceJs) => `<!DOCTYPE html>
<html>
<head>
  <title>PXF BIN Loader Demo</title>
  <style>
    body { font-family: system-ui, sans-serif; padding: 20px; background: #f0f2f5; color: #333; }
    .card { background: white; padding: 24px; border-radius: 12px; box-shadow: 0 4px 6px rgba(0,0,0,0.05); max-width: 900px; margin: 0 auto; }
    .controls { display: flex; gap: 12px; margin-bottom: 20px; flex-wrap: wrap; align-items: flex-end; }
    .control-group { display: flex; flex-direction: column; gap: 4px; }
    label { font-size: 12px; font-weight: bold; color: #666; text-transform: uppercase; }
    input { padding: 10px; border: 1px solid #ddd; border-radius: 6px; font-size: 16px; }
    #textInput { flex: 1; min-width: 200px; }
    #scaleInput { width: 80px; }
    .canvas-wrap { background: #fafafa; border: 1px dashed #ccc; border-radius: 8px; padding: 20px; overflow: auto; min-height: 100px; display: flex; align-items: center; justify-content: center; }
    canvas { image-rendering: pixelated; }
    .info { margin-top: 16px; font-size: 13px; color: #888; border-top: 1px solid #eee; padding-top: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>PXF Binary Font Loader</h1>
    <div class="controls">
      <div class="control-group" style="flex:1;">
        <label for="textInput">Preview Text</label>
        <input id="textInput" type="text" value="The Quick Brown Fox!" placeholder="Type something...">
      </div>
      <div class="control-group">
        <label for="scaleInput">Size</label>
        <input id="scaleInput" type="number" value="6" min="1" max="50">
      </div>
    </div>
    <div class="canvas-wrap">
      <canvas id="demoCanvas"></canvas>
    </div>
    <div class="info">
      <strong>Format:</strong> PXF v12 (Binary) &bull; <strong>Engine:</strong> WebAudio/Canvas &bull; This example uses a custom binary parser.
    </div>
  </div>

  <script>
    ${parserCode}
    
    let currentFont = null;
    const canvas = document.getElementById('demoCanvas');
    const ctx = canvas.getContext('2d');
    const textInput = document.getElementById('textInput');
    const scaleInput = document.getElementById('scaleInput');

    function render() {
      if (!currentFont) return;
      const text = textInput.value || "";
      const scale = parseInt(scaleInput.value) || 1;
      const kerning = currentFont.kerning || {};
      
      let totalW = 0;
      let prevChar = null;
      for (const char of text) {
        if (char === ' ') { totalW += currentFont.gridH; prevChar = null; continue; }
        if (prevChar && kerning[prevChar + char]) totalW += kerning[prevChar + char];
        const g = currentFont.glyphs[char];
        if (g) totalW += g.w + 1;
        prevChar = char;
      }

      canvas.width = Math.max(1, totalW * scale);
      canvas.height = Math.max(1, currentFont.gridH * scale);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;

      let curX = 0;
      prevChar = null;
      for (const char of text) {
        if (char === ' ') { curX += currentFont.gridH * scale; prevChar = null; continue; }
        if (prevChar && kerning[prevChar + char]) curX += kerning[prevChar + char] * scale;
        const g = currentFont.glyphs[char];
        if (g) {
          for (let r = 0; r < currentFont.gridH; r++) {
            for (let c = 0; c < g.w; c++) {
              const val = g.data[r * currentFont.gridW + c];
              if (val) {
                ctx.fillStyle = currentFont.palette[val] || '#000';
                ctx.fillRect(curX + c * scale, r * scale, scale, scale);
              }
            }
          }
          curX += (g.w + 1) * scale;
        }
        prevChar = char;
      }
    }

    ${dataSourceJs}
    
    textInput.oninput = render;
    scaleInput.oninput = render;
  </script>
</body>
</html>`;

  // 1. Prepare Zip content (standard fetch-based loader)
  const zipHtml = getTemplate(`
    (async () => {
      const resp = await fetch('font.bin');
      const buf = new Uint8Array(await resp.arrayBuffer());
      currentFont = parsePXF(buf);
      render();
    })();
  `);
  zip.file("loader.js", loaderJs);
  zip.file("index.html", zipHtml);
  
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(zipBlob, `${name.replace(/\s+/g, '_')}_bin_package.zip`);

  // 2. Prepare Tab Preview content (embedded base64 bin data for instant functionality)
  const binaryBase64 = btoa(String.fromCharCode.apply(null, bin));
  const previewHtml = getTemplate(`
    (() => {
      const b64 = "${binaryBase64}";
      const binStr = atob(b64);
      const buf = new Uint8Array(binStr.length);
      for(let i=0; i<binStr.length; i++) buf[i] = binStr.charCodeAt(i);
      currentFont = parsePXF(buf);
      render();
    })();
  `);
  
  const previewBlob = new Blob([previewHtml], { type: 'text/html' });
  const previewUrl = URL.createObjectURL(previewBlob);
  window.open(previewUrl, '_blank');
}
