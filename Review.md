# Professional Project Review — Font Editor & Gallery

**Review date:** 2026-09-06  
**Review scope:** `/workspace` source, UI, custom PXF format, import/export pipeline, gallery integration, tests, accessibility, security posture, and the current roadmap.  
**Review posture:** Evidence-based static review plus a browser smoke check. No production data was modified.

## Executive assessment

This is an ambitious browser-based pixel-font editor with unusually broad capability: multi-color glyph editing, palette and brush tooling, proportional widths, baseline control, kerning authoring, multilingual glyph sets, legacy imports, a custom binary format, gallery discovery, comments, presence, and multiple developer exports.

The codebase has a useful module split around editor operations, rendering, storage normalization, and codec work. The strongest engineering assets are the dedicated `codec.js`, defensive text rendering in most UI paths, legacy normalization, typed-array/canvas performance techniques, and an in-product test surface.

The project is not currently release-ready for its most important workflows. The gallery persistence adapter creates `WebsimSocket` without importing or loading it, so gallery loading, submission, likes, comments, deletion, and presence are expected to fail. The export layer also has high-risk standards and data-integrity gaps: PXF version/documentation drift, an unverified custom WOFF2 encoder, a malformed-looking GPOS builder, and a binary decoder that accepts truncated or hostile dimensions without strict bounds or CRC validation. The test runner does not await asynchronous tests, which can produce false-green results precisely where these defects need coverage.

### Release-readiness scorecard

| Area | Assessment | Rationale |
| :--- | :---: | :--- |
| Core editing model | 3.5 / 5 | Broad tool coverage and modular drawing/transform code; state mutation remains widely shared and hard to reason about. |
| Rendering and UX | 3 / 5 | Pixel-oriented UI is coherent and capable; first-use flow is dense, modal accessibility is incomplete, and render paths are duplicated. |
| Gallery and collaboration | 1.5 / 5 | The storage constructor is not wired into the page; identity/API contracts are also inconsistent. |
| Font/export correctness | 2 / 5 | The codec is sophisticated, but multiple tables and format versions lack conformance tests and strict validation. |
| Security and resilience | 2 / 5 | Some text sinks use `textContent` and error handling is centralized, but exported HTML/SVG and untrusted binary parsing are unsafe or under-validated. |
| Test confidence | 1.5 / 5 | Syntax checks pass, but the browser runner can mark async tests as passed without waiting for them; exporter fixtures are missing. |
| Maintainability | 2.5 / 5 | Helpful modules exist, but `script.js` is 3,548 lines and duplicates orchestration responsibilities. |

**Overall:** strong prototype / advanced internal tool; not yet a dependable public production toolchain.

## Verification performed

- Inventoried the project: `index.html` (1,378 lines), `style.css` (872 lines), `script.js` (3,548 lines), `codec.js` (1,621 lines), plus editor/gallery/io/core modules.
- Ran `node --check` against every JavaScript file. All files passed syntax parsing.
- Inspected the in-browser test runner, import/export paths, state persistence, gallery service, renderers, and HTML/CSS.
- Performed one desktop headless smoke check. The static shell rendered, but the generated character preview remained empty in the anonymous preview. The browser reported a blocked Websim host frame under the current CSP and one 404. Because preview-host injection can affect this result, reproduce it in the signed-in Build tab after the integration fixes below.
- No package manager, build script, or automated external-font conformance suite is present in the repository, so OTF/TTF/WOFF/WOFF2 claims could not be independently certified from the local project alone.

## Confirmed and high-risk findings

### F-01 — Critical: gallery persistence is not wired into the page

**Evidence:** [`javascript/gallery/service.js:22-35`](javascript/gallery/service.js:22) constructs `new WebsimSocket()`, but there is no import of `@websim/websim-socket` and no corresponding script/import-map entry in [`index.html:1377-1390`](index.html:1377). The project’s legacy storage documentation requires importing the socket module for vanilla JavaScript.

