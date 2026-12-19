/**
 * Binary Font Encoders & Decoders
 */
import { uint8ArrayToBase64, base64ToUint8Array } from './helpers.js';
import { CHARSET } from '../../constants.js';
import { getCodePointList } from './unicode.js';
import { logError } from './security.js';
import pako from 'pako';
import { StateObserver } from '../core/observer.js';

let _crc32Table = null;

/**
 * Creates an uncompressed Brotli stream block wrapper from raw data.
 * This completely removes the need for Wasm-based brotli encoders and guarantees crash-free encoding
 * while remaining 100% compliant with the Brotli spec (RFC 7932) and WOFF2 formats.
 */
export function brotliUncompressed(data) {
  const MAX_BLOCK = 0x1000000; 
  const out = new Uint8Array(data.length + 256);
  let bytePos = 0;
  let bitPos = 0;
  
  function writeBits(n, val) {
    for (let i = 0; i < n; i++) {
      let b = (val >> i) & 1;
      out[bytePos] |= (b << bitPos);
      bitPos++;
      if (bitPos === 8) {
        bitPos = 0;
        bytePos++;
      }
    }
  }
  
  function alignToByte() {
    if (bitPos > 0) {
      bitPos = 0;
      bytePos++;
    }
  }
  
  // WBITS: 16 (0 bit)
  writeBits(1, 0);
  
  let offset = 0;
  while (offset < data.length) {
    let chunkLen = Math.min(data.length - offset, MAX_BLOCK);
    let mlen = chunkLen - 1;
    
    let mnibbles = 0;
    let mlenBits = 16;
    if (mlen >= 65536) {
      if (mlen >= 1048576) { mnibbles = 2; mlenBits = 24; }
      else { mnibbles = 1; mlenBits = 20; }
    }
    
    // RFC 7932 Section 3.2: ISLAST(1), if !ISLAST: MNIBBLES(2), MLEN(mlenBits), ISUNCOMPRESSED(1)
    writeBits(1, 0); // ISLAST = 0
    writeBits(2, mnibbles);
    writeBits(mlenBits, mlen);
    writeBits(1, 1); // ISUNCOMPRESSED = 1
    alignToByte();
    
    out.set(data.subarray(offset, offset + chunkLen), bytePos);
    bytePos += chunkLen;
    offset += chunkLen;
  }
  
  // Terminal Meta-block: ISLAST=1, ISLASTEMPTY=1
  writeBits(1, 1); 
  writeBits(1, 1); 
  alignToByte();
  
  return out.subarray(0, bytePos);
}

