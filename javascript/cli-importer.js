#!/usr/bin/env node
/**
 * CLI Importer Script — PNG Spritesheet/Folder → PXF v11
 *
 * This is a standalone Node.js utility (not used in the browser app) that:
 *  - Reads a folder of per-glyph PNG files OR a single spritesheet PNG
 *  - Maps them to characters based on filenames or a user-provided charset
 *  - Quantizes colors into a shared palette
 *  - Emits a PXF v11 binary (*.bin) compatible with this editor/gallery
 *
 * Usage (folder mode, one PNG per glyph):
 *   node cli-importer.js \
 *     --input ./glyphs \
 *     --output ./font.bin \
 *     --charset "ABCDEFGHIJKLMNOPQRSTUVWXYZ" \
 *     --gridWidth 8 \
 *     --gridHeight 8
 *
 * Usage (spritesheet mode, grid layout):
 *   node cli-importer.js \
 *     --spritesheet ./sheet.png \
 *     --output ./font.bin \
 *     --charset "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" \
 *     --cols 16 --rows 4 \
 *     --cellWidth 8 --cellHeight 8
 *
 * NOTE:
 *  - Requires Node.js 18+ and the `canvas` package:
 *      npm install canvas
 *  - This file is intentionally self-contained and does NOT depend on the browser code.
 */

const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('canvas');

const DEFAULT_CHARSET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:\'"';

/**
 * Minimal CRC32 implementation (same polynomial as codec.js)
 */
function calculateCRC32(buf) {
  let table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c;
  }

  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Simple argument parser
 */
function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

/**
 * Build a shared palette from an array of RGBA pixels
 * Returns: { palette: ["#RRGGBB", ...], indices: Uint8Array }
 */
function buildPaletteAndIndices(imageData, maxColors = 255) {
  const map = new Map(); // "r,g,b" -> count
  const outColors = [];

  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue; // transparent → index 0
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const key = `${r},${g},${b}`;
    map.set(key, (map.get(key) || 0) + 1);
  }

  // Sort by frequency desc
  const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
  for (const [key] of sorted) {
    if (outColors.length >= maxColors) break;
    const [r, g, b] = key.split(',').map(n => parseInt(n, 10));
    const hex =
      '#' +
      r.toString(16).padStart(2, '0') +
      g.toString(16).padStart(2, '0') +
      b.toString(16).padStart(2, '0');
    outColors.push(hex.toUpperCase());
  }

  if (outColors.length === 0) {
    outColors.push('#000000');
  }

  // Map each pixel to nearest palette entry
  const paletteRgb = outColors.map(hex => {
    return [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16)
    ];
  });

  const indices = new Uint8Array(imageData.width * imageData.height);
  for (let i = 0; i < indices.length; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3];

    if (a < 128) {
      indices[i] = 0; // transparent
      continue;
    }

    let bestIdx = 0;
    let bestD = Infinity;
    for (let p = 0; p < paletteRgb.length; p++) {
      const pr = paletteRgb[p][0];
      const pg = paletteRgb[p][1];
      const pb = paletteRgb[p][2];
      const d =
        (r - pr) * (r - pr) +
        (g - pg) * (g - pg) +
        (b - pb) * (b - pb);
      if (d < bestD) {
        bestD = d;
        bestIdx = p + 1; // palette index starts at 1 (0 is transparent)
      }
    }
    indices[i] = bestIdx;
  }

  // Insert transparent sentinel at index 0 as #FF00FF (same as editor)
  const palette = ['#FF00FF', ...outColors];

  return { palette, indices };
}

/**
 * Build PXF v11 buffer
 */
