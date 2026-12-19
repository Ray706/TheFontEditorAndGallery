/**
 * In-browser Test Runner
 */
import { assert } from './assertions.js';
import * as Codec from '../utils/codec.js';
import * as TransformOps from '../editor/transform-ops.js';
import * as GalleryService from '../gallery/service.js';
import { CHARSET, PALETTES } from '../../constants.js';
import { formatCodePoint, isPrivateUseCodePoint, parsePrivateUseInput } from '../utils/unicode.js';

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

// --- CODEC TESTS ---
test('Codec: CRC32 Consistency', () => {
  const data = new Uint8Array([1, 2, 3, 4, 5]);
  const crc1 = Codec.calculateCRC32(data);
  const crc2 = Codec.calculateCRC32(data);
  assert.equal(crc1, crc2, "CRC32 should be deterministic");
  assert.ok(crc1 !== 0, "CRC32 should not be zero for non-empty data");
});

test('Codec: Round-trip Binary (1-bit)', () => {
  const width = 8, height = 8;
  const font = { 'A': new Array(64).fill(0).map(() => Math.random() > 0.5 ? 1 : 0) };
  const bin = Codec.fontToBinary(font, width, height, PALETTES.pico8);
  const result = Codec.binaryToFont(bin);
  
  assert.ok(result, "Result should exist");
  assert.equal(result.width, width, "Width should match");
  assert.deepEqual(result.font['A'], font['A'], "Glyph data should be identical");
});

test('Codec: Round-trip Binary (Multi-color)', () => {
  const width = 4, height = 4;
  const font = { 'V': [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] };
  const bin = Codec.fontToBinary(font, width, height, PALETTES.vga);
  const result = Codec.binaryToFont(bin);
  
  assert.deepEqual(result.font['V'], font['V'], "Color indices should be preserved exactly");
});

test('Codec: Round-trip Binary Kerning', () => {
  const font = { 'A': [1, 0, 1, 0], 'V': [0, 1, 0, 1] };
  const kerning = { 'AV': -2, 'VA': 1 };
  const bin = Codec.fontToBinary(font, 2, 2, PALETTES.pico8, { A: 2, V: 2 }, kerning);
  const result = Codec.binaryToFont(bin);

  assert.deepEqual(result.kerning, kerning, "Kerning pairs and offsets should be preserved exactly");
});

test('Codec: Round-trip Binary (Supplementary PUA)', () => {
  const puaChar = String.fromCodePoint(0x100000);
  const font = { [puaChar]: [1, 0, 2, 0] };
  const bin = Codec.fontToBinary(font, 2, 2, PALETTES.pico8);
  const result = Codec.binaryToFont(bin);
  assert.deepEqual(result.font[puaChar], font[puaChar], "Supplementary PUA glyph should retain its key and pixels");
});

test('Codec: Pattern Pack/Unpack', () => {
  const pat = [true, false, true, true, false, false, true, false];
  const b64 = Codec.packPattern(pat);
  const unpacked = Codec.unpackPattern(b64, 8);
  assert.deepEqual(unpacked, pat, "Packed/Unpacked patterns should match");
});

test('Unicode: PUA code points parse across all supported areas', () => {
  const parsed = parsePrivateUseInput('U+E000, U+F0000 U+100000');
  assert.deepEqual(parsed.invalidTokens, [], 'Valid PUA values should parse');
  assert.deepEqual(
    parsed.codePoints.map(formatCodePoint),
    ['U+E000', 'U+F0000', 'U+100000'],
    'PUA values should retain their full Unicode code points'
  );
  assert.ok(isPrivateUseCodePoint(0xE000), 'BMP PUA boundary should be accepted');
  assert.ok(isPrivateUseCodePoint(0x10FFFD), 'Plane 16 PUA boundary should be accepted');
});

// --- BULK OPS TESTS ---
test('BulkOps: Clear All', () => {
  const font = { 'A': [1, 1], 'B': [1, 1] };
  import('../editor/bulk-ops.js').then(BulkOps => {
    BulkOps.clearAll(font, 1, 2);
    assert.deepEqual(font['A'], [0, 0], "A should be cleared");
    assert.deepEqual(font['B'], [0, 0], "B should be cleared");
  });
});

test('BulkOps: Invert All', () => {
  const font = { 'A': [1, 0], 'B': [0, 1] };
  import('../editor/bulk-ops.js').then(BulkOps => {
    BulkOps.invertAll(font);
    assert.deepEqual(font['A'], [0, 1], "A should be inverted");
    assert.deepEqual(font['B'], [1, 0], "B should be inverted");
  });
});

test('BulkOps: Copy Upper to Lower', () => {
  const font = { 'A': [1, 2, 3], 'a': [0, 0, 0] };
  import('../editor/bulk-ops.js').then(BulkOps => {
    BulkOps.copyUpToLow(font);
    assert.deepEqual(font['a'], [1, 2, 3], "Lowercase 'a' should match 'A'");
  });
});

// --- TRANSFORM TESTS ---
test('Transform: Mirror Horizontal', () => {
  const pat = [1, 0, 0, 1]; // 2x2
  const expected = [0, 1, 1, 0];
  const result = TransformOps.mirrorH(pat, 2, 2);
  assert.deepEqual(result, expected);
});

test('Transform: Rotate 90 CW', () => {
  const pat = [1, 0, 0, 0]; // 2x2 Top-left pixel
  const expected = [0, 1, 0, 0]; // Top-right pixel
  const result = TransformOps.rotate90CW(pat, 2, 2);
  assert.deepEqual(result, expected);
});

test('Transform: Nudge Right', () => {
  const pat = [1, 0, 0, 0]; // 2x2
  const expected = [0, 1, 0, 0];
  const result = TransformOps.nudge(pat, 2, 2, 'right', 1);
  assert.deepEqual(result, expected);
});

// --- SERVICE TESTS ---
test('Service: Normalization of Legacy Record', () => {
  const legacy = {
    id: 'test-123',
    grid_width: 8,
    font_data: { 'A': [1,0,1,0] } // Mock partial data
  };
  const normalized = GalleryService.normalizeRecord(legacy);
  assert.equal(normalized.id, 'test-123');
  assert.equal(normalized.grid_width, 8);
  assert.ok(Array.isArray(normalized.font_data['A']), "Normalized glyph should be array");
});

/**
 * Executes all tests and reports to the UI
 */
export async function runAllTests(outputElement) {
  outputElement.innerHTML = '';
  let passed = 0;
  let failed = 0;

  for (const t of tests) {
    const div = document.createElement('div');
    div.style.marginBottom = '4px';
    try {
      t.fn();
      div.innerHTML = `<span style="color:#4caf50;">[PASS]</span> ${t.name}`;
      passed++;
    } catch (e) {
      div.innerHTML = `<span style="color:#f44336;">[FAIL]</span> ${t.name}<br/><span style="color:#888; padding-left:20px;">${e.message}</span>`;
      failed++;
      console.error(`Test Failed: ${t.name}`, e);
    }
    outputElement.appendChild(div);
  }

  const summary = document.createElement('div');
  summary.style.marginTop = '12px';
  summary.style.fontWeight = 'bold';
  summary.style.borderTop = '1px solid #eee';
  summary.style.paddingTop = '8px';
  summary.innerHTML = `Results: ${passed} passed, ${failed} failed. Total: ${tests.length}`;
  outputElement.appendChild(summary);
}