export function calculateCRC32(buf) {
  if (!_crc32Table) {
    _crc32Table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      _crc32Table[i] = c;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ _crc32Table[(crc ^ buf[i]) & 0xFF];
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

export function packPattern(arr) {
  if (!Array.isArray(arr)) return "";
  const bytes = new Uint8Array(Math.ceil(arr.length / 8));
  for (let i = 0; i < arr.length; i++) {
    if (arr[i]) bytes[i >> 3] |= (1 << (i & 7));
  }
  return uint8ArrayToBase64(bytes);
}

export function unpackPattern(b64, length) {
  try {
    if (!b64) return new Array(length).fill(false);
    const bytes = base64ToUint8Array(b64);
    const res = new Array(length).fill(false);
    for (let i = 0; i < length; i++) {
      res[i] = !!(bytes[i >> 3] & (1 << (i & 7)));
    }
    return res;
  } catch (e) {
    console.error("Unpack failed", e);
    return new Array(length).fill(false);
  }
}

/**
 * PETSCII to Unicode mapping for Commodore style fonts.
 * C64 character codes (0-255) vs Standard Unicode glyphs.
 */
const PETSCII_MAP = {
  // Only the most common mapping for export purposes.
  // Standard ASCII letters map 1:1 for basic PETSCII.
  // Special characters like PI, spades, etc are mapped here.
  '\u03C0': 126, // PI
  '♠': 161, '♣': 163, '♥': 179, '♦': 188
};

export function fontToBinary(font, width, height, palette, fontWidths = {}, kerning = {}) {
  const chunks = [];
  const version = 12; // V12 adds kerning pairs
  
  // Ensure we use the provided palette if it exists, otherwise fallback to PICO-8 (full range)
  const actualPalette = (Array.isArray(palette) && palette.length > 0) ? palette : [
    '#FF00FF', '#000000', '#1D2B53', '#7E2553', '#008751', '#AB5236', '#5F574F', '#C2C3C7', 
    '#FFF1E8', '#FF004D', '#FFA300', '#FFEC27', '#00E436', '#29ADFF', '#83769C', '#FF77A8', '#FFCCAA'
  ];
  
  chunks.push(new TextEncoder().encode("PXF"), new Uint8Array([version]));
  
  const dimBuf = new Uint8Array(4);
  const dimView = new DataView(dimBuf.buffer);
  dimView.setUint16(0, width, false);
  dimView.setUint16(2, height, false);
  chunks.push(dimBuf);

  chunks.push(new Uint8Array([actualPalette.length]));
  for(const color of actualPalette) {
    const r = parseInt(color.slice(1,3), 16) || 0;
    const g = parseInt(color.slice(3,5), 16) || 0;
    const b = parseInt(color.slice(5,7), 16) || 0;
    chunks.push(new Uint8Array([r, g, b]));
  }
  
  const charsetArray = getCodePointList(CHARSET);
  const fontKeys = Object.keys(font).filter(k => k !== '_metadata' && k !== '_is_packed' && Array.isArray(font[k]));
  const keys = Array.from(new Set([...charsetArray, ...fontKeys]));

  const countBuf = new Uint8Array(2);
  new DataView(countBuf.buffer).setUint16(0, keys.length, false);
  chunks.push(countBuf);
  
  for (const char of keys) {
    const pat = font[char] || new Array(width * height).fill(0);
    
    // Task 12.2: PETSCII Export Mapping
    // If the font identifies as PETSCII, we can optionally use a custom encoding
    // However, binary PXF currently uses UTF-8 name labels.
    // For legacy hardware, we keep labels as UTF-8 but suggest software parsers
    // use the labels to map back to hardware-specific bytes.
    const nameEnc = new TextEncoder().encode(char);
    if (nameEnc.length > 255) continue;
    
    chunks.push(new Uint8Array([nameEnc.length]), nameEnc);
    
    // V11: Store individual width as Uint16
    const charWidth = fontWidths[char] || width;
    const wBuf = new Uint8Array(2);
    new DataView(wBuf.buffer).setUint16(0, charWidth, false);
    chunks.push(wBuf);

    const binData = new Uint8Array(pat.length);
    for (let i = 0; i < pat.length; i++) {
        const v = pat[i];
        if (typeof v === 'boolean') binData[i] = v ? 1 : 0;
        else if (typeof v === 'number') binData[i] = v;
        else binData[i] = 0;
    }
    
    const dataLenBuf = new Uint8Array(2);
    new DataView(dataLenBuf.buffer).setUint16(0, binData.length, false);
    chunks.push(dataLenBuf, binData);
  }

  // V12: Kerning Pairs
  const kernPairs = Object.keys(kerning);
  const kernCountBuf = new Uint8Array(2);
  new DataView(kernCountBuf.buffer).setUint16(0, kernPairs.length, false);
  chunks.push(kernCountBuf);

  for (const pair of kernPairs) {
    const pairEnc = new TextEncoder().encode(pair);
    chunks.push(new Uint8Array([pairEnc.length]), pairEnc);
    const offsetBuf = new Uint8Array(2);
    new DataView(offsetBuf.buffer).setInt16(0, kerning[pair], false);
    chunks.push(offsetBuf);
  }
  
  const totalLen = chunks.reduce((acc, curr) => acc + curr.length, 0);
  const dataBuf = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    dataBuf.set(chunk, offset);
    offset += chunk.length;
  }

  const crc = calculateCRC32(dataBuf);
  const crcBuf = new Uint8Array(4);
  new DataView(crcBuf.buffer).setUint32(0, crc, false);

  const finalResult = new Uint8Array(totalLen + 4);
  finalResult.set(dataBuf, 0);
  finalResult.set(crcBuf, totalLen);
  
  return finalResult;
}

export function binaryToFont(buffer) {
  try {
    if (!buffer || buffer.length < 8) return null;

    const hasPako = typeof pako !== 'undefined' || typeof window.pako !== 'undefined';
    const ungzip = hasPako ? (pako || window.pako).ungzip : null;

    if (buffer[0] === 0x1f && buffer[1] === 0x8b && ungzip) {
      try { buffer = ungzip(buffer); } catch (e) { console.error("Gzip ungzip failed", e); }
    }

    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let offset = 0;
    
    const magic = new TextDecoder().decode(buffer.subarray(0, 3));
    if (magic === "PXF") {
      offset = 3;
      const version = buffer[offset++];

      if (version === 12 || version === 11) {
          const width = view.getUint16(offset, false);
          offset += 2;
          const height = view.getUint16(offset, false);
          offset += 2;
          const pixelCount = width * height;
          
          const palSize = buffer[offset++];
          const palette = [];
          for (let p=0; p<palSize; p++) {
            if (offset + 2 >= buffer.length) break;
            const r = buffer[offset++].toString(16).padStart(2, '0');
            const g = buffer[offset++].toString(16).padStart(2, '0');
            const b = buffer[offset++].toString(16).padStart(2, '0');
            palette.push(`#${r}${g}${b}`.toUpperCase());
          }
          const finalPalette = palette.length > 0 ? palette : null;

          if (offset + 2 > buffer.length) throw new Error("Unexpected end of binary data while reading glyph count");
          const glyphCount = view.getUint16(offset, false);
          offset += 2;
          
          const font = {};
          const fontWidths = {};
          for (let i = 0; i < glyphCount; i++) {
            if (offset >= buffer.length) break;
            const nameLen = buffer[offset++];
            if (offset + nameLen > buffer.length) break;
            const charName = new TextDecoder().decode(buffer.subarray(offset, offset + nameLen));
            offset += nameLen;
            if (offset + 2 > buffer.length) break;
            const charWidth = view.getUint16(offset, false);
            offset += 2;
            if (offset + 2 > buffer.length) break;
            const dataLen = view.getUint16(offset, false);
            offset += 2;
            const binData = buffer.subarray(offset, offset + dataLen);
            offset += dataLen;
            
            const pixels = new Array(pixelCount).fill(0);
            for (let b = 0; b < pixelCount; b++) {
              pixels[b] = b < binData.length ? Number(binData[b]) : 0;
            }
            font[charName] = pixels;
            fontWidths[charName] = charWidth;
          }

          const kerning = {};
          if (version === 12) {
            if (offset + 2 <= buffer.length) {
              const kernCount = view.getUint16(offset, false);
              offset += 2;
              for (let i = 0; i < kernCount; i++) {
                if (offset >= buffer.length) break;
                const pairLen = buffer[offset++];
                const pair = new TextDecoder().decode(buffer.subarray(offset, offset + pairLen));
                offset += pairLen;
                const kernOffset = view.getInt16(offset, false);
                offset += 2;
                kerning[pair] = kernOffset;
              }
            }
          }
          return { font, width, height, palette: finalPalette, fontWidths, kerning };
      }

      if (version === 10) {
          const width = buffer[offset++];
          const height = buffer[offset++];
          const pixelCount = width * height;
          const dataLenForCRC = buffer.length - 4;
          
          const palSize = buffer[offset++];
          const palette = [];
          for (let p=0; p<palSize; p++) {
            if (offset + 2 >= buffer.length) break;
            const r = buffer[offset++].toString(16).padStart(2, '0');
            const g = buffer[offset++].toString(16).padStart(2, '0');
            const b = buffer[offset++].toString(16).padStart(2, '0');
            palette.push(`#${r}${g}${b}`.toUpperCase());
          }
          const finalPalette = palette.length > 0 ? palette : null;

          if (offset + 2 > buffer.length) throw new Error("Unexpected end of binary data while reading glyph count");
          const glyphCount = view.getUint16(offset, false);
          offset += 2;
          
          const font = {};
          const fontWidths = {};
          for (let i = 0; i < glyphCount; i++) {
            if (offset >= buffer.length) break;
            const nameLen = buffer[offset++];
            if (offset + nameLen > buffer.length) break;
            const charName = new TextDecoder().decode(buffer.subarray(offset, offset + nameLen));
            offset += nameLen;
            if (offset >= buffer.length) break;
            const charWidth = buffer[offset++];
            if (offset + 2 > buffer.length) break;
            const dataLen = view.getUint16(offset, false);
            offset += 2;
            const binData = buffer.subarray(offset, offset + dataLen);
            offset += dataLen;
            
            const pixels = new Array(pixelCount).fill(0);
            for (let b = 0; b < pixelCount; b++) {
              // Ensure numeric color indices
              pixels[b] = b < binData.length ? Number(binData[b]) : 0;
            }
            font[charName] = pixels;
            fontWidths[charName] = charWidth;
          }
          return { font, width, height, palette: finalPalette, fontWidths };
      }
      
      if (version === 9) {
          const width = buffer[offset++];
          const height = buffer[offset++];
          const pixelCount = width * height;

          const dataLenForCRC = buffer.length - 4;
          const expectedCRC = view.getUint32(dataLenForCRC, false);
          const actualCRC = calculateCRC32(buffer.subarray(0, dataLenForCRC));
          if (expectedCRC !== actualCRC) console.warn("PXF V9 Checksum mismatch");

          const palSize = buffer[offset++];
          const palette = [];
          for (let p=0; p<palSize; p++) {
            const r = buffer[offset++].toString(16).padStart(2, '0');
            const g = buffer[offset++].toString(16).padStart(2, '0');
            const b = buffer[offset++].toString(16).padStart(2, '0');
            palette.push(`#${r}${g}${b}`);
          }

          const glyphCount = view.getUint16(offset, false);
          offset += 2;
          
          const font = {};
          for (let i = 0; i < glyphCount; i++) {
            const nameLen = buffer[offset++];
            const charName = new TextDecoder().decode(buffer.subarray(offset, offset + nameLen));
            offset += nameLen;
            const dataLen = view.getUint16(offset, false);
            offset += 2;
            const binData = buffer.subarray(offset, offset + dataLen);
            offset += dataLen;
            
            const pixels = new Array(pixelCount).fill(0);
            for (let b = 0; b < pixelCount; b++) {
              pixels[b] = b < binData.length ? binData[b] : 0;
            }
            font[charName] = pixels;
          }
          return { font, width, height, palette };
      }
      
      if (version === 7 || version === 8) {
        const width = buffer[offset++];
        const height = buffer[offset++];
        let palette = null;
        if (version === 8) {
          const palSize = buffer[offset++];
          palette = [];
          for (let p=0; p<palSize; p++) {
            const r = buffer[offset++].toString(16).padStart(2, '0');
            const g = buffer[offset++].toString(16).padStart(2, '0');
            const b = buffer[offset++].toString(16).padStart(2, '0');
            palette.push(`#${r}${g}${b}`);
          }
        }

        const glyphCount = view.getUint16(offset, false);
        offset += 2;
        
        const font = {};
        for (let i = 0; i < glyphCount; i++) {
          if (offset >= buffer.length) break;
          const nameLen = buffer[offset++];
          const charName = new TextDecoder().decode(buffer.subarray(offset, offset + nameLen));
          offset += nameLen;
          const dataLen = view.getUint16(offset, false);
          offset += 2;
          const binData = buffer.subarray(offset, offset + dataLen);
          offset += dataLen;
          
          const pixelCount = width * height;
          const pixels = new Array(pixelCount).fill(0);
          for (let b = 0; b < pixelCount; b++) {
            if (version === 7) pixels[b] = !!(binData[b >> 3] & (1 << (b & 7))) ? 1 : 0;
            else pixels[b] = binData[b];
          }
          font[charName] = pixels;
        }
        return { font, width, height, palette };
      }
    }

    offset = 0;
    const readStr = (len) => {
      const str = new TextDecoder().decode(buffer.subarray(offset, offset + len));
      offset += len;
      return str;
    };
    
    if (offset >= buffer.length) return null;
    const wLen = buffer[offset++];
    const width = parseInt(readStr(wLen), 10);
    const hLen = buffer[offset++];
    const height = parseInt(readStr(hLen), 10);
    
    if (isNaN(width) || isNaN(height)) return null;

    const font = {};
    while (offset < buffer.length) {
        const nameLen = buffer[offset++];
        if (nameLen === 0) break;
        const charName = readStr(nameLen);
        const dataLen = view.getUint16(offset, false);
        offset += 2;
        const binData = buffer.subarray(offset, offset + dataLen);
        offset += dataLen;
        
        const length = width * height;
        const res = new Array(length).fill(false);
        for (let i = 0; i < length; i++) {
          if ((i >> 3) < binData.length) res[i] = !!(binData[i >> 3] & (1 << (i & 7)));
        }
        if (charName) font[charName] = res;
    }
    return { font, width, height };
  } catch (e) {
    console.error("Binary decode failed", e);
    return null;
  }
}

/**
 * Build CPAL (palette) table binary.
 * Strictly compliant 12-byte Version 0 header.
 * Reference: https://docs.microsoft.com/en-us/typography/opentype/spec/cpal
 */
function buildCPALTable(palette) {
  const numEntries = palette.length;
  const numPalettes = 1;
  const headerSize = 12; 
  const paletteIndicesSize = numPalettes * 2;
  const colorRecordsSize = numEntries * 4;
  const totalSize = headerSize + paletteIndicesSize + colorRecordsSize;
  
  const buf = new Uint8Array(totalSize);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  
  dv.setUint16(0, 0, false);            // version
  dv.setUint16(2, numEntries, false);   // numPaletteEntries
  dv.setUint16(4, numPalettes, false);  // numPalettes
  dv.setUint16(6, numEntries, false);   // numColorRecords
  dv.setUint32(8, headerSize + paletteIndicesSize, false); // offset to colorRecordsArray
  
  // Palette indices
  for (let i = 0; i < numPalettes; i++) {
    dv.setUint16(12 + (i * 2), 0);
  }
  
  let off = headerSize + paletteIndicesSize;
  for (let i = 0; i < numEntries; i++) {
    const hex = palette[i] || '#000000';
    const r = parseInt(hex.slice(1, 3), 16) || 0;
    const g = parseInt(hex.slice(3, 5), 16) || 0;
    const b = parseInt(hex.slice(5, 7), 16) || 0;
    buf[off++] = b; buf[off++] = g; buf[off++] = r; buf[off++] = 0xFF;
  }
  return buf;
}

/**
 * Build COLR v0 table for maximum cross-platform compatibility.
 */
function buildCOLRTable(glyphsDataByIndex) {
  const sortedBaseIds = Object.keys(glyphsDataByIndex).map(Number).sort((a, b) => a - b);
  const numBaseGlyphs = sortedBaseIds.length;
  
  let totalLayers = 0;
  for (const id of sortedBaseIds) totalLayers += glyphsDataByIndex[id].length;

  const HEADER_SIZE = 14;
  const BASE_GLYPH_RECORDS_OFFSET = HEADER_SIZE;
  const baseGlyphRecordsSize = numBaseGlyphs * 6;
  const LAYER_RECORDS_OFFSET = BASE_GLYPH_RECORDS_OFFSET + baseGlyphRecordsSize;
  const layerRecordsSize = totalLayers * 4;
  
  const totalSize = LAYER_RECORDS_OFFSET + layerRecordsSize;
  const buf = new Uint8Array(totalSize);
  const dv = new DataView(buf.buffer);

  dv.setUint16(0, 0, false); // version 0
  dv.setUint16(2, numBaseGlyphs, false);
  dv.setUint32(4, BASE_GLYPH_RECORDS_OFFSET, false);
  dv.setUint32(8, LAYER_RECORDS_OFFSET, false);
  dv.setUint16(12, totalLayers, false);

  let currentLayerIdx = 0;
  for (let i = 0; i < numBaseGlyphs; i++) {
    const baseId = sortedBaseIds[i];
    const layers = glyphsDataByIndex[baseId];
    const off = BASE_GLYPH_RECORDS_OFFSET + i * 6;
    
    dv.setUint16(off, baseId);
    dv.setUint16(off + 2, currentLayerIdx);
    dv.setUint16(off + 4, layers.length);
    
    for (let j = 0; j < layers.length; j++) {
      const layerOff = LAYER_RECORDS_OFFSET + (currentLayerIdx + j) * 4;
      dv.setUint16(layerOff, layers[j].glyphID, false);
      dv.setUint16(layerOff + 2, Math.min(65535, layers[j].paletteIndex), false);
    }
    currentLayerIdx += layers.length;
  }
  return buf;
}

/**
 * Build SVG table for OpenType-SVG support.
 */
function buildSVGTable(glyphSVGs) {
  // FIX 4: Per OpenType spec, SVGDocumentIndexEntry.svgDocOffset is relative to
  // the start of the SVGDocIndex (i.e. indexStartOffset), NOT relative to the
  // buffer start. Previously, currentDocOffset was computed from 0 (absolute),
  // then entry.offset - indexStartOffset was stored — making every offset 10 bytes
  // too large and causing renderers to read garbage, falling back to black outlines.
  //
  // Fix: compute offsets relative to indexStartOffset throughout, store them directly,
  // and use (indexStartOffset + entry.offset) only when placing bytes in the buffer.
  //
  // SVG table header layout (10 bytes):
  //   version           uint16  = 0          (offset 0)
  //   offsetToSVGDocIndex uint32 = 10        (offset 2) — points just past the 4-byte reserved field
  //   reserved          uint32  = 0          (offset 6)
  // SVGDocIndex layout (at offset 10):
  //   numEntries        uint16               (offset 0 relative to indexStartOffset)
  //   SVGDocumentIndexEntry[numEntries]:     (offset 2 relative to indexStartOffset)
  //     startGlyphID    uint16
  //     endGlyphID      uint16
  //     svgDocOffset    uint32  <- relative to indexStartOffset (start of SVGDocIndex)
  //     svgDocLength    uint32

  const sortedIds = Object.keys(glyphSVGs).map(Number).sort((a,b) => a-b);
  const entries = [];

  const indexStartOffset = 10;           // SVG table header is 10 bytes
  const indexEntriesStart = 2;           // numEntries uint16 = 2 bytes before first entry
  // Compute initial doc offset relative to indexStartOffset
  let currentDocOffset = indexEntriesStart + (sortedIds.length * 12);

  const encoder = new TextEncoder();

  for (const id of sortedIds) {
    const rawSvg = `<?xml version="1.0" encoding="UTF-8"?>\n` + glyphSVGs[id];
    const content = encoder.encode(rawSvg);
    currentDocOffset = (currentDocOffset + 3) & ~3; // 4-byte align
    entries.push({ id, content, offset: currentDocOffset }); // offset relative to indexStartOffset
    currentDocOffset += content.length;
  }

  const totalLength = (indexStartOffset + currentDocOffset + 3) & ~3;
  const buf = new Uint8Array(totalLength);
  const dv = new DataView(buf.buffer);

  // SVG table header
  dv.setUint16(0, 0);                    // version = 0
  dv.setUint32(2, indexStartOffset);     // offsetToSVGDocIndex
  dv.setUint32(6, 0);                    // reserved

  // SVGDocIndex header
  dv.setUint16(indexStartOffset, entries.length); // numEntries

  // SVGDocumentIndexEntries and document data
  let entryOff = indexStartOffset + indexEntriesStart;
  for (const entry of entries) {
    dv.setUint16(entryOff,     entry.id, false); // startGlyphID
    dv.setUint16(entryOff + 2, entry.id, false); // endGlyphID
    dv.setUint32(entryOff + 4, entry.offset, false);         // svgDocOffset (relative to indexStartOffset)
    dv.setUint32(entryOff + 8, entry.content.length, false); // svgDocLength
    buf.set(entry.content, indexStartOffset + entry.offset); // absolute position in buffer
    entryOff += 12;
  }

  return buf;
}

/**
 * Standalone WOFF (v1) Encoder
 */
export function createWoff1(sfntBuffer) {
  if (typeof pako === 'undefined') throw new Error('Pako required for WOFF1');
  const view = new DataView(sfntBuffer.buffer, sfntBuffer.byteOffset, sfntBuffer.byteLength);
  const numTables = view.getUint16(4);
  const totalSfntSize = sfntBuffer.byteLength;
  
  const header = new Uint8Array(44);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, 0x774F4646); // 'wOFF'
  hv.setUint32(4, view.getUint32(0)); // flavor
  hv.setUint16(12, numTables);
  hv.setUint16(14, 0); // reserved
  hv.setUint32(16, totalSfntSize);
  hv.setUint16(20, 1); // major
  hv.setUint16(22, 0); // minor
  
  const tables = [];
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = String.fromCharCode(sfntBuffer[off], sfntBuffer[off+1], sfntBuffer[off+2], sfntBuffer[off+3]);
    const offset = view.getUint32(off + 8);
    const length = view.getUint32(off + 12);
    const origData = sfntBuffer.subarray(offset, offset + length);
    const compressedData = pako.deflate(origData);
    const compLen = compressedData.length < length ? compressedData.length : length;
    tables.push({ tag, length, compLen, data: compressedData.length < length ? compressedData : origData, checkSum: view.getUint32(off + 4) });
  }

  let tableDirSize = numTables * 20;
  let currentOffset = 44 + tableDirSize;
  const outTables = [];
  const dirBuf = new Uint8Array(tableDirSize);
  const dv = new DataView(dirBuf.buffer);
  
  tables.forEach((t, i) => {
    for (let j = 0; j < 4; j++) dirBuf[i*20 + j] = t.tag.charCodeAt(j);
    dv.setUint32(i*20 + 4, currentOffset, false);
    dv.setUint32(i*20 + 8, t.compLen, false);
    dv.setUint32(i*20 + 12, t.length, false);
    dv.setUint32(i*20 + 16, t.checkSum, false);
    outTables.push(t.data);
    const padded = (t.data.length + 3) & ~3;
    currentOffset += padded;
  });

  const final = new Uint8Array(currentOffset);
  final.set(header, 0);
  final.set(dirBuf, 44);
  hv.setUint32(8, currentOffset, false); // total size
  
  let writeOff = 44 + tableDirSize;
  outTables.forEach(data => {
    final.set(data, writeOff);
    writeOff += (data.length + 3) & ~3;
  });
  
  return final;
}

