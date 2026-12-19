/**
 * Gallery Rendering Component
 * Handles virtualized/lazy-loaded rendering, reconciliation, 
 * and skeleton screen transitions for the font gallery.
 */
import { state } from '../core/state.js';
import { PALETTES, CHARSET, PANGRAMS, CYRILLIC_CHARACTERS, ARMENIAN_CHARACTERS } from '../../constants.js';
import { normalizeRecord } from './service.js';
import { CanvasPool } from '../ui/canvas-pool.js';
import { logError } from '../utils/security.js';

window.addEventListener('presenceUpdate', () => {
    requestGalleryRender();
});

const galleryCardCache = new Map();
let galleryRenderTimeout = null;
let lastRenderedFontSize = null;
let lastRenderedBgMode = null;
let lastRenderedBgColor = null;
let lastRenderedOtfColor = null;

/**
 * High-performance text rendering for gallery thumbnails
 * Uses OffscreenCanvas and CanvasPool for efficiency.
 */
export function renderGalleryTextToCanvas(flatData, palette, textToRender, gridW, gridH, scale, isColor, fontWidths = {}, kerning = {}) {
    // Reduced width to better fit gallery cards and prevent excessive shrinking
    const containerWidth = 600; 
    let canvas, ctx;
    
    // Attempt to use OffscreenCanvas for background rendering if supported
    if (window.OffscreenCanvas) {
        canvas = new OffscreenCanvas(containerWidth, 100); 
    } else {
        canvas = CanvasPool.get();
        canvas.width = containerWidth;
        canvas.height = 100;
    }
    ctx = canvas.getContext('2d');
    
    // Spacing should be proportional to grid dimensions to maintain a consistent look across different font sizes
    const charSp = Math.max(1, Math.round(gridW / 8)) * scale;
    const wordSp = Math.max(1, Math.round(gridW / 2)) * scale;
    const lineSp = Math.max(1, Math.round(gridH / 4)) * scale;

    const text = String(textToRender || '');
    const initialLines = text.split('\\n');
    const lines = [];

    for (const rawLine of initialLines) {
        if (rawLine === '') {
            lines.push('');
            continue;
        }
        const words = rawLine.split(' ');
        let currentLine = '', currentLineW = 0;

        for (const word of words) {
            let wordW = 0;
            for (const ch of word) {
                const cw = fontWidths[ch] || gridW;
                wordW += (cw * scale) + charSp;
            }
            if (currentLineW + wordW > containerWidth && currentLine !== '') {
                lines.push(currentLine);
                currentLine = word; 
                currentLineW = wordW;
            } else {
                currentLine += (currentLine === '' ? '' : ' ') + word;
                currentLineW += (currentLine === '' ? 0 : wordSp) + wordW;
            }
        }
        lines.push(currentLine);
    }

    const finalHeight = Math.max(1, lines.length * (gridH * scale + lineSp));
    
    if (canvas instanceof OffscreenCanvas) {
        canvas = new OffscreenCanvas(containerWidth, finalHeight);
        ctx = canvas.getContext('2d');
    } else {
        canvas.width = containerWidth;
        canvas.height = finalHeight;
    }

    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    let y = 0;
    for (const line of lines) {
        let x = 0;
        let prevChar = null;
        for (const ch of line) {
            if (ch === ' ') { x += wordSp; prevChar = null; continue; }
            
            // Apply kerning if available
            if (prevChar && kerning[prevChar + ch]) {
                x += kerning[prevChar + ch] * scale;
            }

            const pat = flatData ? flatData[ch] : null;
            const cw = fontWidths[ch] || gridW;
            if (pat && Array.isArray(pat)) {
                for (let r = 0; r < gridH; r++) {
                    for (let c = 0; c < cw; c++) {
                        const val = pat[r * gridW + c];
                        if (val !== 0 && val !== false) {
                            // Respect isColor flag: if false, render as pure monochrome black
                            const idx = (val === true) ? 1 : (Number(val) || 0);
                            if (isColor) {
                                ctx.fillStyle = palette[idx] || palette[1] || '#000';
                            } else {
                                ctx.fillStyle = state.gallery.otfPreviewColor || '#000';
                            }
                            ctx.fillRect(x + c * scale, y + r * scale, scale, scale);
                        }
                    }
                }
            }
            x += cw * scale + charSp;
            prevChar = ch;
        }
        y += gridH * scale + lineSp;
    }

    if (canvas instanceof OffscreenCanvas) {
        const visibleCanvas = CanvasPool.get();
        visibleCanvas.width = canvas.width;
        visibleCanvas.height = canvas.height;
        visibleCanvas.getContext('2d').drawImage(canvas, 0, 0);
        return visibleCanvas;
    }

    return canvas;
}

