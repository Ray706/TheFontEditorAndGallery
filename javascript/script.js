import { CHARSET, PALETTES, LICENSE_TEXT, BIN_SPEC_TEXT, GLYPH_SETS, PANGRAMS, CYRILLIC_CHARACTERS, ARMENIAN_CHARACTERS } from '../constants.js';
import { uint8ArrayToBase64 } from './utils/helpers.js';
import { sanitizeText, showError, hideError, logInfo, logError } from './utils/security.js';
import { unpackPattern, fontToBinary, binaryToFont, buildOpentypeFontFromData, fontToSVGMap, textToSVG, createWoff2 } from './utils/codec.js';
import * as ImportExport from './io/import-export.js';
import * as TransformOps from './editor/transform-ops.js';
import * as BulkOps from './editor/bulk-ops.js';
import * as EditorController from './editor/controller.js';
import * as GalleryService from './gallery/service.js';
import * as GalleryRenderer from './gallery/renderer.js';
import * as GalleryActions from './gallery/actions.js';
import * as PatternEditor from './editor/pattern-editor.js';
import * as SelectionImporter from './editor/selection-importer.js';
import { codePointToChar, formatCodePoint, parsePrivateUseInput } from './utils/unicode.js';
import { runAllTests } from './tests/runner.js';
import { state, persistState, loadStateFromStorage } from './core/state.js';
import * as Renderer from './ui/renderer.js';
import { ViewManager } from './ui/view-manager.js';
import { StateObserver } from './core/observer.js';

// Expose legacy globals for backward compatibility
window.unpackPattern = unpackPattern;
window.fontToBinary = fontToBinary;
window.binaryToFont = binaryToFont;
window.showError = showError;
window.hideError = hideError;

window.addEventListener('error', (e) => { logError('Uncaught', e.error || e, false); e.preventDefault(); });
window.addEventListener('unhandledrejection', (e) => { logError('UnhandledRejection', e.reason || e, false); e.preventDefault(); });

function getActiveCharset() {
  return state.activeCharsetString || GLYPH_SETS[state.activeGlyphSet] || CHARSET;
}

function ensureFontChars() {
  const expectedLen = state.gridWidth * state.gridHeight;
  const chars = getActiveCharset();
  for (const c of chars) {
    if (!Array.isArray(state.currentFont[c]) || state.currentFont[c].length !== expectedLen) {
      state.currentFont[c] = new Array(expectedLen).fill(0);
    }
  }
}

function includeFontCharacters(fontData = state.currentFont) {
  if (!fontData || typeof fontData !== 'object') return;
  const customChars = Object.keys(fontData).filter(
    key => !key.startsWith('_') && Array.isArray(fontData[key])
  );
  for (const char of customChars) {
    if (!state.activeCharsetString.includes(char)) state.activeCharsetString += char;
  }
}

function triggerFontPreviewRender() {
  StateObserver.notify('font-update');
}

function openEditorForChar(ch) {
  EditorController.open(ch, () => {
    pushFontHistory(`Edited '${ch}'`);
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
  });
}

/**
 * Detects the most appropriate Glyph Set based on the character keys present in font data.
 */
function detectGlyphSet(fontData) {
  const keys = Object.keys(fontData || {});
  if (keys.length === 0) return 'basic';

  const charInFont = (chars) => chars.split('').some(c => keys.includes(c));

  const hasGerman = charInFont('ÄÖÜßäöü');
  const hasFrench = charInFont('çéèêëàâîïôûù');
  const hasSpanish = charInFont('ñáéíóú¡¿');
  const hasMultilingualOnly = charInFont('ÀÁÂÃÅÆÈÉÊËÌÍÎÏÐÑÒÓÔÕØÙÚÛÝÞÿ');
  const hasCyrillic = charInFont(CYRILLIC_CHARACTERS);
  const hasArmenian = charInFont(ARMENIAN_CHARACTERS);
  // Characters in the PETSCII symbols range
  const hasSymbols = charInFont('¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿');

  if (hasCyrillic) return 'cyrillic';
  if (hasArmenian) return 'armenian';
  if (hasMultilingualOnly) return 'multilingual';
  if (hasSymbols) return 'petscii';
  
  const languageHits = [hasGerman, hasFrench, hasSpanish].filter(Boolean).length;
  if (languageHits > 1) return 'multilingual';
  
  if (hasGerman) return 'german';
  if (hasFrench) return 'french';
  if (hasSpanish) return 'spanish';
  
  return 'basic';
}

// Global listener for actions triggered by external modules
window.addEventListener('openEditor', (e) => {
  if (e.detail && e.detail.char) openEditorForChar(e.detail.char);
});

window.addEventListener('fontLoadedFromGallery', (e) => {
  const rec = e.detail;

  // 1. Detect best Glyph Set / Language from content
  const detectedSet = detectGlyphSet(rec.font_data);
  state.activeGlyphSet = detectedSet;
  state.activeCharsetString = GLYPH_SETS[detectedSet] || CHARSET;
  includeFontCharacters(rec.font_data);
  
  const setSelect = document.getElementById('glyphSetSelect');
  if (setSelect) setSelect.value = detectedSet;

  // Update preview pangram for the detected language
  const previewInput = document.getElementById('previewText');
  if (previewInput && PANGRAMS[detectedSet]) {
      previewInput.value = PANGRAMS[detectedSet];
  }

  // 2. Apply metadata like baseline and advance widths
  if (rec.baseline !== undefined && rec.baseline !== null) {
      state.baseline = rec.baseline;
  }
  
  if (rec.fontWidths && Object.keys(rec.fontWidths).length > 0) {
      state.fontWidths = { ...rec.fontWidths };
  } else {
      // Re-apply "Trim" to all characters if no widths are provided (local imports)
      BulkOps.trimAllWidths(state.currentFont, state.gridWidth, state.gridHeight, state.fontWidths);
  }

  // Kerning belongs to the loaded font, just like glyph data and advance
  // widths. Always replace it so pairs from a previously loaded font cannot
  // leak into the editor, and so the gallery's pairs appear in the table.
  state.kerning = (rec.kerning && typeof rec.kerning === 'object')
      ? { ...rec.kerning }
      : {};

  // 3. Ensure all characters in the detected charset are initialized
  ensureFontChars();

  // 4. Persistence and UI updates
  pushFontHistory(`Loaded ${rec.font_name}`);
  triggerFontPreviewRender();
  Renderer.renderPreviewCanvas();
  persistState();
});

window.addEventListener('refreshFontPreview', () => {
  triggerFontPreviewRender();
});

function exportPatternToPng() {
  try {
    const p = state.editor.fillPattern;
    const canvas = document.createElement('canvas');
    canvas.width = p.width;
    canvas.height = p.height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(p.width, p.height);
    for (let i = 0; i < p.pixels.length; i++) {
      const val = p.pixels[i] ? 0 : 255;
      imgData.data[i * 4] = val;
      imgData.data[i * 4 + 1] = val;
      imgData.data[i * 4 + 2] = val;
      imgData.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pattern.png';
    a.click();
  } catch (e) { logError('exportPatternToPng', e); }
}

async function importPatternFromPng(file) {
  try {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const p = state.editor.fillPattern;
        const canvas = document.createElement('canvas');
        canvas.width = p.width;
        canvas.height = p.height;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, p.width, p.height);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, p.width, p.height);
        const imgData = ctx.getImageData(0, 0, p.width, p.height);
        const data = imgData.data;
        const newPixels = new Array(p.width * p.height).fill(false);
        for (let i = 0; i < newPixels.length; i++) {
          const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
          if (a < 128) newPixels[i] = false;
          else {
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            newPixels[i] = lum < 128;
          }
        }
        state.editor.fillPattern.pixels = newPixels;
        PatternEditor.renderPatternGrid();
      } catch (err) { logError('importPatternProcess', err); }
      finally { URL.revokeObjectURL(url); }
    };
    img.onerror = (err) => { logError('importPatternImageLoad', err); URL.revokeObjectURL(url); };
    img.src = url;
  } catch (e) { logError('importPatternFromPng', e); }
}



// Image import without base64 URLs
document.getElementById('importGlyphPngBtn')?.addEventListener('click', () => {
  const input = document.getElementById('imgInput');
  input && input.click();
});
document.getElementById('imgInput')?.addEventListener('change', async (evt) => {
  try {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    if (!state.editor.currentChar) { showError('Open a character before importing an image'); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scaleMode = (document.querySelector('input[name=\"scaleMode\"]:checked')?.value) || 'nearest';
        const temp = document.getElementById('tempCanvas');
        const ctx = temp.getContext('2d');
        temp.width = state.gridWidth; temp.height = state.gridHeight;
        ctx.imageSmoothingEnabled = scaleMode !== 'nearest';
        ctx.imageSmoothingQuality = scaleMode === 'bicubic' ? 'high' : 'medium';
        // cover fit
        const s = Math.max(img.width, img.height);
        const sx = (img.width - s) / 2, sy = (img.height - s) / 2;
        ctx.clearRect(0,0,state.gridWidth,state.gridHeight);
        ctx.drawImage(img, sx, sy, s, s, 0, 0, state.gridWidth, state.gridHeight);
        const data = ctx.getImageData(0,0,state.gridWidth,state.gridHeight).data;
        const pat = new Array(state.gridWidth * state.gridHeight).fill(false);
        for (let y = 0; y < state.gridHeight; y++) for (let x = 0; x < state.gridWidth; x++) {
          const i = (y * state.gridWidth + x) * 4;
          const lum = 0.2126 * data[i] + 0.7152 * data[i+1] + 0.0722 * data[i+2];
          pat[y * state.gridWidth + x] = lum < 128;
        }
        state.editor.currentPattern = pat;
        state.editor.history.push(pat, 'Import Image');
        triggerFontPreviewRender();
        Renderer.renderEditorGrid();
        Renderer.renderPreviewCanvas();
        // No persistState here, user must save
      } catch (e2) { logError('processImage', e2); }
      finally { URL.revokeObjectURL(url); }
    };
    img.onerror = () => { showError('Invalid image'); URL.revokeObjectURL(url); };
    img.src = url;
  } catch (e) { logError('imageImport', e); }
  finally { evt.target.value = ''; }
});




// Bulk actions
function clearAll() {
  try { 
    BulkOps.clearAll(state.currentFont, state.gridWidth, state.gridHeight);
    pushFontHistory('Clear All');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('clearAll', e); }
}
function invertAll() {
  try {
    BulkOps.invertAll(state.currentFont);
    pushFontHistory('Invert All');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('invertAll', e); }
}
function copyUpToLow() {
  try { 
    BulkOps.copyUpToLow(state.currentFont);
    pushFontHistory('Copy A-Z to a-z');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('copyUpToLow', e); }
}
function copyLowToUp() {
  try { 
    BulkOps.copyLowToUp(state.currentFont);
    pushFontHistory('Copy a-z to A-Z');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('copyLowToUp', e); }
}
function mirrorPairs() {
  try {
    BulkOps.mirrorPairs(state.currentFont, state.gridWidth, state.gridHeight);
    pushFontHistory('Mirror Pairs');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('mirrorPairs', e); }
}
function removeOddRows() {
  try {
    BulkOps.removeOddRows(state.currentFont, state.gridWidth, state.gridHeight);
    pushFontHistory('Remove Odd Rows');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('removeOddRows', e); }
}
function removeEvenRows() {
  try {
    BulkOps.removeEvenRows(state.currentFont, state.gridWidth, state.gridHeight);
    pushFontHistory('Remove Even Rows');
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  } catch (e) { logError('removeEvenRows', e); }
}

function normalizePattern(pat, expectedLen) {
    if (!Array.isArray(pat)) return new Array(expectedLen).fill(0);
    const res = new Array(expectedLen).fill(0);
    for (let i = 0; i < expectedLen; i++) {
        const v = pat[i];
        if (v === true) res[i] = 1;
        else if (v === false || v === undefined || v === null) res[i] = 0;
        else res[i] = Number(v) || 0;
    }
    return res;
}

function nudgeFont(direction, amount) {
  try {
      if (amount <= 0) return;
      const keys = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));

      for (const ch of keys) {
          const oldPattern = state.currentFont[ch];
          if (!oldPattern || !oldPattern.length) continue;
          state.currentFont[ch] = TransformOps.nudge(oldPattern, state.gridWidth, state.gridHeight, direction, amount);
      }

      pushFontHistory(`Nudge ${direction} by ${amount}`);
      Renderer.renderFontPreview();
      Renderer.renderPreviewCanvas();

  } catch (e) {
      logError('nudgeFont', e);
  }
}

function nudgeCharacter(direction, amount) {
  try {
      if (amount <= 0) return;

      const oldPattern = state.editor.currentPattern;
      if (!oldPattern || !oldPattern.length) return;

      state.editor.currentPattern = TransformOps.nudge(oldPattern, state.gridWidth, state.gridHeight, direction, amount);
      state.editor.history.push(state.editor.currentPattern, `Nudge ${direction}`);
      Renderer.renderEditorGrid();

  } catch (e) {
      logError('nudgeCharacter', e);
  }
}

function importBINFile() { document.getElementById('binInput').click(); }
function importJSONFile() { document.getElementById('jsonInput').click(); }

async function handleFontImport(evt) {
  const file = evt.target.files && evt.target.files[0]; 
  if (file) await ImportExport.handleFileImport(file, (desc) => pushFontHistory(desc));
  evt.target.value = '';
}

document.getElementById('binInput').addEventListener('change', handleFontImport);
document.getElementById('jsonInput').addEventListener('change', handleFontImport);





function loadState() {
  try {
    const data = loadStateFromStorage();
    if (!data) return;

    if (data.uiTheme) {
      state.uiTheme = data.uiTheme;
      ViewManager.applyUiTheme(state.uiTheme);
      const themeSelect = document.getElementById('uiThemeSelect');
      if (themeSelect) themeSelect.value = state.uiTheme;
    }

    state.gridWidth = Number(data.gridWidth) || 8;
    state.gridHeight = Number(data.gridHeight) || 8;
    state.pixelAspectRatio = Number(data.pixelAspectRatio) || 1.0;
    state.baseline = data.baseline !== undefined ? Number(data.baseline) : (state.gridHeight - 1);
    const gWInput = document.getElementById('gridWidthInput');
    const gHInput = document.getElementById('gridHeightInput');
    if (gWInput) gWInput.value = state.gridWidth;
    if (gHInput) gHInput.value = state.gridHeight;

    state.currentFont = data.font || state.currentFont;
    state.fontWidths = data.fontWidths || {};
    state.kerning = data.kerning || {};
    state.fontHistory.clear();
    pushFontHistory('Initial state');
    triggerFontPreviewRender();

    if (data.fontName) {
      const fnInput = document.getElementById('fontName');
      if (fnInput) fnInput.value = sanitizeText(data.fontName, 50);
    }
    if (data.creatorName) {
      const cnInput = document.getElementById('creatorName');
      if (cnInput) cnInput.value = sanitizeText(data.creatorName, 50);
    }
    if (data.dbConfig) {
      state.dbConfig = data.dbConfig;
      const ucdbCheck = document.getElementById('useCustomDb');
      const cauInput = document.getElementById('customApiUrl');
      if (ucdbCheck) ucdbCheck.checked = !!state.dbConfig.useCustom;
      if (cauInput) cauInput.value = state.dbConfig.apiUrl || '';
    }
    if (data.editorZoom) {
      state.editor.zoom = parseFloat(data.editorZoom);
    }
    if (data.palette && Array.isArray(data.palette)) {
      state.editor.palette = data.palette;
    }

    if (data.activeGlyphSet) {
      state.activeGlyphSet = data.activeGlyphSet;
    }
    if (data.activeCharsetString) {
      state.activeCharsetString = data.activeCharsetString;
    }

    if (data.metadata) {
      state.metadata = { ...state.metadata, ...data.metadata };
      const mD = document.getElementById('metaDesigner');
      const mDU = document.getElementById('metaDesignerURL');
      const mC = document.getElementById('metaCopyright');
      const mLU = document.getElementById('metaLicenseURL');
      if (mD) mD.value = state.metadata.designer || '';
      if (mDU) mDU.value = state.metadata.designerURL || '';
      if (mC) mC.value = state.metadata.copyright || '';
      if (mLU) mLU.value = state.metadata.licenseURL || '';
    }

    // Resume interrupted editor session if it exists
    if (data.editorSession && data.editorSession.char) {
        setTimeout(() => {
            state.editor.zoom = data.editorSession.zoom;
            state.editor.panOffset = data.editorSession.pan || {x:0, y:0};
            EditorController.open(data.editorSession.char, () => {
                pushFontHistory(`Edited '${data.editorSession.char}'`);
                triggerFontPreviewRender();
                Renderer.renderPreviewCanvas();
            });
            if (data.editorSession.pattern) {
                state.editor.currentPattern = [...data.editorSession.pattern];
                Renderer.renderEditorGrid();
            }
        }, 100);
    }

    if (data.gallerySettings) {
      state.gallery.previewBgMode = data.gallerySettings.previewBgMode || 'white';
      state.gallery.previewBgColor = data.gallerySettings.previewBgColor || '#f0f0f0';
      state.gallery.otfPreviewColor = data.gallerySettings.otfPreviewColor || '#000000';
      state.gallery.fontSize = data.gallerySettings.fontSize || state.gallery.fontSize;
      
      const bgMode = document.getElementById('galleryBgMode');
      const bgColor = document.getElementById('galleryBgColor');
      const otfColor = document.getElementById('galleryOtfColor');
      const fontSize = document.getElementById('galleryFontSizeSelect');
      
      if (bgMode) bgMode.value = state.gallery.previewBgMode;
      if (bgColor) {
        bgColor.value = state.gallery.previewBgColor;
        bgColor.style.display = state.gallery.previewBgMode === 'custom' ? 'inline-block' : 'none';
      }
      if (otfColor) otfColor.value = state.gallery.otfPreviewColor;
      if (fontSize) fontSize.value = state.gallery.fontSize;
    }
  } catch (e) { 
    logError('loadState', e); 
  }
}