/**
 * Standalone SBIX (Bitmap) Encoder
 */
export function buildSBIXTable(glyphPNGs, numGlyphs) {
  // FIX 3: Correct sbix table layout per OpenType spec.
  //
  // Table header layout:
  //   Offset 0:  version      (uint16) = 1
  //   Offset 2:  flags        (uint16) = 1  (bit 0 set = glyphs have sbix data)
  //   Offset 4:  numStrikes   (uint32) = 1
  //   Offset 8:  strikeOffset (uint32) = 12  <- one uint32 per strike pointing to strike data.
  //                                            Previously missing: strike was placed at offset 8,
  //                                            colliding with this required pointer array.
  //
  // Strike layout (starts at offset 12):
  //   Offset 0:  ppem (uint16), ppi (uint16)
  //   Offset 4+: glyphDataOffsets[numGlyphs+1] (uint32[]) relative to strike start
  //   After:     glyph data records

  const sortedIds = Object.keys(glyphPNGs).map(Number).sort((a,b) => a-b);
  const maxId = Math.max(numGlyphs - 1, ...sortedIds, 0);

  // Strike internal layout sizes
  const strikeHeaderSize = 4;                 // ppem (2) + ppi (2)
  const glyphOffsetsSize = (maxId + 2) * 4;  // (numGlyphs + 1) uint32 offsets

  // Build glyph data chunks; compute per-glyph offsets relative to strike start
  let currentGlyphDataOffset = strikeHeaderSize + glyphOffsetsSize;
  const glyphChunks = [];
  const offsets = new Uint32Array(maxId + 2);

  for (let i = 0; i <= maxId; i++) {
    offsets[i] = currentGlyphDataOffset;
    const png = glyphPNGs[i];
    if (png) {
      const chunk = new Uint8Array(8 + png.length);
      const dv = new DataView(chunk.buffer);
      dv.setInt16(0, 0);            // originOffsetX
      dv.setInt16(2, 0);            // originOffsetY
      dv.setUint32(4, 0x706e6720); // graphicType = 'png '
      chunk.set(png, 8);
      glyphChunks.push(chunk);
      currentGlyphDataOffset += chunk.length;
    }
  }
  offsets[maxId + 1] = currentGlyphDataOffset; // sentinel end offset

  const strikeSize = currentGlyphDataOffset;

  // Table header: version(2) + flags(2) + numStrikes(4) + strikeOffset[0](4) = 12 bytes
  const TABLE_HEADER_SIZE = 12;
  const buf = new Uint8Array(TABLE_HEADER_SIZE + strikeSize);
  const dv = new DataView(buf.buffer);

  // Table header
  dv.setUint16(0, 1);                  // version = 1
  dv.setUint16(2, 1);                  // flags = 1 (bit 0: glyphs have sbix data; was incorrectly 0)
  dv.setUint32(4, 1);                  // numStrikes = 1
  dv.setUint32(8, TABLE_HEADER_SIZE);  // strikeOffset[0]: strike starts right after table header

  // Strike header
  const strikeOff = TABLE_HEADER_SIZE;
  dv.setUint16(strikeOff,     72); // ppem
  dv.setUint16(strikeOff + 2, 72); // ppi (resolution)

  // Glyph data offsets (relative to strike start)
  let offPos = strikeOff + strikeHeaderSize;
  for (let i = 0; i < offsets.length; i++) {
    dv.setUint32(offPos, offsets[i], false);
    offPos += 4;
  }

  // Glyph data records
  let dataPos = strikeOff + strikeHeaderSize + glyphOffsetsSize;
  glyphChunks.forEach(c => {
    buf.set(c, dataPos);
    dataPos += c.length;
  });

  return buf;
}

