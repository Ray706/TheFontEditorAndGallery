# Comprehensive Project Roadmap — Font Editor & Gallery (v2026.11)

## Phase 1: Engine Stability & Alignment [COMPLETE]
*Target: Stabilize WOFF2 and Bounding Box Logic*

### 1.1 Codec Refinement [COMPLETE]
- [x] **Task:** Fix `head` table `xMax` scaling to prevent wide-character cropping.
- [x] **Task:** Refactor `buildCOLRTable` to strictly follow OpenType v1.9 (Nanoemoji standards).
- [x] **Task:** Implement 4-byte padding for all tables within the WOFF2 compressed stream.

### 1.2 Data Integrity [COMPLETE]
- [x] **Task:** Add "Repair Tool" to Settings menu for fixing corrupted character arrays.
- [x] **Task:** Implement Gzip compression (Pako) for binary database submissions.

### 1.3 Font Editor Palette Load from Gallery Font [COMPLETE]
- [x] **Task:** Fix the color assignment of fonts loaded from the font gallery into the font editor so that the palette used by the gallery font is selected.

---

## Phase 2: Multi-Format Export & Compatibility [COMPLETE]
*Target: Bulletproof color rendering and developer integrations*

### 2.1 Advanced Font Formats [COMPLETE]
- [x] **Task:** Implement **WOFF (v1)** Export: A dedicated encoder wrapping SFNT tables in Zlib (Pako) compression with the standard WOFF header.
- [x] **Task:** Implement **SBIX (Bitmap)** Export: A dedicated encoder generating an `sbix` table containing PNG-encoded strikes for Apple/Safari compatibility.
- [x] **Task:** Implement **AngelCode BMfont (.fnt)** Export: A dedicated encoder generating an 'fnt' table.
- [x] **Task:** Implement **OpenType-SVG** Export: a dedicated encoder for a separate OpenType-SVG export.

### 2.2 Web Developer Integrations [COMPLETE]
- [x] **Task:** **HTML/JS Component Export:** Generate a standalone HTML file containing embedded SVG/Base64-PNG glyph data and a Javascript renderer function.
- [x] **Task:** **PXF Binary Loader Example:** Create a ZIP bundle containing the font's `.bin` file and a "PXF-Loader" boilerplate script for game developers.

---

## Phase 3: Professional Typography Tools [COMPLETE]
*Target: Advanced kerning and alignment*

### 3.1 Vertical Layout Logic [COMPLETE]
- [x] **Sub-task:** Add a "Baseline" drag-handle to the editor grid.
- [x] **Sub-task:** Update `codec.js` to calculate `y` offsets relative to the user-defined baseline rather than the ascender.
- [x] **Sub-task:** Patch `OS/2` table to set `sTypoDescender` and `sTypoAscender` based on the custom baseline.

### 3.2 Proportional Width Polish [COMPLETE]
- [x] **Sub-task:** Implement "Auto-Bearing" detection—calculating optimal side-bearings based on pixel density.
- [x] **Sub-task:** Add "Global Advance Width" multiplier to operations (e.g., "Add 1px spacing to all").

---

## Phase 4: UI/UX & Mobile Optimization [COMPLETE]
*Target: Refine the design language and touch interaction*

### 4.1 Mobile UX Refinement [COMPLETE]
- [x] **Sub-task:** Implement haptic feedback (if available) for pixel placement on touch devices.

### 4.2 System Integration [COMPLETE]
- [x] **Sub-task:** Implement "System Dark Mode" via CSS variables and media query listeners.
- [x] **Sub-task:** Add "Export to WebSim Workspace"—allowing direct usage of fonts in other projects via relative URLs.

---

## Phase 5: Social & Discovery [COMPLETE]
*Target: Community ecosystem*

### 5.1 Gallery Social Layer [COMPLETE]
- [x] **Sub-task:** Enable the "Like" system (Database collection: `pixelfont_likes`).
- [x] **Sub-task:** Implement "Visual Similarity Search" (Sorting by pixel density/aspect ratio).

---

## Phase 6: Advanced Brushes [COMPLETE]
- [x] **Sub-task:** Implement "Calligraphic Nibs" (Angled strokes).
- [x] **Sub-task:** Add "Texture Stamps"—stamping small patterns onto the grid. 

## Phase 7: Data Integrity & Color Precision [COMPLETE]
*Target: Bulletproof palette synchronization*

### 7.1 Palette Engine Refinement [COMPLETE]
- [x] **Task:** Fix palette synchronization in `actions.js` to ensure the editor state is fully updated with font-specific color indexing before rendering.
- [x] **Task:** Resolve stale `currentPattern` references in the character editor modal by forcing a data refresh when a new font is loaded from the gallery.
- [x] **Task:** Update `Renderer.getColor` to more robustly handle color index lookups and fallbacks to prevent "all-black" rendering.

---

## Phase 8: Remediation & Structural Refactoring [IN PROGRESS]
*Target: Address technical debt and logical bottlenecks identified in the v2026.11 Review*

