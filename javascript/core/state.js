/**
 * Global Application State
 */
import { PALETTES } from '../../constants.js';
import { HistoryManager } from './history.js';
import { sanitizeText, parseSafeJSON, logError } from '../utils/security.js';

export const state = {
  uiTheme: 'system',
  dbConfig: {
    useCustom: false,
    apiUrl: '',
  },
  gridWidth: 8,
  gridHeight: 8,
  pixelAspectRatio: 1.0, // 1.0 = Square, 2.0 = C64 Double-Wide, etc.
  baseline: 7, // Default baseline at row 7
  metadata: {
    designer: '',
    designerURL: '',
    copyright: '',
    licenseURL: ''
  },
  currentFont: {},
  fontWidths: {}, // Map of char -> individual width
  kerning: {}, // Map of "XY" -> numeric pixel offset
  copiedPattern: null,

  editor: {
    currentChar: '',
    currentPattern: null,
    history: new HistoryManager(),
    currentTool: 'pencil',
    primaryColor: 1, // Index 1 (Black in many palettes)
    secondaryColor: 0, // Index 0 (Transparent/White)
    palette: PALETTES.pico8,
    brushSize: 1,
    lineWidth: 1,
    sprayFlow: 3,
    shapeFill: 'outline',
    isDrawing: false,
    startPos: null,
    lastPos: null,
    tempPattern: null,
    sprayInterval: null,
    crayonPattern: null,
    brushShape: 'round',
    nibPattern: {
      width: 3,
      height: 3,
      pixels: [0, 1, 0, 1, 1, 1, 0, 1, 0] // Cross
    },
    fillPattern: {
      width: 2,
      height: 2,
      pixels: [1, 0, 0, 1]
    },
    gradientStops: [1, 0],
    maskColor: 0,
    zoom: null,
    panOffset: { x: 0, y: 0 },
    symmetry: { h: false, v: false },
    previewLayout: []
  },
  
  fontHistory: new HistoryManager(),
  fontOrigin: null,
  currentUser: null,
  projectCreator: null,
  activeGlyphSet: 'basic',
  activeCharsetString: '',

  gallery: {
    fonts: [],
    fontsByCollection: {},
    loaded: false,
    loading: false,
    loadedCollections: new Set(),
    renderLimit: 40,
    searchTerm: '',
    filterContributor: '',
    filterFamily: '',
    filterTag: '',
    filterWidth: 'le32',
    filterHeight: 'le32',
    fontSize: 24,
    previewBgMode: 'white',
    previewBgColor: '#f0f0f0',
    otfPreviewColor: '#000000',
    likeCounts: {},
    similarityTarget: null,
    showAllSubmissions: false
  },
};

/**
 * Persists current font and config to LocalStorage
 */
export function persistState() {
  try {
    const data = {
      version: 12, // Incremented version for Work Guard session persistence
      uiTheme: state.uiTheme,
      font: state.currentFont,
      fontWidths: state.fontWidths,
      kerning: state.kerning,
      gridWidth: state.gridWidth,
      gridHeight: state.gridHeight,
      pixelAspectRatio: state.pixelAspectRatio,
      baseline: state.baseline,
      fontName: sanitizeText(document.getElementById('fontName')?.value || '', 50),
      creatorName: sanitizeText(document.getElementById('creatorName')?.value || '', 50),
      activeGlyphSet: state.activeGlyphSet,
      activeCharsetString: state.activeCharsetString,
      dbConfig: state.dbConfig,
      metadata: state.metadata,
      editorZoom: state.editor.zoom,
      palette: state.editor.palette,
      gallerySettings: {
        previewBgMode: state.gallery.previewBgMode,
        previewBgColor: state.gallery.previewBgColor,
        otfPreviewColor: state.gallery.otfPreviewColor,
        fontSize: state.gallery.fontSize
      },
      editorSession: state.editor.currentChar ? {
        char: state.editor.currentChar,
        pattern: state.editor.currentPattern,
        zoom: state.editor.zoom,
        pan: state.editor.panOffset
      } : null
    };
    localStorage.setItem('secure_font_editor_state', JSON.stringify(data));
    
    // Sync current session state with session storage for cross-tab persistence if needed
    sessionStorage.setItem('font_editor_palette_sync', JSON.stringify(state.editor.palette));
  } catch (e) { 
    logError('persistState', e, false); 
  }
}

/**
 * Loads saved state from LocalStorage
 * Returns data object if found, null otherwise
 */
export function loadStateFromStorage() {
  try {
    const raw = localStorage.getItem('secure_font_editor_state');
    if (!raw) return null;
    return parseSafeJSON(raw);
  } catch (e) { 
    logError('loadStateFromStorage', e, false); 
    localStorage.removeItem('secure_font_editor_state');
    return null;
  }
}