/**
 * Advanced GPOS table builder (Pair Adjustment Positioning Format 1)
 * Constructing a functional kerning table for pixel fonts.
 */
function buildGPOSTable(kerning, charset, scale) {
  const pairs = Object.keys(kerning);
  if (pairs.length === 0) return new Uint8Array(0);

  // Group pairs by first character to build PairSets
  const grouped = {};
  pairs.forEach(p => {
    const first = p[0];
    const second = p[1];
    if (!grouped[first]) grouped[first] = [];
    grouped[first].push({ char: second, offset: kerning[p] });
  });

  const firstChars = Object.keys(grouped).sort();
  const numPairSets = firstChars.length;

  // 1. ScriptList (points to 'kern' feature)
  const scriptList = new Uint8Array([
    0, 1,                   // ScriptCount
    100, 102, 108, 116,     // ScriptTag: 'dflt'
    0, 10,                  // ScriptOffset
    0, 0,                   // DefaultLangSys Offset (rel to Script)
    0, 0, 0, 1,             // FeatureIndexCount + Index 0
    0, 0                    // LookupCount
  ]);

  // 2. FeatureList
  const featureList = new Uint8Array([
    0, 1,                   // FeatureCount
    107, 101, 114, 110,     // FeatureTag: 'kern'
    0, 8,                   // FeatureOffset
    0, 0,                   // FeatureParams Offset
    0, 1,                   // LookupCount
    0, 0                    // LookupListIndex 0
  ]);

  // 3. LookupList & PairPos SubTable
  // This is a simplified Format 1. We map unicode characters to their GID.
  // OTF generation logic assumes GID = Index in glyphs array.
  // For simplicity, we use the character's relative position in the charset + 1 (since .notdef is 0).

  const getGID = (ch) => charset.indexOf(ch) + 1;

  // Build PairSets
  const pairSetOffsets = new Uint16Array(numPairSets);
  const pairSetDatas = [];
  let currentPairSetOffset = 10 + (numPairSets * 2); // Coverage(Offset) + ValueFormat1 + ValueFormat2 + Count + Offsets[]

  firstChars.forEach((first, i) => {
    const targets = grouped[first];
    const pairValueRecords = [];
    targets.forEach(t => {
      const gid2 = getGID(t.char);
      if (gid2 > 0) {
        const buf = new Uint8Array(4);
        new DataView(buf.buffer).setUint16(0, gid2);
        new DataView(buf.buffer).setInt16(2, Math.round(t.offset * scale));
        pairValueRecords.push(buf);
      }
    });

    const setBuf = new Uint8Array(2 + pairValueRecords.length * 4);
    new DataView(setBuf.buffer).setUint16(0, pairValueRecords.length);
    pairValueRecords.forEach((r, j) => setBuf.set(r, 2 + j * 4));
    
    pairSetOffsets[i] = currentPairSetOffset;
    pairSetDatas.push(setBuf);
    currentPairSetOffset += setBuf.length;
  });

  // Coverage Table
  const coverage = new Uint8Array(4 + numPairSets * 2);
  new DataView(coverage.buffer).setUint16(0, 1); // Format 1
  new DataView(coverage.buffer).setUint16(2, numPairSets);
  firstChars.forEach((ch, i) => new DataView(coverage.buffer).setUint16(4 + i * 2, getGID(ch)));

  // Combine into SubTable
  const subTableSize = currentPairSetOffset + coverage.length;
  const subTable = new Uint8Array(subTableSize);
  const sdv = new DataView(subTable.buffer);
  sdv.setUint16(0, 1); // PosFormat
  sdv.setUint16(2, currentPairSetOffset); // CoverageOffset
  sdv.setUint16(4, 0x0004); // ValueFormat1 (XAdvance only)
  sdv.setUint16(6, 0x0000); // ValueFormat2 (None)
  sdv.setUint16(8, numPairSets);
  pairSetOffsets.forEach((off, i) => sdv.setUint16(10 + i * 2, off));
  let writeOff = 10 + numPairSets * 2;
  pairSetDatas.forEach(d => { subTable.set(d, writeOff); writeOff += d.length; });
  subTable.set(coverage, currentPairSetOffset);

  // LookupList
  const lookupList = new Uint8Array(6 + subTable.length);
  new DataView(lookupList.buffer).setUint16(0, 1); // LookupCount
  new DataView(lookupList.buffer).setUint16(2, 6); // LookupOffset
  new DataView(lookupList.buffer).setUint16(6, 2); // LookupType 2 (Pair Adjustment)
  new DataView(lookupList.buffer).setUint16(8, 0); // LookupFlag
  new DataView(lookupList.buffer).setUint16(10, 1); // SubTableCount
  new DataView(lookupList.buffer).setUint16(12, 8); // SubTableOffset
  lookupList.set(subTable, 14);

  // GPOS Header
  const header = new Uint8Array(10);
  new DataView(header.buffer).setUint32(0, 0x00010000); // Version 1.0
  new DataView(header.buffer).setUint16(4, 10); // ScriptList
  new DataView(header.buffer).setUint16(6, 10 + scriptList.length); // FeatureList
  new DataView(header.buffer).setUint16(8, 10 + scriptList.length + featureList.length); // LookupList

  const final = new Uint8Array(header.length + scriptList.length + featureList.length + lookupList.length);
  final.set(header, 0);
  final.set(scriptList, 10);
  final.set(featureList, 10 + scriptList.length);
  final.set(lookupList, 10 + scriptList.length + featureList.length);
  return final;
}

