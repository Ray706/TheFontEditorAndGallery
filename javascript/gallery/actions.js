/**
 * Gallery Action & Export Bridge
 * Handles cross-cutting concerns between the gallery UI and font logic.
 */
import { state, persistState } from '../core/state.js';
import { CHARSET, PALETTES } from '../../constants.js';
import { getCodePointList } from '../utils/unicode.js';
import { normalizeRecord, deleteFont, getRoom } from './service.js';
import { renderGalleryTextToCanvas, getGalleryPreviewText, requestGalleryRender } from './renderer.js';
import { CanvasPool } from '../ui/canvas-pool.js';
import { fontToBinary, buildFontBuffer, buildOpentypeFontFromData, unpackPattern, fontToSVGMap, createWoff2, createWoff1 } from '../utils/codec.js';
import { logError, showError } from '../utils/security.js';
import * as Renderer from '../ui/renderer.js';

/**
 * Loads a font from the gallery into the current editor session
 */
export function previewFont(font, onLoaded) {
  try {
    const rec = normalizeRecord(font);
    
    // Check gallery size limits (128x128)
    if (rec.grid_width > 128 || rec.grid_height > 128) {
      showError(`Font dimensions (${rec.grid_width}x${rec.grid_height}) exceed the gallery preview limit of 128x128.`);
      return;
    }

    let data = rec.font_data;
    const newWidth = rec.grid_width;
    const newHeight = rec.grid_height;

    if (!data || typeof data !== 'object') {
      throw new Error('Invalid font data');
    }
    
    state.gridWidth = newWidth;
    state.gridHeight = newHeight;
    const gwInput = document.getElementById('gridWidthInput');
    const ghInput = document.getElementById('gridHeightInput');
    if (gwInput) gwInput.value = newWidth;
    if (ghInput) ghInput.value = newHeight;

    const fontSource = data || {};
    const newFont = {};
    const allKeys = new Set([...getCodePointList(CHARSET), ...Object.keys(fontSource)]);
    
    for (const char of allKeys) {
      if (char === '_metadata' || char === '_is_packed' || char === 'palette' || char === 'version') continue;
      
      if (char in fontSource) {
        // trust normalized patterns from service.js
        if (Array.isArray(fontSource[char])) {
          newFont[char] = [...fontSource[char]].map(v => (v === true) ? 1 : (Number(v) || 0));
        } else {
          newFont[char] = new Array(newWidth * newHeight).fill(0);
        }
      } else {
        newFont[char] = new Array(newWidth * newHeight).fill(0);
      }
    }

    // Ensure the editor's palette is strictly updated to the font's own palette
    // BEFORE updating currentFont or triggering any renders.
    // This prevents the "all glyphs black" issue by making sure Renderer.getColor has the correct context.
    
    // Trust normalizeRecord to have correctly resolved the priority palette.
    // We only perform a deep fallback here as a secondary safety measure.
    let targetPalette = (rec.palette && Array.isArray(rec.palette) && rec.palette.length > 0) 
      ? [...rec.palette] 
      : [...PALETTES.pico8];

    state.editor.palette = targetPalette;
    state.editor.primaryColor = Math.min(1, state.editor.palette.length - 1);
    state.editor.secondaryColor = 0;

    state.currentFont = newFont;
    // Gallery records carry font-specific advance widths and kerning pairs.
    // Replace both maps as part of the load so the editor does not retain
    // values from the font that was previously open.
    state.fontWidths = (rec.fontWidths && typeof rec.fontWidths === 'object')
      ? { ...rec.fontWidths }
      : {};
    state.kerning = (rec.kerning && typeof rec.kerning === 'object')
      ? { ...rec.kerning }
      : {};
    
    // If the editor modal is currently open, we MUST synchronize its active pattern and history
    // or the grid will draw from a stale reference.
    if (state.editor.currentChar && state.currentFont[state.editor.currentChar]) {
      state.editor.currentPattern = [...state.currentFont[state.editor.currentChar]];
      state.editor.history.clear();
      state.editor.history.push(state.editor.currentPattern, 'Sync from Gallery Load');
    }

    // Update the palette preset dropdown to clear any selected name since a custom palette is now active.
    const presetSelect = document.getElementById('palettePresetSelect');
    if (presetSelect) {
      // Find matching preset if any
      let found = '';
      for(const [name, colors] of Object.entries(PALETTES)) {
        if(colors.length === state.editor.palette.length && colors.every((c,i) => c.toLowerCase() === state.editor.palette[i].toLowerCase())) {
          found = name;
          break;
        }
      }
      presetSelect.value = found;
    }

    state.fontOrigin = { id: rec.id, name: rec.font_name, author: rec.creator_name || rec.username };
    state.fontHistory.clear();
    
    if (onLoaded) onLoaded(rec);
    
    // Ensure UI is fully synchronized with the new font's metadata and data.
    // Rebuild the palette swatches in the footer and modal. 
    // This must happen before rendering characters to ensure getColor() has the correct palette context.
    Renderer.renderPalette(
      (idx) => { state.editor.primaryColor = idx; Renderer.updateColorPreviews(); },
      (idx) => { state.editor.secondaryColor = idx; Renderer.updateColorPreviews(); }
    );

    // Sync the primary/secondary color chips in the editor footer.
    Renderer.updateColorPreviews();

    // Explicitly update baseline if provided
    if (rec.baseline !== undefined && rec.baseline !== null) {
      state.baseline = rec.baseline;
    }

    // Force persistence of the newly loaded state including palette
    persistState();

    // Re-render the entire character list preview on the main page.
    // We pass the character-opening event bridge to keep interactions active.
    Renderer.renderFontPreview((ch) => {
      window.dispatchEvent(new CustomEvent('openEditor', { detail: { char: ch } }));
    });

    // Re-render the live text preview at the bottom of the page.
    Renderer.renderPreviewCanvas();
  } catch (e) {
    logError('GalleryActions.previewFont', e);
  }
}