**Impact:** `getRoom()` rejects before any collection can load. This affects gallery loading, font submission, deletion, likes, comments, and the presence calls made by the editor controller. The UI can still appear usable locally, which makes this failure easy to miss until a user tries a community workflow.

**Best fix:** Import the socket explicitly from the supported package through the import map, keep one initialized room instance, and add a smoke test that exercises `getRoom()`, one read subscription, and one authorized write in the Build tab. If the project is moving to a new backend, make that an intentional migration rather than relying on an undeclared global.

### F-02 — High: user identity API contract is inconsistent

**Evidence:** [`javascript/script.js:3485-3508`](javascript/script.js:3485) calls `window.websim.getCurrentUser()`. The current project runtime contract exposes `getUser()` and `getCreatedBy()`; the failure is inside one `Promise.all`, so a current-user lookup failure also prevents the creator identity from being stored.

**Impact:** ownership filtering, admin visibility, creator defaults, delete controls, like gating, and comment deletion can all behave as anonymous or unavailable. This also compounds F-01 because the storage layer and identity layer fail independently.

**Best fix:** Use the current runtime method consistently, resolve current user and creator independently, and make anonymous state an explicit supported path. Add tests for anonymous, signed-in, and project-owner sessions.

### F-03 — High: kerning/GPOS export is not production-safe

**Evidence:** [`javascript/utils/codec.js:782-895`](javascript/utils/codec.js:782) contains a hand-built GPOS encoder. The lookup buffer is allocated as `6 + subTable.length` but the subtable is written at offset `14`, which overruns the allocation. The ScriptList offsets also require standards-level validation. More importantly, GPOS injection is nested inside the `if (hasAnyColor)` branch at [`javascript/utils/codec.js:1172-1189`](javascript/utils/codec.js:1172), so monochrome OTF/TTF exports do not receive kerning at all. The code itself labels this path “Stub for now.”

**Impact:** kerning may be omitted, malformed, or silently skipped while Phase 9 and the UI imply that it is complete. A failed color patch is logged without failing the export, so users can download a file that does not contain the requested feature.

**Best fix:** Replace byte-array assembly with a tested table builder or a small declarative table-writing layer. Build one correct GPOS table for both color and monochrome outputs, validate it with a shaping engine/OTS/fontTools fixture, and make any failed table injection fail the export with a visible diagnostic.

### F-04 — High: WOFF2 encoder is an unverified custom implementation

**Evidence:** [`javascript/utils/codec.js:1302-1432`](javascript/utils/codec.js:1302) writes a custom WOFF2 directory and sets `0xC0` transform flags for `glyf`/`loca`, while concatenating the original table bytes rather than implementing the required transformed glyph stream. It also falls back to a custom “uncompressed Brotli” writer when the dynamic Brotli module fails.

**Impact:** WOFF2 output may be unreadable or lose tables in browsers and font tools. This is especially risky for color tables and any future GSUB/GPOS work. “Export succeeded” is not enough for a binary format with strict transform semantics.

**Best fix:** Use a standards-compliant encoder, or mark the current output experimental until it passes a fixture matrix. Add round-trip tests for all generated WOFF2 files, including color tables, GPOS, and future GSUB, and validate with at least one independent parser and browser `FontFace` load.

### F-05 — High: PXF version and specification drift

**Evidence:**

- `fontToBinary` emits version 12 at [`javascript/utils/codec.js:128-130`](javascript/utils/codec.js:128).
- [`BIN_SPEC.md`](BIN_SPEC.md) describes version 12.
- `BIN_SPEC_TEXT` in [`constants.js:52-93`](constants.js:52) is titled version 10 but says “currently 11” and documents incorrect offsets.
- The CLI identifies itself as PXF v11 and writes version 11 at [`javascript/cli-importer.js:160-166`](javascript/cli-importer.js:160).
- Gallery submission sets `actualVersion = 10` at [`javascript/script.js:2670-2690`](javascript/script.js:2670), even though `bin_data` is produced by the version-12 encoder.