export function buildFontBuffer(fontData, gridW, gridH, familyName = 'PixelFont', fontWidths = {}, palette = [], includeColor = true, baseline = null, metadata = {}, kerning = {}, pixelAspectRatio = 1.0, outputFormat = 'otf') {
  try {
    const ot = window.opentype || (typeof opentype !== 'undefined' ? opentype : null);
    if (!ot) throw new Error('opentype.js not loaded');
    
    const flat = fontData ? Object.fromEntries(Object.entries(fontData).filter(([k]) => k !== '_metadata' && k !== '_is_packed')) : {};
    
    const unitsPerEm = 2048;
    const yScale = unitsPerEm / gridH;
    // Phase 8.2: Adjust X scale for true non-square pixel support in exported curves
    const xScale = yScale * pixelAspectRatio;
    
    // Baseline logic: y-offset relative to the defined baseline row
    const bRow = baseline !== null ? baseline : (gridH - 1);
    const ascender = Math.round((bRow + 1) * yScale);
    const descender = ascender - unitsPerEm;

    const unitsPerEmValue = unitsPerEm; 

    const patternCache = new Map();
    const getPatternKey = (pixels, startX, startY, width, height, targetColor = null, isSilhouette = false) => {
        let s = `${width}x${height}_`;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const idx = (startY + y) * gridW + (startX + x);
                const val = pixels[idx];
                const match = isSilhouette ? (val !== 0) : (val === targetColor);
                s += match ? '1' : '0';
            }
        }
        return s;
    };

    const addMergedRectsToPath = (path, pixels, targetColor, gw, gh, cw, isSilhouette = false) => {
      const visited = new Set();
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < cw; x++) {
          const idx = y * gw + x;
          const pixelVal = pixels[idx];
          const isMatch = isSilhouette ? (pixelVal !== 0) : (pixelVal === targetColor);

          if (isMatch && !visited.has(idx)) {
            let w = 1;
            while (x + w < cw) {
              const nextIdx = y * gw + (x + w);
              if (visited.has(nextIdx)) break;
              const nextVal = pixels[nextIdx];
              const match = isSilhouette ? (nextVal !== 0) : (nextVal === targetColor);
              if (match) w++; else break;
            }
            
            let h = 1;
            while (y + h < gh) {
              let rowMatch = true;
              for (let i = 0; i < w; i++) {
                const nextRowIdx = (y + h) * gw + (x + i);
                const nextRowVal = pixels[nextRowIdx];
                const pixelMatch = isSilhouette ? (nextRowVal !== 0) : (nextRowVal === targetColor);
                if (!pixelMatch || visited.has(nextRowIdx)) { rowMatch = false; break; }
              }
              if (!rowMatch) break;
              h++;
            }

            for (let dy = 0; dy < h; dy++) {
              for (let dx = 0; dx < w; dx++) visited.add((y + dy) * gw + (x + dx));
            }

            const x0 = Math.round(x * xScale);
            const x1 = Math.round((x + w) * xScale);
            const y0 = Math.round(ascender - y * yScale);
            const y1 = Math.round(ascender - (y + h) * yScale);
            
            path.moveTo(x0, y1); 
            path.lineTo(x1, y1); 
            path.lineTo(x1, y0); 
            path.lineTo(x0, y0); 
            path.closePath();
          }
        }
      }
    };

    const glyphs = [new ot.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 600, path: new ot.Path() })];
    const baseGlyphs = [];
    const layerGlyphs = [];
    const baseToLayersRaw = [];
    
    let hasAnyColor = false;
    const chars = Array.from(new Set([
      ...getCodePointList(CHARSET),
      ...Object.keys(flat).filter(key => !key.startsWith('_') && Array.isArray(flat[key]))
    ]));

    const deduplicatedGlyphLib = new Map();

    chars.forEach((ch) => {
      const pat = flat[ch] || new Array(gridW * gridH).fill(0);
      const charWidth = fontWidths[ch] || gridW;
      const charCode = ch.codePointAt(0);
      const safeChName = `uni${charCode.toString(16).padStart(4, '0')}`;
      const colorsInChar = new Set();
      
      for (let y = 0; y < gridH; y++) {
        for (let x = 0; x < charWidth; x++) {
          const val = pat[y * gridW + x];
          if (val) colorsInChar.add(val);
        }
      }

      const silhouetteKey = getPatternKey(pat, 0, 0, charWidth, gridH, null, true);
      let baseGlyphTemplate = deduplicatedGlyphLib.get(silhouetteKey);
      if (!baseGlyphTemplate) {
          const baseAlphaPath = new ot.Path();
          addMergedRectsToPath(baseAlphaPath, pat, null, gridW, gridH, charWidth, true);
          baseGlyphTemplate = new ot.Glyph({
              name: `tmpl_base_${deduplicatedGlyphLib.size}`,
              path: baseAlphaPath
          });
          deduplicatedGlyphLib.set(silhouetteKey, baseGlyphTemplate);
      }

      const baseGlyph = new ot.Glyph({
        name: safeChName, 
        unicode: charCode,
        advanceWidth: Math.round(charWidth * xScale), 
        path: baseGlyphTemplate.path
      });
      baseGlyphs.push(baseGlyph);

      if (includeColor && colorsInChar.size > 0) {
        hasAnyColor = true;
        const colorLayers = [];
        const sortedColors = Array.from(colorsInChar).sort((a,b) => a-b);
        
        sortedColors.forEach(colorIdx => {
          const colorKey = getPatternKey(pat, 0, 0, charWidth, gridH, colorIdx, false);
          let layerTemplate = deduplicatedGlyphLib.get(colorKey);
          if (!layerTemplate) {
              const layerPath = new ot.Path();
              addMergedRectsToPath(layerPath, pat, colorIdx, gridW, gridH, charWidth);
              layerTemplate = new ot.Glyph({
                  name: `tmpl_color_${deduplicatedGlyphLib.size}`,
                  path: layerPath
              });
              deduplicatedGlyphLib.set(colorKey, layerTemplate);
          }

          const layerGlyph = new ot.Glyph({
            name: `${safeChName}_c${colorIdx}`,
            advanceWidth: Math.round(charWidth * xScale),
            path: layerTemplate.path
          });
          layerGlyphs.push(layerGlyph);
          colorLayers.push({ layerGlyphRef: layerGlyph, colorIdx });
        });

        // FIX 1: Store charRef (the actual baseGlyph object) on the entry so we can
        // resolve its true index in the glyphs[] array later, rather than assuming
        // positional equivalence between baseToLayersRaw and baseGlyphs.
        baseToLayersRaw.push({ charName: safeChName, colorLayers, rawPattern: pat, charWidth, charRef: baseGlyph });
      }
    });

    if (includeColor) {
      glyphs.push(...baseGlyphs, ...layerGlyphs);
    } else {
      glyphs.push(...baseGlyphs);
    }

    const fontOptions = { 
      familyName, 
      styleName: 'Regular', 
      unitsPerEm, 
      ascender, 
      descender, 
      glyphs 
    };

    // Phase 9.2: Map metadata to OpenType names
    if (metadata) {
      if (metadata.copyright) fontOptions.copyright = metadata.copyright;
      if (metadata.designer) fontOptions.designer = metadata.designer;
      if (metadata.designerURL) fontOptions.designerURL = metadata.designerURL;
      if (metadata.licenseURL) fontOptions.licenseURL = metadata.licenseURL;
    }

    const font = new ot.Font(fontOptions);
    
    if (font.tables.os2) {
      font.tables.os2.sTypoAscender = ascender;
      font.tables.os2.sTypoDescender = descender;
      font.tables.os2.sTypoLineGap = 0;
      font.tables.os2.usWinAscent = ascender + 50;
      font.tables.os2.usWinDescent = Math.abs(descender) + 50;
      font.tables.os2.fsSelection = 0x00C0; 
      font.tables.os2.ulUnicodeRange1 = 0x80000001; 
      font.tables.os2.achVendID = 'WBSM';
    }
    if (font.tables.hhea) {
      font.tables.hhea.ascender = ascender;
      font.tables.hhea.descender = descender;
      font.tables.hhea.lineGap = 0;
    }

    const fontArrayBuffer = font.toArrayBuffer();
    if (!fontArrayBuffer || fontArrayBuffer.byteLength === 0) throw new Error('opentype.js empty buffer');
    
    let buffer = new Uint8Array(fontArrayBuffer);

    if (includeColor && palette && palette.length > 0) {
      try {
        const finalBaseToLayers = {};
        const finalGlyphSVGs = {};
        const finalGlyphPNGs = {};

        const canvas = document.createElement('canvas');
        canvas.width = gridW; canvas.height = gridH;
        const ctx = canvas.getContext('2d');

        const numBase = baseGlyphs.length;
        let layerCounter = 0;

        baseToLayersRaw.forEach((entry) => {
          // FIX 1: Resolve baseId from the actual position of charRef in the glyphs[]
          // array instead of using the forEach index. This correctly handles the case
          // where baseToLayersRaw only contains colored glyphs (a subset of all glyphs),
          // so positional indices would otherwise map to the wrong COLR base glyph IDs.
          const baseId = glyphs.indexOf(entry.charRef);
          if (baseId === -1) return; // safety guard: skip if glyph not found

          finalBaseToLayers[baseId] = entry.colorLayers.map(l => {
            const layerId = 1 + numBase + layerCounter;
            layerCounter++;

            // FIX 2: Subtract 1 from colorIdx when assigning paletteIndex.
            // Pixel values in the editor are 1-based (0 = transparent/background),
            // but CPAL color records are 0-indexed. Without this correction every
            // color maps to the wrong palette entry, typically rendering as black.
            return { glyphID: layerId, paletteIndex: l.colorIdx - 1 };
          });

          const advWidth = Math.round(entry.charWidth * xScale);

          // FIX 4: Pass the pre-computed unitsPerEmValue (always 2048) into
          // patternToSVG instead of letting it re-derive it via Math.round(scale*height),
          // which can produce a value other than 2048 due to floating-point rounding.
          finalGlyphSVGs[baseId] = patternToSVG(
            entry.rawPattern, entry.charWidth, gridH,
            palette, xScale, ascender, advWidth, unitsPerEmValue
          );

          ctx.clearRect(0,0,gridW,gridH);
          for(let y=0; y<gridH; y++) for(let x=0; x<entry.charWidth; x++) {
              const val = entry.rawPattern[y*gridW+x];
              // palette[0] is the transparent sentinel (#FF00FF); real colors start at palette[1].
              // Pixel values are 1-based (0 = transparent), so palette[val] correctly maps
              // pixel 1 → palette[1] (first real color). No offset needed.
              if(val) { ctx.fillStyle = palette[val]; ctx.fillRect(x,y,1,1); }
          }
          const b64 = canvas.toDataURL('image/png').split(',')[1];
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for(let j=0; j<bin.length; j++) bytes[j] = bin.charCodeAt(j);
          finalGlyphPNGs[baseId] = bytes;
        });

        let xMin = 0, yMin = descender, xMax = Math.round(gridW * xScale), yMax = ascender;
        chars.forEach(ch => {
          const cw = fontWidths[ch] || gridW;
          xMax = Math.max(xMax, Math.round(cw * xScale));
        });

        const headBounds = { xMin, yMin, xMax, yMax };

        if (hasAnyColor) {
          // palette[0] is the '#FF00FF' transparent sentinel. Real drawing colors start at
          // palette[1]. CPAL must be 0-indexed and paletteIndex = colorIdx - 1, so
          // CPAL record 0 must equal palette[1]. Strip the sentinel before writing.
          buffer = patchFontBuffer(buffer, 'CPAL', buildCPALTable(palette.slice(1)), headBounds);
          buffer = patchFontBuffer(buffer, 'COLR', buildCOLRTable(finalBaseToLayers), headBounds);
          if (Object.keys(finalGlyphSVGs).length > 0) {
            buffer = patchFontBuffer(buffer, 'SVG ', buildSVGTable(finalGlyphSVGs), headBounds);
          }
          if (Object.keys(finalGlyphPNGs).length > 0) {
            buffer = patchFontBuffer(buffer, 'sbix', buildSBIXTable(finalGlyphPNGs, glyphs.length), headBounds);
          }
          
          // Inject Kerning (Stub for now, full GPOS logic in progress)
          if (kerning && Object.keys(kerning).length > 0) {
            const gpos = buildGPOSTable(kerning, chars, xScale);
            if (gpos.length > 0) buffer = patchFontBuffer(buffer, 'GPOS', gpos, headBounds);
          }
        }
      } catch (patchErr) {
        logError('colorPatching', patchErr, false);
      }
    }
    return buffer;
  } catch (e) {
    logError('buildFontBuffer', e, false);
    return null;
  }
}