function buildPXF(fontMap, gridW, gridH, palette, fontWidths = {}) {
  const chunks = [];
  const version = 11;

  // Magic + version
  chunks.push(Buffer.from('PXF', 'ascii'));
  chunks.push(Buffer.from([version]));

  // Grid width/height (Uint16 BE)
  const dim = Buffer.alloc(4);
  dim.writeUInt16BE(gridW, 0);
  dim.writeUInt16BE(gridH, 2);
  chunks.push(dim);

  // Palette
  const palArr = Array.isArray(palette) && palette.length > 0
    ? palette
    : ['#FF00FF', '#000000'];
  const palBuf = [];
  palBuf.push(Buffer.from([palArr.length]));
  palArr.forEach(hex => {
    const r = parseInt(hex.slice(1, 3), 16) || 0;
    const g = parseInt(hex.slice(3, 5), 16) || 0;
    const b = parseInt(hex.slice(5, 7), 16) || 0;
    palBuf.push(Buffer.from([r, g, b]));
  });
  chunks.push(Buffer.concat(palBuf));

  // Glyph count
  const glyphNames = Object.keys(fontMap);
  const countBuf = Buffer.alloc(2);
  countBuf.writeUInt16BE(glyphNames.length, 0);
  chunks.push(countBuf);

  // Glyph Records
  glyphNames.forEach(name => {
    const pat = fontMap[name] || [];
    const dataLen = pat.length;
    const charW = fontWidths[name] || gridW;
    const nameBuf = Buffer.from(name, 'utf8');
    if (nameBuf.length > 255) return; // skip

    const header = Buffer.alloc(1 + nameBuf.length + 2 + 2);
    let o = 0;
    header.writeUInt8(nameBuf.length, o++);
    nameBuf.copy(header, o); o += nameBuf.length;
    header.writeUInt16BE(charW, o); o += 2;
    header.writeUInt16BE(dataLen, o);

    const data = Buffer.from(pat.map(v => (v || 0) & 0xff));

    chunks.push(header, data);
  });

  const body = Buffer.concat(chunks);
  const crc = calculateCRC32(body);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc >>> 0, 0);

  return Buffer.concat([body, crcBuf]);
}

/**
 * Load glyphs from a folder of PNGs (one file per glyph)
 */
async function loadFromFolder(inputDir, charset, gridW, gridH) {
  const files = fs.readdirSync(inputDir)
    .filter(f => /\.(png|PNG)$/.test(f))
    .sort((a, b) => a.localeCompare(b));

  if (!files.length) {
    throw new Error('No PNG files found in folder.');
  }

  const canvas = createCanvas(gridW, gridH);
  const ctx = canvas.getContext('2d');

  const bigCanvas = createCanvas(gridW * files.length, gridH);
  const bigCtx = bigCanvas.getContext('2d');
  bigCtx.clearRect(0, 0, bigCanvas.width, bigCanvas.height);

  const glyphs = {};
  const allImageData = [];

  const chars = charset.split('');
  for (let i = 0; i < files.length && i < chars.length; i++) {
    const file = files[i];
    const ch = chars[i];
    const img = await loadImage(path.join(inputDir, file));
    ctx.clearRect(0, 0, gridW, gridH);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, gridW, gridH);
    const data = ctx.getImageData(0, 0, gridW, gridH);
    allImageData.push(data);

    // Also paint into big canvas for palette extraction
    bigCtx.putImageData(data, i * gridW, 0);
    glyphs[ch] = data;
  }

  const combinedImageData = bigCtx.getImageData(0, 0, bigCanvas.width, bigCanvas.height);
  const { palette, indices: combinedIndices } = buildPaletteAndIndices(combinedImageData);

  const fontMap = {};
  let offset = 0;
  Object.keys(glyphs).forEach((ch, i) => {
    const pat = [];
    const pixelCount = gridW * gridH;
    for (let p = 0; p < pixelCount; p++) {
      pat[p] = combinedIndices[offset + p];
    }
    offset += pixelCount;
    fontMap[ch] = pat;
  });

  const fontWidths = {};
  Object.keys(fontMap).forEach(ch => {
    const pat = fontMap[ch];
    let maxX = 0;
    for (let y = 0; y < gridH; y++) {
      for (let x = 0; x < gridW; x++) {
        if (pat[y * gridW + x] !== 0) {
          maxX = Math.max(maxX, x + 1);
        }
      }
    }
    fontWidths[ch] = maxX || gridW;
  });

  return { fontMap, palette, fontWidths };
}