/**
 * Chooses the preview text for a gallery record from the glyphs it contains.
 * Script detection is deliberately based on rendered glyph data first, with
 * sample_text as a fallback for records that preserve a language-specific
 * submission preview but have sparse glyph metadata.
 */
export function getGalleryPreviewText(fontRecord = {}) {
  const fontData = fontRecord.font_data || {};
  const flatData = Object.fromEntries(
    Object.entries(fontData).filter(([k]) => k === '_' || !k.startsWith('_'))
  );
  const sampleText = fontRecord.sample_text || '';
  const hasChars = (chars) => Array.from(chars).some((c) =>
    Array.isArray(flatData[c]) && flatData[c].some(v => v !== 0 && v !== false)
  );
  const hasScriptText = (text, chars) => Array.from(text).some(c => chars.includes(c));

  if (hasChars(CYRILLIC_CHARACTERS) || hasScriptText(sampleText, CYRILLIC_CHARACTERS)) {
    return `${PANGRAMS.cyrillic} 0123456789`;
  }
  if (hasChars(ARMENIAN_CHARACTERS) || hasScriptText(sampleText, ARMENIAN_CHARACTERS)) {
    return `${PANGRAMS.armenian} 0123456789`;
  }
  if (hasChars('ÄÖÜß')) {
    return `${PANGRAMS.german} 0123456789`;
  }
  if (hasChars('çéèêëàâîïôûù')) {
    return `${PANGRAMS.french} 0123456789`;
  }
  if (hasChars('ñáéíóú¡¿')) {
    return `${PANGRAMS.spanish} 0123456789`;
  }
  if (hasChars('♠♣♥♦')) {
    return `${PANGRAMS.petscii} ♠♣♥♦`;
  }
  if (hasChars('¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿')) {
    return "0123456789 !@#$%^&*()_+-=,./<>?[]\\{}|`~;:'\" THE QUICK BROWN DOGS JUMPED OVER THE LAZY FOX?";
  }
  return `THE QUICK BROWN DOGS JUMPED OVER THE LAZY FOX? my sphynx cat loves a big jackdaw of quartz. How quickly daft vexing zebras jump! @#$&*()'"%-+=/;:,. _^[]{}|~\\<>!?'\` 0123456789`;
}

/**
 * Creates a lazy-loading font preview element
 */