/**
 * Robustly patches a font buffer with a new table.
 */
function patchFontBuffer(buffer, tag, tableData, options = {}) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const numTables = view.getUint16(4);
  const tables = [];
  
  for (let i = 0; i < numTables; i++) {
    const offset = 12 + i * 16;
    const tTag = new TextDecoder().decode(buffer.subarray(offset, offset + 4));
    const tLen = view.getUint32(offset + 12);
    const tOff = view.getUint32(offset + 8);
    tables.push({ tag: tTag, data: new Uint8Array(buffer.subarray(tOff, tOff + tLen)) });
  }

  const existingIdx = tables.findIndex(t => t.tag === tag);
  if (existingIdx !== -1) tables.splice(existingIdx, 1);

  tables.push({ tag, data: tableData });
  tables.sort((a, b) => {
    for (let i = 0; i < 4; i++) {
      const ca = a.tag.charCodeAt(i) || 0;
      const cb = b.tag.charCodeAt(i) || 0;
      if (ca !== cb) return ca - cb;
    }
    return 0;
  });

  const newNumTables = tables.length;
  const tableDirSize = 12 + newNumTables * 16;
  let bodySize = 0;
  tables.forEach(t => bodySize += (t.data.length + 3) & ~3);

  const out = new Uint8Array(tableDirSize + bodySize);
  const outView = new DataView(out.buffer);
  
  out.set(buffer.subarray(0, 12));
  outView.setUint16(4, newNumTables);
  
  const searchRange = Math.pow(2, Math.floor(Math.log2(newNumTables))) * 16;
  const entrySelector = Math.floor(Math.log2(newNumTables));
  const rangeShift = newNumTables * 16 - searchRange;
  outView.setUint16(6, searchRange);
  outView.setUint16(8, entrySelector);
  outView.setUint16(10, rangeShift);

  let currentOffset = tableDirSize;
  tables.forEach((t, i) => {
    const entryOff = 12 + i * 16;
    for (let j = 0; j < 4; j++) out[entryOff + j] = t.tag.charCodeAt(j);
    outView.setUint32(entryOff + 8, currentOffset);
    outView.setUint32(entryOff + 12, t.data.length);
    
    out.set(t.data, currentOffset);
    
    if (t.tag === 'head') {
      outView.setUint32(currentOffset + 8, 0);
    }

    let sum = 0;
    const n = (t.data.length + 3) >> 2;
    for (let k = 0; k < n; k++) {
      const pos = currentOffset + k * 4;
      sum = (sum + outView.getUint32(pos)) >>> 0;
    }
    outView.setUint32(entryOff + 4, sum);

    currentOffset += (t.data.length + 3) & ~3;
  });

  const headIdx = tables.findIndex(t => t.tag === 'head');
  if (headIdx !== -1) {
    const headDirOff = 12 + headIdx * 16;
    const headOff = outView.getUint32(headDirOff + 8);
    
    outView.setUint32(headOff + 8, 0);
    
    if (options.yMin !== undefined) {
      outView.setInt16(headOff + 36, options.xMin || 0);
      outView.setInt16(headOff + 38, options.yMin);
      outView.setInt16(headOff + 40, options.xMax);
      outView.setInt16(headOff + 42, options.yMax);
    }
    
    let fileSum = 0;
    const nWords = out.length >> 2;
    for (let i = 0; i < nWords; i++) {
      fileSum = (fileSum + outView.getUint32(i * 4)) >>> 0;
    }
    
    const adjustment = (0xB1B0AFBA - fileSum) >>> 0;
    outView.setUint32(headOff + 8, adjustment);
  }

  return out;
}

