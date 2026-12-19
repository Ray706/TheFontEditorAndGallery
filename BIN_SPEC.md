# PXF (Pixel Font) Binary Specification — Version 12

The PXF format is a custom binary encoding designed for efficient storage and transmission of multi-color pixel fonts. Version 12 adds support for kerning pairs.

## 1. File Structure Overview

| Offset | Length | Name | Description |
| :--- | :--- | :--- | :--- |
| 0 | 3 bytes | Magic | Always `PXF` (ASCII) |
| 3 | 1 byte | Version | Currently `12` (0x0C) |
| 4 | 2 bytes | Grid Width | Maximum grid width (Uint16 Big-Endian) |
| 6 | 2 bytes | Grid Height | Maximum grid height (Uint16 Big-Endian) |
| 8 | 1 byte | Pal Size | Number of colors in the palette (N) |
| 9 | 3 * N bytes | Palette | RGB triplets (3 bytes per color, without alpha) |
| 9 + 3*N | 2 bytes | Glyph Count | Number of glyphs (Uint16 Big-Endian) |
| 11 + 3*N | Variable | Glyphs | Sequence of Glyph Records |
| - | 2 bytes | Kern Count | Number of kerning pairs (K) (Uint16 Big-Endian) |
| - | Variable | Kern Pairs | Sequence of Kerning Pair Records |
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

## 3. Kerning Pair Record Format (v12+)

Each kerning pair is encoded sequentially:

| Length | Name | Description |
| :--- | :--- | :--- |
| 1 byte | Pair Len | Length of the pair identifier string (P) |
| P bytes | Pair | UTF-8 encoded pair (e.g., 'AV', 'Te') |
| 2 bytes | Offset | Kerning offset in pixels (Int16 Big-Endian) |

## 4. Pixel Data Encoding

Pixel data is stored as a flat array of color indices (1 byte per pixel).
- **Order:** Row-major order, from top-to-bottom, left-to-right.
- **Index 0:** Reserved for "Transparent" (usually background).
- **Index 1-N:** Palette colors.
- The total number of pixels in a record must be exactly `Grid Width * Grid Height`.

## 5. Integrity and Compression

- **Checksum:** The final 4 bytes are a CRC32 checksum of the entire buffer excluding the checksum itself. 
- **Compression:** PXF files are frequently Gzip-compressed (Deflate) for transmission over network sockets. Decoders should check for the Gzip magic header (`0x1F 0x8B`) before parsing the PXF structure.