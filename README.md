<div align="center">

**[Open the app online →](https://oncillaa.github.io/apps/rowscope/)** · [Downloads](https://github.com/Oncillaa/rowscope/releases) · [All 15 portable tools](https://github.com/Oncillaa/oncilla-offline-studio/releases/tag/v1.1.0)

<img src="docs/banner.svg" width="100%" alt="RowScope · A local workbench for CSV files">

[Русский](README.ru.md) · [Run locally](#run-locally) · [Mobile screenshot](docs/mobile.png) · [MIT](LICENSE)

</div>

Open a CSV, see which columns need attention, and export only the rows you need. **No accounts, uploads, analytics, or runtime dependencies.** RowScope starts with a fictional order dataset so you can try the workspace without opening a file.

[![RowScope desktop showing the sample data grid, quality totals and amount distribution](docs/desktop.png)](docs/desktop.png)

## What it does

- Import an explicit UTF-8 CSV/TSV file, drop it onto the import dialog, or paste tabular text. Switch the header row off if needed. Delimiters auto-detect (comma, semicolon, tab, pipe), with manual override.
- Search all columns or a specific column, sort values, paginate, and select rows across pages. Click a row number to inspect full, wrapped cell text.
- Filter records with blanks, duplicates, or an unexpected field count. The profile uses all matching rows rather than just the visible page, showing distinct and empty counts, a numeric histogram or top values, and numeric min/average/max.
- Export selected rows in source order or all matching rows in the current sort order, as spreadsheet-safe CSV or exact cell text in JSON.
- Switch between EN and RU. After the initial HTTPS or localhost visit and app-shell setup, supported browsers can reopen the app offline.

## Run locally

Requires a modern browser and any static file server. For example, from this repo:

```bash
python3 -m http.server 8787 --bind 127.0.0.1
```

On Windows use `py -m http.server 8787 --bind 127.0.0.1`. Open [http://127.0.0.1:8787/](http://127.0.0.1:8787/). Opening `index.html` directly as a file is not supported because the browser loads JavaScript modules.

For static hosting, place the app at any directory, including a GitHub Pages repo subpath. Publish **only** `index.html`, `manifest.webmanifest`, `sw.js`, and the contents of `src/` and `assets/`. Serve the directory at a URL ending in `/`. The service worker stays within that directory and caches only the named app assets.

## What counts as a quality issue?

| Signal | Definition |
| :--- | :--- |
| Empty cell | Empty or whitespace-only text, including missing fields in short rows. Values like `NULL` are literal text, not blanks. |
| Duplicate | A subsequent occurrence of the exact same parsed row (same field count and cell text). The initial occurrence is not flagged. |
| Uneven width | The parsed row has more or fewer fields than the header, or than the first record when there is no header. The grid retains extra columns and visually fills missing fields. |

Numeric profiles detect finite numbers with a decimal point and optional exponent; localized decimal commas, currencies, and dates remain text. Purely blank physical lines are skipped, but a deliberately empty record such as `,,` is still parsed as data when valid for the chosen delimiter. Malformed quotes are rejected with a source line number. Excel workbooks and non-UTF-8 encodings are not supported.

## Export and privacy

CSV uses UTF-8 with a BOM, comma separators, every field quoted, and CRLF record boundaries. To reduce spreadsheet formula injection risk, RowScope prefixes potentially formula-like data and headers with an apostrophe. This includes negative-looking values and spreadsheet delimiter directives such as `sep=;`. This is a conservative mitigation, not a guarantee about every spreadsheet importer. Choose JSON for unmodified cell text. Both formats use unique display labels, generate labels for blank headers, and export a rectangular grid; missing fields are empty strings. Original quoting, delimiter, duplicate header labels, and missing-field structure are not preserved.

Imports and edits to the view stay in the current tab's memory; reopening or reloading starts with the sample again. Only the optional language preference can persist in browser storage. The offline cache contains static application files, not user data. Limits: **5 MiB, 20,000 data rows, 128 columns, 500,000 expanded cells, 20,000 UTF-16 code units per cell.**

## Verify

```bash
npm test                        # Node.js 20+; no npm install
# Optional real Chromium desktop + mobile smoke test:
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/browser_smoke.py
# Add --screenshots docs to refresh the genuine app captures.
# Add --chromium /path/to/chromium to run an existing Chromium binary.
```

The smoke test serves the app under `/apps/rowscope/` and checks import, quality and text filters, sorting, record details, cross-page selection, both export formats, mobile overflow, localization, and offline reload. Screenshots come from Chromium with fictional data, not a mockup. No physical phone is required for the test; device-specific install UX isn't covered.

[MIT license](LICENSE)