let brotliPromise = null;

export async function createWoff2(sfntBuffer) {
  if (!sfntBuffer || sfntBuffer.byteLength === 0) return null;

  const view = new DataView(sfntBuffer.buffer, sfntBuffer.byteOffset, sfntBuffer.byteLength);
  const flavor = view.getUint32(0);
  const numTables = view.getUint16(4);
  const tables = [];
  
  for (let i = 0; i < numTables; i++) {
    const offset = 12 + i * 16;
    const tag = String.fromCharCode(sfntBuffer[offset], sfntBuffer[offset+1], sfntBuffer[offset+2], sfntBuffer[offset+3]);
    const checkSum = view.getUint32(offset + 4);
    const tableOffset = view.getUint32(offset + 8);
    const length = view.getUint32(offset + 12);
    const data = sfntBuffer.subarray(tableOffset, tableOffset + length);
    tables.push({ tag, checkSum, offset: tableOffset, length, data });
  }

  let newTables = [];
  let glyfT = null, locaT = null;
  for (const t of tables) {
    if (t.tag === 'glyf') glyfT = t;
    else if (t.tag === 'loca') locaT = t;
    else newTables.push(t);
  }
  if (glyfT) newTables.push(glyfT);
  if (locaT) newTables.push(locaT);

  // FIX 3: KNOWN_TAGS array reordered to match the W3C WOFF2 spec Table 3 exactly.
  // The index of each tag in this array is written as the flags byte in the WOFF2
  // table directory. An incorrect index causes the decoder to misidentify the table
  // tag entirely, silently discarding color tables (COLR=34, CPAL=35, SVG =36, sbix=37).
  const KNOWN_TAGS = [
    "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", // 0–7
    "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", // 8–15
    "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", // 16–23
    "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", // 24–31
    "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar",  // 32–39
    "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar",  // 40–47
    "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop",  // 48–55
    "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"           // 56–62
  ];

  function writeBase128(val) {
    const out = [];
    let v = val;
    out.push(v & 0x7f);
    v >>>= 7;
    while (v > 0) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    return new Uint8Array(out.reverse());
  }

  let tableDirParts = [];
  let totalDataLength = 0;
  
  for (const t of newTables) {
    const knownIdx = KNOWN_TAGS.indexOf(t.tag);
    let flags = knownIdx !== -1 ? knownIdx : 63;
    
    if (t.tag === 'glyf' || t.tag === 'loca') {
      flags |= 0xC0;
    }
    
    tableDirParts.push(new Uint8Array([flags]));
    if ((flags & 0x3F) === 63) {
      const tagBytes = new Uint8Array(4);
      for (let i = 0; i < 4; i++) tagBytes[i] = t.tag.charCodeAt(i);
      tableDirParts.push(tagBytes);
    }
    tableDirParts.push(writeBase128(t.length));
    totalDataLength += t.length;
  }
  
  const uncompressedData = new Uint8Array(totalDataLength);
  let dataOffset = 0;
  for (const t of newTables) {
    uncompressedData.set(t.data, dataOffset);
    dataOffset += t.length;
  }
  
  let compressedData;
  try {
    if (!brotliPromise) {
      brotliPromise = import('https://esm.sh/brotli-wasm@3.0.1').then(m => (m.default || m)());
    }
    const brotli = await brotliPromise;
    compressedData = brotli.compress(uncompressedData);
  } catch (err) {
    console.warn("brotli-wasm failed, falling back to uncompressed stream", err);
    compressedData = brotliUncompressed(uncompressedData);
  }
  
  const header = new Uint8Array(48);
  const hv = new DataView(header.buffer);
  
  hv.setUint32(0, 0x774F4632); // 'wOF2'
  hv.setUint32(4, flavor);
  hv.setUint16(12, newTables.length);
  hv.setUint16(14, 0); // reserved
  let trueSfntSize = 12 + (newTables.length * 16);
  for (const t of newTables) {
    trueSfntSize += (t.length + 3) & ~3;
  }
  hv.setUint32(16, trueSfntSize);
  hv.setUint32(20, compressedData.byteLength);
  hv.setUint16(24, 1); // major
  hv.setUint16(26, 0); // minor
  hv.setUint32(28, 0); // metaOffset
  hv.setUint32(32, 0); // metaLength
  hv.setUint32(36, 0); // metaOrigLength
  hv.setUint32(40, 0); // privOffset
  hv.setUint32(44, 0); // privLength
  
  let tableDirSize = tableDirParts.reduce((acc, p) => acc + p.length, 0);
  const totalLength = 48 + tableDirSize + compressedData.byteLength;
  const paddingLength = (4 - (totalLength % 4)) % 4;
  hv.setUint32(8, totalLength + paddingLength);
  
  const woff2File = new Uint8Array(totalLength + paddingLength);
  woff2File.set(header, 0);
  let woff2Offset = 48;
  for (const part of tableDirParts) {
    woff2File.set(part, woff2Offset);
    woff2Offset += part.length;
  }
  woff2File.set(compressedData, woff2Offset);
  
  return woff2File;
}

