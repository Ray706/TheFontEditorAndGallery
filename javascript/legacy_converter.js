/**
 * Legacy Font Data Converter
 * Handles conversion from old JSON-based font formats to the new v5 Binary format.
 */

// Import shared logic from main script via globals (state, CHARSET, packPattern, fontToBinary)
// or redefine if needed. Since we are in the same environment:

function upgradeLegacyRecord(rec) {
    try {
        // If it already has bin_data, it's likely already v5
        if (rec.bin_data) return rec;

        let fontData = rec.font_data || rec.font || rec.data || {};

        // Parse stringified JSON if necessary
        if (typeof fontData === 'string') {
            try { fontData = JSON.parse(fontData); } catch(_) { return null; }
        }

        let metaW = fontData._metadata ? fontData._metadata.grid_width : null;
        let metaH = fontData._metadata ? fontData._metadata.grid_height : null;

        const width = Number(rec.grid_width || metaW || 8);
        const height = Number(rec.grid_height || metaH || width);

        let normalizedData = { ...fontData };
        
        // Handle packed JSON format (v4)
        const keys = Object.keys(normalizedData);
        if (fontData._is_packed) {
            for (const char of keys) {
                if (typeof normalizedData[char] === 'string' && char !== '_metadata') {
                    normalizedData[char] = window.unpackPattern(normalizedData[char], width * height);
                }
            }
        } else if (keys.length > 0) {
            // It's raw JSON (v1-v3)
            // Ensure every character is an array of booleans
            for (const char of keys) {
                if (normalizedData[char] && !Array.isArray(normalizedData[char]) && char !== '_metadata') {
                     // Attempt to unpack if it looks like a base64 string but doesn't have the flag
                     if (typeof normalizedData[char] === 'string') {
                         normalizedData[char] = window.unpackPattern(normalizedData[char], width * height);
                     }
                }
            }
        }

        // Extract palette and widths if present in legacy format
        const palette = Array.isArray(fontData.palette) ? fontData.palette : (rec.palette || null);
        const fontWidths = rec.fontWidths || fontData.fontWidths || (fontData._metadata ? fontData._metadata.fontWidths : {});

        // Generate the new Binary representation, preserving the palette and metadata
        const bin = window.fontToBinary(normalizedData, width, height, palette, fontWidths);
        
        let binaryStr = '';
        for (let i = 0; i < bin.length; i++) {
            binaryStr += String.fromCharCode(bin[i]);
        }
        const b64Bin = btoa(binaryStr);

        return {
            ...rec,
            bin_data: b64Bin,
            palette: palette, // Keep palette at top level for faster normalization
            fontWidths: fontWidths,
            font_data: null // Clear old data to signal migration
        };
    } catch (e) {
        console.error("Migration failed for record", rec.id, e);
        return null;
    }
}

// Global exposure for script.js to use
window.upgradeLegacyRecord = upgradeLegacyRecord;