// History state management
function pushFontHistory(description) {
  // Fix: Deep copy to prevent state contamination
  const fontCopy = {};
  const keys = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
  for (const c of keys) {
    if (state.currentFont[c]) fontCopy[c] = [...state.currentFont[c]];
  }
  const widthsCopy = { ...state.fontWidths };
  const kerningCopy = { ...state.kerning };
  const stateToPush = {
    font: fontCopy,
    fontWidths: widthsCopy,
    kerning: kerningCopy,
    width: state.gridWidth,
    height: state.gridHeight,
    palette: JSON.parse(JSON.stringify(state.editor.palette || PALETTES.pico8))
  };
  state.fontHistory.push(stateToPush, description);
  persistState();
}

state.fontHistory.onUpdate = () => {
  try {
    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');
    const historyBtn = document.getElementById('historyBtn');
    if(undoBtn) undoBtn.disabled = !state.fontHistory.canUndo();
    if(redoBtn) redoBtn.disabled = !state.fontHistory.canRedo();
    if(historyBtn) historyBtn.disabled = state.fontHistory.history.length <= 1;
  } catch(e) { logError('fontHistory.onUpdate', e, false); }
};



function restoreFontState(historyState) {
    if (!historyState) return;
    state.currentFont = historyState.font || {};
    state.fontWidths = historyState.fontWidths || {};
    state.kerning = historyState.kerning || {};
    state.gridWidth = historyState.width || 8;
    state.gridHeight = historyState.height || 8;
    
    if (historyState.palette && Array.isArray(historyState.palette)) {
      state.editor.palette = [...historyState.palette];
      Renderer.renderPalette(
        (idx) => { state.editor.primaryColor = idx; Renderer.updateColorPreviews(); },
        (idx) => { state.editor.secondaryColor = idx; Renderer.updateColorPreviews(); }
      );
    }

    const gwInput = document.getElementById('gridWidthInput');
    const ghInput = document.getElementById('gridHeightInput');
    if (gwInput) gwInput.value = state.gridWidth;
    if (ghInput) ghInput.value = state.gridHeight;

    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
}

// Tool Shortcut Map
const TOOL_SHORTCUTS = {
  'b': 'pencil',
  'f': 'fill',
  'p': 'textureFill',
  'i': 'invert',
  'o': 'outline',
  'c': 'clear',
  'm': 'mirrorH',
  'n': 'nudge',
  'g': 'gradient'
};



function updateGalleryFilters(fonts) {
  try {
    const contribSelect = document.getElementById('contributorSelect');
    const familySelect = document.getElementById('familySelect');
    const parentSelect = document.getElementById('parentFontSelect');

    if (parentSelect) {
      const current = parentSelect.value;
      parentSelect.innerHTML = '<option value="">-- None (Original) --</option>';
      fonts.forEach(f => {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = `${f.font_name || 'Untitled'} by ${f.creator_name || f.username}`;
        parentSelect.appendChild(opt);
      });
      parentSelect.value = current;
    }
    
    if (contribSelect) {
      const currentVal = contribSelect.value;
      const contributors = new Set();
      fonts.forEach(f => {
        const display = f.creator_name || `@${f.username}`;
        if (display) contributors.add(display);
      });
      contribSelect.innerHTML = '<option value="">All Contributors</option>';
      Array.from(contributors).sort().forEach(c => {
        const opt = document.createElement('option');
        opt.value = c; opt.textContent = c;
        contribSelect.appendChild(opt);
      });
      contribSelect.value = currentVal;
    }

    if (familySelect) {
      const currentFamily = familySelect.value;
      const families = new Set();
      fonts.forEach(f => {
        if (f.font_name) {
          const prefix = f.font_name.substring(0, 5).trim().toUpperCase();
          if (prefix) families.add(prefix);
        }
      });
      familySelect.innerHTML = '<option value="">All Families</option>';
      Array.from(families).sort().forEach(fam => {
        const opt = document.createElement('option');
        opt.value = fam; opt.textContent = fam;
        familySelect.appendChild(opt);
      });
      familySelect.value = currentFamily;
    }

    const tagSelect = document.getElementById('tagSelect');
    if (tagSelect) {
        const currentTag = tagSelect.value;
        const tags = new Set();
        fonts.forEach(f => { if(f.tags) f.tags.forEach(t => tags.add(t)); });
        tagSelect.innerHTML = '<option value="">All Tags</option>';
        Array.from(tags).sort().forEach(t => {
            const opt = document.createElement('option');
            opt.value = t; opt.textContent = t;
            tagSelect.appendChild(opt);
        });
        tagSelect.value = currentTag;
    }

    const widthSelect = document.getElementById('widthSelect');
    if (widthSelect) {
        const currentWidth = widthSelect.value || state.gallery.filterWidth;
        const widths = new Set();
        fonts.forEach(f => widths.add(f.grid_width));
        widthSelect.innerHTML = `
            <option value="">All Widths</option>
            <option value="le24">24px or less</option>
            <option value="le32">32px or less</option>
            <option value="le64">64px or less</option>
        `;
        Array.from(widths).sort((a, b) => a - b).forEach(w => {
            const opt = document.createElement('option');
            opt.value = w; opt.textContent = `${w}px Wide`;
            widthSelect.appendChild(opt);
        });
        widthSelect.value = currentWidth;
    }

    const heightSelect = document.getElementById('heightSelect');
    if (heightSelect) {
        const currentHeight = heightSelect.value || state.gallery.filterHeight;
        const heights = new Set();
        fonts.forEach(f => heights.add(f.grid_height));
        heightSelect.innerHTML = `
            <option value="">All Heights</option>
            <option value="le24">24px or less</option>
            <option value="le32">32px or less</option>
            <option value="le64">64px or less</option>
        `;
        Array.from(heights).sort((a, b) => a - b).forEach(h => {
            const opt = document.createElement('option');
            opt.value = h; opt.textContent = `${h}px High`;
            heightSelect.appendChild(opt);
        });
        heightSelect.value = currentHeight;
    }
  } catch (e) { logError('updateGalleryFilters', e, false); }
}







// Download ZIP containing JSON, BIN, PNGs, OTF + TTF using JSZip
async function downloadCurrentZip() {
  try {
    if (typeof JSZip === 'undefined') { showError('JSZip not loaded'); return; }
    ViewManager.showLoading('Generating ZIP bundle...');
    const zip = new JSZip();
    const safe = ((document.getElementById('fontName')?.value) || 'pixel-font').replace(/[^a-z0-9_\-]+/gi, '_');
    const fontTitle = document.getElementById('fontName')?.value || 'PixelFont';

    // 1. Add BIN
    const bin = fontToBinary(state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, state.fontWidths, state.kerning);
    zip.file(`${safe}.bin`, bin);

    // 2. Add JSON
    const payload = { 
      font_name: fontTitle,
      creator_name: document.getElementById('creatorName')?.value || '',
      grid_width: state.gridWidth,
      grid_height: state.gridHeight,
      font_data: state.currentFont,
      palette: state.editor.palette,
      version: 9
    };
    zip.file(`${safe}.json`, JSON.stringify(payload, null, 2));

    // 3. Add OTF, TTF & WOFF2
    if (typeof opentype !== 'undefined') {
      const { buildFontBuffer } = await import('./utils/codec.js');
      
      // Standard monochrome versions
      const standardBuffer = buildFontBuffer(state.currentFont, state.gridWidth, state.gridHeight, fontTitle, state.fontWidths, state.editor.palette, false, null, {}, {}, 1.0, 'otf');
      if (standardBuffer) {
        zip.file(`${safe}.otf`, standardBuffer);
        // Also produce a true TTF variant
        const ttfBuffer = buildFontBuffer(state.currentFont, state.gridWidth, state.gridHeight, fontTitle, state.fontWidths, state.editor.palette, false, null, {}, {}, 1.0, 'ttf');
        if (ttfBuffer) zip.file(`${safe}.ttf`, ttfBuffer);
      }

      // Color WOFF2 version
      const colorBuffer = buildFontBuffer(state.currentFont, state.gridWidth, state.gridHeight, fontTitle, state.fontWidths, state.editor.palette, true);
      if (colorBuffer) {
        try {
          const woff2Input = colorBuffer instanceof Uint8Array ? colorBuffer : new Uint8Array(colorBuffer);
          const woff2 = await createWoff2(woff2Input);
          zip.file(`${safe}.woff2`, woff2);
        } catch (e) {
          logError('zipWoff2', e, false);
        }
      }
    }

    // 4. Add Map PNG
    const mapBlob = await ImportExport.getFontMapBlob();
    if (mapBlob) zip.file(`${safe}-map.png`, mapBlob);

    // 5. Add Preview PNG
    const previewBlob = await ImportExport.getPreviewBlob();
    if (previewBlob) zip.file(`${safe}-preview.png`, previewBlob);

    // 6. Add Color SVG Map
    const svgMap = fontToSVGMap(state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, state.fontWidths);
    zip.file(`${safe}-map.svg`, svgMap);

    // 7. Add Color SVG Preview
    const previewText = document.getElementById('previewText')?.value || '';
    const charSp = Number(document.getElementById('charSpacing')?.value) || 0;
    const lineSp = Number(document.getElementById('lineSpacing')?.value) || 0;
    const wordSp = Number(document.getElementById('wordSpacing')?.value) || 0;
    const svgPreview = textToSVG(previewText, state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, charSp, lineSp, wordSp, state.fontWidths);
    zip.file(`${safe}-preview.svg`, svgPreview);

    const blob = await zip.generateAsync({ type: 'blob' });
    ViewManager.hideLoading();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safe}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (e) { logError('downloadCurrentZip', e); }
}

/**
 * Consolidates all top-level UI event listeners into category-based groups.
 */