/**
 * Builds an OpenType Font object from font data (legacy wrapper)
 */
export function buildOpentypeFontFromData(fontData, gridW, gridH, familyName = 'PixelFont', fontWidths = {}, baseline = null) {
  const buf = buildFontBuffer(fontData, gridW, gridH, familyName, fontWidths, [], false, baseline);
  return opentype.parse(buf.buffer);
}

/**
 * Optimizes a grid of pixels into a set of rects grouped by color
 */
function getOptimizedRects(pixels, width, height) {
    const rectsByColor = {};
    const visited = new Set();

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            const colorIdx = pixels[idx];
            if (colorIdx === 0 || colorIdx === false || visited.has(idx)) continue;

            let w = 1;
            while (x + w < width && pixels[y * width + (x + w)] === colorIdx && !visited.has(y * width + (x + w))) {
                w++;
            }

            let h = 1;
            while (y + h < height) {
                let match = true;
                for (let i = 0; i < w; i++) {
                    if (pixels[(y + h) * width + (x + i)] !== colorIdx || visited.has((y + h) * width + (x + i))) {
                        match = false;
                        break;
                    }
                }
                if (!match) break;
                h++;
            }

            for (let dy = 0; dy < h; dy++) {
                for (let dx = 0; dx < w; dx++) {
                    visited.add((y + dy) * width + (x + dx));
                }
            }

            if (!rectsByColor[colorIdx]) rectsByColor[colorIdx] = [];
            rectsByColor[colorIdx].push({ x, y, w, h });
        }
    }
    return rectsByColor;
}

/**
 * Generates an SVG string for a single pattern.
 * FIX 4: Accepts an explicit unitsPerEmValue parameter so the SVG table viewBox
 * height is always exactly 2048, preventing glyph clipping on platforms that
 * enforce strict viewBox bounds. Falls back to Math.round(fontScale * height)
 * only when called from non-font contexts (normal SVG export path).
 */
export function patternToSVG(pattern, width, height, palette, fontScale = null, fontAscender = null, advWidth = null, unitsPerEmValue = null) {
    const rectsByColor = getOptimizedRects(pattern, width, height);
    let svg = '';
    
    if (fontScale !== null && fontAscender !== null) {
        // FIX 4: Use the passed-in unitsPerEmValue if provided; otherwise fall back
        // to deriving it from scale * height (for any legacy callers that omit it).
        const emHeight = unitsPerEmValue !== null ? unitsPerEmValue : Math.round(fontScale * height);
        const viewBox = advWidth !== null ? `viewBox="0 -${fontAscender} ${advWidth} ${emHeight}"` : '';
        svg = `<svg xmlns="http://www.w3.org/2000/svg" ${viewBox}>`;
        for (const [colorIdx, rects] of Object.entries(rectsByColor)) {
            const color = palette[colorIdx] || '#000';
            svg += `<path fill="${color}" d="`;
            for (const r of rects) {
                const x = Math.round(r.x * fontScale);
                const y = Math.round((r.y * fontScale) - fontAscender);
                const w = Math.round((r.x + r.w) * fontScale) - x;
                const h = Math.round(((r.y + r.h) * fontScale) - fontAscender) - y;
                svg += `M${x},${y}h${w}v${h}h-${w}z `;
            }
            svg += `" />`;
        }
        svg += `</svg>`;
        return svg;
    }
    
    // Normal SVG export (Y points down)
    svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">`;
    for (const [colorIdx, rects] of Object.entries(rectsByColor)) {
        const color = palette[colorIdx] || '#000';
        svg += `<g fill="${color}">`;
        for (const r of rects) {
            svg += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" />`;
        }
        svg += `</g>`;
    }
    svg += `</svg>`;
    return svg;
}

/**
 * Generates an SVG character map for a full font
 */
export function fontToSVGMap(font, width, height, palette, fontWidths = {}) {
    const defaultCharset = typeof CHARSET !== 'undefined'
      ? CHARSET
      : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:'\"";
    const allChars = Array.from(new Set([
      ...getCodePointList(defaultCharset),
      ...Object.keys(font || {}).filter(key => !key.startsWith('_'))
    ]));
    const cols = 16;
    const rows = Math.ceil(allChars.length / cols);
    const fullW = cols * width;
    const fullH = rows * height;

    let svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${fullW}" height="${fullH}" viewBox="0 0 ${fullW} ${fullH}" shape-rendering="crispEdges">`;
    allChars.forEach((char, i) => {
        const pat = font[char];
        if (!pat) return;
        const xOff = (i % cols) * width;
        const yOff = Math.floor(i / cols) * height;
        const rectsByColor = getOptimizedRects(pat, width, height);
        
        for (const [colorIdx, rects] of Object.entries(rectsByColor)) {
            const color = palette[colorIdx] || '#000';
            svg += `<g transform="translate(${xOff}, ${yOff})" fill="${color}">`;
            for (const r of rects) {
                svg += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" />`;
            }
            svg += `</g>`;
        }
    });
    svg += `</svg>`;
    return svg;
}

/**
 * Generates an SVG for text preview
 */
export function textToSVG(text, font, width, height, palette, charSp, lineSp, wordSp, fontWidths = {}) {
    const initialLines = text.split('\\n');
    let totalMaxW = 0;
    let yPos = 0;
    const linesData = [];

    for (const line of initialLines) {
        let xPos = 0;
        const glyphsInLine = [];
        const words = line.split(' ');
        
        for (let i = 0; i < words.length; i++) {
            const word = words[i];
            for (const ch of word) {
                const pat = font[ch];
                const cw = fontWidths[ch] || width;
                if (pat) {
                    glyphsInLine.push({ char: ch, x: xPos, y: yPos, pat, cw });
                    xPos += cw + charSp;
                }
            }
            if (i < words.length - 1) xPos += wordSp;
        }
        totalMaxW = Math.max(totalMaxW, xPos);
        linesData.push(glyphsInLine);
        yPos += height + lineSp;
    }

    let svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${totalMaxW}" height="${yPos}" viewBox="0 0 ${totalMaxW} ${yPos}" shape-rendering="crispEdges">`;
    for (const line of linesData) {
        for (const g of line) {
            const rectsByColor = getOptimizedRects(g.pat, width, height);
            for (const [colorIdx, rects] of Object.entries(rectsByColor)) {
                const color = palette[colorIdx] || '#000';
                svg += `<g transform="translate(${g.x}, ${g.y})" fill="${color}">`;
                for (const r of rects) {
                    if (r.x < g.cw) {
                        const drawW = Math.min(r.w, g.cw - r.x);
                        svg += `<rect x="${r.x}" y="${r.y}" width="${drawW}" height="${r.h}" />`;
                    }
                }
                svg += `</g>`;
            }
        }
    }
    svg += `</svg>`;
    return svg;
}