export function createFontPreviewElement(fontRecord) {
  const preview = document.createElement('div');
  preview.className = 'row font-preview-body';
  preview.style.flexWrap = 'wrap';
  preview.style.minHeight = '140px'; 
  
  // IntersectionObserver for virtualization/lazy rendering
  const observer = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      requestAnimationFrame(() => renderCardContent());
      observer.disconnect();
    }
  }, { rootMargin: '400px' });
  
  observer.observe(preview);

  function renderCardContent() {
    try {
      const { font_data, grid_width, grid_height, palette } = fontRecord;
      const gallerySize = state.gallery.fontSize || 24;
      const flatData = font_data ? Object.fromEntries(Object.entries(font_data).filter(([k]) => k === '_' || !k.startsWith('_'))) : {};

      if (!flatData || typeof flatData !== 'object' || Object.keys(flatData).length === 0) {
        const warn = document.createElement('div'); warn.className = 'small'; warn.textContent = 'Font data empty'; preview.appendChild(warn);
        return;
      }

      const scale = Math.max(1, Math.floor(gallerySize / (grid_height || 8)));
      
      const textToRender = getGalleryPreviewText(fontRecord);
      const isCyrillicPreview = textToRender.includes(PANGRAMS.cyrillic);
      const isArmenianPreview = textToRender.includes(PANGRAMS.armenian);

      let isColorFont = false;
      for (const char in flatData) {
          if (flatData[char].some(v => typeof v === 'number' && v > 1)) {
              isColorFont = true; break;
          }
      }

      preview.innerHTML = ''; // Clear skeleton/loading state

      // Resolve global background preference
      let bgStyle = '#f9f9f9';
      if (state.gallery.previewBgMode === 'black') bgStyle = '#000000';
      else if (state.gallery.previewBgMode === 'custom') bgStyle = state.gallery.previewBgColor;
      else if (state.gallery.previewBgMode === 'white') bgStyle = '#ffffff';

      // Main Preview (Color)
      const mainWrap = document.createElement('div');
      mainWrap.style.width = '100%'; mainWrap.style.marginBottom = '8px'; mainWrap.style.background = bgStyle;
      mainWrap.style.padding = '8px'; mainWrap.style.borderRadius = '4px'; mainWrap.style.overflow = 'hidden';
      if (bgStyle === '#000000') mainWrap.style.border = '1px solid #333';
      const mainCanvas = renderGalleryTextToCanvas(flatData, palette, textToRender, grid_width || 8, grid_height || 8, scale, true, fontRecord.fontWidths || {}, fontRecord.kerning || {});
      mainCanvas.style.maxWidth = '100%'; mainCanvas.style.height = 'auto'; mainCanvas.style.display = 'block';
      mainCanvas.style.imageRendering = 'pixelated';
      mainWrap.appendChild(mainCanvas);
      preview.appendChild(mainWrap);

      // Non-Color OTF Preview (Monochrome)
      const monoWrap = document.createElement('div');
      monoWrap.style.width = '100%'; monoWrap.style.marginBottom = '12px'; monoWrap.style.background = bgStyle;
      monoWrap.style.padding = '8px'; monoWrap.style.borderRadius = '4px'; monoWrap.style.overflow = 'hidden';
      monoWrap.style.border = '1px dashed #ccc';
      
      const monoLabel = document.createElement('div'); 
      monoLabel.className = 'small'; 
      monoLabel.textContent = 'Non-Color OTF Preview:'; 
      monoLabel.style.marginBottom = '4px';
      monoLabel.style.color = '#888';
      monoWrap.appendChild(monoLabel);
      
      const monoCanvas = renderGalleryTextToCanvas(flatData, palette, textToRender, grid_width || 8, grid_height || 8, scale, false, fontRecord.fontWidths || {}, fontRecord.kerning || {});
      monoCanvas.style.maxWidth = '100%'; monoCanvas.style.height = 'auto'; monoCanvas.style.display = 'block';
      monoCanvas.style.imageRendering = 'pixelated';
      monoCanvas.style.opacity = '1.0';
      monoWrap.appendChild(monoCanvas);
      preview.appendChild(monoWrap);

      // Efficient character grid samples using canvas instead of thousands of divs
      const charGridContainer = document.createElement('div');
      charGridContainer.style.display = 'flex';
      charGridContainer.style.flexWrap = 'wrap';
      charGridContainer.style.gap = '4px';
      charGridContainer.style.alignItems = 'flex-start';

      const sampleChars = [
          'ABCabcVv123!?()[]{}<>/\\',
          isCyrillicPreview
              ? 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя'
              : '',
          isArmenianPreview
              ? 'ԱԲԳԴԵԶԷԸԹԺԻԼԽԾԿՀՁՂՃՄՅՆՇՈՉՊՋՌՍՎՏՐՑՒՓՔՕՖաբգդեզէըթժիլխծկհձղճմյնշոչպջռսվտրցւփքօֆև'
              : ''
      ].join('');
      const gw = grid_width || 8;
      const gh = grid_height || 8;
      
      // Task: Pixel-perfect scaling for samples
      const previewCharHeight = 32;
      const sampleScale = Math.max(1, Math.floor(previewCharHeight / gh));

      for (const ch of sampleChars) {
          const pat = flatData[ch];
          const cw = (fontRecord.fontWidths && fontRecord.fontWidths[ch]) || gw;
          const pal = palette || PALETTES.pico8;

          if (pat && Array.isArray(pat)) {
              const miniCanvas = CanvasPool.get();
              // Render at 1x for sharpness, then scale with CSS if needed or use high-res scaling
              miniCanvas.width = cw * sampleScale;
              miniCanvas.height = gh * sampleScale;
              miniCanvas.style.border = '1px solid #eee';
              miniCanvas.style.background = '#fff';
              miniCanvas.style.imageRendering = 'pixelated';
              miniCanvas.style.imageRendering = '-moz-crisp-edges';
              miniCanvas.style.imageRendering = 'crisp-edges';
              
              const mctx = miniCanvas.getContext('2d');
              mctx.imageSmoothingEnabled = false;
              
              for (let r = 0; r < gh; r++) {
                  for (let c = 0; c < cw; c++) {
                      const val = pat[r * gw + c];
                      if (val !== 0 && val !== false && val !== undefined) {
                        // Ensure numeric color indices are correctly resolved from the palette
                        const colorIdx = (val === true) ? 1 : Number(val);
                        mctx.fillStyle = pal[colorIdx] || pal[1] || '#000';
                        mctx.fillRect(c * sampleScale, r * sampleScale, sampleScale, sampleScale);
                      }
                  }
              }
              charGridContainer.appendChild(miniCanvas);
          }
      }
      preview.appendChild(charGridContainer);
    } catch (e) {
      logError('GalleryRenderer.renderCardContent', e, false);
    }
  }
  
  return preview;
}

