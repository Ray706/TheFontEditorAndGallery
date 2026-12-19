/**
 * Gallery Data Service
 * Centralizes WebsimSocket initialization, subscription management,
 * and font record normalization/deduplication.
 */
import { state } from '../core/state.js';
import { PALETTES, CHARSET } from '../../constants.js';
import { binaryToFont, unpackPattern } from '../utils/codec.js';
import { logInfo, logError } from '../utils/security.js';
import { base64ToUint8Array } from '../utils/helpers.js';

let room = null;
let galleryUnsubs = [];
const COLLECTION_TYPES = ['pixelfont_v8', 'pixelfont_v7', 'pixelfont_v6', 'pixelfont_v5', 'pixelfont_v4', 'pixelfont', 'pixel_fonts'];
let likesUnsub = null;
let presenceUnsub = null;
let commentsUnsub = null;

/**
 * Initializes or retrieves the WebsimSocket room
 */
export async function getRoom() {
  if (!room) {
    room = new WebsimSocket();
  }
  try {
    // Increased timeout for slower connections
    await Promise.race([
      room.initialize(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Room initialization timeout')), 30000))
    ]);
  } catch (e) {
    logError('GalleryService.getRoom', e, false);
    throw e;
  }
  return room;
}

/**
 * Normalizes a raw database record into a standard font object
 */
export function normalizeRecord(font) {
  const data = font || {};
  
  // Handle legacy upgrades if the global converter is available
  const upgraded = (typeof window.upgradeLegacyRecord === 'function' && !data.bin_data) 
    ? window.upgradeLegacyRecord(data) 
    : data;
    
  const finalData = upgraded || data;

  // Defensive parsing for stringified font_data, checking all known legacy keys
  let fontDataObj = finalData.font_data || finalData.font || finalData.data || finalData.glyphs || {};
  if (typeof fontDataObj === 'string') {
    try { fontDataObj = JSON.parse(fontDataObj); } catch(e) { fontDataObj = {}; }
  }
  
  let width = Number(finalData.grid_width || (fontDataObj && fontDataObj._metadata ? fontDataObj._metadata.grid_width : 8));
  let height = Number(finalData.grid_height || (fontDataObj && fontDataObj._metadata ? fontDataObj._metadata.grid_height : width));
  
  // Resolve initial palette - priority: binary > metadata > legacy > default
  let palette = null;
  
  const parsePalette = (p) => {
    if (!p) return null;
    if (Array.isArray(p)) return p.length > 0 ? [...p] : null;
    if (typeof p === 'string') {
      // Check for hex strings separated by commas as a fallback for some legacy exports
      if (p.includes('#') && p.includes(',')) {
        return p.split(',').map(s => s.trim()).filter(s => s.startsWith('#'));
      }
      try { 
        const parsed = JSON.parse(p); 
        return Array.isArray(parsed) ? parsed : null; 
      } catch(e) { return null; }
    }
    return null;
  };

  // 1. Gather all potential palette sources
  // IMPORTANT: We check legacy data sources BEFORE checking for upgraded records
  // because upgradeLegacyRecord might clear font_data.
  let metaPalette = parsePalette(finalData.palette);
  let legacyPalette = parsePalette(fontDataObj ? fontDataObj.palette : null);
  let nestedMetaPalette = parsePalette(fontDataObj && fontDataObj._metadata ? fontDataObj._metadata.palette : null);
  
  // High-level resolution (binary will override later)
  palette = metaPalette || legacyPalette || nestedMetaPalette;

  let fontWidthMap = finalData.fontWidths || (fontDataObj ? (fontDataObj.fontWidths || (fontDataObj._metadata ? fontDataObj._metadata.fontWidths : {})) : {});
  const parseKerning = (value) => {
    if (!value) return {};
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch (_) { return {}; }
    }
    return value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  };
  let kerningMap = parseKerning(finalData.kerning);
  if (Object.keys(kerningMap).length === 0 && fontDataObj && fontDataObj.kerning) {
    kerningMap = parseKerning(fontDataObj.kerning);
  }
  let normalizedData = {};

  // 2. Process font_data (JSON format)
  if (fontDataObj && typeof fontDataObj === 'object' && !Array.isArray(fontDataObj)) {
    // Clone valid character keys
    for (const [char, pat] of Object.entries(fontDataObj)) {
      if (char === '_metadata' || char === '_is_packed' || char === 'palette' || char === 'version' || char === 'fontWidths') continue;
      
      if (typeof pat === 'string') {
        normalizedData[char] = unpackPattern(pat, width * height);
      } else if (Array.isArray(pat)) {
        normalizedData[char] = [...pat];
      }
    }
  }

  // 3. Process bin_data (Binary PXF format) - Source of truth if present
  if (finalData.bin_data && typeof finalData.bin_data === 'string' && finalData.bin_data.length > 8) {
    try {
      // Sanitize Base64: remove any whitespace or "data:..." prefixes that might have leaked in
      const b64 = finalData.bin_data.replace(/^data:.*?;base64,/, '').replace(/\s/g, '');
      const bin = base64ToUint8Array(b64);
      const res = binaryToFont(bin);
      if (res && res.font) {
        normalizedData = { ...normalizedData, ...res.font };
        width = res.width || width;
        height = res.height || height;
        // Binary palette is the absolute source of truth if it exists in the buffer
        if (res.palette && Array.isArray(res.palette) && res.palette.length > 0) {
          palette = [...res.palette];
        }
        if (res.fontWidths) fontWidthMap = { ...fontWidthMap, ...res.fontWidths };
        if (res.kerning) kerningMap = { ...kerningMap, ...res.kerning };
      }
    } catch(e) { 
      logError('normalizeRecord.binError', e, false); 
    }
  }

  // 4. Emergency Extraction: If still empty, scan root of record for single-character keys
  if (Object.keys(normalizedData).length === 0) {
    for (const [key, val] of Object.entries(finalData)) {
      if (key.length === 1 && Array.isArray(val) && val.length > 0) {
        normalizedData[key] = [...val];
      }
    }
  }

  // 5. Final Fallback: If absolutely no palette found, use PICO-8
  if (!palette || !Array.isArray(palette) || palette.length === 0) {
    palette = [...PALETTES.pico8];
  }

  // Clean up structural keys and metadata that might be mixed with glyph data
  const cleanData = {};
  for (const [k, v] of Object.entries(normalizedData)) {
    // Skip internal metadata keys
    if ((k.startsWith('_') && k.length > 1) || ['palette', 'version', 'fontWidths', 'grid_width', 'grid_height'].includes(k)) continue;

    // Normalize common glyph name forms to actual single-character keys so symbols are not lost:
    // - "uniXXXX" (hex)
    // - "U+XXXX"
    // - "uXXXX"
    // - numeric code in string form
    let targetKey = k;

    // uniXXXX (e.g. uni0021) -> '!'
    const uniMatch = k.match(/^uni([0-9A-Fa-f]{4,6})$/);
    if (uniMatch) {
      try { targetKey = String.fromCodePoint(parseInt(uniMatch[1], 16)); } catch (_) { targetKey = k; }
    } else {
      const uPlusMatch = k.match(/^(?:U\+|u\+?)([0-9A-Fa-f]{4,6})$/);
      if (uPlusMatch) {
        try { targetKey = String.fromCodePoint(parseInt(uPlusMatch[1], 16)); } catch (_) { targetKey = k; }
      } else {
        // If the key is a decimal code string (e.g. "33"), convert to char
        const decMatch = k.match(/^(\d{2,6})$/);
        if (decMatch) {
          try { targetKey = String.fromCodePoint(parseInt(decMatch[1], 10)); } catch (_) { targetKey = k; }
        }
      }
    }

    // Avoid accidental overwrites: if targetKey already exists, preserve both by preferring existing.
    if (!cleanData[targetKey]) cleanData[targetKey] = v;
    else {
      // If collision (rare), also keep original name under fallback map key
      if (!cleanData[k]) cleanData[k] = v;
    }
  }

  return {
    id: finalData.id,
    _collection: data._collection,
    username: data.username || 'anonymous',
    creator_name: data.creator_name || '',
    font_name: data.font_name || 'Untitled',
    grid_width: width,
    grid_height: height,
    baseline: finalData.baseline !== undefined ? finalData.baseline : (height - 1),
    created_at: data.created_at || null,
    font_data: cleanData,
    fontWidths: fontWidthMap,
    kerning: kerningMap,
    sample_text: data.sample_text || '',
    palette: palette,
    tags: data.tags || [],
    likes: state.gallery.likeCounts[finalData.id] || 0,
    forked_from: data.forked_from || null,
    metadata: finalData.metadata || {
      designer: finalData.creator_name || (data.username ? `@${data.username}` : ''),
      designerURL: '',
      copyright: 'Public Domain / CC0',
      licenseURL: 'https://creativecommons.org/publicdomain/zero/1.0/'
    }
  };
}