function initEventListeners() {
  // --- Bulk Operations ---
  const bulkBindings = {
    'startOverBtn': () => {
      if (confirm('Are you sure you want to clear ALL characters in this font? This cannot be undone.')) {
        clearAll();
      }
    },
    'invertAllBtn': invertAll,
    'copyUpToLowBtn': copyUpToLow,
    'copyLowToUpBtn': copyLowToUp,
    'mirrorPairsBtn': mirrorPairs,
    'rmOddBtn': removeOddRows,
    'rmEvenBtn': removeEvenRows,
    'outlineAllBtn': () => {
      BulkOps.outlineAll(state.currentFont, state.gridWidth, state.gridHeight);
      pushFontHistory('Outline All');
      triggerFontPreviewRender();
      Renderer.renderPreviewCanvas();
    }
  };
  Object.entries(bulkBindings).forEach(([id, fn]) => {
    document.getElementById(id)?.addEventListener('click', fn);
  });

  // --- File IO (Import/Export) ---
  document.getElementById('importBinBtn')?.addEventListener('click', importBINFile);
  document.getElementById('importJsonBtn')?.addEventListener('click', importJSONFile);
  document.getElementById('importOtfBtn')?.addEventListener('click', () => document.getElementById('otfInput').click());
  document.getElementById('openBmfontImportBtn')?.addEventListener('click', () => {
    document.getElementById('bmfontImportModal').classList.add('show');
  });

  document.getElementById('confirmBMFImportBtn')?.addEventListener('click', async () => {
    const fntFile = document.getElementById('bmfFntFile').files[0];
    const pngFile = document.getElementById('bmfPngFile').files[0];
    if (!fntFile || !pngFile) return alert('Select both .fnt and .png files.');
    
    ViewManager.showLoading('Importing BMFont...');
    await ImportExport.importBMFont(fntFile, pngFile, pushFontHistory);
    document.getElementById('bmfontImportModal').classList.remove('show');
    ViewManager.hideLoading();
  });

  document.getElementById('closeBMFModalBtn')?.addEventListener('click', () => {
    document.getElementById('bmfontImportModal').classList.remove('show');
  });

  document.getElementById('downloadBMFontBtn')?.addEventListener('click', () => ImportExport.downloadBMFont());
  document.getElementById('downloadWorkspaceBtn')?.addEventListener('click', async () => {
    if (!state.fontOrigin || !state.fontOrigin.id) return alert('Submit your font first to get a Workspace ID');
    const css = `@font-face {\n  font-family: '${state.fontOrigin.name}';\n  src: url('/api/v1/fonts/${state.fontOrigin.id}.woff2') format('woff2');\n}`;
    await navigator.clipboard.writeText(css);
    alert('Snippet copied to clipboard!');
  });
  
  document.getElementById('otfInput')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) await ImportExport.importOTF(file, pushFontHistory);
    e.target.value = '';
  });

  let pendingFnt = null;
  document.getElementById('bmfontFntInput')?.addEventListener('change', (e) => {
    pendingFnt = e.target.files[0];
    if (pendingFnt) document.getElementById('bmfontPngInput').click();
    e.target.value = '';
  });
  document.getElementById('bmfontPngInput')?.addEventListener('change', async (e) => {
    const png = e.target.files[0];
    if (pendingFnt && png) await ImportExport.importBMFont(pendingFnt, png, pushFontHistory);
    pendingFnt = null;
    e.target.value = '';
  });

  document.getElementById('downloadBinBtn')?.addEventListener('click', () => ImportExport.downloadCurrentBIN());
  document.getElementById('downloadMapPngBtn')?.addEventListener('click', () => ImportExport.downloadCurrentMapPNG());
  document.getElementById('downloadColorSvgBtn')?.addEventListener('click', () => ImportExport.downloadCurrentColorSVG());
  document.getElementById('downloadSvgsZipBtn')?.addEventListener('click', () => ImportExport.downloadGlyphSvgsZip());
  document.getElementById('downloadDefBtn')?.addEventListener('click', () => ImportExport.downloadCharacterMapDef());
  document.getElementById('downloadPreviewPngBtn')?.addEventListener('click', () => ImportExport.downloadCurrentPreviewPNG());
  document.getElementById('downloadPreviewSvgBtn')?.addEventListener('click', () => ImportExport.downloadCurrentPreviewSVG());
  document.getElementById('downloadOtfBtn')?.addEventListener('click', () => ImportExport.downloadCurrentFontFile('otf'));
  document.getElementById('downloadTtfBtn')?.addEventListener('click', () => ImportExport.downloadCurrentFontFile('ttf'));
  document.getElementById('downloadWoff1Btn')?.addEventListener('click', () => ImportExport.downloadCurrentFontFile('woff'));
  document.getElementById('downloadSbixBtn')?.addEventListener('click', () => ImportExport.downloadCurrentFontFile('sbix'));
  document.getElementById('downloadWoff2Btn')?.addEventListener('click', () => ImportExport.downloadCurrentFontFile('woff2'));
  document.getElementById('downloadGodotBtn')?.addEventListener('click', () => {
    const rec = GalleryService.normalizeRecord({
        font_name: document.getElementById('fontName')?.value || 'PixelFont',
        grid_width: state.gridWidth,
        grid_height: state.gridHeight,
        font_data: state.currentFont,
        fontWidths: state.fontWidths
    });
    GalleryActions.downloadFontGodot(rec);
  });
  document.getElementById('downloadPhaserBtn')?.addEventListener('click', () => {
    const rec = GalleryService.normalizeRecord({
        font_name: document.getElementById('fontName')?.value || 'PixelFont',
        grid_width: state.gridWidth,
        grid_height: state.gridHeight,
        font_data: state.currentFont,
        fontWidths: state.fontWidths,
        baseline: state.baseline
    });
    GalleryActions.downloadFontPhaser(rec);
  });
  document.getElementById('downloadHtmlPreviewBtn')?.addEventListener('click', () => ImportExport.downloadStandaloneHtmlComponent());
  document.getElementById('downloadBinLoaderBtn')?.addEventListener('click', () => ImportExport.downloadBinLoaderZip());
  document.getElementById('downloadZipBtn')?.addEventListener('click', downloadCurrentZip);
  
  // New developer tools
  const downloadBMFontBtn = document.createElement('button');
  downloadBMFontBtn.textContent = 'Download AngelCode BMFont';
  downloadBMFontBtn.onclick = () => ImportExport.downloadBMFont();
  document.querySelector('#downloadZipBtn').parentElement.appendChild(downloadBMFontBtn);

  const websimWorkspaceBtn = document.createElement('button');
  websimWorkspaceBtn.textContent = 'Copy Workspace CSS Snippet';
  websimWorkspaceBtn.onclick = async () => {
    if (!state.fontOrigin || !state.fontOrigin.id) return alert('Submit your font first to get a Workspace ID');
    const css = `@font-face {\n  font-family: '${state.fontOrigin.name}';\n  src: url('/api/v1/fonts/${state.fontOrigin.id}.woff2') format('woff2');\n}`;
    await navigator.clipboard.writeText(css);
    alert('Snippet copied to clipboard! You can paste this into any WebSim project.');
  };
  document.querySelector('#downloadZipBtn').parentElement.appendChild(websimWorkspaceBtn);
  document.getElementById('downloadBinSpecBtn')?.addEventListener('click', () => {
    const blob = new Blob([BIN_SPEC_TEXT], { type: 'text/markdown' });
    ImportExport.downloadBlob(blob, 'BIN_SPEC.md');
  });
  document.getElementById('submitBtn')?.addEventListener('click', submitFont);
  document.getElementById('exportAllZipBtn')?.addEventListener('click', exportAllToZip);
  document.getElementById('exportMetadataBtn')?.addEventListener('click', exportAllMetadataCsv);

  document.getElementById('subsetImportBtn')?.addEventListener('click', () => {
    const sourceSelect = document.getElementById('subsetSourceSelect');
    if (sourceSelect) {
      sourceSelect.innerHTML = '<option value="">-- Select Source Font --</option>';
      state.gallery.fonts.forEach(f => {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = `${f.font_name || 'Untitled'} by ${f.creator_name || f.username}`;
        sourceSelect.appendChild(opt);
      });
    }
    document.getElementById('subsetImportModal').classList.add('show');
  });

  document.getElementById('confirmSubsetImportBtn')?.addEventListener('click', async () => {
    const subset = document.getElementById('subsetSelect').value;
    const sourceId = document.getElementById('subsetSourceSelect').value;
    if (!sourceId) return alert('Select a source font');
    
    const sourceFontRaw = state.gallery.fonts.find(f => f.id === sourceId);
    if (!sourceFontRaw) return;
    
    const sourceFont = GalleryService.normalizeRecord(sourceFontRaw);
    let charList = "";
    if (subset === 'numbers') charList = "0123456789";
    else if (subset === 'symbols') charList = "@#$&*()\'\"%-+=/;:,._^[]{}|~\\<>!?";
    else if (subset === 'uppercase') charList = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    else if (subset === 'lowercase') charList = "abcdefghijklmnopqrstuvwxyz";

    for (const ch of charList) {
      const pat = sourceFont.font_data[ch];
      if (pat) {
        // Resample if needed
        if (sourceFont.grid_width !== state.gridWidth || sourceFont.grid_height !== state.gridHeight) {
           const resampled = new Array(state.gridWidth * state.gridHeight).fill(0);
           for(let y=0; y<state.gridHeight; y++) for(let x=0; x<state.gridWidth; x++) {
             const sy = Math.floor(y * sourceFont.grid_height / state.gridHeight);
             const sx = Math.floor(x * sourceFont.grid_width / state.gridWidth);
             resampled[y*state.gridWidth+x] = pat[sy*sourceFont.grid_width+sx] || 0;
           }
           state.currentFont[ch] = resampled;
        } else {
           state.currentFont[ch] = [...pat];
        }
      }
    }
    pushFontHistory(`Imported ${subset} subset`);
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
    document.getElementById('subsetImportModal').classList.remove('show');
  });

  document.getElementById('cancelSubsetImportBtn')?.addEventListener('click', () => {
    document.getElementById('subsetImportModal').classList.remove('show');
  });

  const openReplaceColorModal = (scope) => {
    const fromGrid = document.getElementById('replaceFromPalette');
    const toGrid = document.getElementById('replaceToPalette');
    const fromPrev = document.getElementById('replaceFromPreview');
    const toPrev = document.getElementById('replaceToPreview');
    
    state._replaceScope = scope;
    state._replaceFrom = 1;
    state._replaceTo = 0;

    const updatePreviews = () => {
      const pal = state.editor.palette;
      fromPrev.style.background = pal[state._replaceFrom];
      toPrev.style.background = pal[state._replaceTo];
    };

    const renderSelectionPalette = (grid, type) => {
      grid.innerHTML = '';
      state.editor.palette.forEach((color, idx) => {
        const div = document.createElement('div');
        div.className = 'palette-color';
        div.style.background = color;
        div.style.border = (idx === (type === 'from' ? state._replaceFrom : state._replaceTo)) ? '2px solid #2962ff' : '1px solid rgba(0,0,0,0.1)';
        div.onclick = () => {
          if (type === 'from') state._replaceFrom = idx;
          else state._replaceTo = idx;
          renderSelectionPalette(fromGrid, 'from');
          renderSelectionPalette(toGrid, 'to');
          updatePreviews();
        };
        grid.appendChild(div);
      });
    };

    renderSelectionPalette(fromGrid, 'from');
    renderSelectionPalette(toGrid, 'to');
    updatePreviews();
    document.getElementById('replaceColorModal').classList.add('show');
  };

  document.getElementById('replaceColorAllBtn')?.addEventListener('click', () => openReplaceColorModal('font'));
  window.addEventListener('triggerReplaceColor', (e) => openReplaceColorModal(e.detail.scope || 'char'));

  // Diacritic Alignment Tool
  document.getElementById('alignDiacriticsBtn')?.addEventListener('click', () => {
    const modal = document.getElementById('diacriticAlignModal');
    if (!modal) return;
    
    // Standard combining and standalone diacritic marks
    const DIACRITIC_MARKS = ["\u00B4", "\u0060", "^", "\u00A8", "~", "\u00B8", "\u02C7", "\u02D8", "\u02D9", "\u02DA", "\u02DB", "\u02DC", "\u02DD", "'", "\"", ",", "."];
    const availableMarks = Object.keys(state.currentFont).filter(ch => 
      DIACRITIC_MARKS.includes(ch) || (ch.charCodeAt(0) >= 0x02B0 && ch.charCodeAt(0) <= 0x036F)
    ).sort();

    const refSelect = document.getElementById('diacriticRefSelect');
    if (refSelect) {
      // FIX: Escape double quotes for HTML attribute safety
      refSelect.innerHTML = availableMarks.map(ch => {
          const safeVal = ch.replace(/"/g, '&quot;');
          return `<option value="${safeVal}">${ch}</option>`;
      }).join('');
      if (availableMarks.length === 0) refSelect.innerHTML = '<option value="">No marks found</option>';
    }

    const grid = document.getElementById('diacriticTargetsGrid');
    if (grid) {
      grid.innerHTML = '';
      state._diacriticSelection = new Set();
      availableMarks.forEach(ch => {
        const item = document.createElement('div');
        item.className = 'unicode-cell';
        item.style.padding = '4px';
        item.style.minWidth = '32px';
        item.innerHTML = `<div style="font-size:16px;">${ch}</div>`;
        item.onclick = () => {
           if (state._diacriticSelection.has(ch)) state._diacriticSelection.delete(ch);
           else state._diacriticSelection.add(ch);
           item.classList.toggle('selected');
           updateDiacriticPreview();
        };
        grid.appendChild(item);
      });
    }

    updateDiacriticBuildGrid();
    updateDiacriticPreview();
    modal.classList.add('show');
  });

  document.getElementById('diacriticRefSelect')?.addEventListener('change', () => {
    updateDiacriticBuildGrid();
    updateDiacriticPreview();
  });
  document.getElementById('diacriticBaseSelect')?.addEventListener('change', updateDiacriticPreview);
  document.getElementById('diacriticOffsetSlider')?.addEventListener('input', (e) => {
    document.getElementById('diacriticOffsetValue').value = e.target.value;
    updateDiacriticPreview();
  });
  document.getElementById('diacriticOffsetValue')?.addEventListener('input', (e) => {
    document.getElementById('diacriticOffsetSlider').value = e.target.value;
    updateDiacriticPreview();
  });

  document.getElementById('diacriticHOffsetSlider')?.addEventListener('input', (e) => {
    document.getElementById('diacriticHOffsetValue').value = e.target.value;
    updateDiacriticPreview();
  });
  document.getElementById('diacriticHOffsetValue')?.addEventListener('input', (e) => {
    document.getElementById('diacriticHOffsetSlider').value = e.target.value;
    updateDiacriticPreview();
  });

  document.getElementById('closeDiacriticModalBtn')?.addEventListener('click', () => {
    document.getElementById('diacriticAlignModal')?.classList.remove('show');
  });

  document.getElementById('applyDiacriticAlignBtn')?.addEventListener('click', () => {
    applyDiacriticAlignment();
  });

  document.getElementById('previewRefInEditorBtn')?.addEventListener('click', () => {
    const refSelect = document.getElementById('diacriticRefSelect');
    if (!refSelect) return;
    const ch = refSelect.value;
    if (!ch) return;
    openEditorForChar(ch);
  });

  document.getElementById('confirmReplaceColorBtn')?.addEventListener('click', () => {
    if (state._replaceScope === 'char' && state.editor.currentPattern) {
        for (let i = 0; i < state.editor.currentPattern.length; i++) {
            if (state.editor.currentPattern[i] === state._replaceFrom) {
                state.editor.currentPattern[i] = state._replaceTo;
            }
        }
        state.editor.history.push(state.editor.currentPattern, `Replace Color ${state._replaceFrom}->${state._replaceTo}`);
        Renderer.renderEditorGrid();
    } else {
        BulkOps.replaceColorAll(state.currentFont, state._replaceFrom, state._replaceTo);
        pushFontHistory(`Replace color ${state._replaceFrom} with ${state._replaceTo}`);
        triggerFontPreviewRender();
        Renderer.renderPreviewCanvas();
    }
    document.getElementById('replaceColorModal').classList.remove('show');
  });

  document.getElementById('cancelReplaceColorBtn')?.addEventListener('click', () => {
    document.getElementById('replaceColorModal').classList.remove('show');
  });

  document.getElementById('frankensteinBtn')?.addEventListener('click', async () => {
    try {
      ViewManager.showLoading('Generating Frankenstein font...');
      await BulkOps.frankensteinRandomize(() => {
        pushFontHistory('Frankenstein Randomize');
        triggerFontPreviewRender();
        Renderer.renderPreviewCanvas();
      });
      ViewManager.hideLoading();
    } catch (e) {
      ViewManager.hideLoading();
      showError(e.message);
    }
  });

  document.getElementById('autoNudgeLeftAllBtn')?.addEventListener('click', () => {
    BulkOps.autoNudgeLeftAll(state.currentFont, state.gridWidth, state.gridHeight);
    pushFontHistory('Auto Nudge Left All');
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
  });

  document.getElementById('trimAllWidthsBtn')?.addEventListener('click', () => {
    BulkOps.trimAllWidths(state.currentFont, state.gridWidth, state.gridHeight, state.fontWidths);
    pushFontHistory('Trim All Widths');
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
  });

  document.getElementById('removeTrimAllBtn')?.addEventListener('click', () => {
    BulkOps.removeTrimAll(state.currentFont, state.gridWidth, state.fontWidths);
    pushFontHistory('Remove Trim All');
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
  });

  document.getElementById('autoSpaceAllBtn')?.addEventListener('click', () => {
    const bearing = parseInt(prompt("Enter side bearing padding (pixels):", "1")) || 0;
    BulkOps.autoSpaceAll(state.currentFont, state.gridWidth, state.gridHeight, state.fontWidths, bearing);
    pushFontHistory(`Auto-Space All (bearing: ${bearing})`);
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
  });

  // Sprite Slicer implementation
  const slicerCanvas = document.getElementById('slicerCanvas');
  const slicerGridCanvas = document.getElementById('slicerGridCanvas');
  let slicerImage = null;

  // Slicer state for individual offsets
  if (!state.slicer) {
    state.slicer = {
      colXOffsets: new Array(256).fill(0),
      rowYOffsets: new Array(256).fill(0)
    };
  }

  const updateSlicerPreview = () => {
    if (!slicerImage || !slicerCanvas || !slicerGridCanvas) return;
    const cols = parseInt(document.getElementById('slicerCols').value) || 16;
    const rows = parseInt(document.getElementById('slicerRows').value) || 6;
    const cw = parseInt(document.getElementById('slicerW').value) || 8;
    const ch = parseInt(document.getElementById('slicerH').value) || 8;
    const offX = parseInt(document.getElementById('slicerOffX').value) || 0;
    const offY = parseInt(document.getElementById('slicerOffY').value) || 0;
    const gapX = parseInt(document.getElementById('slicerGapX').value) || 0;
    const gapY = parseInt(document.getElementById('slicerGapY').value) || 0;
    const hasBorder = document.getElementById('slicerHasBorder').checked;
    const skipFirstRowY = document.getElementById('slicerSkipFirstRowY').checked;
    const skipFirstColX = document.getElementById('slicerSkipFirstColX').checked;
    const zoom = parseInt(document.getElementById('slicerZoom').value) || 1;
    
    // Update dropdowns if col/row counts changed
    const colSel = document.getElementById('slicerColSelect');
    const rowSel = document.getElementById('slicerRowSelect');
    if (colSel.options.length !== cols) {
      const cur = colSel.value;
      colSel.innerHTML = Array.from({length: cols}, (_, i) => `<option value="${i}">${i}</option>`).join('');
      colSel.value = Math.min(cur, cols - 1);
    }
    if (rowSel.options.length !== rows) {
      const cur = rowSel.value;
      rowSel.innerHTML = Array.from({length: rows}, (_, i) => `<option value="${i}">${i}</option>`).join('');
      rowSel.value = Math.min(cur, rows - 1);
    }

    // Scaling based on zoom
    const sw = slicerImage.width * zoom;
    const sh = slicerImage.height * zoom;

    slicerCanvas.width = sw;
    slicerCanvas.height = sh;
    slicerCanvas.style.display = 'block';
    
    const ctx = slicerCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(slicerImage, 0, 0, sw, sh);

    // Sync Grid Canvas
    slicerGridCanvas.width = sw;
    slicerGridCanvas.height = sh;
    slicerGridCanvas.style.width = sw + 'px';
    slicerGridCanvas.style.height = sh + 'px';
    slicerGridCanvas.style.display = 'block';
    
    const gctx = slicerGridCanvas.getContext('2d');
    gctx.clearRect(0, 0, sw, sh);
    
    gctx.strokeStyle = 'rgba(255, 0, 0, 0.7)';
    gctx.lineWidth = 1;
    
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        // Compound offsets: offX/offY are applied per index
        const compoundX = (skipFirstColX && c === 0) ? 0 : (c * offX);
        const compoundY = (skipFirstRowY && r === 0) ? 0 : (r * offY);
        
        const x = (compoundX + (state.slicer.colXOffsets[c] || 0) + c * (cw + gapX)) * zoom;
        const y = (compoundY + (state.slicer.rowYOffsets[r] || 0) + r * (ch + gapY)) * zoom;
        const tileW = cw * zoom;
        const tileH = ch * zoom;
        
        gctx.strokeRect(x + 0.5, y + 0.5, tileW - 1, tileH - 1);

        if (hasBorder) {
          gctx.strokeStyle = 'rgba(0, 255, 0, 0.7)';
          gctx.strokeRect(x + zoom + 0.5, y + zoom + 0.5, tileW - (zoom * 2) - 1, tileH - (zoom * 2) - 1);
          gctx.strokeStyle = 'rgba(255, 0, 0, 0.7)';
        }
      }
    }
  };

  document.getElementById('spriteSlicerBtn')?.addEventListener('click', () => {
    document.getElementById('spriteSlicerModal').classList.add('show');
    updateSlicerPreview();
  });

  document.getElementById('selectSlicerImgBtn')?.addEventListener('click', () => document.getElementById('slicerFileInput').click());
  
  document.getElementById('slicerFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      slicerImage = img;
      updateSlicerPreview();
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });

  // UI listeners for specific offsets
  document.getElementById('slicerColSelect')?.addEventListener('change', (e) => {
    document.getElementById('slicerColXOffsetVal').value = state.slicer.colXOffsets[e.target.value] || 0;
  });
  document.getElementById('slicerColXOffsetVal')?.addEventListener('input', (e) => {
    const idx = document.getElementById('slicerColSelect').value;
    state.slicer.colXOffsets[idx] = parseInt(e.target.value) || 0;
    updateSlicerPreview();
  });
  document.getElementById('slicerRowSelect')?.addEventListener('change', (e) => {
    document.getElementById('slicerRowYOffsetVal').value = state.slicer.rowYOffsets[e.target.value] || 0;
  });
  document.getElementById('slicerRowYOffsetVal')?.addEventListener('input', (e) => {
    const idx = document.getElementById('slicerRowSelect').value;
    state.slicer.rowYOffsets[idx] = parseInt(e.target.value) || 0;
    updateSlicerPreview();
  });

  document.getElementById('updateSlicerBtn')?.addEventListener('click', updateSlicerPreview);

  document.getElementById('confirmSlicerImportBtn')?.addEventListener('click', () => {
    if (!slicerImage) return alert('Load an image first');
    const cols = parseInt(document.getElementById('slicerCols').value) || 16;
    const rows = parseInt(document.getElementById('slicerRows').value) || 6;
    const cw = parseInt(document.getElementById('slicerW').value) || 8;
    const ch = parseInt(document.getElementById('slicerH').value) || 8;
    const offX = parseInt(document.getElementById('slicerOffX').value) || 0;
    const offY = parseInt(document.getElementById('slicerOffY').value) || 0;
    const gapX = parseInt(document.getElementById('slicerGapX').value) || 0;
    const gapY = parseInt(document.getElementById('slicerGapY').value) || 0;
    const hasBorder = document.getElementById('slicerHasBorder').checked;
    const skipFirstRowY = document.getElementById('slicerSkipFirstRowY').checked;
    const skipFirstColX = document.getElementById('slicerSkipFirstColX').checked;

    const palette = state.editor.palette || PALETTES.pico8;
    const paletteRgb = palette.map(hex => {
      const r = parseInt(hex.slice(1, 3), 16) || 0;
      const g = parseInt(hex.slice(3, 5), 16) || 0;
      const b = parseInt(hex.slice(5, 7), 16) || 0;
      return [r, g, b];
    });

    const findNearest = (r, g, b) => {
      let best = 1, minD = Infinity;
      for (let i = 0; i < paletteRgb.length; i++) {
        const p = paletteRgb[i];
        const d = Math.pow(r - p[0], 2) + Math.pow(g - p[1], 2) + Math.pow(b - p[2], 2);
        if (d < minD) { minD = d; best = i; }
      }
      return best;
    };

    const importCanvas = document.createElement('canvas');
    const tw = state.gridWidth, th = state.gridHeight;
    importCanvas.width = tw; importCanvas.height = th;
    const ictx = importCanvas.getContext('2d');

    for (let i = 0; i < Math.min(cols * rows, CHARSET.length); i++) {
      const char = CHARSET[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      
      const compoundX = (skipFirstColX && col === 0) ? 0 : (col * offX);
      const compoundY = (skipFirstRowY && row === 0) ? 0 : (row * offY);
      
      let sx = compoundX + (state.slicer.colXOffsets[col] || 0) + col * (cw + gapX);
      let sy = compoundY + (state.slicer.rowYOffsets[row] || 0) + row * (ch + gapY);
      let sw = cw;
      let sh = ch;

      if (hasBorder) {
        sx += 1;
        sy += 1;
        sw -= 2;
        sh -= 2;
      }

      ictx.clearRect(0, 0, tw, th);
      ictx.imageSmoothingEnabled = false;
      // Draw directly from the source to the target size to ensure scaling is handled in one step
      ictx.drawImage(slicerImage, sx, sy, Math.max(1, sw), Math.max(1, sh), 0, 0, tw, th);
      
      const imgData = ictx.getImageData(0, 0, tw, th);
      const data = new Float32Array(imgData.data);
      const pat = new Array(tw * th).fill(0);

      // Floyd-Steinberg Dithering
      for (let y = 0; y < th; y++) {
        for (let x = 0; x < tw; x++) {
          const idx = (y * tw + x) * 4;
          const a = data[idx + 3];
          
          if (a < 128) {
            pat[y * tw + x] = 0;
            continue;
          }

          const r = data[idx], g = data[idx + 1], b = data[idx + 2];
          const pIdx = findNearest(r, g, b);
          pat[y * tw + x] = pIdx;
          
          const p = paletteRgb[pIdx];
          const errR = r - p[0], errG = g - p[1], errB = b - p[2];

          const distribute = (nx, ny, weight) => {
            if (nx >= 0 && nx < tw && ny >= 0 && ny < th) {
              const nIdx = (ny * tw + nx) * 4;
              data[nIdx] += errR * weight;
              data[nIdx+1] += errG * weight;
              data[nIdx+2] += errB * weight;
            }
          };

          distribute(x + 1, y, 7 / 16);
          distribute(x - 1, y + 1, 3 / 16);
          distribute(x, y + 1, 5 / 16);
          distribute(x + 1, y + 1, 1 / 16);
        }
      }
      state.currentFont[char] = pat;
    }
    pushFontHistory('Sprite Slice Import (Dithered)');
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
    document.getElementById('spriteSlicerModal').classList.remove('show');
  });

  document.getElementById('closeSlicerBtn')?.addEventListener('click', () => {
    document.getElementById('spriteSlicerModal').classList.remove('show');
  });

  // --- Selection Importer ---
  SelectionImporter.init((char, pattern) => {
    state.currentFont[char] = pattern;
    pushFontHistory(`Imported selection into '${char}'`);
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
  });
  document.getElementById('manualSelectionBtn')?.addEventListener('click', () => {
    SelectionImporter.open();
  });

  // --- Observer Initialization ---
  StateObserver.subscribe('font-update', () => {
    Renderer.renderFontPreview((ch) => openEditorForChar(ch));
    Renderer.renderPreviewCanvas();
  });
  StateObserver.subscribe('palette-update', () => {
    Renderer.renderPalette(
      (idx) => { state.editor.primaryColor = idx; Renderer.updateColorPreviews(); },
      (idx) => { state.editor.secondaryColor = idx; Renderer.updateColorPreviews(); }
    );
    StateObserver.notify('font-update');
  });

  // --- Main Editor Configuration ---
  const setupStepper = (inputId, decId, incId) => {
    const input = document.getElementById(inputId);
    document.getElementById(decId)?.addEventListener('click', () => {
      input.value = Math.max(parseInt(input.min), parseInt(input.value) - 1);
    });
    document.getElementById(incId)?.addEventListener('click', () => {
      input.value = Math.min(parseInt(input.max), parseInt(input.value) + 1);
    });
  };
  setupStepper('gridWidthInput', 'gridWidthDec', 'gridWidthInc');
  setupStepper('gridHeightInput', 'gridHeightDec', 'gridHeightInc');

  document.getElementById('setSizeBtn')?.addEventListener('click', (e) => {
    const widthInput = document.getElementById('gridWidthInput');
    const heightInput = document.getElementById('gridHeightInput');
    const aspectSelect = document.getElementById('pixelAspectSelect');
    const newWidth = parseInt(widthInput.value, 10);
    const newHeight = parseInt(heightInput.value, 10);
    const newAspect = parseFloat(aspectSelect.value) || 1.0;
    
    if (!isNaN(newWidth) && !isNaN(newHeight) && newWidth >= 4 && newHeight >= 4) {
      const oldWidth = state.gridWidth;
      const oldHeight = state.gridHeight;
      const oldFont = { ...state.currentFont };
      
      // Update global state dimensions FIRST so logic helpers see new values
      state.gridWidth = newWidth;
      state.gridHeight = newHeight;
      state.pixelAspectRatio = newAspect;
      
      // Update CSS variables for UI layout consistency
      document.getElementById('fontPreview')?.style.setProperty('--grid-size', newWidth);
      document.getElementById('editorGrid')?.style.setProperty('--grid-size', newWidth);
      
      // Update baseline if it's now out of bounds
      if (state.baseline >= newHeight) {
        state.baseline = newHeight - 1;
      }

      // Detect if font is monospaced before resizing to scale advance widths intelligently
      let isMonospaced = true;
      const allChars = Object.keys(oldFont).filter(k => 
          k !== '_metadata' && k !== '_is_packed' && k !== 'palette' && k !== 'version'
      );
      
      for (const c of allChars) {
          if (state.fontWidths[c] !== undefined && state.fontWidths[c] !== oldWidth) {
              isMonospaced = false; 
              break;
          }
      }

      // Resize all characters in the current font object with row-major alignment
      for (const c of allChars) {
        const oldPat = oldFont[c];
        if (!Array.isArray(oldPat)) continue;
        
        const newPat = new Array(newWidth * newHeight).fill(0);
        const copyH = Math.min(newHeight, oldHeight);
        const copyW = Math.min(newWidth, oldWidth);
        
        for (let y = 0; y < copyH; y++) {
          const oldRowOff = y * oldWidth;
          const newRowOff = y * newWidth;
          for (let x = 0; x < copyW; x++) {
            newPat[newRowOff + x] = oldPat[oldRowOff + x] || 0;
          }
        }
        state.currentFont[c] = newPat;

        // Smart update of individual advance widths
        if (isMonospaced || state.fontWidths[c] === undefined) {
            state.fontWidths[c] = newWidth;
        } else {
            state.fontWidths[c] = Math.min(newWidth, state.fontWidths[c]);
        }
      }
      
      // Ensure all characters in the active charset are initialized to the new dimensions
      ensureFontChars();
      
      // If the editor modal is open, we must force it to see the new grid
      if (state.editor.currentChar) {
        state.editor.currentPattern = state.currentFont[state.editor.currentChar] ? [...state.currentFont[state.editor.currentChar]] : new Array(newWidth * newHeight).fill(0);
        state.editor.history.clear();
        state.editor.history.push(state.editor.currentPattern, 'Global Grid Resize');
        Renderer.renderEditorGrid();
      }

      pushFontHistory(`Set Font Size to ${newWidth}x${newHeight}`);
      triggerFontPreviewRender();
      Renderer.renderPreviewCanvas();
      persistState();

      // UI Feedback
      const btn = e.target;
      const originalText = btn.textContent;
      btn.textContent = 'Dimensions Applied!';
      btn.style.background = '#4caf50';
      setTimeout(() => {
          btn.textContent = originalText;
          btn.style.background = '';
      }, 1000);
    } else {
      showError('Invalid dimensions. Width and Height must be at least 4.');
    }
  });

  document.getElementById('resampleBtn')?.addEventListener('click', () => {
    document.getElementById('resampleWidthInput').value = state.gridWidth;
    document.getElementById('resampleHeightInput').value = state.gridHeight;
    let isColor = false;
    for (const char in state.currentFont) {
      if (Array.isArray(state.currentFont[char]) && state.currentFont[char].some(v => typeof v === 'number' && v > 1)) {
        isColor = true; break;
      }
    }
    const methodRow = document.getElementById('resampleMethodRow');
    if (methodRow) methodRow.style.display = isColor ? 'flex' : 'none';
    document.getElementById('resampleModal').classList.add('show');
  });

  document.getElementById('resizeCanvasBtn')?.addEventListener('click', () => {
    document.getElementById('resizeWidthInput').value = state.gridWidth;
    document.getElementById('resizeHeightInput').value = state.gridHeight;
    document.getElementById('resizeCanvasModal').classList.add('show');
  });

  document.getElementById('nudgeBtn')?.addEventListener('click', () => {
    document.getElementById('nudgeModal').classList.add('show');
  });

  document.getElementById('undoBtn')?.addEventListener('click', () => {
    const restoredState = state.fontHistory.undo();
    if (restoredState) restoreFontState(restoredState);
  });

  document.getElementById('redoBtn')?.addEventListener('click', () => {
    const restoredState = state.fontHistory.redo();
    if (restoredState) restoreFontState(restoredState);
  });

  document.getElementById('historyBtn')?.addEventListener('click', showHistoryModal);

  document.getElementById('clearHistoryBtn')?.addEventListener('click', () => {
    if (confirm('Are you sure you want to clear the undo/redo history for this font?')) {
      state.fontHistory.clear();
      pushFontHistory('History Cleared');
      showHistoryModal();
    }
  });

  // --- Character Editor UI (MS Paint Style) ---
  document.querySelectorAll('.tool-btn').forEach(btn => {
    btn.addEventListener('click', () => EditorController.setTool(btn.dataset.tool));
  });

  document.getElementById('toolSizeSelect')?.addEventListener('change', (e) => state.editor.brushSize = parseInt(e.target.value));
  document.getElementById('lineWidthSelect')?.addEventListener('change', (e) => state.editor.lineWidth = parseInt(e.target.value));
  document.getElementById('sprayFlowSelect')?.addEventListener('change', (e) => state.editor.sprayFlow = parseInt(e.target.value));

  document.querySelectorAll('.shape-fill').forEach(btn => {
    btn.addEventListener('click', () => state.editor.shapeFill = btn.dataset.fill);
  });

  // Unified Dropdown Logic for Editor and Main Menu
  window.addEventListener('click', (e) => {
    const trigger = e.target.closest('.menu-trigger, #opsMenuBtn');
    const submenuTrigger = e.target.closest('.submenu-trigger');
    const dropdown = trigger ? trigger.closest('.paint-dropdown') : null;
    
    // 1. Handle Sub-menu Toggles
    if (submenuTrigger) {
      e.preventDefault();
      e.stopPropagation();
      const parentItem = submenuTrigger.closest('.menu-item-has-submenu');
      const isShowing = parentItem.classList.contains('show-submenu');
      
      // Close other sibling submenus
      parentItem.parentElement.querySelectorAll('.menu-item-has-submenu').forEach(sib => {
        if (sib !== parentItem) sib.classList.remove('show-submenu');
      });
      
      parentItem.classList.toggle('show-submenu', !isShowing);
      return;
    }

    // 2. Close non-clicked dropdowns
    document.querySelectorAll('.paint-dropdown.show').forEach(d => {
      if (d !== dropdown) {
        d.classList.remove('show');
        // Reset submenus when a main menu closes
        d.querySelectorAll('.menu-item-has-submenu').forEach(sm => sm.classList.remove('show-submenu'));
      }
    });

    // 3. Handle Main Dropdown Toggles
    if (trigger && dropdown) {
      e.preventDefault();
      e.stopPropagation();
      const isShowing = dropdown.classList.contains('show');
      
      // Always reset submenus when toggling the main menu to prevent overlaps from previous state
      dropdown.querySelectorAll('.menu-item-has-submenu').forEach(sm => sm.classList.remove('show-submenu'));
      
      dropdown.classList.toggle('show', !isShowing);
      
      if (!isShowing) {
        const content = dropdown.querySelector('.paint-dropdown-content');
        const rect = trigger.getBoundingClientRect();
        content.style.top = rect.bottom + 'px';
        
        const dropdownWidth = 200;
        let leftPos = rect.left;
        if (leftPos + dropdownWidth > window.innerWidth) {
          leftPos = Math.max(10, window.innerWidth - dropdownWidth - 20);
        }
        content.style.left = leftPos + 'px';
      }
    } else {
      // Clicking a menu item (not a submenu trigger) that shouldn't stop propagation
      // should ideally cause the menu to close via step 2 above.
    }
  });

  // Editor Operations Menu delegation
  const opsDropdown = document.getElementById('opsDropdown');
  if (opsDropdown) {
    opsDropdown.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn && btn.dataset.op) {
        EditorController.applyOperation(btn.dataset.op);
      }
    });
  }

  const updatePaletteUI = () => {
    state.editor.primaryColor = Math.min(1, state.editor.palette.length - 1);
    state.editor.secondaryColor = 0;
    Renderer.renderPalette(
      (idx) => { state.editor.primaryColor = idx; Renderer.updateColorPreviews(); },
      (idx) => { state.editor.secondaryColor = idx; Renderer.updateColorPreviews(); }
    );
    triggerFontPreviewRender();
    Renderer.renderEditorGrid();
    persistState();
  };

  document.getElementById('palettePresetSelect')?.addEventListener('change', (e) => {
    state.editor.palette = PALETTES[e.target.value];
    updatePaletteUI();
  });

  const updatePaletteAndUI = () => {
    updatePaletteUI();
    persistState();
  };

  document.getElementById('importJascBtn')?.addEventListener('click', () => {
    document.getElementById('jascInput')?.click();
  });

  document.getElementById('jascInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l !== '');
      if (lines[0] !== 'JASC-PAL') throw new Error('Invalid JASC-PAL file header');
      const numColors = parseInt(lines[2]);
      if (isNaN(numColors)) throw new Error('Invalid color count in PAL file');
      
      const palette = [];
      for (let i = 0; i < numColors; i++) {
        const line = lines[3 + i];
        if (!line) break;
        const rgb = line.split(/\s+/);
        if (rgb.length < 3) continue;
        const r = parseInt(rgb[0]).toString(16).padStart(2, '0');
        const g = parseInt(rgb[1]).toString(16).padStart(2, '0');
        const b = parseInt(rgb[2]).toString(16).padStart(2, '0');
        palette.push(`#${r}${g}${b}`.toUpperCase());
      }
      
      if (palette.length > 0) {
        state.editor.palette = palette;
        updatePaletteAndUI();
        logInfo('Imported JASC-PAL', { colors: palette.length });
      }
    } catch (err) {
      logError('JascImport', err);
      alert('Failed to parse PAL file: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('importLospecBtn')?.addEventListener('click', async () => {
    const slug = document.getElementById('lospecSlug')?.value;
    if (!slug) return alert('Please select a palette from the dropdown.');
    
    showLoading(`Fetching '${slug}' from Lospec...`);
    try {
      const response = await fetch(`https://lospec.com/palette-list/${slug}.json`);
      if (!response.ok) throw new Error('Palette not found or Lospec API error');
      const data = await response.json();
      
      let colors = [];
      if (data.colors && Array.isArray(data.colors)) {
        // Handle both simple hex strings and objects {hex: "..."}
        colors = data.colors.map(c => {
          const hex = typeof c === 'string' ? c : (c.hex || '');
          return hex.startsWith('#') ? hex : `#${hex}`;
        });
      }
      
      if (colors.length > 0) {
        state.editor.palette = colors;
        updatePaletteAndUI();
        logInfo('Imported Lospec Palette', { name: data.name, colors: colors.length });
      } else {
        throw new Error('No valid colors found in Lospec JSON');
      }
    } catch (err) {
      logError('LospecImport', err);
      alert('Failed to load from Lospec. Some specific palettes may have strict CORS or internal slug changes. Check the console.');
    } finally {
      hideLoading();
    }
  });

  document.querySelector('.paint-selected-colors')?.addEventListener('click', () => {
    const temp = state.editor.primaryColor;
    state.editor.primaryColor = state.editor.secondaryColor;
    state.editor.secondaryColor = temp;
    Renderer.updateColorPreviews();
  });

  document.getElementById('charUndoBtn')?.addEventListener('click', () => EditorController.undo());
  document.getElementById('charRedoBtn')?.addEventListener('click', () => EditorController.redo());
  document.getElementById('clearCharBtn')?.addEventListener('click', () => {
    if (state.editor.currentPattern) {
      state.editor.currentPattern.fill(0);
      state.editor.history.push(state.editor.currentPattern, 'Clear');
      Renderer.renderEditorGrid();
    }
  });

  document.getElementById('copyCharBtn')?.addEventListener('click', () => {
    if (state.editor.currentPattern) {
      state.copiedPattern = [...state.editor.currentPattern];
      state.copiedPatternWidth = state.gridWidth;
      state.copiedPatternHeight = state.gridHeight;
      alert('Character copied!');
    }
  });

  document.getElementById('exportGlyphSvgBtn')?.addEventListener('click', () => ImportExport.downloadCurrentCharSVG());
  document.getElementById('exportGlyphPngBtn')?.addEventListener('click', () => ImportExport.downloadCurrentCharPNG());
  document.getElementById('importGlyphPngBtn')?.addEventListener('click', () => document.getElementById('imgInput').click());
  document.getElementById('importGlyphSvgBtn')?.addEventListener('click', () => document.getElementById('glyphSvgInput').click());
  document.getElementById('jumpNextGlyphBtn')?.addEventListener('click', () => EditorController.jumpNext());
  document.getElementById('jumpPrevGlyphBtn')?.addEventListener('click', () => EditorController.jumpPrev());

  document.getElementById('glyphSvgInput')?.addEventListener('change', async (evt) => {
    const file = evt.target.files && evt.target.files[0];
    if (!file || !state.editor.currentChar) return;
    const text = await file.text();
    const temp = document.getElementById('tempCanvas');
    const ctx = temp.getContext('2d');
    temp.width = state.gridWidth; temp.height = state.gridHeight;
    const img = new Image();
    const blob = new Blob([text], {type: 'image/svg+xml'});
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      ctx.clearRect(0,0,state.gridWidth,state.gridHeight);
      ctx.drawImage(img, 0, 0, state.gridWidth, state.gridHeight);
      const data = ctx.getImageData(0,0,state.gridWidth,state.gridHeight).data;
      const pat = new Array(state.gridWidth * state.gridHeight).fill(0);
      for(let i=0; i<pat.length; i++) pat[i] = data[i*4+3] > 127 ? 1 : 0;
      state.editor.currentPattern = pat;
      state.editor.history.push(pat, 'Import SVG Glyph');
      Renderer.renderEditorGrid();
      URL.revokeObjectURL(url);
    };
    img.src = url;
    evt.target.value = '';
  });

  document.getElementById('pasteCharBtn')?.addEventListener('click', () => {
    if (state.copiedPattern && state.editor.currentPattern) {
      const oldW = state.copiedPatternWidth || state.gridWidth;
      const oldH = state.copiedPatternHeight || state.gridHeight;
      const newW = state.gridWidth;
      const newH = state.gridHeight;
      const nextPat = new Array(newW * newH).fill(0);
      
      // Calculate offsets for precise centering
      const offX = Math.floor((newW - oldW) / 2);
      const offY = Math.floor((newH - oldH) / 2);

      for (let y = 0; y < oldH; y++) {
        for (let x = 0; x < oldW; x++) {
          const nx = x + offX;
          const ny = y + offY;
          if (nx >= 0 && nx < newW && ny >= 0 && ny < newH) {
            nextPat[ny * newW + nx] = state.copiedPattern[y * oldW + x];
          }
        }
      }
      state.editor.currentPattern = nextPat;
      state.editor.history.push(state.editor.currentPattern, 'Paste (Centered)');
      Renderer.renderEditorGrid();
    }
  });

  document.getElementById('addGradientStopBtn')?.addEventListener('click', () => {
    state.editor.gradientStops.push(state.editor.primaryColor);
    EditorController.refreshGradientStops();
  });

  document.getElementById('editPatternBtn')?.addEventListener('click', () => {
    document.getElementById('patternWidth').value = state.editor.fillPattern.width;
    document.getElementById('patternHeight').value = state.editor.fillPattern.height;
    PatternEditor.renderPatternGrid();
    document.getElementById('patternModal').classList.add('show');
  });

  document.getElementById('gradientTypeSelect')?.addEventListener('change', () => {
    if (['gradient', 'gradientBrush', 'textureFill'].includes(state.editor.currentTool)) {
      EditorController.refreshGradientStops();
    }
  });

  // --- Preview Logic ---
  const previewInputs = ['previewText', 'charSpacing', 'lineSpacing', 'wordSpacing'];
  previewInputs.forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => Renderer.renderPreviewCanvas());
  });
  document.getElementById('fontSizeSelect')?.addEventListener('change', () => Renderer.renderPreviewCanvas());

  // --- Modal Management (Global) ---
  const modalClosers = {
    'closeModalBtn': () => EditorController.close(),
    'closeHistoryModalBtn': () => document.getElementById('historyModal').classList.remove('show'),
    'cancelNudgeBtn': () => document.getElementById('nudgeModal').classList.remove('show'),
    'cancelCharNudgeBtn': () => document.getElementById('charNudgeModal').classList.remove('show'),
    'cancelResampleBtn': () => document.getElementById('resampleModal').classList.remove('show'),
    'cancelResizeBtn': () => document.getElementById('resizeCanvasModal').classList.remove('show'),
    'closeConfigBtn': () => document.getElementById('configModal').classList.remove('show'),
    'closeMetadataModalBtn': () => document.getElementById('metadataModal').classList.remove('show'),
    'savePatternBtn': () => document.getElementById('patternModal').classList.remove('show'),
    'cancelPatternNudgeBtn': () => {
      document.getElementById('patternNudgeModal').classList.remove('show');
      document.getElementById('patternToolSelect').value = 'cell';
    }
  };
  Object.entries(modalClosers).forEach(([id, fn]) => {
    document.getElementById(id)?.addEventListener('click', fn);
  });

  // --- Modal Confirmations ---
  document.getElementById('confirmNudgeBtn')?.addEventListener('click', () => {
    const amount = parseInt(document.getElementById('nudgeAmountInput').value, 10);
    const direction = document.getElementById('nudgeDirectionSelect').value;
    document.getElementById('nudgeModal').classList.remove('show');
    if (amount > 0) nudgeFont(direction, amount);
  });

  document.getElementById('confirmCharNudgeBtn')?.addEventListener('click', () => {
    const amount = parseInt(document.getElementById('charNudgeAmountInput').value, 10);
    const direction = document.getElementById('charNudgeDirectionSelect').value;
    document.getElementById('charNudgeModal').classList.remove('show');
    if (amount > 0 && state.editor.currentPattern) nudgeCharacter(direction, amount);
  });

  document.getElementById('confirmResampleBtn')?.addEventListener('click', confirmResample);
  document.getElementById('confirmResizeBtn')?.addEventListener('click', confirmResize);
  document.getElementById('confirmPatternNudgeBtn')?.addEventListener('click', PatternEditor.confirmPatternNudge);
  document.getElementById('setPatternSizeBtn')?.addEventListener('click', PatternEditor.setPatternSize);

  // --- Gallery & Misc ---
  document.getElementById('loadGalleryBtn')?.addEventListener('click', initGallery);
  document.getElementById('sortSelect')?.addEventListener('change', GalleryRenderer.renderGallery);
  document.getElementById('contributorSelect')?.addEventListener('change', (e) => {
    state.gallery.filterContributor = e.target.value;
    state.gallery.renderLimit = 40; 
    GalleryRenderer.renderGallery();
  });
  document.getElementById('familySelect')?.addEventListener('change', (e) => {
    state.gallery.filterFamily = e.target.value;
    state.gallery.renderLimit = 40; 
    GalleryRenderer.renderGallery();
  });
  document.getElementById('tagSelect')?.addEventListener('change', (e) => {
    state.gallery.filterTag = e.target.value;
    state.gallery.renderLimit = 40; 
    GalleryRenderer.renderGallery();
  });
  document.getElementById('widthSelect')?.addEventListener('change', (e) => {
    state.gallery.filterWidth = e.target.value;
    state.gallery.renderLimit = 40; 
    GalleryRenderer.renderGallery();
  });
  document.getElementById('heightSelect')?.addEventListener('change', (e) => {
    state.gallery.filterHeight = e.target.value;
    state.gallery.renderLimit = 40; 
    GalleryRenderer.renderGallery();
  });
  document.getElementById('gallerySearch')?.addEventListener('input', (e) => {
    state.gallery.searchTerm = e.target.value;
    state.gallery.renderLimit = 40; 
    GalleryRenderer.renderGallery();
  });

  document.getElementById('showAllSubmissionsCheck')?.addEventListener('change', (e) => {
    state.gallery.showAllSubmissions = e.target.checked;
    state.gallery.renderLimit = 40;
    GalleryRenderer.renderGallery();
  });
  document.getElementById('galleryFontSizeSelect')?.addEventListener('change', (e) => {
    state.gallery.fontSize = parseInt(e.target.value, 10) || 24;
    state.gallery.renderLimit = 40;
    GalleryRenderer.renderGallery();
  });

  document.getElementById('galleryBgMode')?.addEventListener('change', (e) => {
    state.gallery.previewBgMode = e.target.value;
    document.getElementById('galleryBgColor').style.display = e.target.value === 'custom' ? 'inline-block' : 'none';
    state.gallery.renderLimit = 40;
    persistState();
    GalleryRenderer.requestGalleryRender();
    Renderer.renderPreviewCanvas();
  });

  document.getElementById('galleryBgColor')?.addEventListener('input', (e) => {
    state.gallery.previewBgColor = e.target.value;
    persistState();
    GalleryRenderer.requestGalleryRender();
    Renderer.renderPreviewCanvas();
  });

  document.getElementById('galleryOtfColor')?.addEventListener('input', (e) => {
    state.gallery.otfPreviewColor = e.target.value;
    persistState();
    GalleryRenderer.requestGalleryRender();
  });

  document.getElementById('metadataBtn')?.addEventListener('click', () => {
    document.getElementById('metadataModal').classList.add('show');
  });

  document.getElementById('configBtn')?.addEventListener('click', () => {
    document.getElementById('migrationCount').textContent = state.gallery.fonts.length;
    document.getElementById('configModal').classList.add('show');
    generateSqlScripts();
  });

  document.getElementById('copySqlBtn')?.addEventListener('click', () => {
    const area = document.getElementById('sqlScriptsArea');
    area.select();
    document.execCommand('copy');
    alert('SQL copied to clipboard');
  });

  document.getElementById('saveConfigBtn')?.addEventListener('click', () => {
    state.dbConfig.useCustom = document.getElementById('useCustomDb').checked;
    state.dbConfig.apiUrl = document.getElementById('customApiUrl').value.trim();
    persistState();
    alert('Configuration saved.');
  });

  document.getElementById('saveMetadataBtn')?.addEventListener('click', () => {
    state.metadata.designer = document.getElementById('metaDesigner').value.trim();
    state.metadata.designerURL = document.getElementById('metaDesignerURL').value.trim();
    state.metadata.copyright = document.getElementById('metaCopyright').value.trim();
    state.metadata.licenseURL = document.getElementById('metaLicenseURL').value.trim();
    persistState();
    alert('Metadata saved and will be embedded in next exports.');
  });

  document.getElementById('uiThemeSelect')?.addEventListener('change', (e) => {
    state.uiTheme = e.target.value;
    ViewManager.applyUiTheme(state.uiTheme);
    persistState();
  });

  document.getElementById('glyphSetSelect')?.addEventListener('change', (e) => {
    updateActiveCharset(e.target.value);
  });

  document.getElementById('addCharBtn')?.addEventListener('click', () => {
    state._unicodePage = 0;
    state._unicodeSelection = new Set();
    const puaInput = document.getElementById('unicodeCodePointInput');
    const puaStatus = document.getElementById('unicodePuaStatus');
    if (puaInput) puaInput.value = '';
    if (puaStatus) {
      puaStatus.textContent = '';
      puaStatus.style.color = '';
    }
    renderUnicodeGrid();
    document.getElementById('unicodePickerModal').classList.add('show');
  });

  document.getElementById('addArmenianCharsBtn')?.addEventListener('click', () => {
    const newChars = Array.from(ARMENIAN_CHARACTERS)
      .filter(char => !state.activeCharsetString.includes(char));
    newChars.forEach(char => { state.activeCharsetString += char; });
    ensureFontChars();
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
    persistState();

    const status = document.getElementById('unicodeScriptStatus');
    if (status) {
      status.textContent = newChars.length > 0
        ? `Added ${newChars.length} Armenian characters to the active set.`
        : 'Armenian characters are already in the active set.';
      status.style.color = '#2e7d32';
    }
  });

  document.getElementById('kerningBtn')?.addEventListener('click', () => {
    updateKerningTable();
    updateKerningLivePreview();
    document.getElementById('kerningModal').classList.add('show');
  });

  document.getElementById('closeKerningModalBtn')?.addEventListener('click', () => {
    document.getElementById('kerningModal').classList.remove('show');
  });

  const onKernInputChange = () => updateKerningLivePreview();
  document.getElementById('kernLeft')?.addEventListener('input', onKernInputChange);
  document.getElementById('kernRight')?.addEventListener('input', onKernInputChange);
  document.getElementById('kernOffset')?.addEventListener('input', onKernInputChange);

  document.getElementById('addKernBtn')?.addEventListener('click', () => {
    const left = document.getElementById('kernLeft').value;
    const right = document.getElementById('kernRight').value;
    const offset = parseInt(document.getElementById('kernOffset').value, 10);
    if (left && right && !isNaN(offset)) {
      state.kerning[left + right] = offset;
      updateKerningTable();
      updateKerningLivePreview();
      Renderer.renderPreviewCanvas();
      pushFontHistory(`Added Kerning Pair '${left+right}': ${offset}`);
    }
  });

  document.getElementById('cancelUnicodeBtn')?.addEventListener('click', () => {
    document.getElementById('unicodePickerModal').classList.remove('show');
  });

  document.getElementById('prevUnicodePage')?.addEventListener('click', () => {
    if (state._unicodePage > 0) { state._unicodePage--; renderUnicodeGrid(); }
  });

  document.getElementById('nextUnicodePage')?.addEventListener('click', () => {
    state._unicodePage++; renderUnicodeGrid();
  });

  document.getElementById('unicodeSearch')?.addEventListener('input', () => {
    state._unicodePage = 0;
    renderUnicodeGrid();
  });

  const addPuaCharacters = () => {
    const input = document.getElementById('unicodeCodePointInput');
    const status = document.getElementById('unicodePuaStatus');
    const parsed = parsePrivateUseInput(input?.value);
    if (parsed.invalidTokens.length > 0) {
      if (status) {
        status.textContent = `Invalid PUA code${parsed.invalidTokens.length > 1 ? 's' : ''}: ${parsed.invalidTokens.join(', ')}`;
        status.style.color = '#c62828';
      }
      return;
    }
    if (parsed.codePoints.length === 0) {
      if (status) {
        status.textContent = 'Enter a PUA code point such as U+E000.';
        status.style.color = '#c62828';
      }
      return;
    }

    const charsToAdd = parsed.codePoints.map(codePointToChar);
    const newChars = charsToAdd.filter(char => !state.activeCharsetString.includes(char));
    newChars.forEach(char => {
      state.activeCharsetString += char;
    });

    ensureFontChars();
    if (newChars.length > 0) {
      triggerFontPreviewRender();
      Renderer.renderPreviewCanvas();
      persistState();
    }

    if (status) {
      const labels = parsed.codePoints.map(formatCodePoint).join(', ');
      status.textContent = newChars.length > 0
        ? `Added ${newChars.length} PUA character${newChars.length === 1 ? '' : 's'}: ${labels}`
        : `Already in the active set: ${labels}`;
      status.style.color = '#2e7d32';
    }
    if (input) input.value = '';
  };

  document.getElementById('addPuaBtn')?.addEventListener('click', addPuaCharacters);
  document.getElementById('unicodeCodePointInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addPuaCharacters();
    }
  });

  document.getElementById('confirmUnicodeBtn')?.addEventListener('click', () => {
    if (!state._unicodeSelection || state._unicodeSelection.size === 0) return;
    
    const charsToAdd = Array.from(state._unicodeSelection);
    let addedCount = 0;
    for (const char of charsToAdd) {
        if (!state.activeCharsetString.includes(char)) {
            state.activeCharsetString += char;
            addedCount++;
        }
    }
    
    if (addedCount > 0) {
        ensureFontChars();
        triggerFontPreviewRender();
        persistState();
        alert(`Added ${addedCount} new characters to your set.`);
    }
    
    document.getElementById('unicodePickerModal').classList.remove('show');
  });

  document.getElementById('repairFontBtn')?.addEventListener('click', () => {
    const repairs = BulkOps.repairCurrentFont();
    if (repairs > 0) {
      alert(`Font repaired! Found and fixed ${repairs} structural issues.`);
      Renderer.renderFontPreview();
      Renderer.renderPreviewCanvas();
    } else {
      alert('Font is healthy. No issues found.');
    }
  });

  document.getElementById('copyErrorBtn')?.addEventListener('click', () => {
    if (window._lastErrorMsg) {
      navigator.clipboard.writeText(window._lastErrorMsg).then(() => alert('Error copied')).catch(() => showError('Copy failed'));
    }
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('show'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab).classList.add('show');
    });
  });

  // --- File Inputs ---
  document.getElementById('patternToolSelect')?.addEventListener('change', (e) => PatternEditor.applyPatternTool(e.target.value));
  document.getElementById('exportPatternPngBtn')?.addEventListener('click', exportPatternToPng);
  document.getElementById('importPatternPngBtn')?.addEventListener('click', () => document.getElementById('patternPngInput').click());
  document.getElementById('patternPngInput')?.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      importPatternFromPng(e.target.files[0]);
      e.target.value = '';
    }
  });

  document.getElementById('exportMigrationBundleBtn')?.addEventListener('click', exportMigrationBundle);
  document.getElementById('importMigrationBundleBtn')?.addEventListener('click', () => document.getElementById('migrationInput').click());

  document.getElementById('runTestsBtn')?.addEventListener('click', () => {
    const resultsContainer = document.getElementById('testResults');
    if (resultsContainer) runAllTests(resultsContainer);
  });
  setupVisualKerning();
}