**Impact:** external loaders, migration bundles, documentation downloads, and gallery metadata cannot reliably determine which wire format they received. Kerning is present only in v12, so older readers can silently lose it.

**Best fix:** Create one canonical `pxf-schema.js` containing version constants, offsets, limits, encoder/decoder metadata, and migrations. Generate or derive `BIN_SPEC.md`, the downloadable spec, CLI behavior, and submission metadata from that source. Add fixtures for v7–v12 and an explicit migration policy.

### F-06 — High: binary parsing accepts malformed input and can allocate excessively

**Evidence:** [`javascript/utils/codec.js:227-479`](javascript/utils/codec.js:227) accepts dimensions and glyph counts from untrusted bytes, allocates `new Array(pixelCount)` for each glyph, and uses clamped `subarray()` results without requiring the declared record length to exist. Versions 11 and 12 do not verify the CRC even though the encoder writes one. Truncated glyphs are often padded and returned as valid data.

**Impact:** a malformed local file or hostile gallery record can trigger large allocations, hangs, silent corruption, or browser memory pressure. The gallery normalization path calls this decoder on stored `bin_data`, so this is not limited to trusted local files.

**Best fix:** Enforce maximum width, height, glyph count, palette count, record length, and total decoded bytes before allocation; require exact bounds for every field; validate the checksum for every version that defines one; reject malformed data instead of padding it. Keep gallery limits and parser limits separate but both enforced.

### F-07 — High: the test runner can report asynchronous failures as passes

**Evidence:** [`javascript/tests/runner.js:143-156`](javascript/tests/runner.js:143) invokes `t.fn()` without `await`. Several tests call `import('../editor/bulk-ops.js').then(...)`, so the test is marked `[PASS]` before the callback assertions execute. Rejections become unhandled promises rather than test failures.

**Impact:** the green test result is not trustworthy. It cannot protect the codec, gallery, or migration paths from regressions.

**Best fix:** `await t.fn()` for every test, remove promise chains inside tests, install a per-test timeout, and treat unhandled rejections as failures. Add a headless test command that runs the browser suite against a mocked storage adapter.

### F-08 — High: exported HTML and SVG have injection and escaping gaps

**Evidence:** [`javascript/io/import-export.js:559-650`](javascript/io/import-export.js:559) interpolates the user-controlled font name directly into `<title>`, an input attribute, and a generated `<script>` block. [`javascript/utils/codec.js:1494-1532`](javascript/utils/codec.js:1494) and [`javascript/utils/codec.js:1537-1570`](javascript/utils/codec.js:1537) interpolate palette strings directly into SVG attributes. Palette values and names can originate from imported JSON or gallery data.

**Impact:** a crafted font name or palette can produce broken exported artifacts or executable markup when the generated HTML/SVG is opened. The problem is amplified by the page’s broad CSP allowances.

**Best fix:** Validate colors against a strict hex format, escape XML/HTML attribute values, serialize JSON with `<`, `>`, and `&` escaped before placing it in a script, and use DOM APIs/templates where possible. Add malicious-name and malicious-palette fixtures.

### F-09 — Medium: multiline text previews and SVG exports split on a literal backslash