/**
 * Subscribes to all font collections and manages data merging
 * @param {Function} onUpdate - Callback triggered when gallery data changes
 */
export async function initGallery(onUpdate) {
  try {
    state.gallery.loading = true;
    state.gallery.loaded = false;
    
    const socket = await getRoom();
    cleanupGallerySubs();
    
    state.gallery.fontsByCollection = {};
    state.gallery.loadedCollections.clear();
    
    let collectionsToLoad = COLLECTION_TYPES.length;

    // Timeout guard for the entire gallery loading process
    const galleryTimeout = setTimeout(() => {
      if (!state.gallery.loaded) {
        state.gallery.loading = false;
        if (onUpdate) onUpdate(new Error('Gallery load timeout'));
      }
    }, 20000);

    if (likesUnsub) likesUnsub();
    likesUnsub = socket.collection('pixelfont_likes').subscribe(list => {
        const counts = {};
        list.forEach(l => { counts[l.font_id] = (counts[l.font_id] || 0) + 1; });
        state.gallery.likeCounts = counts;
        if (state.gallery.loaded) onUpdate(null, state.gallery.fonts);
    });

    if (commentsUnsub) commentsUnsub();
    commentsUnsub = socket.collection('pixelfont_comments_v1').subscribe(list => {
        const byFont = {};
        list.forEach(c => {
            if (!byFont[c.font_id]) byFont[c.font_id] = [];
            byFont[c.font_id].push(c);
        });
        state.gallery.commentsByFont = byFont;
        if (state.gallery.loaded) onUpdate(null, state.gallery.fonts);
    });

    if (presenceUnsub) presenceUnsub();
    if (socket.presence && typeof socket.presence.subscribe === 'function') {
      presenceUnsub = socket.presence.subscribe(users => {
          state.gallery.activeEditors = users.filter(u => !!u.editing_font_id);
          // Dispatch event to trigger re-render in renderer.js
          window.dispatchEvent(new CustomEvent('presenceUpdate'));
      });
    }

    for (const collectionType of COLLECTION_TYPES) {
      try {
        const coll = socket.collection(collectionType);
        const unsub = coll.subscribe((list) => {
          try {
            state.gallery.fontsByCollection[collectionType] = (Array.isArray(list) ? list : [])
              .map(item => ({ ...item, _collection: collectionType }));
            
            state.gallery.loadedCollections.add(collectionType);
            
            // Merge and Deduplicate by ID
            const allFonts = Object.values(state.gallery.fontsByCollection).flat();
            const byId = new Map();
            allFonts.forEach(font => {
              if (font && font.id) byId.set(font.id, font);
            });
            state.gallery.fonts = Array.from(byId.values());

            // Check if this is the initial full load
            if (state.gallery.loadedCollections.size === COLLECTION_TYPES.length) {
              clearTimeout(galleryTimeout);
              state.gallery.loading = false;
              state.gallery.loaded = true;
            }
            
            if (onUpdate) onUpdate(null, state.gallery.fonts);
          } catch (e) {
            logError(`GalleryService.subscribe(${collectionType})`, e, false);
          }
        });
        galleryUnsubs.push(unsub);
      } catch (e) {
        logError(`GalleryService.init(${collectionType})`, e, false);
        state.gallery.loadedCollections.add(collectionType);
        if (state.gallery.loadedCollections.size === COLLECTION_TYPES.length) {
          clearTimeout(galleryTimeout);
          state.gallery.loading = false;
          state.gallery.loaded = true;
          if (onUpdate) onUpdate(null, state.gallery.fonts);
        }
      }
    }
  } catch (e) {
    state.gallery.loading = false;
    logError('GalleryService.initGallery', e);
    if (onUpdate) onUpdate(e);
  }
}

