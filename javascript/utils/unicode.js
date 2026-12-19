/**
 * Unicode helpers shared by the character picker, editor, and exporters.
 *
 * PUA code points intentionally have no standard glyph/name, so users need
 * to address them by code point rather than by a character-name search.
 */
export const PRIVATE_USE_RANGES = [
  { start: 0xE000, end: 0xF8FF, label: 'BMP Private Use Area' },
  { start: 0xF0000, end: 0xFFFFD, label: 'Supplementary Private Use Area-A' },
  { start: 0x100000, end: 0x10FFFD, label: 'Supplementary Private Use Area-B' }
];

export function isPrivateUseCodePoint(codePoint) {
  return Number.isInteger(codePoint) && PRIVATE_USE_RANGES.some(
    ({ start, end }) => codePoint >= start && codePoint <= end
  );
}

export function codePointToChar(codePoint) {
  return String.fromCodePoint(codePoint);
}

export function formatCodePoint(codePoint) {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function formatCharacterLabel(char) {
  const codePoint = String(char || '').codePointAt(0);
  return isPrivateUseCodePoint(codePoint) ? formatCodePoint(codePoint) : char;
}

function parseCodePointToken(token) {
  const value = String(token || '').trim();
  if (!value) return null;

  // A literal PUA character is useful when copying a glyph from another tool.
  const literal = Array.from(value);
  if (literal.length === 1) {
    const codePoint = literal[0].codePointAt(0);
    return isPrivateUseCodePoint(codePoint) ? codePoint : null;
  }

  const match = value.match(/^(?:u\+|0x)?([0-9a-f]{4,6})$/i);
  if (!match) return null;

  const codePoint = Number.parseInt(match[1], 16);
  return isPrivateUseCodePoint(codePoint) ? codePoint : null;
}

/**
 * Parses one or more PUA code points.
 *
 * Accepted forms include `U+E000`, `0xE000`, `E000`, and copied literal PUA
 * characters. Multiple values may be separated by spaces, commas, or
 * semicolons. Invalid or non-PUA values are returned for user feedback.
 */
export function parsePrivateUseInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return { codePoints: [], invalidTokens: [] };

  const tokens = raw.split(/[\s,;]+/).filter(Boolean);
  const codePoints = [];
  const invalidTokens = [];

  for (const token of tokens) {
    const literal = Array.from(token);
    if (literal.length > 1 && !/^(?:u\+|0x)?[0-9a-f]+$/i.test(token)) {
      const literalCodePoints = literal.map(char => char.codePointAt(0));
      if (literalCodePoints.every(isPrivateUseCodePoint)) {
        codePoints.push(...literalCodePoints);
        continue;
      }
    }

    const codePoint = parseCodePointToken(token);
    if (codePoint === null) invalidTokens.push(token);
    else codePoints.push(codePoint);
  }

  return {
    codePoints: Array.from(new Set(codePoints)),
    invalidTokens
  };
}

export function getCodePointList(text) {
  return Array.from(String(text || ''));
}