/**
 * Triggers a debounced re-render of the gallery
 */
export function requestGalleryRender() {
  if (galleryRenderTimeout) clearTimeout(galleryRenderTimeout);
  galleryRenderTimeout = setTimeout(() => {
    renderGallery();
  }, 300);
}

/**
 * Main Gallery Render Cycle
 * Implements reconciliation and virtualized card generation.
 */
export function renderGallery() {
  try {
    const cont = document.getElementById('galleryContainer');
    if (!cont) return;

    const sortVal = document.getElementById('sortSelect')?.value || 'date_desc';
    const searchTerm = (state.gallery.searchTerm || '').toLowerCase();
    const filterContrib = state.gallery.filterContributor;
    const filterFamily = state.gallery.filterFamily;
    const filterTag = state.gallery.filterTag;
    const filterWidth = state.gallery.filterWidth;
    const filterHeight = state.gallery.filterHeight;
    
    if (state.gallery.loading && cont.children.length === 0) {
      cont.innerHTML = '';
      for(let i=0; i<8; i++) {
        const skel = document.createElement('div');
        skel.className = 'gallery-card skeleton';
        cont.appendChild(skel);
      }
      return;
    }

    if (!Array.isArray(state.gallery.fonts) || state.gallery.fonts.length === 0) {
      if (state.gallery.loaded) cont.innerHTML = '<div class="small">No fonts found</div>';
      return;
    }

    const normalized = state.gallery.fonts.map(normalizeRecord);
    
    // Identify the latest version for each author's uniquely named font
    const latestVersions = new Map();
    normalized.forEach(f => {
        const key = `${f.username}:${f.font_name}`.toLowerCase();
        const existing = latestVersions.get(key);
        if (!existing || new Date(f.created_at) > new Date(existing.created_at)) {
            latestVersions.set(key, f);
        }
    });

    // Visibility Logic: Authors see all their own duplicates, others only see the latest.
    const visibleFonts = normalized.filter(f => {
        const isAuthor = state.currentUser && state.currentUser.username === f.username;
        if (isAuthor) return true;
        
        // Project Owner override to see everything
        if (state.gallery.showAllSubmissions) return true;
        
        const key = `${f.username}:${f.font_name}`.toLowerCase();
        const latest = latestVersions.get(key);
        return latest && latest.id === f.id;
    });

    // Pre-calculate name duplicates for owners (needed for delete button visibility)
    const nameCounts = new Map();
    visibleFonts.forEach(f => {
        const key = `${f.username}:${f.font_name}`;
        nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    });

    // Filtering
    let filtered = visibleFonts.filter(rec => {
      const matchesSearch = !searchTerm || rec.font_name.toLowerCase().includes(searchTerm);
      const contribName = rec.creator_name || `@${rec.username}`;
      const matchesContrib = !filterContrib || contribName === filterContrib;
      const matchesFamily = !filterFamily || (rec.font_name && rec.font_name.substring(0, 5).trim().toUpperCase() === filterFamily);
      const matchesTag = !filterTag || (rec.tags && rec.tags.includes(filterTag));
      
      const checkSize = (filter, val) => {
        if (!filter) return true;
        if (filter === 'le24') return val <= 24;
        if (filter === 'le32') return val <= 32;
        if (filter === 'le64') return val <= 64;
        return val === parseInt(filter);
      };

      const matchesWidth = checkSize(filterWidth, rec.grid_width);
      const matchesHeight = checkSize(filterHeight, rec.grid_height);
      
      return matchesSearch && matchesContrib && matchesFamily && matchesTag && matchesWidth && matchesHeight;
    });

    // Sorting logic (moved from script.js)
    const getSortableName = (rec) => (rec.creator_name || `@${rec.username}` || '').toLowerCase();
    const sorted = [...filtered].sort((a,b) => {
        if (state.gallery.similarityTarget) {
            const getScore = (rec) => {
                const target = state.gallery.similarityTarget;
                let score = 0;
                // Feature 1: Dimension Proportions
                const r1 = rec.grid_width / rec.grid_height;
                const r2 = target.grid_width / target.grid_height;
                score += Math.abs(r1 - r2) * 10;
                
                // Feature 2: Character Density & Centroid Alignment (Upgraded Heuristics)
                ['A', 'a', '0', 'H', 'I', '.', 'x'].forEach(ch => {
                    const p1 = rec.font_data[ch] || [];
                    const p2 = target.font_data[ch] || [];
                    
                    const d1 = p1.filter(v => !!v).length / (rec.grid_width * rec.grid_height || 1);
                    const d2 = p2.filter(v => !!v).length / (target.grid_width * target.grid_height || 1);
                    score += Math.abs(d1 - d2) * 80;

                    // Centroid (Center of Mass) comparison
                    const getCentroid = (p, w, h) => {
                        let sx=0, sy=0, count=0;
                        for(let i=0; i<p.length; i++) if(p[i]) { sx += (i%w); sy += Math.floor(i/w); count++; }
                        return count === 0 ? {x:0.5, y:0.5} : {x: sx/(count*w), y: sy/(count*h)};
                    };
                    const c1 = getCentroid(p1, rec.grid_width, rec.grid_height);
                    const c2 = getCentroid(p2, target.grid_width, target.grid_height);
                    score += (Math.abs(c1.x - c2.x) + Math.abs(c1.y - c2.y)) * 40;
                });
                return score;
            };
            return getScore(a) - getScore(b);
        }
        switch(sortVal) {
            case 'date_desc': return new Date(b.created_at||0)-new Date(a.created_at||0);
            case 'date_asc': return new Date(a.created_at||0)-new Date(b.created_at||0);
            case 'contributor_asc': return getSortableName(a).localeCompare(getSortableName(b));
            case 'contributor_desc': return getSortableName(b).localeCompare(getSortableName(a));
            case 'font_name_asc': return (a.font_name||'').localeCompare(b.font_name||'');
            case 'font_name_desc': return (b.font_name||'').localeCompare(a.font_name||'');
            default: return 0;
        }
    });

    const limit = state.gallery.renderLimit || 40;
    const toRender = sorted.slice(0, limit);

    // Clear cache if visual settings changed to ensure previews are re-rendered
    const settingsChanged = 
        lastRenderedFontSize !== state.gallery.fontSize ||
        lastRenderedBgMode !== state.gallery.previewBgMode ||
        lastRenderedBgColor !== state.gallery.previewBgColor ||
        lastRenderedOtfColor !== state.gallery.otfPreviewColor;

    if (settingsChanged) {
      galleryCardCache.forEach(card => {
        card.querySelectorAll('canvas').forEach(cv => CanvasPool.release(cv));
      });
      galleryCardCache.clear();
      cont.innerHTML = '';
      lastRenderedFontSize = state.gallery.fontSize;
      lastRenderedBgMode = state.gallery.previewBgMode;
      lastRenderedBgColor = state.gallery.previewBgColor;
      lastRenderedOtfColor = state.gallery.otfPreviewColor;
    }
    
    // Reconciliation: Remove stale cards
    const currentIds = new Set(toRender.map(r => r.id));
    for (const [id, card] of galleryCardCache.entries()) {
        if (!currentIds.has(id)) {
            card.querySelectorAll('canvas').forEach(cv => CanvasPool.release(cv));
            card.remove();
            galleryCardCache.delete(id);
        }
    }

    cont.setAttribute('role', 'list');

    toRender.forEach((rec, index) => {
      try {
        let card = galleryCardCache.get(rec.id);
        if (card) {
            if (cont.children[index] !== card) {
                cont.insertBefore(card, cont.children[index]);
            }
            return;
        }

        // Build new card
        card = document.createElement('div');
        card.className = 'gallery-card';
        card.setAttribute('role', 'listitem');
        galleryCardCache.set(rec.id, card);

        const meta = document.createElement('div');
        meta.className = 'gallery-meta';
        const uname = rec.username || 'unknown';
        
        const avatar = document.createElement('img');
        avatar.className = 'avatar';
        avatar.src = `https://images.websim.com/avatar/${uname}`;
        avatar.alt = `@${uname}`;
        avatar.loading = 'lazy';

        const nameLink = document.createElement('a');
        nameLink.href = `https://websim.com/@${uname}`;
        nameLink.target = '_blank';
        nameLink.textContent = rec.creator_name || `@${uname}`;

        const dateSpan = document.createElement('span');
        dateSpan.className = 'small';
        dateSpan.textContent = rec.created_at ? new Date(rec.created_at).toLocaleString() : '';
        
        const titleSpan = document.createElement('span');
        titleSpan.className = 'small';
        titleSpan.style.fontWeight = 'bold';
        titleSpan.textContent = `${rec.font_name || 'Untitled'} (${rec.grid_width}x${rec.grid_height})`;
        if (rec.forked_from) {
            const forkSpan = document.createElement('span');
            forkSpan.className = 'small'; forkSpan.style.color = '#2962ff'; forkSpan.textContent = ` (Fork)`;
            titleSpan.appendChild(forkSpan);
        }

        const tagsDiv = document.createElement('div');
        tagsDiv.className = 'small';
        tagsDiv.style.marginTop = '4px';
        if (rec.tags && rec.tags.length > 0) tagsDiv.textContent = 'Tags: ' + rec.tags.join(', ');

        const presenceDiv = document.createElement('div');
        presenceDiv.className = 'presence-indicators';
        presenceDiv.style.display = 'flex';
        presenceDiv.style.gap = '4px';
        presenceDiv.style.marginTop = '4px';
        presenceDiv.style.alignItems = 'center';

        const editors = (state.gallery.activeEditors || []).filter(u => u.editing_font_id === rec.id);
        if (editors.length > 0) {
            const label = document.createElement('span');
            label.className = 'small';
            label.style.color = '#2e7d32';
            label.style.fontWeight = 'bold';
            label.textContent = 'Editing now: ';
            presenceDiv.appendChild(label);
            editors.forEach(ed => {
                const edAvatar = document.createElement('img');
                edAvatar.src = `https://images.websim.com/avatar/${ed.username}`;
                edAvatar.className = 'avatar';
                edAvatar.style.width = '18px';
                edAvatar.style.height = '18px';
                edAvatar.title = `@${ed.username} is editing`;
                presenceDiv.appendChild(edAvatar);
            });
        }

        meta.append(avatar, nameLink, dateSpan, titleSpan, tagsDiv, presenceDiv);

        const previewBody = createFontPreviewElement(rec);

        const actions = document.createElement('div');
        actions.className = 'actions';
        
        // Dispatch custom events for script.js to handle gallery actions
        const createBtn = (text, type, title = "") => {
            const b = document.createElement('button');
            b.textContent = text;
            if (title) b.title = title;
            b.addEventListener('click', () => {
                const event = new CustomEvent('galleryAction', { detail: { type, record: rec } });
                window.dispatchEvent(event);
            });
            return b;
        };

        const likeBtn = createBtn('Like', 'like');
        likeBtn.id = `like-${rec.id}`;
        likeBtn.textContent = (rec.likes > 0) ? `❤️ ${rec.likes}` : `🤍 Like`;

        const commentsCount = (state.gallery.commentsByFont?.[rec.id] || []).length;
        const commentBtn = createBtn(commentsCount > 0 ? `💬 ${commentsCount}` : '💬 Comment', 'toggle-comments');
        commentBtn.style.background = '#607d8b';

        const similarBtn = createBtn('Similar', 'find-similar', 'Find fonts with similar visual density');
        if (state.gallery.similarityTarget && state.gallery.similarityTarget.id === rec.id) {
            similarBtn.style.background = '#4caf50';
            similarBtn.textContent = 'Comparing...';
        }

        const dlDropdown = document.createElement('div');
        dlDropdown.className = 'paint-dropdown';
        
        const dlTrigger = document.createElement('button');
        dlTrigger.className = 'menu-trigger';
        dlTrigger.textContent = 'Downloads ▾';
        dlTrigger.style.background = '#546e7a';

        const dlMenu = document.createElement('div');
        dlMenu.className = 'paint-dropdown-content';
        dlMenu.append(
            createBtn('OTF', 'export-otf'),
            createBtn('TTF', 'export-ttf'),
            createBtn('WOFF', 'export-woff'),
            createBtn('WOFF2', 'export-woff2'),
            createBtn('SBIX', 'export-sbix'),
            createBtn('AngelCode BMFont', 'export-bmfont'),
            createBtn('Godot (.tres)', 'export-godot'),
            createBtn('Phaser (XML)', 'export-phaser'),
            createBtn('Download BIN', 'download-bin'),
            createBtn('Download JSON', 'download-json'),
            createBtn('Map (PNG)', 'download-map', 'Character Map PNG'),
            createBtn('Map Definition (MD)', 'download-def', 'Markdown definition of the character map'),
            createBtn('Map (SVG)', 'download-svg', 'Color SVG Map'),
            createBtn('Preview PNG', 'download-preview', 'Text Preview PNG'),
            createBtn('Copy CSS', 'copy-css', 'Copy WebSim Workspace CSS snippet')
        );

        dlDropdown.append(dlTrigger, dlMenu);

        actions.append(
            likeBtn,
            commentBtn,
            similarBtn,
            createBtn('Load in Editor', 'load'),
            dlDropdown
        );

        const isAdmin = state.currentUser && state.currentUser.username === 'RaymondDukes706';
        const isOwner = state.currentUser && state.currentUser.username === rec.username;
        const isDuplicate = (nameCounts.get(`${rec.username}:${rec.font_name}`) || 0) > 1;

        if (isAdmin || (isOwner && isDuplicate)) {
          const delBtn = createBtn('Delete', 'delete');
          delBtn.style.background = '#f44336';
          actions.append(delBtn);
          
          if (isAdmin) {
            const updateParentBtn = createBtn('Set Parent', 'update-parent', 'Override the parent font for this entry');
            updateParentBtn.style.background = '#607d8b';
            actions.append(updateParentBtn);
          }
        }

        // Comments Section (Collapsible)
        const commentSection = document.createElement('div');
        commentSection.className = 'comment-section';
        commentSection.id = `comments-${rec.id}`;
        commentSection.style.display = (state.gallery.openCommentIds?.has(rec.id)) ? 'block' : 'none';
        
        const commentList = document.createElement('div');
        commentList.className = 'comment-list';
        const fontComments = state.gallery.commentsByFont?.[rec.id] || [];

        // Deduplicate comments by id when available, otherwise by (username + content + timestamp)
        const uniqueMap = new Map();
        (fontComments || []).forEach(c => {
          const key = c.id || `${c.username}::${String(c.content || '')}::${String(c.created_at || '')}`;
          if (!uniqueMap.has(key)) uniqueMap.set(key, c);
        });
        const uniqueComments = Array.from(uniqueMap.values());

        if (uniqueComments.length === 0) {
            commentList.innerHTML = '<div class="small" style="padding:8px;color:#999;">No comments yet.</div>';
        } else {
            // Sort by date ascending using the deduplicated set
            uniqueComments.sort((a,b) => new Date(a.created_at) - new Date(b.created_at)).forEach(c => {
                const cDiv = document.createElement('div');
                cDiv.className = 'comment-item';
                
                const cMeta = document.createElement('div');
                cMeta.className = 'comment-meta';
                
                const cAvatar = document.createElement('img');
                cAvatar.src = `https://images.websim.com/avatar/${c.username}`;
                cAvatar.className = 'avatar';
                cAvatar.style.width = '16px';
                cAvatar.style.height = '16px';
                
                const cName = document.createElement('span');
                cName.className = 'small';
                cName.style.fontWeight = 'bold';
                cName.textContent = `@${c.username}`;
                
                const cDate = document.createElement('span');
                cDate.className = 'small';
                cDate.style.color = '#999';
                cDate.textContent = c.created_at ? new Date(c.created_at).toLocaleDateString() : '';
                
                cMeta.append(cAvatar, cName, cDate);
                
                const cText = document.createElement('div');
                cText.className = 'comment-text small';
                cText.textContent = c.content;
                
                cDiv.append(cMeta, cText);
                
                if (state.currentUser && (state.currentUser.username === c.username || state.currentUser.username === 'RaymondDukes706')) {
                   const delBtn = document.createElement('button');
                   delBtn.textContent = '×';
                   delBtn.className = 'delete-comment-btn';
                   delBtn.onclick = () => {
                       if (confirm('Delete comment?')) {
                           window.dispatchEvent(new CustomEvent('galleryAction', { detail: { type: 'delete-comment', commentId: c.id } }));
                       }
                   };
                   cDiv.appendChild(delBtn);
                }
                
                commentList.appendChild(cDiv);
            });
        }
        
        const commentInputArea = document.createElement('div');
        commentInputArea.className = 'comment-input-area';
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = 'Add a comment...';
        input.className = 'small';
        input.style.flex = '1';
        
        const sendBtn = document.createElement('button');
        sendBtn.textContent = 'Send';
        sendBtn.className = 'small';
        sendBtn.onclick = () => {
            if (input.value.trim()) {
                window.dispatchEvent(new CustomEvent('galleryAction', { detail: { type: 'add-comment', record: rec, content: input.value.trim() } }));
                input.value = '';
            }
        };
        
        commentInputArea.append(input, sendBtn);
        commentSection.append(commentList, commentInputArea);

        card.append(meta, previewBody, actions, commentSection);
        cont.insertBefore(card, cont.children[index]);
      } catch (e) { logError('GalleryRenderer.renderLoop', e, false); }
    });

    // Pagination (replace the previous button; renders happen often)
    cont.querySelectorAll(':scope > .gallery-more').forEach(el => el.remove());
    if (sorted.length > limit) {
      const moreWrapper = document.createElement('div');
      moreWrapper.className = 'gallery-more';
      moreWrapper.style.cssText = 'display:flex; padding:20px; justify-content:center; width:100%;';
      const loadMoreBtn = document.createElement('button');
      loadMoreBtn.textContent = `Load More (${sorted.length - limit} remaining)`;
      loadMoreBtn.style.padding = '12px 24px';
      loadMoreBtn.addEventListener('click', () => {
        state.gallery.renderLimit += 40;
        renderGallery();
      });
      moreWrapper.appendChild(loadMoreBtn);
      cont.appendChild(moreWrapper);
    }
  } catch (e) {
    logError('GalleryRenderer.renderGallery', e);
  }
}