/**
 * Cleans up active subscriptions
 */
export function cleanupGallerySubs() {
  for (const unsub of galleryUnsubs) {
    if (typeof unsub === 'function') unsub();
  }
  galleryUnsubs = [];
}

/**
 * Deletes a font from its originating collection
 */
export async function deleteFont(record) {
  try {
    const socket = await getRoom();
    const collName = record._collection || 'pixelfont_v7';
    await socket.collection(collName).delete(record.id);
  } catch (e) {
    logError('GalleryService.deleteFont', e);
    throw e;
  }
}

/**
 * Creates a new font record in the latest collection
 */
export async function createFont(payload) {
  try {
    const socket = await getRoom();
    // Default to the latest stable collection
    return await socket.collection('pixelfont_v8').create(payload);
  } catch (e) {
    logError('GalleryService.createFont', e);
    throw e;
  }
}

/**
 * Adds a comment to a font
 */
export async function addComment(fontId, content) {
    try {
        const socket = await getRoom();
        return await socket.collection('pixelfont_comments_v1').create({
            font_id: fontId,
            content: content
        });
    } catch (e) {
        logError('GalleryService.addComment', e);
        throw e;
    }
}

/**
 * Deletes a comment
 */
export async function deleteComment(commentId) {
    try {
        const socket = await getRoom();
        await socket.collection('pixelfont_comments_v1').delete(commentId);
    } catch (e) {
        logError('GalleryService.deleteComment', e);
        throw e;
    }
}