async function updateActiveCharset(setId) {
    try {
        const set = GLYPH_SETS[setId] || CHARSET;
        state.activeGlyphSet = setId;
        state.activeCharsetString = set;
        
        // Ensure new characters are initialized
        ensureFontChars();
        
        // Update pangram in preview if it's currently showing a standard one
        const previewInput = document.getElementById('previewText');
        if (previewInput) {
            const currentPangram = PANGRAMS[setId];
            if (currentPangram) {
                previewInput.value = currentPangram;
            }
        }
        
        triggerFontPreviewRender();
        Renderer.renderPreviewCanvas();
        persistState();
        logInfo('Switched glyph set', { setId });
    } catch (e) {
        logError('updateActiveCharset', e);
    }
}

function setupVisualKerning() {
    const wrap = document.getElementById('previewCanvasWrap');
    let isDragging = false;
    let selectedEntry = null;
    let startX = 0, startWidth = 0;

    wrap.addEventListener('mousedown', (e) => {
        if (!document.getElementById('visualKerningCheck')?.checked) return;
        const canvas = wrap.querySelector('canvas');
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const mouseX = (e.clientX - rect.left);
        const mouseY = (e.clientY - rect.top);
        selectedEntry = state.editor.previewLayout.find(ent => mouseX >= ent.x && mouseX <= ent.x + ent.w && mouseY >= ent.y && mouseY <= ent.y + ent.h);
        if (selectedEntry) {
            isDragging = true; startX = e.clientX; startWidth = state.fontWidths[selectedEntry.char] || state.gridWidth;
            wrap.style.cursor = 'ew-resize'; e.preventDefault();
        }
    });

    window.addEventListener('mousemove', (e) => {
        if (!isDragging || !selectedEntry) return;
        const dx = (e.clientX - startX) / selectedEntry.scale;
        const newWidth = Math.max(1, Math.min(state.gridWidth, Math.round(startWidth + dx)));
        if (state.fontWidths[selectedEntry.char] !== newWidth) {
            state.fontWidths[selectedEntry.char] = newWidth;
            Renderer.renderPreviewCanvas();
        }
    });

    window.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            pushFontHistory(`Visual Spacing adjusted for '${selectedEntry.char}'`);
            Renderer.renderFontPreview();
            selectedEntry = null; wrap.style.cursor = '';
        }
    });
}