### 8.1 Maintenance & Refactoring [COMPLETE]
- [x] **Task:** **Modularize `script.js`:** Created `ViewManager.js` and `observer.js` to centralize high-level UI states and reactivity.
- [x] **Task:** **Implement Observer Pattern:** Replaced manual UI refresh calls with a dedicated `StateObserver` for reactive font and palette updates.
- [x] **Task:** **Robust Gzip Feedback:** Add a "Compression Ratio" indicator to the submission UI to show how effectively Pako is shrinking the record. (UI updated with live feedback).

### 8.2 Logic & Engine Fixes [COMPLETE]
- [x] **Task:** **True Non-Square Pixel Support:** Added `pixelAspectRatio` to state and updated renderers for C64-style "fat pixels."
- [x] **Task:** **Heuristic Similarity Upgrade:** Refined visual similarity search with density, mass centroid tracking, and expanded character sampling.
- [x] **Task:** **Un-persisted Work Guard:** Implement `beforeunload` listener that warns users if they try to leave the Paint Editor with unsaved changes.

---

## Phase 9: Professional Typographic Upgrades [COMPLETE]
*Target: Features that bridge the gap between "Pixel Art" and "Professional Typeface"*

### 9.1 Advanced Kerning (GPOS) [COMPLETE]
- [x] **Task:** **Kerning Table Editor:** Add a dedicated UI for defining kerning pairs (e.g., 'AV', 'Te') to adjust spacing contextually.
- [x] **Task:** **GPOS Table Injection:** Update `codec.js` to manually construct and patch the `GPOS` table into the SFNT buffer. (Now supports Pair Adjustment Format 1). (Now supports Pair Adjustment Format 1). (Now supports Pair Adjustment Format 1).

### 9.2 Metadata & Licensing [COMPLETE]
- [x] **Task:** **Copyright Injector:** Add input fields for "Designer URL," "Copyright Notice," and "License URL" to the Settings menu.
- [x] **Task:** **`name` Table Patching:** Ensure these fields are correctly mapped to standard OpenType `name` table IDs (0, 7, 8, 13).

---

## Phase 10: Ecosystem & Social Integration [NEW]
*Target: Building a thriving, interconnected community*

### 10.1 Real-time Collaboration [COMPLETE]
- [x] **Task:** **Presence Indicators:** Show user avatars in the Gallery on fonts currently being edited (via `room.presence`). [STABLE]
- [x] **Task:** **Live Comments:** Integrate a "Feedback" section on gallery cards for direct creator-to-user communication.

### 10.2 Developer Integrations [COMPLETE]
- [x] **Task:** **Game Engine Exporters:** Add "Export for Godot (BitmapFont)" and "Export for Phaser (XML)" to the Downloads menu.
- [x] **Task:** **CLI Importer Script:** Provide a Node.js boilerplate for batch-importing local PNG folders into the PXF format.

---

## Phase 11: Comprehensive App Update Roadmap [NEW]

| Target | Milestone | Key Deliverables |
| :--- | :--- | :--- |
| **Q4 2026** | **Stability Sprint** | Phase 8 (Refactoring) + `beforeunload` guards. |
| **Q1 2027** | **Typography Pro** | Phase 9 (Kerning & Metadata) + GPOS Support. |
| **Q2 2027** | **Social Grid** | Phase 10.1 (Presence & Live Comments). [STABLE] |
| **Q3 2027** | **Engine Bridge** | Phase 10.2 (Godot/Phaser Exporters) + Vector-to-Pixel Importer. |

---

## Phase 12: Multilingual & Legacy Ecosystem [NEW]
*Target: Expand reach to international users and retro-computing enthusiasts*

### 12.1 Dynamic Glyph Management [COMPLETE]
- [x] **Task:** **Language Preset Logic:** Implement the system for swapping active character sets (Basic, Latin Extended, PETSCII).
- [x] **Task:** **Targeted Pangrams:** Automatically update preview text when switching languages to ensure all special characters are visible.
- [x] **Task:** **Targeted Gallery Pangrams:** Keep the current basic ascii/english pangrams as they are, but automatically update preview and non-color otf preview text for fonts with a targeted language to ensure all characters are visible (use an uppercase and lowercase version of the pangram where appropriate).
- [x] **Task:** **Character Grid Selector:** Added a Hex-aware Unicode character picker to allow adding any symbol to the active set.

### 12.2 Legacy & Retro Support [COMPLETE]
- [x] **Task:** **PETSCII Mode:** Implement standard CBM ASCII mapping for Commodore-style fonts.
- [x] **Task:** **PETSCII Export Mapping:** Update `codec.js` to ensure PETSCII fonts export with correct byte-mapping for legacy hardware emulators.