/**
 * Downloads a gallery record as a JSON file
 */
export function downloadFont(font) {
  try {
    const rec = normalizeRecord(font);
    const payload = {
      font_name: rec.font_name,
      creator_name: rec.creator_name || `@${rec.username}`,
      created_at: rec.created_at || null,
      grid_width: rec.grid_width,
      grid_height: rec.grid_height,
      font_data: rec.font_data || {}
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = (rec.font_name || 'pixel-font').replace(/[^a-z0-9_\-]+/gi, '_');
    a.href = url;
    a.download = `${safe}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (e) {
    logError('GalleryActions.downloadFont', e);
  }
}

/**
 * Downloads a gallery record as a BIN file
 */
export function downloadFontBIN(font) {
  try {
    const rec = normalizeRecord(font);
    const bin = fontToBinary(rec.font_data, rec.grid_width, rec.grid_height, rec.palette, rec.fontWidths, rec.kerning);
    const blob = new Blob([bin], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = (rec.font_name || 'pixel-font').replace(/[^a-z0-9_\-]+/gi, '_');
    a.href = url;
    a.download = `${safe}.bin`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    logError('GalleryActions.downloadFontBIN', e);
  }
}

/**
 * Exports a gallery record to OTF or WOFF2 format
 */
export async function exportFontFile(font, format = 'otf') {
  try {
    const rec = normalizeRecord(font);
    // Color tables are included for web formats and bitmap formats
    const isColor = ['woff2', 'woff', 'sbix'].includes(format);
    
    const buffer = buildFontBuffer(
      rec.font_data, rec.grid_width, rec.grid_height, 
      rec.font_name, rec.fontWidths || {}, rec.palette, isColor, rec.baseline,
      rec.metadata || {}, rec.kerning || {}, rec.pixelAspectRatio || 1.0,
      format === 'ttf' ? 'ttf' : 'otf'
    );
    if (!buffer) return showError('Failed to generate font data.');
    
    const safeFontName = (rec.font_name || 'PixelFont').replace(/[^a-zA-Z0-9]/g, '') || 'PixelFont';
    
    if (format === 'woff2') {
        try {
            const woff2Input = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
            const woff2 = await createWoff2(woff2Input);
            const blob = new Blob([woff2], { type: 'font/woff2' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = safeFontName + '.woff2'; a.click();
            URL.revokeObjectURL(url);
        } catch (err) {
            logError('woff2Export', err);
            const blob = new Blob([buffer], { type: 'font/otf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = safeFontName + '.otf'; a.click();
            URL.revokeObjectURL(url);
        }
    } else if (format === 'woff') {
        try {
            const woff = createWoff1(buffer);
            const blob = new Blob([woff], { type: 'font/woff' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = safeFontName + '.woff'; a.click();
            URL.revokeObjectURL(url);
        } catch (err) {
            logError('woff1Export', err);
            showError('Pako library needed for WOFF. Defaulting to OTF.');
            const blob = new Blob([buffer], { type: 'font/otf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = safeFontName + '.otf'; a.click();
            URL.revokeObjectURL(url);
        }
    } else {
        const ext = (format === 'sbix') ? 'otf' : format;
        const blob = new Blob([buffer], { type: 'font/' + ext });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = safeFontName + '.' + ext; a.click();
        URL.revokeObjectURL(url);
    }
  } catch (e) {
    logError('GalleryActions.exportFontFile', e);
  }
}

/**
 * Downloads a character map PNG of a gallery record
 */
export function downloadFontPNG(rec) {
  try {
    const { font_data, grid_width, grid_height, font_name, palette } = rec;
    const flatData = font_data ? Object.fromEntries(Object.entries(font_data).filter(([k]) => k === '_' || !k.startsWith('_'))) : {};
    
    const fontKeys = Object.keys(flatData).filter(k => k === '_' || !k.startsWith('_'));
    const allChars = Array.from(new Set([...getCodePointList(CHARSET), ...fontKeys]));
    const cols = 16;
    const rows = Math.ceil(allChars.length / cols);
    const scale = 1;

    const canvas = document.createElement('canvas');
    canvas.width = cols * grid_width * scale;
    canvas.height = rows * grid_height * scale;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    allChars.forEach((char, i) => {
      const xOffset = (i % cols) * grid_width;
      const yOffset = Math.floor(i / cols) * grid_height;
      const pat = flatData[char];
      if (pat && Array.isArray(pat)) {
        for (let r = 0; r < grid_height; r++) {
          for (let c = 0; c < grid_width; c++) {
            const val = pat[r * grid_width + c];
            if (val !== 0 && val !== false) {
              ctx.fillStyle = palette[val] || palette[1] || '#000';
              ctx.fillRect((xOffset + c) * scale, (yOffset + r) * scale, scale, scale);
            }
          }
        }
      }
    });

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    const safe = (font_name || 'pixel-font').replace(/[^a-z0-9_\-]+/gi, '_');
    a.href = url;
    a.download = `${safe}-map.png`;
    a.click();
  } catch (e) {
    logError('GalleryActions.downloadFontPNG', e);
  }
}

/**
 * Downloads an AngelCode BMFont (.fnt + .png) for a gallery record
 */
export async function downloadFontBMFont(rec) {
  try {
    const { font_name, grid_width, grid_height, baseline, font_data, fontWidths } = rec;
    const safeName = (font_name || 'PixelFont').replace(/[^a-z0-9_\-]+/gi, '_');
    const cols = 16;
    const fontKeys = Object.keys(font_data || {}).filter(k => k === '_' || !k.startsWith('_'));
    const chars = Array.from(new Set([...getCodePointList(CHARSET), ...fontKeys]));
    const flatData = font_data || {};

    // 1. Generate PNG Blob
    const canvas = document.createElement('canvas');
    canvas.width = cols * grid_width;
    canvas.height = Math.ceil(chars.length / cols) * grid_height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    
    chars.forEach((char, i) => {
        const xOffset = (i % cols) * grid_width;
        const yOffset = Math.floor(i / cols) * grid_height;
        const pat = flatData[char];
        if (pat && Array.isArray(pat)) {
            for (let r = 0; r < grid_height; r++) {
                for (let c = 0; c < grid_width; c++) {
                    const val = pat[r * grid_width + c];
                    if (val !== 0 && val !== false) {
                        ctx.fillStyle = rec.palette[val] || rec.palette[1] || '#000';
                        ctx.fillRect(xOffset + c, yOffset + r, 1, 1);
                    }
                }
            }
        }
    });

    const mapBlob = await new Promise(res => canvas.toBlob(res));
    if (!mapBlob) return;

    // 2. Generate .fnt
    let fnt = `info face="${font_name}" size=${grid_height} bold=0 italic=0 charset="" unicode=1 stretchH=100 smooth=1 aa=1 padding=0,0,0,0 spacing=1,1 outline=0\n`;
    fnt += `common lineHeight=${grid_height} base=${(baseline || (grid_height - 1)) + 1} scaleW=${canvas.width} scaleH=${canvas.height} pages=1 packed=0 alphaChnl=1 redChnl=0 greenChnl=0 blueChnl=0\n`;
    fnt += `page id=0 file="${safeName}.png"\n`;
    fnt += `chars count=${chars.length}\n`;

    chars.forEach((char, i) => {
      const x = (i % cols) * grid_width;
      const y = Math.floor(i / cols) * grid_height;
      const adv = fontWidths[char] !== undefined ? fontWidths[char] : grid_width;
      fnt += `char id=${char.codePointAt(0)} x=${x} y=${y} width=${grid_width} height=${grid_height} xoffset=0 yoffset=0 xadvance=${adv} page=0 chnl=15\n`;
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
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `${safeName}_bmfont.zip`; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { logError('GalleryActions.downloadFontBMFont', e); }
}

/**
 * Downloads a Character Map Definition (MD) for a gallery record
 */
/**
 * Generates and downloads a Godot Engine .tres BitmapFont resource.
 * Note: Requires the character map PNG to be manually assigned in Godot.
 */
export async function downloadFontGodot(rec) {
  try {
    const { font_name, grid_width, grid_height, font_data, fontWidths } = rec;
    const safeName = (font_name || 'PixelFont').replace(/[^a-z0-9_\-]+/gi, '_');
    const keys = Object.keys(font_data || {}).filter(k => k === '_' || !k.startsWith('_'));
    
    let tres = `[gd_resource type="BitmapFont" format=2]\n\n[resource]\ntextures = [  ]\nchars = PoolIntArray( `;
    const charData = [];
    keys.forEach((char, i) => {
        const code = char.codePointAt(0);
        const x = (i % 16) * grid_width;
        const y = Math.floor(i / 16) * grid_height;
        const w = fontWidths[char] || grid_width;
        charData.push(`${code}, 0, ${x}, ${y}, ${w}, ${grid_height}, 0, 0, ${w}`);
    });
    tres += charData.join(', ') + ' )\n';
    tres += `height = ${grid_height}\n`;
    
    const blob = new Blob([tres], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `${safeName}.tres`; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { logError('downloadGodot', e); }
}

/**
 * Generates and downloads a Phaser/AngelCode XML font definition.
 * Note: Requires the character map PNG to be named [safeName].png in the same folder.
 */
export async function downloadFontPhaser(rec) {
  try {
    const { font_name, grid_width, grid_height, baseline, font_data, fontWidths } = rec;
    const safeName = (font_name || 'PixelFont').replace(/[^a-z0-9_\-]+/gi, '_');
    const keys = Object.keys(font_data || {}).filter(k => k === '_' || !k.startsWith('_'));
    
    let xml = `<?xml version="1.0"?>\n<font>\n`;
    xml += `  <info face="${font_name}" size="${grid_height}" bold="0" italic="0" charset="" unicode="1" stretchH="100" smooth="1" aa="1" padding="0,0,0,0" spacing="1,1" outline="0"/>\n`;
    xml += `  <common lineHeight="${grid_height}" base="${(baseline || 0) + 1}" scaleW="${16 * grid_width}" scaleH="${Math.ceil(keys.length / 16) * grid_height}" pages="1" packed="0" alphaChnl="1" redChnl="0" greenChnl="0" blueChnl="0"/>\n`;
    xml += `  <pages>\n    <page id="0" file="${safeName}.png"/>\n  </pages>\n`;
    xml += `  <chars count="${keys.length}">\n`;
    
    keys.forEach((char, i) => {
        const x = (i % 16) * grid_width;
        const y = Math.floor(i / 16) * grid_height;
        const w = fontWidths[char] || grid_width;
        xml += `    <char id="${char.codePointAt(0)}" x="${x}" y="${y}" width="${grid_width}" height="${grid_height}" xoffset="0" yoffset="0" xadvance="${w}" page="0" chnl="15"/>\n`;
    });
    xml += `  </chars>\n</font>`;
    
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `${safeName}.xml`; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { logError('downloadPhaser', e); }
}

export function downloadFontMapDef(rec) {
  try {
    const { font_name, grid_width, grid_height, fontWidths, font_data } = rec;
    const cols = 16;
    const fontKeys = Object.keys(font_data || {}).filter(k => k === '_' || !k.startsWith('_'));
    const chars = Array.from(new Set([...getCodePointList(CHARSET), ...fontKeys]));
    const rows = Math.ceil(chars.length / cols);

    let md = `# Sprite Sheet Definition: ${font_name}\n\n`;
    md += `## Global Metadata\n`;
    md += `- **Grid Width (Max)**: ${grid_width}px\n`;
    md += `- **Grid Height**: ${grid_height}px\n`;
    md += `- **Columns**: ${cols}\n`;
    md += `- **Rows**: ${rows}\n`;
    md += `- **Total Characters**: ${chars.length}\n`;
    md += `- **Sheet Dimensions**: ${cols * grid_width}x${rows * grid_height} px\n\n`;

    md += `## Character Mapping & Order\n`;
    md += `Characters are ordered from top-left to bottom-right, row by row.\n\n`;
    md += `| Index | Char | X (px) | Y (px) | Advance Width |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- |\n`;

    chars.forEach((char, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = col * grid_width;
      const y = row * grid_height;
      const advWidth = fontWidths[char] !== undefined ? fontWidths[char] : grid_width;
      let displayChar = char;
      if (displayChar === '`') displayChar = '\\`';
      if (displayChar === '|') displayChar = '\\|';
      md += `| ${i} | \`${displayChar}\` | ${x} | ${y} | ${advWidth} |\n`;
    });

    const blob = new Blob([md], { type: 'text/markdown' });
    const safeName = (font_name || 'PixelFont').replace(/[^a-z0-9_\-]+/gi, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `${safeName}-map-def.md`; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { logError('GalleryActions.downloadFontMapDef', e); }
}

/**
 * Downloads a text preview PNG of a gallery record
 */
export function downloadFontPreviewPNG(rec) {
  try {
    const { font_data, grid_width, grid_height, font_name, palette, fontWidths } = rec;
    const flatData = font_data ? Object.fromEntries(Object.entries(font_data).filter(([k]) => k !== '_metadata' && k !== '_is_packed')) : {};
    const textToRender = getGalleryPreviewText(rec);
    
    // Maintain consistency with gallery card scale
    const gallerySize = state.gallery.fontSize || 24;
    const scale = Math.max(1, Math.floor(gallerySize / (grid_height || 8)));
    
    const canvas = renderGalleryTextToCanvas(flatData, palette, textToRender, grid_width || 8, grid_height || 8, scale, true, fontWidths || {}, rec.kerning || {});
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    const safe = (font_name || 'pixel-font').replace(/[^a-z0-9_\-]+/gi, '_');
    a.href = url;
    a.download = `${safe}-preview.png`;
    a.click();

    // Clean up pooled canvas
    if (canvas && typeof canvas.getContext === 'function') {
      CanvasPool.release(canvas);
    }
  } catch (e) {
    logError('GalleryActions.downloadFontPreviewPNG', e);
  }
}

/**
 * Deletes a font from the gallery (Permissions checked by server)
 */
async function likeFont(rec) {
    try {
        const socket = await getRoom();
        const likeColl = socket.collection('pixelfont_likes');
        const user = state.currentUser;
        if (!user) return showError('Sign in to like fonts');
        const existing = await likeColl.filter({ font_id: rec.id, username: user.username }).getList();
        if (existing.length > 0) await likeColl.delete(existing[0].id);
        else await likeColl.create({ font_id: rec.id });
    } catch (e) { logError('likeFont', e); }
}

export async function deleteFontFromGallery(rec) {
  if (!confirm(`Are you sure you want to delete "${rec.font_name}"?`)) return;
  try {
    await deleteFont(rec);
  } catch (e) {
    logError('GalleryActions.deleteFontFromGallery', e);
    showError('Failed to delete font. Please try again.');
  }
}

/**
 * Global Bridge for Gallery Action Custom Events
 */
window.addEventListener('galleryAction', async (e) => {
  const { type, record } = e.detail;
  switch (type) {
    case 'load': 
      previewFont(record, (rec) => {
        window.dispatchEvent(new CustomEvent('fontLoadedFromGallery', { detail: rec }));
      }); 
      break;
    case 'download-json': downloadFont(record); break;
    case 'download-bin': downloadFontBIN(record); break;
    case 'export-otf': exportFontFile(record, 'otf'); break;
    case 'export-ttf': exportFontFile(record, 'ttf'); break;
    case 'export-woff2': exportFontFile(record, 'woff2'); break;
    case 'export-woff': exportFontFile(record, 'woff'); break;
    case 'export-sbix': exportFontFile(record, 'sbix'); break;
    case 'export-bmfont': downloadFontBMFont(record); break;
    case 'export-godot': downloadFontGodot(record); break;
    case 'export-phaser': downloadFontPhaser(record); break;
    case 'download-def': downloadFontMapDef(record); break;
    case 'copy-css':
      try {
        const css = `@font-face {\n  font-family: '${record.font_name || 'PixelFont'}';\n  src: url('/api/v1/fonts/${record.id}.woff2') format('woff2');\n}`;
        await navigator.clipboard.writeText(css);
        alert('Snippet copied to clipboard!');
      } catch (err) {
        showError('Copy failed: ' + err.message);
      }
      break;
    case 'download-map': downloadFontPNG(record); break;
    case 'download-svg': {
        const svg = fontToSVGMap(record.font_data, record.grid_width, record.grid_height, record.palette, record.fontWidths);
        const blob = new Blob([svg], { type: 'image/svg+xml' });
        const name = (record.font_name || 'font').replace(/[^a-z0-9_\-]+/gi, '_');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `${name}-map.svg`; a.click();
        break;
    }
    case 'download-preview': downloadFontPreviewPNG(record); break;
    case 'delete': await deleteFontFromGallery(record); break;
    case 'update-parent':
      const newParentId = prompt(`Current parent ID: ${record.forked_from || 'None'}\nEnter new Parent Font ID (UUID):`, record.forked_from || '');
      if (newParentId !== null) {
        try {
          const socket = await getRoom();
          const coll = socket.collection(record._collection || 'pixelfont_v8');
          await coll.update(record.id, { forked_from: newParentId.trim() || null });
          alert('Parent updated!');
        } catch (err) { logError('updateParent', err); }
      }
      break;
    case 'like': await likeFont(record); break;
    case 'toggle-comments':
      if (!state.gallery.openCommentIds) state.gallery.openCommentIds = new Set();
      if (state.gallery.openCommentIds.has(record.id)) state.gallery.openCommentIds.delete(record.id);
      else state.gallery.openCommentIds.add(record.id);
      requestGalleryRender();
      break;
    case 'add-comment':
      try {
          await GalleryService.addComment(record.id, e.detail.content);
      } catch (err) { logError('addComment', err); }
      break;
    case 'delete-comment':
      try {
          await GalleryService.deleteComment(e.detail.commentId);
      } catch (err) { logError('deleteComment', err); }
      break;
    case 'find-similar':
      const target = normalizeRecord(record);
      if (state.gallery.similarityTarget && state.gallery.similarityTarget.id === target.id) {
          state.gallery.similarityTarget = null;
      } else {
          state.gallery.similarityTarget = target;
      }
      requestGalleryRender(); // Re-render with new sorting
      break;
  }
});