function updateKerningTable() {
    const tbody = document.getElementById('kerningTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const pairs = Object.keys(state.kerning || {}).sort();
    
    pairs.forEach(pair => {
        const row = document.createElement('tr');
        row.style.borderBottom = '1px solid #eee';
        
        const canvas = document.createElement('canvas');
        canvas.width = (state.gridWidth * 2) + 2;
        canvas.height = state.gridHeight;
        canvas.style.width = '64px';
        canvas.style.height = '32px';
        canvas.style.imageRendering = 'pixelated';
        
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0,0,canvas.width, canvas.height);
        
        const L = pair[0], R = pair[1], offset = state.kerning[pair];
        const pL = state.currentFont[L], pR = state.currentFont[R];
        const wL = state.fontWidths[L] || state.gridWidth;
        const wR = state.fontWidths[R] || state.gridWidth;
        
        const drawChar = (p, ox, w) => {
            if(!p) return;
            ctx.fillStyle = '#000';
            for(let y=0; y<state.gridHeight; y++) for(let x=0; x<w; x++) {
                if(p[y*state.gridWidth+x]) ctx.fillRect(ox+x, y, 1, 1);
            }
        };
        
        drawChar(pL, 0, wL);
        drawChar(pR, wL + offset, wR);

        const tdPair = document.createElement('td');
        tdPair.style.padding = '8px';
        tdPair.innerHTML = `<strong>${pair}</strong>`;
        
        const tdPrev = document.createElement('td');
        tdPrev.style.textAlign = 'center';
        tdPrev.appendChild(canvas);
        
        const tdOff = document.createElement('td');
        tdOff.style.textAlign = 'center';
        tdOff.textContent = `${offset} px`;
        
        const tdAct = document.createElement('td');
        tdAct.style.textAlign = 'right';
        const delBtn = document.createElement('button');
        delBtn.className = 'small';
        delBtn.style.background = '#f44336';
        delBtn.textContent = '×';
        delBtn.onclick = () => {
            delete state.kerning[pair];
            updateKerningTable();
            updateKerningLivePreview();
            Renderer.renderPreviewCanvas();
            pushFontHistory(`Removed Kerning Pair '${pair}'`);
        };
        tdAct.appendChild(delBtn);
        
        row.append(tdPair, tdPrev, tdOff, tdAct);
        tbody.appendChild(row);
    });
}

