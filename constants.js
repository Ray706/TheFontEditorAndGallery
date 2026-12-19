export const GRID = {
  MIN_SIZE: 4,
  MAX_SIZE: 1024,
  DEFAULT_WIDTH: 8,
  DEFAULT_HEIGHT: 8
};

export const PREVIEW = {
  CHAR_SIZE: 80,
  GALLERY_CHAR_SIZE: 32,
  TEXT_SCALE: 2
};

export const GALLERY = {
  ITEMS_PER_PAGE: 40,
  RENDER_DEBOUNCE_MS: 300
};

export const CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:\'\"';

// Common Cyrillic letters used by Russian, Ukrainian, Belarusian, and
// South-Slavic alphabets. Keeping this as a script set makes it useful for
// more than one Cyrillic-language font while avoiding archaic Unicode blocks.
export const CYRILLIC_CHARACTERS = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюяҐЄІЇЎґєіїўЂЈЉЊЋЌЏЃЅђјљњћќџѓѕ';

// Armenian uppercase/lowercase letters plus the Armenian punctuation most
// often used in preview text. Keeping this explicit avoids pulling in
// unassigned code points from the rest of the Armenian Unicode block.
export const ARMENIAN_CHARACTERS = 'ԱԲԳԴԵԶԷԸԹԺԻԼԽԾԿՀՁՂՃՄՅՆՇՈՉՊՋՌՍՎՏՐՑՒՓՔՕՖաբգդեզէըթժիլխծկհձղճմյնշոչպջռսվտրցւփքօֆև՛՜՝՞՟՚։֊';

