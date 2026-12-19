/**
 * Font-Wide Bulk Operations
 * Contains logic for manipulating every character in the font at once.
 */
import { CHARSET } from '../../constants.js';
import { state, persistState } from '../core/state.js';
import { normalizeRecord } from '../gallery/service.js';
import { autoNudgeLeft, nudge } from './transform-ops.js';

/**
 * Helper to get all valid character keys from a font object, excluding metadata
 */
function getKeys(font) {
  return Object.keys(font).filter(k => k !== '_metadata' && k !== '_is_packed' && k !== 'palette' && k !== 'version');
}

/**
 * Clears every character in the font
 */
export function clearAll(font, width, height) {
  const keys = getKeys(font);
  for (const c of keys) {
    font[c] = new Array(width * height).fill(0);
  }
}

/**
 * Inverts every character in the font (B&W logic)
 */
export function invertAll(font) {
  const keys = getKeys(font);
  for (const c of keys) {
    const pat = font[c];
    if (Array.isArray(pat)) {
      for (let i = 0; i < pat.length; i++) {
        // Toggle between 0 and 1; supports simple color flipping but primarily for B&W
        pat[i] = pat[i] ? 0 : 1;
      }
    }
  }
}

/**
 * Copies uppercase A-Z patterns to lowercase a-z
 */
export function copyUpToLow(font) {
  for (let i = 0; i < 26; i++) {
    const U = String.fromCharCode(65 + i);
    const l = String.fromCharCode(97 + i);
    if (font[U]) font[l] = [...font[U]];
  }
}

/**
 * Copies lowercase a-z patterns to uppercase A-Z
 */
export function copyLowToUp(font) {
  for (let i = 0; i < 26; i++) {
    const l = String.fromCharCode(97 + i);
    const U = String.fromCharCode(65 + i);
    if (font[l]) font[U] = [...font[l]];
  }
}

/**
 * Automatically mirrors logical pairs like (), [], {}, <>, and slashes
 */
export function mirrorPairs(font, width, height) {
  const pairs = [['(', ')'], ['/', '\\'], ['[', ']'], ['{', '}'], ['<', '>']];
  for (const [s, t] of pairs) {
    if (!font[s]) continue;
    const src = font[s];
    const dst = new Array(width * height).fill(0);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const nx = width - 1 - x;
        dst[y * width + nx] = src[y * width + x];
      }
    }
    font[t] = dst;
  }
}

/**
 * Clears odd-numbered rows (1st, 3rd, etc. - indices 0, 2, ...)
 */
export function removeOddRows(font, width, height) {
  const keys = getKeys(font);
  for (const c of keys) {
    const p = font[c];
    if (!p) continue;
    for (let y = 0; y < height; y++) {
      if (y % 2 === 0) {
        for (let x = 0; x < width; x++) p[y * width + x] = 0;
      }
    }
  }
}

/**
 * Randomizes the entire font using random characters from the gallery
 */
export async function frankensteinRandomize(onComplete) {
  if (!state.gallery.fonts || state.gallery.fonts.length === 0) {
    throw new Error("Gallery not loaded. Load gallery first.");
  }

  const galleryFonts = state.gallery.fonts.map(f => normalizeRecord(f));
  const charsToFill = state.activeCharsetString || CHARSET;
  
  for (const ch of charsToFill) {
    const randomFont = galleryFonts[Math.floor(Math.random() * galleryFonts.length)];
    const sourcePat = randomFont.font_data[ch];
    
    if (sourcePat) {
      // Automatic nearest-neighbor resample if sizes differ
      if (randomFont.grid_width !== state.gridWidth || randomFont.grid_height !== state.gridHeight) {
        state.currentFont[ch] = resamplePattern(sourcePat, randomFont.grid_width, randomFont.grid_height, state.gridWidth, state.gridHeight);
      } else {
        state.currentFont[ch] = [...sourcePat];
      }
      state.fontWidths[ch] = randomFont.fontWidths ? (randomFont.fontWidths[ch] || randomFont.grid_width) : randomFont.grid_width;
    }
  }
  if (onComplete) onComplete();
}

/**
 * Resamples a pattern using Nearest Neighbor
 */