function updateKerningLivePreview() {
    const canvas = document.getElementById('kerningLiveCanvas');
    if (!canvas) return;
    const L = document.getElementById('kernLeft').value;
    const R = document.getElementById('kernRight').value;
    const offset = parseInt(document.getElementById('kernOffset').value, 10) || 0;
    
    const pL = state.currentFont[L], pR = state.currentFont[R];
    const wL = state.fontWidths[L] || state.gridWidth;
    const wR = state.fontWidths[R] || state.gridWidth;
    
    canvas.width = (state.gridWidth * 4);
    canvas.height = state.gridHeight * 2;
    canvas.style.width = '256px';
    canvas.style.height = '128px';
    
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0,0,canvas.width, canvas.height);
    
    const scale = 2;
    const drawChar = (p, ox, w, color) => {
        if(!p) return;
        ctx.fillStyle = color;
        for(let y=0; y<state.gridHeight; y++) for(let x=0; x<w; x++) {
            if(p[y*state.gridWidth+x]) ctx.fillRect((ox+x)*scale, y*scale, scale, scale);
        }
    };
    
    const centerX = (canvas.width/scale - (wL + wR + offset))/2;
    drawChar(pL, centerX, wL, '#2962ff');
    drawChar(pR, centerX + wL + offset, wR, '#d32f2f');
}

function renderUnicodeGrid() {
    const grid = document.getElementById('unicodeGrid');
    const pageInfo = document.getElementById('unicodePageInfo');
    if (!grid) return;
    
    const search = document.getElementById('unicodeSearch').value.trim().toLowerCase();
    const pageSize = 128;
    const items = [];
    
    // Standard ranges + PETSCII extensions. PUA characters are entered by
    // code point above because the supplementary PUA planes contain 131k+
    // possible values and are not practical to enumerate in this grid.
    const ranges = [
        [32, 126],
        [160, 255],
        [0x0370, 0x03FF],
        [0x0400, 0x04FF], // Cyrillic
        [0x0500, 0x052F], // Cyrillic Supplement
        [0x0530, 0x058F],
        [0x2000, 0x206F],
        [0x2500, 0x257F]
    ];
    
    for (const [start, end] of ranges) {
        for (let i = start; i <= end; i++) {
            const char = String.fromCharCode(i);
            const hex = i.toString(16).toUpperCase().padStart(4, '0');
            const petscii = (i >= 32 && i <= 126) ? i : (PETSCII_MAP[char] || '-');
            
            const match = !search || 
                          hex.toLowerCase().includes(search) || 
                          char.includes(search) || 
                          i.toString() === search || 
                          petscii.toString() === search;
            
            if (match) items.push({ char, i, hex, petscii });
        }
    }

    // A PUA code point has no Unicode name or standard glyph to enumerate.
    // Still make exact PUA searches work in the same grid workflow.
    if (search) {
        const searchedPua = parsePrivateUseInput(search);
        if (searchedPua.invalidTokens.length === 0) {
            searchedPua.codePoints.forEach(codePoint => {
                if (items.some(item => item.i === codePoint)) return;
                items.push({
                    char: codePointToChar(codePoint),
                    i: codePoint,
                    hex: formatCodePoint(codePoint).slice(2),
                    petscii: '-',
                    isPua: true
                });
            });
        }
    }
    
    const maxPage = Math.ceil(items.length / pageSize) - 1;
    state._unicodePage = Math.max(0, Math.min(state._unicodePage, maxPage));
    pageInfo.textContent = `Page ${state._unicodePage + 1} / ${maxPage + 1} (${items.length} total)`;
    
    grid.innerHTML = '';
    const slice = items.slice(state._unicodePage * pageSize, (state._unicodePage + 1) * pageSize);
    
    slice.forEach(item => {
        const cell = document.createElement('div');
        cell.className = 'unicode-cell';
        if (state._unicodeSelection?.has(item.char)) cell.classList.add('selected');
        
        const charDisplay = document.createElement('div');
        charDisplay.className = 'unicode-char-display';
        charDisplay.textContent = item.char;
        const codes = document.createElement('div');
        codes.className = 'unicode-codes';
        const hex = document.createElement('span');
        hex.className = 'unicode-hex';
        hex.textContent = `U+${item.hex}`;
        const ascii = document.createElement('span');
        ascii.className = 'unicode-ascii';
        ascii.textContent = item.isPua ? 'Private Use' : `A:${item.i}`;
        const petscii = document.createElement('span');
        petscii.className = 'unicode-petscii';
        petscii.textContent = item.isPua ? 'No standard name' : `P:${item.petscii}`;
        codes.append(hex, ascii, petscii);
        cell.append(charDisplay, codes);
        
        cell.onclick = () => {
            if (state._unicodeSelection.has(item.char)) state._unicodeSelection.delete(item.char);
            else state._unicodeSelection.add(item.char);
            cell.classList.toggle('selected');
            document.getElementById('confirmUnicodeBtn').textContent = `Add Selected (${state._unicodeSelection.size})`;
        };
        grid.appendChild(cell);
    });
}

const PETSCII_MAP = {
  '\u03C0': 126, '♠': 161, '♣': 163, '♥': 179, '♦': 188
};

const DIACRITIC_BUILD_MAP = {
  "\u00B4": { 'a':'á','e':'é','i':'í','o':'ó','u':'ú','y':'ý','A':'Á','E':'É','I':'Í','O':'Ó','U':'Ú','Y':'Ý','n':'ń','N':'Ń','c':'ć','C':'Ć','l':'ĺ','L':'Ĺ','r':'ŕ','R':'Ŕ','s':'ś','S':'Ś','z':'ź','Z':'Ź' }, // Acute
  "\u0060": { 'a':'à','e':'è','i':'ì','o':'ò','u':'ù','A':'À','E':'È','I':'Ì','O':'Ò','U':'Ù' }, // Grave
  "^":      { 'a':'â','e':'ê','i':'î','o':'ô','u':'û','w':'ŵ','y':'ŷ','A':'Â','E':'Ê','I':'Î','O':'Ô','U':'Û','W':'Ŵ','Y':'Ŷ' }, // Circumflex
  "\u00A8": { 'a':'ä','e':'ë','i':'ï','o':'ö','u':'ü','y':'ÿ','A':'Ä','E':'Ë','I':'Ï','O':'Ö','U':'Ü','Y':'Ÿ' }, // Diaeresis
  "\"":     { 'a':'ä','e':'ë','i':'ï','o':'ö','u':'ü','y':'ÿ','A':'Ä','E':'Ë','I':'Ï','O':'Ö','U':'Ü','Y':'Ÿ' }, // Alternate Diaeresis
  "~":      { 'a':'ã','n':'ñ','o':'õ','A':'Ã','N':'Ñ','O':'Õ' }, // Tilde
  "\u02C7": { 'c':'č','d':'ď','e':'ě','l':'ľ','n':'ň','r':'ř','s':'š','t':'ť','z':'ž','C':'Č','D':'Ď','E':'Ě','L':'Ľ','N':'Ň','R':'Ř','S':'Š','T':'Ť','Z':'Ž' }, // Caron
  "\u02DA": { 'a':'å', 'A':'Å' }, // Ring
  "\u02D9": { 'c':'ċ','e':'ė','g':'ġ','z':'ż','C':'Ċ','E':'Ė','G':'Ġ','Z':'Ż' } // Dot Above
};

function updateDiacriticBuildGrid() {
    const grid = document.getElementById('diacriticBuildGrid');
    const ref = document.getElementById('diacriticRefSelect').value;
    if (!grid) return;
    grid.innerHTML = '';
    state._diacriticBuildSelection = new Set();
    
    const possible = DIACRITIC_BUILD_MAP[ref];
    if (!possible) {
        grid.innerHTML = '<div class="small" style="grid-column: 1/-1; padding: 10px; color: #999;">No composite mappings for this mark.</div>';
        return;
    }

    Object.entries(possible).forEach(([base, result]) => {
        const item = document.createElement('div');
        item.className = 'unicode-cell';
        item.style.padding = '4px';
        item.innerHTML = `<div class="small" style="color:#999">${base}→</div><div style="font-size:16px;">${result}</div>`;
        item.onclick = () => {
            if (state._diacriticBuildSelection.has(result)) state._diacriticBuildSelection.delete(result);
            else state._diacriticBuildSelection.add(result);
            item.classList.toggle('selected');
        };
        grid.appendChild(item);
    });
}

function updateDiacriticPreview() {
    const canvas = document.getElementById('diacriticPreviewCanvas');
    const refSelect = document.getElementById('diacriticRefSelect');
    const baseSelect = document.getElementById('diacriticBaseSelect');
    const vOffsetInput = document.getElementById('diacriticOffsetValue');
    const hOffsetInput = document.getElementById('diacriticHOffsetValue');
    if (!canvas || !refSelect || !baseSelect || !vOffsetInput || !hOffsetInput) return;

    const ref = refSelect.value;
    const base = baseSelect.value;
    const vOffset = parseInt(vOffsetInput.value, 10) || 0;
    const hOffset = parseInt(hOffsetInput.value, 10) || 0;
    
    const pRef = state.currentFont[ref];
    const pBase = state.currentFont[base];
    
    // 1. Scene Bounding Box Calculation
    // We must track the vertical extent of both the base glyph and all shifted diacritics.
    let minY = 0;
    let maxY = state.gridHeight;
    const previewChars = new Set([ref, ...(state._diacriticSelection || [])]);
    
    previewChars.forEach(ch => {
        const p = state.currentFont[ch];
        if (!p) return;
        for (let y = 0; y < state.gridHeight; y++) {
            for (let x = 0; x < state.gridWidth; x++) {
                if (p[y * state.gridWidth + x]) {
                    const shiftedY = y - vOffset; // Nudge 'up' is negative Y
                    minY = Math.min(minY, shiftedY);
                    maxY = Math.max(maxY, shiftedY + 1);
                }
            }
        }
    });

    const sceneHeight = maxY - minY;
    const extraAbove = minY < 0 ? Math.abs(minY) : 0;
    const scale = 256 / Math.max(state.gridWidth, sceneHeight);

    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Draw Baseline Guide (Red)
    ctx.strokeStyle = 'rgba(255, 0, 0, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const drawBaselineY = (state.baseline + 1 + extraAbove) * scale;
    ctx.moveTo(0, drawBaselineY);
    ctx.lineTo(256, drawBaselineY);
    ctx.stroke();

    // Draw Base Glyph (Light Gray)
    if (pBase) {
        ctx.fillStyle = '#ddd';
        for (let y = 0; y < state.gridHeight; y++) {
            for (let x = 0; x < state.gridWidth; x++) {
                if (pBase[y * state.gridWidth + x]) {
                    ctx.fillRect(x * scale, (y + extraAbove) * scale, scale, scale);
                }
            }
        }
    }
    
    // Draw Additional Targets (Faint Blue)
    if (state._diacriticSelection) {
        ctx.fillStyle = 'rgba(41, 98, 255, 0.2)';
        state._diacriticSelection.forEach(ch => {
            if (ch === ref) return;
            const p = state.currentFont[ch];
            if (!p) return;
            for (let y = 0; y < state.gridHeight; y++) {
                for (let x = 0; x < state.gridWidth; x++) {
                    if (p[y * state.gridWidth + x]) {
                        ctx.fillRect((x + hOffset) * scale, (y - vOffset + extraAbove) * scale, scale, scale);
                    }
                }
            }
        });
    }

    // Draw Primary Reference Diacritic (Solid Blue)
    if (pRef) {
        ctx.fillStyle = '#2962ff';
        for (let y = 0; y < state.gridHeight; y++) {
            for (let x = 0; x < state.gridWidth; x++) {
                if (pRef[y * state.gridWidth + x]) {
                    ctx.fillRect((x + hOffset) * scale, (y - vOffset + extraAbove) * scale, scale, scale);
                }
            }
        }
    }
}