/**
 * Load glyphs from a grid-based spritesheet
 */
async function loadFromSpritesheet(sheetPath, charset, cols, rows, cellW, cellH) {
  const img = await loadImage(sheetPath);
  const canvas = createCanvas(cellW, cellH);
  const ctx = canvas.getContext('2d');

  const gridW = cellW;
  const gridH = cellH;
  const glyphs = {};
  const bigCanvas = createCanvas(gridW * cols, gridH * rows);
  const bigCtx = bigCanvas.getContext('2d');
  bigCtx.clearRect(0, 0, bigCanvas.width, bigCanvas.height);

  const chars = charset.split('');
  let glyphIndex = 0;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (glyphIndex >= chars.length) break;
      const ch = chars[glyphIndex++];
      const sx = col * cellW;
      const sy = row * cellH;

      ctx.clearRect(0, 0, gridW, gridH);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, sx, sy, cellW, cellH, 0, 0, gridW, gridH);
      const data = ctx.getImageData(0, 0, gridW, gridH);

      glyphs[ch] = data;
      bigCtx.putImageData(data, col * gridW, row * gridH);
    }
  }

  const combinedImageData = bigCtx.getImageData(0, 0, bigCanvas.width, bigCanvas.height);
  const { palette, indices: combinedIndices } = buildPaletteAndIndices(combinedImageData);

  const fontMap = {};
  let offset = 0;

  Object.keys(glyphs).forEach(ch => {
    const pat = [];
    const pixelCount = gridW * gridH;
    for (let p = 0; p < pixelCount; p++) {
      pat[p] = combinedIndices[offset + p];
    }
    offset += pixelCount;
    fontMap[ch] = pat;
  });

  const fontWidths = {};
  Object.keys(fontMap).forEach(ch => {
    const pat = fontMap[ch];
    let maxX = 0;
    for (let y = 0; y < gridH; y++) {
      for (let x = 0; x < gridW; x++) {
        if (pat[y * gridW + x] !== 0) maxX = Math.max(maxX, x + 1);
      }
    }
    fontWidths[ch] = maxX || gridW;
  });

  return { fontMap, palette, fontWidths, gridW, gridH };
}

/**
 * Entry point
 */
(async function main() {
  const args = parseArgs(process.argv);
  if (!args.output) {
    console.error('Usage: node cli-importer.js --output font.bin [--input folder | --spritesheet sheet.png] [options...]');
    process.exit(1);
  }

  const charset = args.charset || DEFAULT_CHARSET;
  let gridW = parseInt(args.gridWidth || '8', 10);
  let gridH = parseInt(args.gridHeight || '8', 10);

  let fontMap, palette, fontWidths;

  try {
    if (args.input) {
      // Folder mode
      const result = await loadFromFolder(args.input, charset, gridW, gridH);
      fontMap = result.fontMap;
      palette = result.palette;
      fontWidths = result.fontWidths;
    } else if (args.spritesheet) {
      // Spritesheet mode
      const cols = parseInt(args.cols || '16', 10);
      const rows = parseInt(args.rows || '6', 10);
      const cellW = parseInt(args.cellWidth || '8', 10);
      const cellH = parseInt(args.cellHeight || '8', 10);

      const result = await loadFromSpritesheet(args.spritesheet, charset, cols, rows, cellW, cellH);
      fontMap = result.fontMap;
      palette = result.palette;
      fontWidths = result.fontWidths;
      gridW = result.gridW;
      gridH = result.gridH;
    } else {
      console.error('You must provide either --input <folder> or --spritesheet <png>.');
      process.exit(1);
    }

    const pxf = buildPXF(fontMap, gridW, gridH, palette, fontWidths);
    fs.writeFileSync(args.output, pxf);
    console.log(`✅ PXF font written to: ${path.resolve(args.output)}`);
    console.log(`   Grid: ${gridW}x${gridH}, Glyphs: ${Object.keys(fontMap).length}, Palette size: ${palette.length}`);
  } catch (err) {
    console.error('❌ Error:', err.message);
    process.exit(1);
  }
})();