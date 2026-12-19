/**
 * Manual Selection Importer Module
 * Allows users to extract characters from images via rectangular marquee tool.
 */
import { state } from '../core/state.js';
import { CHARSET } from '../../constants.js';
import { logError } from '../utils/security.js';
import { getCodePointList } from '../utils/unicode.js';

let sourceImg = null;
let marquee = { active: false, startX: 0, startY: 0, x: 0, y: 0, w: 0, h: 0 };
const refs = {};

export function init(onImport) {
  refs.modal = document.getElementById('selectionImporterModal');
  refs.sourceCanvas = document.getElementById('selectionSourceCanvas');
  refs.previewCanvas = document.getElementById('selectionPreviewCanvas');
  refs.marqueeDiv = document.getElementById('selectionMarquee');
  refs.charSelect = document.getElementById('selectionCharSelect');
  refs.mode = document.getElementById('selectionMode');
  refs.threshold = document.getElementById('selectionThreshold');
  refs.thresholdLabel = document.getElementById('thresholdLabel');
  refs.invert = document.getElementById('selectionInvert');
  refs.invertLabel = document.getElementById('invertLabel');
  refs.zoom = document.getElementById('selectionZoom');
  refs.info = document.getElementById('selectionInfo');
  refs.importBtn = document.getElementById('importSelectionBtn');

  refreshCharacterOptions();

  // Event Listeners
  document.getElementById('selectSelectionImgBtn').onclick = () => document.getElementById('selectionFileInput').click();
  document.getElementById('selectionFileInput').onchange = (e) => loadSourceImage(e.target.files[0]);
  document.getElementById('closeSelectionImporterBtn').onclick = () => refs.modal.classList.remove('show');
  
  refs.mode.onchange = () => {
    const isColor = refs.mode.value === 'color';
    refs.thresholdLabel.style.display = isColor ? 'none' : 'inline-block';
    refs.invertLabel.style.display = isColor ? 'none' : 'inline-block';
    updatePreview();
  };
  refs.threshold.oninput = updatePreview;
  refs.invert.onchange = updatePreview;
  refs.zoom.onchange = () => {
    if (sourceImg) {
      applyZoomAndDraw();
      updatePreview();
    }
  };
  refs.importBtn.onclick = () => {
    const pattern = getSelectedPattern();
    if (pattern) {
      onImport(refs.charSelect.value, pattern);
      // Brief feedback
      const originalText = refs.importBtn.textContent;
      refs.importBtn.textContent = 'Imported!';
      refs.importBtn.style.background = '#4caf50';
      setTimeout(() => {
        refs.importBtn.textContent = originalText;
        refs.importBtn.style.background = '';
      }, 1000);
    }
  };

  setupMarqueeEvents();
}

async function loadSourceImage(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  sourceImg = new Image();
  sourceImg.onload = () => {
    URL.revokeObjectURL(url);
    applyZoomAndDraw();
    resetMarquee();
  };
  sourceImg.src = url;
}

function applyZoomAndDraw() {
  if (!sourceImg) return;
  const zoom = parseInt(refs.zoom.value) || 1;
  refs.sourceCanvas.width = sourceImg.width * zoom;
  refs.sourceCanvas.height = sourceImg.height * zoom;
  const ctx = refs.sourceCanvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, refs.sourceCanvas.width, refs.sourceCanvas.height);
  ctx.drawImage(sourceImg, 0, 0, refs.sourceCanvas.width, refs.sourceCanvas.height);
}

function setupMarqueeEvents() {
  const canvas = refs.sourceCanvas;

  const start = (e) => {
    if (!sourceImg) return;
    const isTouch = e.type === 'touchstart';
    const pointer = isTouch ? e.touches[0] : e;
    
    // Prevent scrolling while selecting on touch devices
    if (isTouch && e.cancelable) e.preventDefault();

    const rect = canvas.getBoundingClientRect();
    const zoom = parseInt(refs.zoom.value) || 1;
    const scale = (canvas.width / zoom) / rect.width;
    
    marquee.active = true;
    marquee.startX = (pointer.clientX - rect.left) * scale;
    marquee.startY = (pointer.clientY - rect.top) * scale;
    updateMarqueeUI(pointer.clientX, pointer.clientY);
  };

  const move = (e) => {
    if (!marquee.active) return;
    const isTouch = e.type === 'touchmove';
    const pointer = isTouch ? e.touches[0] : e;
    
    if (isTouch && e.cancelable) e.preventDefault();
    updateMarqueeUI(pointer.clientX, pointer.clientY);
  };

  const end = () => {
    if (!marquee.active) return;
    marquee.active = false;
    updatePreview();
  };

  canvas.onmousedown = start;
  canvas.addEventListener('touchstart', start, { passive: false });

  window.addEventListener('mousemove', move);
  window.addEventListener('touchmove', move, { passive: false });

  window.addEventListener('mouseup', end);
  window.addEventListener('touchend', end);
}