async function submitFont() {
  const submitBtn = document.getElementById('submitBtn');
  try {
    const fontName = sanitizeText(document.getElementById('fontName').value, 50) || 'Untitled';
    const creatorName = sanitizeText(document.getElementById('creatorName').value, 50) || '';
    
    if (state.gridWidth > 128 || state.gridHeight > 128) {
      showError(`Gallery submissions are limited to 128x128px. Your current font is ${state.gridWidth}x${state.gridHeight}.`);
      return;
    }
    
    if (!state.currentFont || Object.keys(state.currentFont).length === 0) {
      return showError('No font data to submit');
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting...';
    }

    ensureFontChars();
    
    let bin = fontToBinary(state.currentFont, state.gridWidth, state.gridHeight, state.editor.palette, state.fontWidths, state.kerning);
    
    // Gzip compression to fit under Websim 250KB record limit
    let originalSize = bin.length;
    if (typeof pako !== 'undefined' && bin.length > 128) {
      try {
        const compressed = pako.gzip(bin, { level: 9 });
        const ratio = Math.round((1 - (compressed.length / originalSize)) * 100);
        logInfo(`Compressed binary: ${originalSize} -> ${compressed.length} bytes (-${ratio}%)`);
        bin = compressed;
      } catch (e) {
        logError('Compression error', e, false);
      }
    }

    const b64Bin = uint8ArrayToBase64(bin);
    
    // Size check (Base64 adds ~33% overhead. Websim limit is roughly 250KB total record size)
    // We aim for < 235KB total payload string length to be safe for metadata/tags.
    const totalEstimatedSize = b64Bin.length + fontName.length + creatorName.length + 500; 
    
    let compressionInfo = '';
    if (originalSize > bin.length) {
       const ratio = Math.round((1 - (bin.length / originalSize)) * 100);
       compressionInfo = ` (Compressed -${ratio}%)`;
    }

    if (totalEstimatedSize > 240 * 1024) {
      showError(`Font data is too large (${Math.round(totalEstimatedSize/1024)}KB).${compressionInfo} Even after compression, it exceeds the database limit. Try reducing grid size or clearing unused characters.`);
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit to Gallery';
      }
      return;
    }

    const sizeInfoEl = document.getElementById('submitSizeInfo');
    if (sizeInfoEl) sizeInfoEl.textContent = `Payload size: ~${Math.round(totalEstimatedSize/1024)}KB${compressionInfo}`;

    ViewManager.showLoading('Submitting font to gallery...');
    
    let isColor = false;
    for (const char in state.currentFont) {
      const pat = state.currentFont[char];
      if (Array.isArray(pat) && pat.some(v => typeof v === 'number' && v > 1)) {
        isColor = true; break;
      }
    }
    const actualVersion = 10; // Use V10 for all new submissions to support variable width and palettes

    const tags = (document.getElementById('fontTags')?.value || '').split(',').map(t => t.trim()).filter(t => t !== '');
    const parentId = document.getElementById('parentFontSelect')?.value;
    const payload = {
      font_name: fontName.trim(),
      creator_name: creatorName.trim(),
      tags: tags,
      forked_from: parentId || (state.fontOrigin ? state.fontOrigin.id : null),
      grid_width: state.gridWidth,
      grid_height: state.gridHeight,
      baseline: state.baseline,
      kerning: state.kerning, // Persist kerning to gallery payload
      // Reduced sample text to save database space
      sample_text: String(document.getElementById('previewText')?.value || '').slice(0, 150),
      palette: state.editor.palette, // Explicitly include palette in metadata
      bin_data: b64Bin,
      font_data: null, 
      version: actualVersion,
      // Forced CC0 Licensing for gallery submissions
      metadata: {
        designer: creatorName.trim(),
        designerURL: '',
        copyright: 'Public Domain / CC0',
        licenseURL: 'https://creativecommons.org/publicdomain/zero/1.0/'
      }
    };

    const payloadStr = JSON.stringify(payload);
    const totalSizeKb = Math.round(payloadStr.length / 1024);
    if (sizeInfoEl) sizeInfoEl.textContent = `Payload size: ~${totalSizeKb}KB`;
    
    logInfo('Submitting payload', { name: fontName, size: payloadStr.length });

    await GalleryService.createFont(payload);
    
    ViewManager.hideLoading();
    alert('Font submitted successfully!');
  } catch (e) {
    ViewManager.hideLoading();
    logError('submitFont', e);
    const errorDetail = e.message || String(e);
    if (errorDetail.includes('timeout')) {
      showError('Request timed out. Please check your connection and try again.');
    } else if (errorDetail.includes('too large') || errorDetail.includes('Payload Too Large')) {
      showError('Font data is too large for the database. Try reducing complexity or grid size.');
    } else {
      showError(`Failed to submit font: ${errorDetail}`);
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit to Gallery';
    }
  }
}

async function initGallery() {
  const status = document.getElementById('galleryStatus');
  const cont = document.getElementById('galleryContainer');
  const exportZipBtn = document.getElementById('exportAllZipBtn');
  const exportMetaBtn = document.getElementById('exportMetadataBtn');

  // Add skeletons while loading
  if (cont && cont.children.length === 0) {
    cont.innerHTML = '';
    for(let i=0; i<4; i++) {
      const skel = document.createElement('div');
      skel.className = 'gallery-card skeleton';
      cont.appendChild(skel);
    }
  }

  ViewManager.showLoading('Initializing community gallery...');
  if (status) status.textContent = 'Connecting...';
  if (exportZipBtn) exportZipBtn.disabled = true;
  if (exportMetaBtn) exportMetaBtn.disabled = true;

  try {
    await GalleryService.initGallery((err, fonts) => {
      if (err) {
        ViewManager.hideLoading();
        if (status) status.textContent = err.message || 'Failed to load gallery';
        logError('initGallery.callback', err);
        return;
      }

      if (state.gallery.loaded) {
        ViewManager.hideLoading();
        if (status) status.textContent = '';
        if (exportZipBtn) exportZipBtn.disabled = false;
        if (exportMetaBtn) exportMetaBtn.disabled = false;
      }
      
      if (fonts && fonts.length > 0) {
        const normalizedFonts = fonts.map(f => GalleryService.normalizeRecord(f));
        updateGalleryFilters(normalizedFonts);
      }
      
      GalleryRenderer.requestGalleryRender();
    });
  } catch (e) {
    ViewManager.hideLoading();
    logError('initGallery.outer', e);
    if (status) status.textContent = 'Error initializing gallery';
  }
}

// Remove these old simplified functions - they're replaced by the full versions above:
// function renderGalleryGridPreview(font) { ... }
// function renderGalleryTextPreview(font) { ... }
// function loadFontFromGallery(font) { ... }

/**
 * Wrappers for modal confirmation logic to keep initEventListeners clean
 */