export const GLYPH_SETS = {
  basic: CHARSET,
  multilingual: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:\'\"ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ',
  german: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:\'\"ÄÖÜßäöü',
  french: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:\'\"ÀÂÆÇÈÉÊËÎÏÔŒÙÛÜàâæçèéêëîïôœùûü',
  spanish: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=,./<>?[]\\{}|`~;:\'\"¡¿ÁÉÍÓÚÑáéíóúñ',
  cyrillic: `${CHARSET}${CYRILLIC_CHARACTERS}`,
  armenian: `${CHARSET}${ARMENIAN_CHARACTERS}`,
  petscii: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿'
};

export const PANGRAMS = {
  basic: 'The quick brown fox jumps over the lazy dog.',
  german: 'Zölf Boxkämpfer jagen Viktor quer über den großen Sylter Deich.',
  french: 'Voix ambiguë d’un cœur qui au zéphyr préfère les jattes de kiwi.',
  spanish: 'El veloz murciélago hindú comía feliz cardillo y escabeche.',
  cyrillic: 'Съешь же ещё этих мягких французских булок, да выпей чаю.',
  armenian: 'Բոլոր հայերը սիրում են գեղեցիկ այբուբենը։',
  petscii: 'CBM PETSCII TEST: 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ'
};

export const BIN_SPEC_TEXT = `# PXF (Pixel Font) Binary Specification — Version 10

The PXF format is a custom binary encoding designed for efficient storage and transmission of multi-color pixel fonts. Version 10 introduces support for per-glyph variable widths (proportional fonts).

## 1. File Structure Overview

| Offset | Length | Name | Description |
| :--- | :--- | :--- | :--- |
| 0 | 3 bytes | Magic | Always \`PXF\` (ASCII) |
| 3 | 1 byte | Version | Currently \`11\` (0x0B) |
| 4 | 2 bytes | Grid Width | Maximum grid width (Uint16 Big-Endian) |
| 6 | 2 bytes | Grid Height | Maximum grid height (Uint16 Big-Endian) |
| 6 | 1 byte | Pal Size | Number of colors in the palette (N) |
| 7 | 3 * N bytes | Palette | RGB triplets (3 bytes per color, without alpha) |
| 7 + 3*N | 2 bytes | Glyph Count | Number of glyphs (Uint16 Big-Endian) |
| 9 + 3*N | Variable | Glyphs | Sequence of Glyph Records |
| EOF-4 | 4 bytes | Checksum | CRC32 of all preceding data (Uint32 Big-Endian) |

## 2. Glyph Record Format

Each glyph is encoded sequentially:

| Length | Name | Description |
| :--- | :--- | :--- |
| 1 byte | Name Len | Length of the character name (L) |
| L bytes | Name | UTF-8 encoded character (e.g., 'A', '!', 'abc') |
| 2 bytes | Width | Individual advance width for this glyph (Uint16 Big-Endian) |
| 2 bytes | Data Len | Length of the pixel data (D) (Uint16 Big-Endian) |
| D bytes | Pixel Data | Raw color indices mapping to the palette |

## 3. Pixel Data Encoding

Pixel data is stored as a flat array of color indices (1 byte per pixel).
- **Order:** Row-major order, from top-to-bottom, left-to-right.
- **Index 0:** Reserved for "Transparent" (usually background).
- **Index 1-N:** Palette colors.
- The total number of pixels in a record must be exactly \`Grid Width * Grid Height\`.

## 4. Integrity and Compression

- **Checksum:** The final 4 bytes are a CRC32 checksum of the entire buffer excluding the checksum itself. 
- **Compression:** PXF files are frequently Gzip-compressed (Deflate) for transmission over network sockets. Decoders should check for the Gzip magic header (\`0x1F 0x8B\`) before parsing the PXF structure.
`;

export const LICENSE_TEXT = `Creative Commons Legal Code

CC0 1.0 Universal

    CREATIVE COMMONS CORPORATION IS NOT A LAW FIRM AND DOES NOT PROVIDE LEGAL SERVICES. DISTRIBUTION OF THIS DOCUMENT DOES NOT CREATE AN ATTORNEY-CLIENT RELATIONSHIP. CREATIVE COMMONS PROVIDES THIS INFORMATION ON AN "AS-IS" BASIS. CREATIVE COMMONS MAKES NO WARRANTIES REGARDING THE USE OF THIS DOCUMENT OR THE INFORMATION OR WORKS PROVIDED HEREUNDER, AND DISCLAIMS LIABILITY FOR DAMAGES RESULTING FROM THE USE OF THIS DOCUMENT OR THE INFORMATION OR WORKS PROVIDED HEREUNDER.

Statement of Purpose

The laws of most jurisdictions throughout the world automatically confer exclusive Copyright and Related Rights (defined below) upon the creator and subsequent owner(s) (each and all, an "owner") of an original work of authorship and/or a database (each, a "Work").

Certain owners wish to permanently relinquish those rights to a Work for the purpose of contributing to a commons of creative, cultural and scientific works ("Commons") that the public can reliably and without fear of later claims of infringement build upon, modify, incorporate in other works, reuse and re-distribute as freely as possible in any form whatsoever and for any purposes, including without limitation commercial, advertising or promotional purposes (the "Waiver"). Affirmer makes the Waiver for the benefit of each member of the public at large and to the detriment of Affirmer's heirs and successors, fully intending that such Waiver shall not be subject to revocation, rescission, cancellation, termination, or any other legal or equitable action to disrupt the quiet enjoyment of the Work by the public as contemplated by Affirmer's express Statement of Purpose.

Public License Fallback. Should any part of the Waiver for any reason be judged legally invalid or ineffective under applicable law, then the Waiver shall be preserved to the maximum extent permitted taking into account Affirmer's express Statement of Purpose. In addition, to the extent the Waiver is so judged Affirmer hereby grants to each affected person a royalty-free, non transferable, non sublicensable, non exclusive, irrevocable and unconditional license to exercise Affirmer's Copyright and Related Rights in the Work (i) in all territories worldwide, (ii) for the maximum duration provided by applicable law or treaty (including future time extensions), (iii) in any current or future medium and for any number of copies, and (iv) for any purpose whatsoever, including without limitation commercial, advertising or promotional purposes (the "License"). The License shall be deemed effective as of the date CC0 was applied by Affirmer to the Work. Should any part of the License for any reason be judged legally invalid or ineffective under applicable law, such partial invalidity or ineffectiveness shall not invalidate the remainder of the License, and in such case Affirmer hereby affirms that he or she will not (i) exercise any of his or her remaining Copyright and Related Rights in the Work or (ii) assert any associated claims and causes of action with respect to the Work, in either case contrary to Affirmer's express Statement of Purpose.

For more information, please see:
https://creativecommons.org/publicdomain/zero/1.0/legalcode`;

export const PALETTES = {
  pico8: ['#FF00FF', '#000000', '#1D2B53', '#7E2553', '#008751', '#AB5236', '#5F574F', '#C2C3C7', '#FFF1E8', '#FF004D', '#FFA300', '#FFEC27', '#00E436', '#29ADFF', '#83769C', '#FF77A8', '#FFCCAA'],
  c64: ['#FF00FF', '#000000', '#FFFFFF', '#880000', '#AAFFEE', '#CC44CC', '#00CC55', '#0000AA', '#EEEE77', '#DD8855', '#664400', '#FF7777', '#333333', '#777777', '#AAFF66', '#0088FF', '#BBBBBB'],
  vga: ['#FF00FF', '#000000', '#0000AA', '#00AA00', '#00AAAA', '#AA0000', '#AA00AA', '#AA5500', '#AAAAAA', '#555555', '#5555FF', '#55FF55', '#55FFFF', '#FF5555', '#FF55FF', '#FFFF55', '#FFFFFF'],
  ega: ['#FF00FF', '#000000', '#0000AA', '#00AA00', '#00AAAA', '#AA0000', '#AA00AA', '#AA5500', '#AAAAAA', '#555555', '#5555FF', '#55FF55', '#55FFFF', '#FF5555', '#FF55FF', '#FFFF55', '#FFFFFF'],
  websafe: ['#FF00FF', '#000000', '#333333', '#666666', '#999999', '#CCCCCC', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#00FFFF', '#FF00FF'],
  apple2: ['#FF00FF', '#000000', '#FFFFFF', '#AA00FF', '#00FF00', '#00AAFF', '#FF8800', '#FF0000', '#555555', '#AAAAAA'],
  bw: ['#FFFFFF', '#000000']
};