function updateMarqueeUI(clientX, clientY) {
  const rect = refs.sourceCanvas.getBoundingClientRect();
  const zoom = parseInt(refs.zoom.value) || 1;
  const canvasToImageScale = (refs.sourceCanvas.width / zoom) / rect.width;
  
  const curX = (clientX - rect.left) * canvasToImageScale;
  const curY = (clientY - rect.top) * canvasToImageScale;
  
  marquee.x = Math.min(marquee.startX, curX);
  marquee.y = Math.min(marquee.startY, curY);
  marquee.w = Math.abs(curX - marquee.startX);
  marquee.h = Math.abs(curY - marquee.startY);

  // Clamp to original image dimensions
  marquee.x = Math.max(0, Math.min(sourceImg.width, marquee.x));
  marquee.y = Math.max(0, Math.min(sourceImg.height, marquee.y));
  marquee.w = Math.min(sourceImg.width - marquee.x, marquee.w);
  marquee.h = Math.min(sourceImg.height - marquee.y, marquee.h);

  // The marquee div is positioned in CSS pixels, so we scale by rect/img ratio
  const imageToCssScale = rect.width / (refs.sourceCanvas.width / zoom);
  refs.marqueeDiv.style.display = 'block';
  refs.marqueeDiv.style.left = (marquee.x * imageToCssScale) + 'px';
  refs.marqueeDiv.style.top = (marquee.y * imageToCssScale) + 'px';
  refs.marqueeDiv.style.width = (marquee.w * imageToCssScale) + 'px';
  refs.marqueeDiv.style.height = (marquee.h * imageToCssScale) + 'px';
}

function resetMarquee() {
  marquee = { active: false, startX: 0, startY: 0, x: 0, y: 0, w: 0, h: 0 };
  refs.marqueeDiv.style.display = 'none';
  refs.info.textContent = 'No selection';
  refs.importBtn.disabled = true;
  const ctx = refs.previewCanvas.getContext('2d');
  ctx.clearRect(0,0,refs.previewCanvas.width, refs.previewCanvas.height);
}

function updatePreview() {
  if (!sourceImg || marquee.w < 1 || marquee.h < 1) return;

  const pw = state.gridWidth;
  const ph = state.gridHeight;
  refs.previewCanvas.width = pw;
  refs.previewCanvas.height = ph;
  
  const ctx = refs.previewCanvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, pw, ph);
  
  // Draw selected area resampled to font size
  ctx.drawImage(sourceImg, marquee.x, marquee.y, marquee.w, marquee.h, 0, 0, pw, ph);
  
  const imgData = ctx.getImageData(0, 0, pw, ph);
  const data = imgData.data;
  const mode = refs.mode.value;

  if (mode === 'color') {
    const palette = state.editor.palette;
    const paletteRgb = palette.map(hex => {
      return [
        parseInt(hex.slice(1, 3), 16) || 0,
        parseInt(hex.slice(3, 5), 16) || 0,
        parseInt(hex.slice(5, 7), 16) || 0
      ];
    });

    for (let i = 0; i < data.length; i += 4) {
      if (data[i+3] < 128) {
        data[i] = data[i+1] = data[i+2] = 255; // White background for transparency preview
        data[i+3] = 0;
        continue;
      }
      let minD = Infinity, bestIdx = 1;
      for (let j = 0; j < paletteRgb.length; j++) {
        const p = paletteRgb[j];
        const d = Math.pow(data[i] - p[0], 2) + Math.pow(data[i+1] - p[1], 2) + Math.pow(data[i+2] - p[2], 2);
        if (d < minD) { minD = d; bestIdx = j; }
      }
      const rgb = paletteRgb[bestIdx];
      data[i] = rgb[0]; data[i+1] = rgb[1]; data[i+2] = rgb[2]; data[i+3] = 255;
    }
  } else {
    // Binarize
    const threshold = parseInt(refs.threshold.value);
    const invert = refs.invert.checked;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.2126 * data[i] + 0.7152 * data[i+1] + 0.0722 * data[i+2];
      const isPainted = invert ? (lum > threshold) : (lum < threshold);
      const val = isPainted ? 0 : 255;
      data[i] = data[i+1] = data[i+2] = val;
      data[i+3] = 255;
    }
  }
  
  ctx.putImageData(imgData, 0, 0);
  refs.info.textContent = `Selection: ${Math.round(marquee.w)}x${Math.round(marquee.h)} px`;
  refs.importBtn.disabled = false;
}

function getSelectedPattern() {
  const pw = state.gridWidth;
  const ph = state.gridHeight;
  const ctx = refs.previewCanvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, pw, ph).data;
  const pattern = new Array(pw * ph).fill(0);
  const mode = refs.mode.value;
  
  if (mode === 'color') {
    const palette = state.editor.palette;
    const paletteRgb = palette.map(hex => {
      return [
        parseInt(hex.slice(1, 3), 16) || 0,
        parseInt(hex.slice(3, 5), 16) || 0,
        parseInt(hex.slice(5, 7), 16) || 0
      ];
    });

    for (let i = 0; i < pattern.length; i++) {
      const idx = i * 4;
      if (imgData[idx + 3] < 128) {
        pattern[i] = 0;
        continue;
      }
      let minD = Infinity, bestIdx = 1;
      for (let j = 0; j < paletteRgb.length; j++) {
        const p = paletteRgb[j];
        const d = Math.pow(imgData[idx] - p[0], 2) + Math.pow(imgData[idx+1] - p[1], 2) + Math.pow(imgData[idx+2] - p[2], 2);
        if (d < minD) { minD = d; bestIdx = j; }
      }
      pattern[i] = bestIdx;
    }
  } else {
    for (let i = 0; i < pattern.length; i++) {
      // Preview canvas is already binarized (white = 255, black = 0)
      pattern[i] = imgData[i * 4] < 128 ? 1 : 0;
    }
  }
  return pattern;
}

export function open() {
  refreshCharacterOptions();
  refs.modal.classList.add('show');
}

function refreshCharacterOptions() {
  if (!refs.charSelect) return;
  refs.charSelect.innerHTML = '';
  const chars = getCodePointList(state.activeCharsetString || CHARSET);
  chars.forEach(char => {
    const option = document.createElement('option');
    option.value = char;
    option.textContent = char;
    refs.charSelect.appendChild(option);
  });
}