function confirmResample() {
  const newWidth = parseInt(document.getElementById('resampleWidthInput').value, 10);
  const newHeight = parseInt(document.getElementById('resampleHeightInput').value, 10);
  document.getElementById('resampleModal').classList.remove('show');
  if (newWidth >= 4 && newHeight >= 4) {
    const palette = state.editor.palette;
    const getNearestPaletteIdx = (r, g, b, a) => {
      if (a < 128) return 0;
      let bestIdx = 1, minD = Infinity;
      for (let i = 0; i < palette.length; i++) {
        const hex = palette[i];
        const pr = parseInt(hex.slice(1,3), 16) || 0;
        const pg = parseInt(hex.slice(3,5), 16) || 0;
        const pb = parseInt(hex.slice(5,7), 16) || 0;
        const d = Math.pow(r - pr, 2) + Math.pow(g - pg, 2) + Math.pow(b - pb, 2);
        if (d < minD) { minD = d; bestIdx = i; }
      }
      return bestIdx;
    };
    const activeChars = getActiveCharset();
    for (const c of activeChars) {
      const oldPat = state.currentFont[c] || [];
      const temp = document.getElementById('tempCanvas');
      const ctx = temp.getContext('2d');
      temp.width = state.gridWidth; temp.height = state.gridHeight;
      ctx.clearRect(0, 0, temp.width, temp.height);
      for (let y = 0; y < state.gridHeight; y++) {
        for (let x = 0; x < state.gridWidth; x++) {
          const val = oldPat[y * state.gridWidth + x];
          if (val !== 0 && val !== false) {
            ctx.fillStyle = Renderer.getColor(val);
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
      const resampledCanvas = document.createElement('canvas');
      resampledCanvas.width = newWidth; resampledCanvas.height = newHeight;
      const resCtx = resampledCanvas.getContext('2d');
      const method = document.getElementById('resampleMethodSelect').value;
      resCtx.imageSmoothingEnabled = method === 'smooth';
      resCtx.drawImage(temp, 0, 0, newWidth, newHeight);
      const imgData = resCtx.getImageData(0, 0, newWidth, newHeight);
      const newPat = new Array(newWidth * newHeight).fill(0);
      for (let i = 0; i < newPat.length; i++) {
        newPat[i] = getNearestPaletteIdx(imgData.data[i*4], imgData.data[i*4+1], imgData.data[i*4+2], imgData.data[i*4+3]);
      }
      state.currentFont[c] = newPat;
    }
    state.gridWidth = newWidth; state.gridHeight = newHeight;
    pushFontHistory(`Resample to ${newWidth}x${newHeight}`);
    triggerFontPreviewRender(); Renderer.renderPreviewCanvas();
  }
}

function confirmResize() {
  const newWidth = parseInt(document.getElementById('resizeWidthInput').value, 10);
  const newHeight = parseInt(document.getElementById('resizeHeightInput').value, 10);
  document.getElementById('resizeCanvasModal').classList.remove('show');
  
  if (isNaN(newWidth) || isNaN(newHeight) || newWidth < 4 || newHeight < 4) {
    return showError('Invalid dimensions for resize. Minimum size is 4x4.');
  }

  const oldWidth = state.gridWidth;
  const oldHeight = state.gridHeight;
  const allChars = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
  
  let isMonospaced = true;
  for (const c of allChars) {
      if (state.fontWidths[c] !== undefined && state.fontWidths[c] !== oldWidth) {
          isMonospaced = false; 
          break;
      }
  }

  state.gridWidth = newWidth; 
  state.gridHeight = newHeight;

  for (const c of allChars) {
    const oldPat = state.currentFont[c];
    if (!Array.isArray(oldPat)) continue;
    
    const newPat = new Array(newWidth * newHeight).fill(0);
    const copyH = Math.min(newHeight, oldHeight);
    const copyW = Math.min(newWidth, oldWidth);
    
    for (let y = 0; y < copyH; y++) {
      const oldOff = y * oldWidth;
      const newOff = y * newWidth;
      for (let x = 0; x < copyW; x++) {
        newPat[newOff + x] = oldPat[oldOff + x] || 0;
      }
    }
    state.currentFont[c] = newPat;
    
    if (isMonospaced || state.fontWidths[c] === undefined) {
        state.fontWidths[c] = newWidth;
    } else {
        state.fontWidths[c] = Math.min(newWidth, state.fontWidths[c]);
    }
  }

  ensureFontChars();
  
  if (state.editor.currentChar) {
    state.editor.currentPattern = state.currentFont[state.editor.currentChar] ? [...state.currentFont[state.editor.currentChar]] : new Array(newWidth * newHeight).fill(0);
    state.editor.history.clear();
    state.editor.history.push(state.editor.currentPattern, 'Canvas Resize');
    Renderer.renderEditorGrid();
  }

  pushFontHistory(`Resize Font Canvas to ${newWidth}x${newHeight}`);
  triggerFontPreviewRender(); 
  Renderer.renderPreviewCanvas();
  persistState();
}

function showHistoryModal() {
  const list = document.getElementById('historyList');
  list.innerHTML = '';
  state.fontHistory.history.forEach((entry, idx) => {
    const li = document.createElement('li');
    li.textContent = `${idx + 1}. ${entry.description}`;
    li.style.cssText = `padding:8px; cursor:pointer; background:${idx === state.fontHistory.index ? '#e3f2fd' : '#fff'};`;
    li.addEventListener('click', () => {
      const restoredState = state.fontHistory.goTo(idx);
      if (restoredState) { restoreFontState(restoredState); document.getElementById('historyModal').classList.remove('show'); }
    });
    list.appendChild(li);
  });
  document.getElementById('historyModal').classList.add('show');
}

function setPatternSize() {
  const w = parseInt(document.getElementById('patternWidth').value, 10) || 1;
  const h = parseInt(document.getElementById('patternHeight').value, 10) || 1;
  const newWidth = Math.max(1, Math.min(state.gridWidth, w));
  const newHeight = Math.max(1, Math.min(state.gridHeight, h));
  const newPixels = new Array(newWidth * newHeight).fill(false);
  for (let y = 0; y < Math.min(newHeight, state.editor.fillPattern.height); y++) {
    for (let x = 0; x < Math.min(newWidth, state.editor.fillPattern.width); x++) {
      newPixels[y * newWidth + x] = state.editor.fillPattern.pixels[y * state.editor.fillPattern.width + x];
    }
  }
  state.editor.fillPattern.width = newWidth;
  state.editor.fillPattern.height = newHeight;
  state.editor.fillPattern.pixels = newPixels;
  renderPatternGrid();
}

function confirmPatternNudge() {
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
  p.pixels = next; renderPatternGrid();
  document.getElementById('patternNudgeModal').classList.remove('show');
}

async function exportMigrationBundle() {
  try {
    const bundle = { version: "1.0", timestamp: new Date().toISOString(), fonts: state.gallery.fonts.map(f => GalleryService.normalizeRecord(f)) };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `font_migration_${new Date().toISOString().split('T')[0]}.json`; a.click();
  } catch (e) { logError('ExportMigration', e); }
}

function generateSqlScripts() {
  const sql = `-- Font Editor & Gallery - Database Schema Setup (v2024.05)
-- Table: fonts
CREATE TABLE IF NOT EXISTS fonts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    font_name VARCHAR(255) NOT NULL,
    creator_name VARCHAR(255),
    username VARCHAR(255),
    grid_width INTEGER DEFAULT 8,
    grid_height INTEGER DEFAULT 8,
    sample_text TEXT,
    bin_data TEXT, -- Base64 encoded PXF binary (Preferred for v10+)
    font_data JSONB, -- Legacy JSON format (Nullable)
    metadata JSONB, -- Forced CC0/Public Domain license info
    version INTEGER DEFAULT 10,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Index for faster searches and filtering
CREATE INDEX IF NOT EXISTS idx_font_name ON fonts (font_name);
CREATE INDEX IF NOT EXISTS idx_creator_name ON fonts (creator_name);
CREATE INDEX IF NOT EXISTS idx_font_version ON fonts (version);

-- Sample Insert Structure (PXF v10)
-- INSERT INTO fonts (font_name, creator_name, username, grid_width, grid_height, bin_data, version) 
-- VALUES ('ModernPixel', 'Author', 'user123', 8, 8, 'UFhG...base64...', 10);
`;
  document.getElementById('sqlScriptsArea').value = sql;
}

document.getElementById('copySqlBtn').addEventListener('click', () => {
  const area = document.getElementById('sqlScriptsArea');
  area.select();
  document.execCommand('copy');
  alert('SQL copied to clipboard');
});

document.getElementById('exportMigrationBundleBtn').addEventListener('click', () => {
  try {
    const bundle = {
      version: "1.0",
      timestamp: new Date().toISOString(),
      fonts: state.gallery.fonts.map(f => GalleryService.normalizeRecord(f))
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `font_migration_bundle_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) { logError('ExportMigration', e); }
});

document.getElementById('importMigrationBundleBtn').addEventListener('click', () => {
  document.getElementById('migrationInput').click();
});

document.getElementById('migrationInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const bundle = JSON.parse(text);
    if (!bundle.fonts || !Array.isArray(bundle.fonts)) {
      throw new Error("Invalid migration bundle format");
    }

    if (!confirm(`Import ${bundle.fonts.length} fonts into your current environment? This may take a while.`)) return;

    const progressDiv = document.getElementById('migrationProgress');
    const progressBar = document.getElementById('migrationProgressBar');
    const statusText = document.getElementById('migrationStatus');
    
    progressDiv.style.display = 'block';
    progressBar.max = bundle.fonts.length;
    progressBar.value = 0;

    let successCount = 0;

    for (let i = 0; i < bundle.fonts.length; i++) {
      const rec = bundle.fonts[i];
      try {
        statusText.textContent = `Importing (${i + 1}/${bundle.fonts.length}): ${rec.font_name}...`;
        
        const newRecord = {
          font_name: rec.font_name,
          creator_name: rec.creator_name,
          grid_width: rec.grid_width,
          grid_height: rec.grid_height,
          sample_text: rec.sample_text,
          font_data: rec.font_data
        };

        // For migrations, we usually want to stick to the same v7 collection
        await GalleryService.createFont(newRecord);
        successCount++;
      } catch (err) {
        console.error(`Failed to import font: ${rec.font_name}`, err);
      }
      progressBar.value = i + 1;
    }

    statusText.textContent = `Finished! Successfully imported ${successCount} fonts.`;
    alert(`Migration complete: ${successCount} fonts imported.`);
    initGallery(); // Refresh view
  } catch (err) {
    logError('ImportMigration', err);
    alert('Import failed: ' + err.message);
  } finally {
    e.target.value = '';
  }
});

async function exportAllToZip() {
  const btn = document.getElementById('exportAllZipBtn');
  const originalText = btn.textContent;
  try {
    if (!state.gallery.fonts.length) return showError('No fonts loaded in gallery to export.');
    if (typeof JSZip === 'undefined') return showError('JSZip library not loaded.');
    
    btn.disabled = true;
    btn.textContent = 'Zipping...';
    
    const galleryFonts = state.gallery.fonts;
    const chunkCount = Math.min(5, galleryFonts.length);
    const exportDate = new Date().toISOString().split('T')[0];
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
      const startIndex = Math.floor(chunkIndex * galleryFonts.length / chunkCount);
      const endIndex = Math.floor((chunkIndex + 1) * galleryFonts.length / chunkCount);
      const chunkFonts = galleryFonts.slice(startIndex, endIndex).map(f => GalleryService.normalizeRecord(f));
      btn.textContent = `Zipping part ${chunkIndex + 1} of ${chunkCount}...`;
      const zip = new JSZip();
      const fontsFolder = zip.folder("fonts");
      
      // Add metadata file inside zip for convenience
      const csvRows = ['ID,FontName,Author,Username,Width,Height,CreatedAt'];
      
      const { buildFontBuffer } = await import('./utils/codec.js');
      for (const rec of chunkFonts) {
        const safeName = (rec.font_name || 'Untitled').replace(/[^a-z0-9_\-]+/gi, '_');
        const safeAuthor = (rec.creator_name || rec.username || 'unknown').replace(/[^a-z0-9_\-]+/gi, '_');
        const baseFilename = `${safeName}_by_${safeAuthor}_${rec.id.slice(0, 5)}`;
        
        // JSON File
        fontsFolder.file(`${baseFilename}.json`, JSON.stringify(rec, null, 2));
        
        // OTF & WOFF2 Files
        if (typeof opentype !== 'undefined') {
          const buffer = buildFontBuffer(rec.font_data, rec.grid_width, rec.grid_height, rec.font_name, rec.fontWidths || {}, rec.palette);
          if (buffer) {
            try {
              fontsFolder.file(`${baseFilename}.otf`, buffer);
              try {
                const woff2Input = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
                const woff2 = await createWoff2(woff2Input);
                fontsFolder.file(`${baseFilename}.woff2`, woff2);
              } catch (errWoff) {
                console.warn(`Failed to generate WOFF2 for ${rec.font_name}`, errWoff);
              }
            } catch (e) { console.warn(`Failed to generate OTF for ${rec.font_name}`, e); }
          }
        }
        
        // CSV Entry
        csvRows.push([
          rec.id,
          `"${(rec.font_name || '').replace(/"/g, '""')}"`,
          `"${(rec.creator_name || '').replace(/"/g, '""')}"`,
          rec.username,
          rec.grid_width,
          rec.grid_height,
          rec.created_at
        ].join(','));
      }
      
      zip.file('database_metadata.csv', csvRows.join('\n'));
      
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `all_gallery_fonts_${exportDate}_part_${String(chunkIndex + 1).padStart(2, '0')}_of_${String(chunkCount).padStart(2, '0')}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      await new Promise(resolve => setTimeout(resolve, 1250));
    }
  } catch (e) {
    logError('exportAllToZip', e);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

function computeAccentOffsetForChar(char) {
  const pat = state.currentFont[char];
  if (!Array.isArray(pat) || pat.length !== state.gridWidth * state.gridHeight) return null;
  const baseline = typeof state.baseline === 'number' ? state.baseline : (state.gridHeight - 1);
  let accentTop = null;

  for (let y = 0; y < baseline; y++) {
    for (let x = 0; x < state.gridWidth; x++) {
      const val = pat[y * state.gridWidth + x];
      if (val !== 0 && val !== false && val !== undefined && val !== null) {
        accentTop = y;
        break;
      }
    }
    if (accentTop !== null) break;
  }
  if (accentTop === null) return null;
  return baseline - accentTop;
}

function applyDiacriticAlignment() {
  try {
    const refChar = document.getElementById('diacriticRefSelect').value;
    const vTargetOffset = parseInt(document.getElementById('diacriticOffsetValue').value, 10) || 0;
    const hTargetOffset = parseInt(document.getElementById('diacriticHOffsetValue').value, 10) || 0;
    const selectedTargets = state._diacriticSelection ? Array.from(state._diacriticSelection) : [];
    
    if (!refChar) return showError('No reference diacritic selected.');

    // 1. Calculate required height increase to avoid clipping when nudging UP
    let maxExtraNeeded = 0;
    const charsToMove = new Set([refChar, ...selectedTargets]);

    charsToMove.forEach(ch => {
        const pat = state.currentFont[ch];
        if (!pat) return;
        let charTop = -1;
        for(let i=0; i<pat.length; i++) if(pat[i]) { charTop = Math.floor(i/state.gridWidth); break; }
        if (charTop !== -1) {
            const finalY = charTop - vTargetOffset;
            if (finalY < 0) maxExtraNeeded = Math.max(maxExtraNeeded, Math.abs(finalY));
        }
    });

    // 2. Increase height, adjust baseline, and nudge all glyphs down to maintain relative position
    if (maxExtraNeeded > 0) {
        const oldH = state.gridHeight;
        const newH = oldH + maxExtraNeeded;
        const allChars = Object.keys(state.currentFont).filter(k => k === '_' || !k.startsWith('_'));
        
        allChars.forEach(ch => {
            const oldP = state.currentFont[ch];
            const newP = new Array(state.gridWidth * newH).fill(0);
            for(let y=0; y<oldH; y++) {
                for(let x=0; x<state.gridWidth; x++) {
                    newP[(y + maxExtraNeeded)*state.gridWidth + x] = oldP[y*state.gridWidth+x] || 0;
                }
            }
            state.currentFont[ch] = newP;
        });
        
        state.gridHeight = newH;
        state.baseline += maxExtraNeeded;
        document.getElementById('gridHeightInput').value = newH;
        
        // Update active editor session if open
        if (state.editor.currentChar) {
            state.editor.currentPattern = [...state.currentFont[state.editor.currentChar]];
            state.editor.history.clear();
            state.editor.history.push(state.editor.currentPattern, 'Global Grow for Alignment');
            Renderer.renderEditorGrid();
        }
    }

    // 3. Nudge affected diacritics by the target vertical and horizontal offsets
    let changed = 0;
    const vDir = vTargetOffset >= 0 ? 'up' : 'down';
    const vAmt = Math.abs(vTargetOffset);
    const hDir = hTargetOffset >= 0 ? 'right' : 'left';
    const hAmt = Math.abs(hTargetOffset);

    charsToMove.forEach(ch => {
        let pat = state.currentFont[ch];
        if (!pat) return;
        
        // CLEAR TRIM: Reset advance width to full grid width for moved marks
        state.fontWidths[ch] = state.gridWidth;

        let moved = false;
        if (vAmt !== 0) {
          pat = TransformOps.nudge(pat, state.gridWidth, state.gridHeight, vDir, vAmt);
          moved = true;
        }
        if (hAmt !== 0) {
          pat = TransformOps.nudge(pat, state.gridWidth, state.gridHeight, hDir, hAmt);
          moved = true;
        }
        
        if (moved) {
          state.currentFont[ch] = pat;
          changed++;
        }
    });

    // 4. Build composite glyphs if any are selected
    if (state._diacriticBuildSelection && state._diacriticBuildSelection.size > 0) {
        const buildMap = DIACRITIC_BUILD_MAP[refChar];
        if (buildMap) {
            state._diacriticBuildSelection.forEach(resultChar => {
                // Find base character
                const baseChar = Object.keys(buildMap).find(k => buildMap[k] === resultChar);
                if (baseChar && state.currentFont[baseChar] && state.currentFont[refChar]) {
                    const pBase = state.currentFont[baseChar];
                    const pMark = state.currentFont[refChar]; // already shifted above
                    const composite = new Array(state.gridWidth * state.gridHeight).fill(0);
                    
                    for (let i = 0; i < composite.length; i++) {
                        // Merge base and mark (Mark usually overrides base if overlapping)
                        composite[i] = pMark[i] || pBase[i] || 0;
                    }
                    
                    state.currentFont[resultChar] = composite;
                    state.fontWidths[resultChar] = state.fontWidths[baseChar] || state.gridWidth;
                    
                    // Add to active set if missing
                    if (!state.activeCharsetString.includes(resultChar)) {
                        state.activeCharsetString += resultChar;
                    }
                    changed++;
                }
            });
        }
    }

    if (changed > 0 || maxExtraNeeded > 0) {
        pushFontHistory(`Aligned Diacritics & Built Composites: V:${vDir} ${vAmt}px, H:${hDir} ${hAmt}px (${changed} actions)`);
        triggerFontPreviewRender();
        Renderer.renderPreviewCanvas();
        persistState();
    }

    document.getElementById('diacriticAlignModal').classList.remove('show');
  } catch (e) {
    logError('applyDiacriticAlignment', e);
  }
}

function exportAllMetadataCsv() {
  try {
    if (!state.gallery.fonts.length) return showError('No fonts loaded in gallery.');
    const normalized = state.gallery.fonts.map(f => GalleryService.normalizeRecord(f));
    const csvRows = ['ID,FontName,Author,Username,Width,Height,CreatedAt,SampleText'];
    
    for (const rec of normalized) {
      csvRows.push([
        rec.id,
        `"${(rec.font_name || '').replace(/"/g, '""')}"`,
        `"${(rec.creator_name || '').replace(/"/g, '""')}"`,
        rec.username,
        rec.grid_width,
        rec.grid_height,
        rec.created_at,
        `"${(rec.sample_text || '').replace(/"/g, '""')}"`
      ].join(','));
    }
    
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `font_gallery_metadata_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    logError('exportAllMetadataCsv', e);
  }
}






/**
 * Global Keyboard Shortcut Management
 * Routes hotkeys to appropriate controllers based on application state.
 */
function handleGlobalKeyDown(e) {
  // Prevent shortcut interference if user is typing in an input field
  const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if (isInput && !e.ctrlKey && !e.metaKey) return;

  // Global Escape handling
  if (e.key === 'Escape') {
    if (state.editor.currentChar) {
      EditorController.close();
    }
    document.querySelectorAll('.modal').forEach(m => m.classList.remove('show'));
    return;
  }

  // Character Editor Specific Shortcuts
  if (state.editor.currentChar && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const key = e.key.toLowerCase();
    
    // MS Paint Style tool shortcuts
    const paintTools = {
      'b': 'pencil',
      'v': 'brush',
      'w': 'crayon',
      'e': 'eraser',
      'f': 'fill',
      'k': 'picker',
      's': 'spray',
      'l': 'line',
      'r': 'rect',
      'c': 'circle',
      'o': 'oval',
      'g': 'drip',
      'n': 'noise',
      'j': 'gradient',
      'm': 'gradientBrush',
      'p': 'textureFill',
      'u': 'textureFill',
      'h': 'pan',
      't': 'baseline'
    };

    if (paintTools[key]) {
      e.preventDefault();
      EditorController.setTool(paintTools[key]);
      if (window.navigator.vibrate) window.navigator.vibrate(5);
      return;
    }

    // Direct operation shortcuts
    const instantOps = {
      'i': 'invert',
      'u': 'outline',
      'n': 'nudge'
    };
    if (instantOps[key]) {
      e.preventDefault();
      EditorController.applyOperation(instantOps[key]);
      return;
    }
  }

  // Modifier Shortcuts (Ctrl/Cmd + Key)
  if (e.ctrlKey || e.metaKey) {
    const key = e.key.toLowerCase();
    
    switch (key) {
      case 's': // Save/Submit
        e.preventDefault();
        if (state.editor.currentChar) {
          // Trigger save button click to use controller logic
          document.getElementById('saveCharBtn')?.click();
        } else {
          submitFont();
        }
        break;
        
      case 'z': // Undo
        e.preventDefault();
        if (state.editor.currentChar) {
          EditorController.undo();
        } else {
          const restored = state.fontHistory.undo();
          if (restored) restoreFontState(restored);
        }
        break;
        
      case 'y': // Redo
        e.preventDefault();
        if (state.editor.currentChar) {
          EditorController.redo();
        } else {
          const restored = state.fontHistory.redo();
          if (restored) restoreFontState(restored);
        }
        break;
        
      case 'c': // Copy (Font level)
        if (!state.editor.currentChar) {
          // Potential future feature: Copy whole font to clipboard
        }
        break;
        
      case 'v': // Paste (Font level)
        if (!state.editor.currentChar) {
          // Potential future feature: Paste whole font from clipboard
        }
        break;
    }
  }
}

window.addEventListener('keydown', handleGlobalKeyDown);

// Guard against unsaved work in the editor
window.onbeforeunload = (e) => {
    if (state.editor.currentChar) {
        const msg = "You have unsaved changes in the character editor. Are you sure you want to leave?";
        e.returnValue = msg;
        return msg;
    }
};

/**
 * Orchestrates the application startup sequence.
 */
async function initializeApp() {
  try {
    logInfo('Initializing App Lifecycle...');

    // 1. Storage Load & Data Integrity
    loadState();
    // Derive charset string only if it wasn't successfully restored from local storage
    if (!state.activeCharsetString) {
      state.activeCharsetString = GLYPH_SETS[state.activeGlyphSet] || CHARSET;
    }
    includeFontCharacters(state.currentFont);
    ensureFontChars();

    // 2. Event Binding (Ensure UI is interactive before heavy loads)
    initEventListeners();

    // 3. User Session Sync
    try {
      const [currentUser, projectCreator] = await Promise.all([
        window.websim.getCurrentUser(),
        window.websim.getCreatedBy()
      ]);
      
      state.currentUser = currentUser;
      state.projectCreator = projectCreator;

      if (currentUser && currentUser.username) {
        const creatorNameInput = document.getElementById('creatorName');
        if (creatorNameInput && (!creatorNameInput.value || !creatorNameInput.value.trim())) {
          creatorNameInput.value = `@${currentUser.username}`;
        }
      }

      // Show "Show All Submissions" toggle only for the project owner
      if (currentUser && projectCreator && currentUser.username === projectCreator.username) {
        const adminToggleWrap = document.getElementById('showAllSubmissionsWrap');
        if (adminToggleWrap) adminToggleWrap.style.display = 'inline-block';
      }
    } catch (userErr) {
      logError('UserSessionSync', userErr, false);
    }

    // 4. Initial UI Render (Immediate Editor Feedback)
    triggerFontPreviewRender();
    Renderer.renderPreviewCanvas();
    
    // 5. Background Task: Gallery Service Init
    // We don't strictly await this to block the UI, but we start the process.
    initGallery().then(() => {
        // Post-gallery load checks
        if (state.currentUser && state.currentUser.username === 'RaymondDukes706') {
            GalleryRenderer.renderGallery();
        }
    });

    // 6. UI dynamic charset init
    const setSelect = document.getElementById('glyphSetSelect');
    if (setSelect) setSelect.value = state.activeGlyphSet || 'basic';
    // If not basic, ensure the pangram matches the restored glyph set
    if (state.activeGlyphSet && state.activeGlyphSet !== 'basic') {
      const previewInput = document.getElementById('previewText');
      if (previewInput && PANGRAMS[state.activeGlyphSet]) {
        previewInput.value = PANGRAMS[state.activeGlyphSet];
      }
    }

    // 7. UI static assets
    const cc0Element = document.getElementById('cc0Text');
    if (cc0Element) {
      cc0Element.textContent = LICENSE_TEXT;
    }

    logInfo('App Lifecycle initialized successfully.');
  } catch (e) {
    logError('AppBootstrap', e);
  }
}

// Start the application
initializeApp();