### 12.3 Advanced Localization [COMPLETE]
- [x] **Task:** **Diacritic Alignment Tool:** A specialized editor mode on the paint editor for aligning accents (´, `, ^, ¨) consistently across all vowel characters.

---

## Phase 13: OpenType Layout Features [NEW]
*Target: Add built-in typographic controls that change how glyphs are substituted and positioned in advanced font files while keeping the editor, preview, and exports consistent.*

### 13.1 Feature Model & Authoring UI
- [ ] **Task:** **Shared OpenType Feature Model:** Add a versioned feature definition to the font data model with four-character feature tags, human-readable names, lookup order, enabled state, and source glyph mappings. Keep the model independent from any one export format.
- [ ] **Task:** **Glyph Identity and Validation:** Assign stable glyph IDs for base glyphs and generated alternates so GSUB/GPOS references remain valid when characters are added, removed, or reordered. Validate missing glyphs, duplicate substitutions, cycles, unsupported tags, and invalid Unicode sequences before export.
- [ ] **Task:** **Feature Authoring Panel:** Add a compact Typography Features section to the editor settings for creating, editing, previewing, enabling, and disabling supported features without requiring users to edit binary tables manually.
- [ ] **Task:** **Preset and Custom Definitions:** Provide first-class definitions for standard features (`liga`, `dlig`, `frac`, `salt`, and `ss01`–`ss20`) while allowing custom feature labels and mappings to be stored with the font.

### 13.2 GSUB Substitution Engine
- [ ] **Task:** **GSUB Table Builder:** Implement an OpenType GSUB v1.x encoder in `codec.js` that constructs valid ScriptList, FeatureList, LookupList, Coverage, and substitution subtables, then updates SFNT checksums and table records.
- [ ] **Task:** **Custom Ligatures:** Support multi-character-to-single-glyph substitutions for standard ligatures (`liga`) and optional/discretionary ligatures (`dlig`), including longest-match ordering and collision-safe generated glyph names/IDs.
- [ ] **Task:** **Fractions:** Implement the `frac` feature with numerator, denominator, and slash substitutions using configurable `numr`/`dnom` glyph variants, preserving sensible behavior when one or more variants are unavailable.
- [ ] **Task:** **Stylistic Alternates:** Support `salt` and numbered stylistic-set features (`ss01`–`ss20`) for one-to-one alternate glyph substitutions, with a clear mapping from the source glyph to each alternate set.
- [ ] **Task:** **Contextual Feature Ordering:** Define deterministic lookup ordering so ligatures, fractions, stylistic alternates, and existing character mappings compose predictably instead of overriding one another.

### 13.3 Positioning & Shaping
- [ ] **Task:** **GPOS Feature Integration:** Extend the existing GPOS pipeline so new feature lookups coexist with kerning, including correct lookup indices, feature references, and table versioning.
- [ ] **Task:** **Fraction and Mark Positioning:** Add optional advance-width and offset adjustments for fraction components and diacritic/mark attachment so substitutions do not create overlaps or unexpected spacing.
- [ ] **Task:** **Single Shaping Path:** Use the same OpenType shaping logic for the editor preview, gallery preview, and exported-font verification, with graceful fallback to the original glyph sequence when a runtime shaper is unavailable.
- [ ] **Task:** **Feature-Aware Preview Controls:** Add per-feature toggles and representative sample strings for ligatures, fractions, stylistic alternates, and feature combinations; show the effective glyph sequence and a readable warning when a substitution cannot be applied.

### 13.4 Export & Interoperability
- [ ] **Task:** **Format Coverage:** Include GSUB/GPOS tables in OTF/TTF, WOFF, WOFF2, OpenType-SVG, and other applicable exports without breaking existing color, bitmap, or legacy mappings.
- [ ] **Task:** **Binary Safety Checks:** Verify table alignment, offsets, lengths, checksums, maximum context, and reserved fields after feature injection; reject an export with actionable diagnostics rather than producing a partially valid font.
- [ ] **Task:** **Fallback Compatibility:** Preserve readable output in applications that ignore optional OpenType features by retaining the base glyphs and default Unicode mappings.
- [ ] **Task:** **Interoperability Matrix:** Validate exported fonts with a shaping engine and representative browser, desktop design-app, and game-engine consumers, including feature toggling and mixed-script text.

### 13.5 Regression Tests & Documentation
- [ ] **Task:** **Golden Font Fixtures:** Add small fixture fonts covering custom ligatures, fractions, stylistic alternates, combined GSUB/GPOS features, missing variants, and non-Latin character sets.
- [ ] **Task:** **Automated Shaping Tests:** Compare expected glyph IDs, advances, offsets, and feature application for each fixture across OTF/TTF/WOFF/WOFF2 outputs.
- [ ] **Task:** **Round-Trip and Migration Tests:** Confirm feature definitions survive save/load, gallery submission, import/export, and migration from fonts created before the feature model existed.
- [ ] **Task:** **Feature Authoring Documentation:** Document supported tags, fallback behavior, glyph naming rules, feature precedence, and examples for creating ligatures, fractions, and stylistic alternates.