function resamplePattern(pat, oldW, oldH, newW, newH) {
  const newPat = new Array(newW * newH).fill(0);
  for (let y = 0; y < newH; y++) {
    for (let x = 0; x < newW; x++) {
      const srcX = Math.floor(x * oldW / newW);
      const srcY = Math.floor(y * oldH / newH);
      newPat[y * newW + x] = pat[srcY * oldW + srcX] || 0;
    }
  }
  return newPat;
}

/**
 * Clears even-numbered rows (2nd, 4th, etc. - indices 1, 3, ...)
 */
export function removeEvenRows(font, width, height) {
  const keys = getKeys(font);
  for (const c of keys) {
    const p = font[c];
    if (!p) continue;
    for (let y = 0; y < height; y++) {
      if (y % 2 === 1) {
        for (let x = 0; x < width; x++) p[y * width + x] = 0;
      }
    }
  }
}

/**
 * Replaces one color index with another across all characters
 */
export function replaceColorAll(font, fromIdx, toIdx) {
  const keys = getKeys(font);
  for (const c of keys) {
    const pat = font[c];
    if (Array.isArray(pat)) {
      for (let i = 0; i < pat.length; i++) {
        if (pat[i] === fromIdx) {
          pat[i] = toIdx;
        }
      }
    }
  }
}

/**
 * Shifts all characters to the far left
 */
export function autoNudgeLeftAll(font, width, height) {
  const keys = getKeys(font);
  for (const c of keys) {
    if (font[c]) {
      font[c] = autoNudgeLeft(font[c], width, height);
    }
  }
}

/**
 * Repairs the current font state, ensuring all characters have correct lengths and data types.
 */
export function repairCurrentFont() {
  const expectedLen = state.gridWidth * state.gridHeight;
  let repairs = 0;
  const keys = getKeys(state.currentFont);

  for (const c of keys) {
    let pat = state.currentFont[c];
    
    if (!pat || !Array.isArray(pat)) {
      state.currentFont[c] = new Array(expectedLen).fill(0);
      repairs++;
      continue;
    }

    if (pat.length !== expectedLen) {
      const newPat = new Array(expectedLen).fill(0);
      for (let i = 0; i < Math.min(pat.length, expectedLen); i++) {
        newPat[i] = (typeof pat[i] === 'boolean') ? (pat[i] ? 1 : 0) : (Number(pat[i]) || 0);
      }
      state.currentFont[c] = newPat;
      repairs++;
    } else {
      // Validate types even if length is correct
      for (let i = 0; i < pat.length; i++) {
        if (typeof pat[i] !== 'number') {
          pat[i] = (typeof pat[i] === 'boolean') ? (pat[i] ? 1 : 0) : (Number(pat[i]) || 0);
          repairs++;
        }
      }
    }
  }

  // Ensure widths are sane
  for (const c in state.fontWidths) {
    if (state.fontWidths[c] > state.gridWidth || state.fontWidths[c] < 0) {
      state.fontWidths[c] = state.gridWidth;
      repairs++;
    }
  }

  if (repairs > 0) {
    persistState();
  }
  
  return repairs;
}

/**
 * Trims every character's advance width to its rightmost pixel
 */
export function trimAllWidths(font, width, height, fontWidths) {
  const keys = getKeys(font);
  for (const c of keys) {
    const pat = font[c];
    if (!pat) continue;
    let maxW = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (pat[y * width + x] !== 0) {
          if (x + 1 > maxW) maxW = x + 1;
        }
      }
    }
    fontWidths[c] = maxW || 1;
  }
}

/**
 * Resets advance width of all characters to the full grid width
 */
export function removeTrimAll(font, width, fontWidths) {
  const keys = getKeys(font);
  for (const c of keys) {
    fontWidths[c] = width;
  }
}

/**
 * Automatically adjusts widths and positions of all characters based on density.
 */
export function autoSpaceAll(font, width, height, fontWidths, bearing = 1) {
  const keys = getKeys(font);
  for (const c of keys) {
    const pat = font[c];
    if (!pat) continue;
    font[c] = autoNudgeLeft(pat, width, height);
    if (bearing > 0) {
      font[c] = nudge(font[c], width, height, 'right', bearing);
    }
    let maxW = 0;
    const nextPat = font[c];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (nextPat[y * width + x] !== 0) if (x + 1 > maxW) maxW = x + 1;
    }
    fontWidths[c] = Math.min(width, maxW + bearing);
  }
}