**Evidence:** [`javascript/ui/renderer.js:381-382`](javascript/ui/renderer.js:381), [`javascript/utils/codec.js:1574-1576`](javascript/utils/codec.js:1574), and [`javascript/gallery/renderer.js:47-49`](javascript/gallery/renderer.js:47) use `text.split('\\n')`, which looks for two characters (`\` and `n`) rather than an actual line break. The BMFont parser correctly uses `split('\n')` in [`javascript/io/import-export.js:415`](javascript/io/import-export.js:415).

**Impact:** entered multiline previews, downloaded SVG previews, and gallery sample text do not break into lines as expected.

**Best fix:** Normalize input with `/\r?\n/` in one shared text-layout helper and test CRLF, LF, empty lines, and trailing newlines.

### F-10 — Medium: gallery subscriptions do not scale with the documented record limits

**Evidence:** [`javascript/gallery/service.js:14-18`](javascript/gallery/service.js:14) subscribes to seven font collections plus entire likes and comments collections at [`javascript/gallery/service.js:233-250`](javascript/gallery/service.js:233). The legacy storage contract returns at most the newest 1,000 records unless pagination is used. Every callback recomputes merged records and triggers a gallery update.

**Impact:** large galleries become memory-heavy, older records are invisible, and any like/comment event can cause broad rerendering. The current “load more” control only increases the number rendered from the already-loaded in-memory array; it does not fetch the next page.

**Best fix:** Use paginated, filtered reads; aggregate likes/comments by font on a backend or scoped query; virtualize the card list; update only affected cards; and show a clear “loaded X of Y” state.

### F-11 — Medium: state persistence has version labeling but no migration/validation layer

**Evidence:** [`javascript/core/state.js:99-154`](javascript/core/state.js:99) stores the entire font, widths, kerning, palette, gallery settings, and an editor session in localStorage under a version number. Load only parses JSON and then assigns broad objects; there is no schema migration, size guard, or per-field validation.

**Impact:** old state can reintroduce invalid dimensions/palettes, oversized fonts can hit quota, and future schema changes can strand a user’s work. Errors are logged and the stored state is deleted, which can turn a recoverable migration issue into data loss.

**Best fix:** Add a versioned migration pipeline, validate/clamp every field, store large font payloads in IndexedDB, keep rotating recovery snapshots, and expose an exportable local backup before destructive repair.

### F-12 — Medium: modal and canvas accessibility is incomplete

**Evidence:** most modals in [`index.html:453-1230`](index.html:453) have only `aria-hidden`, not `role="dialog"`, `aria-modal`, labelled relationships, or focus management. [`javascript/ui/view-manager.js:41-54`](javascript/ui/view-manager.js:41) toggles visibility without synchronizing `aria-hidden` or focus. The hidden pixel buttons generated by [`javascript/ui/renderer.js:232-339`](javascript/ui/renderer.js:232) receive labels but no keyboard/click behavior. Menus have no `aria-expanded`/`aria-haspopup` state.

**Impact:** keyboard and assistive-technology users cannot reliably operate the editor, move through pixels, understand modal context, or return focus to the initiating control. The visible canvas alone is not an accessible editing surface.

**Best fix:** Build a reusable dialog controller with focus trap, labelled title, `aria-modal`, inert background, Escape handling, and focus restoration. Make the accessible grid interactive with roving tabindex and pixel commands. Add keyboard navigation and state attributes to dropdowns.

### F-13 — Medium: the security posture does not match the “Secure” product claim

**Evidence:** [`index.html:7-10`](index.html:7) loads duplicate third-party libraries from jsDelivr and esm.sh and permits `'unsafe-inline'` and `'unsafe-eval'`. The CSP has no explicit `frame-src`, which produced a blocked Websim host-frame message in the smoke check. Gallery avatars and profile links are assembled from external URLs in [`javascript/gallery/renderer.js:522-545`](javascript/gallery/renderer.js:522).

**Impact:** the page has a larger supply-chain and injection surface than necessary, while the title and UI imply strong security. Preview-host integration can also be noisy or partially blocked.

**Best fix:** use one pinned dependency source per library, add integrity or self-host critical dependencies, remove inline handlers and unsafe directives where possible, explicitly declare required frame/connect/image origins, and document the remaining trust boundary. Add `rel="noopener noreferrer"` to external `_blank` links.

### F-14 — Medium: `script.js` remains a large orchestration bottleneck

**Evidence:** [`javascript/script.js`](javascript/script.js) is 3,548 lines and still owns import wiring, state restoration, gallery orchestration, modal listeners, keyboard routing, migration UI, kerning UI, localization, exports, and global bridges. The file also contains comments saying older functions were removed while keeping the old orchestration shape.

**Impact:** changes to one feature can affect unrelated UI, initialization order is difficult to test, and duplicated direct DOM mutation makes state synchronization fragile. The existing observer is only partially adopted.

**Best fix:** split by vertical slice (`app/bootstrap`, `editor-shell`, `gallery-shell`, `settings`, `migration`, `export-actions`), use a small command/event boundary, and centralize DOM lookup and modal lifecycle. Keep pure codec/editor functions independent of the DOM.

### F-15 — Medium: CLI and importer limits are inconsistent with Unicode and color claims

**Evidence:** [`javascript/cli-importer.js:220-230`](javascript/cli-importer.js:220) and the spritesheet path use `charset.split('')`, which splits supplementary Unicode code points into surrogate halves. `buildPaletteAndIndices` defaults to 255 colors and then adds a transparent sentinel at [`javascript/cli-importer.js:83-155`](javascript/cli-importer.js:83), producing 256 entries even though PXF stores palette count in one byte. BMFont import uses `String.fromCharCode(parts.id)` at [`javascript/io/import-export.js:403-445`](javascript/io/import-export.js:403), which loses code points above the BMP.

**Impact:** supplementary PUA/multilingual glyphs and high-color spritesheets can round-trip incorrectly or produce invalid PXF data.

**Best fix:** use `Array.from(charset)`/code-point iteration, cap real colors at 254 when reserving index 0, use `String.fromCodePoint`, and add CLI fixtures for supplementary PUA, combining marks, 255-color input, and filenames containing Unicode.

### F-16 — Low/Medium: roadmap and implementation status are out of sync

**Evidence:** [`Tasks.md`](Tasks.md) marks GPOS as complete, while [`javascript/utils/codec.js:1185-1188`](javascript/utils/codec.js:1185) calls it a stub and the builder cannot safely write the table. The previous [`Review.md`](Review.md) claimed kerning was missing and `script.js` was 1,100+ lines, both of which are now stale.

**Impact:** planning and release decisions are made from incorrect status. Completed checkboxes can conceal unverified or partially implemented work.

**Best fix:** require an acceptance test link before marking a task complete, record “implemented” separately from “verified,” and keep the review and roadmap version/date aligned with the code.

## Strengths worth preserving

- **Clear functional boundaries:** editor primitives, transforms, fill algorithms, gallery normalization, IO, rendering, and codec logic are separated into named modules.
- **Good pixel-data instincts:** typed arrays, canvas pooling, `imageSmoothingEnabled = false`, and pattern deduplication are appropriate for a pixel-font tool.
- **Useful recovery concepts:** font-level and character-level history, local persistence, repair UI, and legacy normalization show awareness of real editing failure modes.
- **Broad interoperability ambition:** PXF, OTF/TTF, WOFF, WOFF2, SVG, SBIX, BMFont, Godot, Phaser, and standalone component exports create a strong product direction.
- **Some safe DOM practices:** many user-facing labels and comments are inserted with `textContent`, and errors are routed through a shared reporting helper.
- **Strong feature runway:** the Phase 13 OpenType roadmap is well-targeted; it should follow the stabilization work rather than precede it.

## Highest-value enhancement opportunities

### 1. Establish a trustworthy font build pipeline

Create a single intermediate font model:

`FontDocument → validated glyph/metrics model → outline/color tables → optional GSUB/GPOS → SFNT validator → WOFF/WOFF2 wrapper`

This should centralize glyph IDs, code points, widths, baseline, palette indices, kerning, and future OpenType features. Every exporter should consume the model instead of re-deriving identity and dimensions independently.

### 2. Treat standards validation as a release gate

Add fixture fonts for:

- monochrome OTF and TTF;
- COLR/CPAL and SVG color output;
- SBIX output;
- WOFF and WOFF2 round trips;
- kerning in both color and monochrome builds;
- multilingual and supplementary PUA glyphs;
- malformed/truncated PXF;
- empty, maximum-size, and high-color fonts.

Acceptance should include an independent parser, browser `FontFace` load, shaping output, table checksum validation, and visual pixel comparison.

### 3. Replace silent degradation with explicit diagnostics

The codec currently logs patch failures and returns the partially patched buffer. Export should instead return a structured result such as:

```text
{
  ok: false,
  format: "woff2",
  stage: "GPOS",
  message: "Pair positioning table failed validation",
  recoverable: false
}
```

The UI can then offer a safe fallback only when the user explicitly accepts it.

### 4. Make the gallery a deliberate storage product

Short term: wire and test the legacy socket correctly.  
Medium term: move new data access to a server-backed API with explicit authorization, pagination, payload validation, deduplicated reactions, and scoped comment queries. Keep the legacy adapter only as a migration reader until the dataset is fully migrated.

### 5. Make OpenType features composable

After the pipeline is stable, implement the Phase 13 tasks in this order:

1. stable glyph identity and feature data model;
2. GSUB lookup generation for `liga`, `dlig`, `frac`, `salt`, and `ss##`;
3. standards-correct GPOS integration with existing kerning;
4. one shaping engine for editor/gallery/export verification;
5. feature-aware previews and fallback diagnostics;
6. migration and interoperability fixtures.

## Prioritized remediation plan

### P0 — restore trust in core workflows

- Import and initialize `WebsimSocket`; verify gallery read/write flows.
- Correct the identity API and separate identity failures.
- Fix the async test runner and add a real browser smoke command.
- Freeze a canonical PXF v12 schema; update constants, docs, CLI, submissions, and loaders together.
- Harden `binaryToFont` with bounds, size, and checksum validation.

### P1 — make exports safe and standards-conformant

- Replace or fully validate the custom WOFF2 encoder.
- Rebuild GPOS correctly and inject it for monochrome and color exports.
- Add independent OTF/TTF/WOFF/WOFF2/SVG/SBIX fixture validation.
- Escape and validate all exported HTML, SVG, XML, CSS, and filenames.
- Fix the multiline layout bug and Unicode code-point handling.

### P2 — improve product reliability and accessibility

- Add schema migrations, quota-aware persistence, and recovery snapshots.
- Implement dialog focus management and an interactive accessible pixel grid.
- Paginate gallery data and scope social subscriptions.
- Split `script.js` into vertical feature modules and standardize event/state flow.
- Replace hard-coded status/admin identity checks with explicit authorization data.

### P3 — expand the differentiated typography product

- Deliver the Phase 13 OpenType feature model and GSUB features.
- Add a shared shaper and feature toggles to previews.
- Add variable-font or alternate-style authoring only after stable glyph IDs exist.
- Add vector-to-pixel import, batch automation, and documented engine integrations as separate tested packages.

## Recommended acceptance criteria for the next release

A release should not be called stable until all of the following are true:

- An anonymous visitor can open the editor without uncaught errors.
- A signed-in user can load the gallery, submit one font, reload it, like it, comment on it, and delete their own submission where authorized.
- The in-product test runner awaits every test and fails on rejected promises.
- PXF v12 round trips preserve glyph pixels, palettes, widths, kerning, Unicode keys, and checksum behavior.
- A malformed PXF file is rejected without large allocation or silent padding.
- Every exported font can be parsed independently; WOFF2 and color tables are verified in a browser.
- Kerning is present in both monochrome and color outputs when requested.
- Generated HTML/SVG/XML remains safe for adversarial names, tags, palettes, and Unicode.
- Core modals and the pixel grid are keyboard-operable and announce their state to assistive technology.
- Review and task statuses distinguish “implemented” from “verified.”

## Final verdict

The project has a compelling feature set and a solid foundation for a professional pixel-font workbench, but its current maturity is overstated by the existing roadmap and review. The next investment should be a correctness and verification sprint, especially around storage wiring, PXF version governance, binary safety, and export conformance. Once those foundations are dependable, the Phase 13 OpenType feature work can become a strong differentiator instead of adding more complexity to an already unverified pipeline.
