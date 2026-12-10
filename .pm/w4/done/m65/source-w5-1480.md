# Smart Import takes any image type (an iPhone's HEIC, a TIFF scan, an SVG) and sends it straight to AI parsing; when the server refuses the format, the page says "A server error occurred while processing your file. Please try again in a few seconds."

**Severity:** minor. Nothing is written, but the reader is told to retry a file that can never be read, and the page's own refusal text ("Please use a CSV, PDF, OFX, or image file (PNG, JPG)") is never shown for it. **Owner:** `dashboard` (`features/importer`). No API change. **Estimate:** 30–45 minutes including tests and the message in 15 locales. **A2:** a photo of a paper statement is one of the ways the page invites ("Supports CSV, PDF, OFX, and image files"). A Mac user who drags in a photo AirDropped from an iPhone gets a `.heic`. Upload Receipt, one menu item away, refuses the same file at once with "Unsupported file type. Please upload a PDF, PNG, JPG, JPEG, or WebP."

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-06 (00:30–01:10 UTC on December 7) against `https://beancount.io`, production entry chunk `main-ieMZqlva.js`, import chunk `ledger._ledgerOwner._ledgerName.import-jkeDmMFz.js`, local HEAD `e15e829c5`. Isolated headless Chromium (Playwright MCP, `--headless --isolated`), 1440×1000, en-US, UTC, signed in as the QA owner on its designated disposable ledger `<qa-owner>/mcp-agent-eval`. A browser route aborted every GraphQL mutation and every other non-GET request, so nothing was uploaded, no parse ran and no AI token was spent (`aiCfoUsage.aiCfoTokensUsed` stayed 0). Each file ran on a fresh page load.

**Not deployment lag.** The served import chunk holds the same `["csv","pdf","ofx","qfx"]` allowlist and `startsWith("image/")` bypass as `main`, and no importer code has changed since the deployed build.

## Repro

1. Open `/ledger/<owner>/<ledger>/import?lang=en` and wait for **Browse files** to be enabled.
2. Choose `qa-photo.heic` (type `image/heic`). The page goes straight to AI parsing and sends `GenerateTempAssetUploadUrl` with `mimeType: "image/heic"`; with a real network it would then upload the file and call `ParseFile` with `fileFormat: "image"`.
   The HEIC case was seen on two fresh loads (once with the guard aborting the request, once with the simulated answer below).
3. The same happens for `qa-scan.tiff` (`image/tiff`). Any `image/*` type is taken, and the file picker offers all of them (`accept=".csv,.pdf,.ofx,.qfx,text/csv,application/pdf,image/*"`).

The server's answer was **simulated in the browser** (labelled as such; nothing reached the parse path): the upload URL and the upload were answered locally, and `ParseFile` was answered with the server's documented refusal for this file, `BAD_USER_INPUT` "objectKey must name a CSV, OFX, QIF or PDF export, or an image (JPEG, PNG, GIF, WEBP); it was uploaded as image/heic" with the hint "Save or export it in a format the models read (… a photo as JPEG or PNG) …" (the shape asserted by `backend-cluster/backend-v2/src/features/llm/api/__tests__/file-parse-parity.test.ts`, w21/325). The page then shows **Failed to Parse File** · "A server error occurred while processing your file. Please try again in a few seconds." · **Upload Different File**.

**Control:** on `/ledger/<owner>/<ledger>/receipt?lang=en`, the same `qa-photo.heic` gets "Unsupported file type. Please upload a PDF, PNG, JPG, JPEG, or WebP." and sends no request. On Smart Import, `qa-notes.txt` gets the page's own "This file type isn't supported. Please use a CSV, PDF, OFX, or image file (PNG, JPG)." and sends no request.

## Cause

- `dashboard/src/features/importer/components/steps/upload/file-upload.tsx:49-50`: `isImage = file.type.startsWith("image/")` skips the extension allowlist for every image type. `:138` lets the picker offer `image/*`.
- `utils/file-format-detector.ts:29-35` labels any `image/*` as `"image"`, and `hooks/use-multi-stage-parser.ts:55` sends every non-CSV file to `parseWithLlm` at once.
- The server reads only JPEG, PNG, GIF and WebP (`MODEL_IMAGE_TYPES`) and refuses the rest before the model with `BAD_USER_INPUT` and a hint (`backend-cluster/backend-v2/src/features/llm/service/llm-service.ts:281-288`).
- `components/steps/upload/parse-error-display.tsx:296`: any error that is not an encoding, empty-file, configuration or quota error renders `ServerError`, whose text (`importer.error.serverError`) says to try again in a few seconds. A refusal of the file itself reads as a passing outage.

## Fix

1. In `file-upload.tsx`, accept images only as JPEG, PNG, GIF or WebP (by type or by `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`), and narrow `accept` to match. Refuse any other image in the page with a message that names the type and the fix, for example "HEIC images can't be read. Export the photo as JPEG or PNG, then upload that file.", and send no request. Make `importer.upload.unsupportedFormatError` list the same image formats the server reads.
2. In `parse-error-display.tsx`, give a `BAD_USER_INPUT` answer from `ParseFile` its own localized state that says the file could not be read as a statement and what to upload instead, with **Upload Different File**. Keep "try again in a few seconds" for network failures and 5xx answers only.

## Done when

- On a fresh load at 1440×1000, choosing a `.heic`, `.tiff` or `.svg` on Smart Import shows the in-page refusal naming the readable image formats, and sends no `GenerateTempAssetUploadUrl`. A `.jpg`, `.png`, `.gif` and `.webp` still go to AI parsing as before.
- A `BAD_USER_INPUT` answer from `ParseFile` no longer shows "Please try again in a few seconds".
- Vitest covers both, and the tests fail on the current code. `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`FileUpload` and `ParseErrorDisplay` are used only by Smart Import's upload step. Upload Receipt has its own allowlist (`features/receipt/components/receipt-upload-zone.tsx:14-16`) and is the working control. Mobile has no statement import. The server side already refuses these formats on GraphQL, REST and MCP (w21/325), so no API change is needed.

## Dedupe

Searched `.pm/**` (open, `done/`, `blocked/`) for heic, `image/*`, `ALLOWED_EXTENSIONS`, `unsupportedFormatError`, "server error occurred while processing", "try again in a few seconds", `ServerError` and `parseFile`. [w21/325](../../../w21/done/325.md) (done) made the server refuse HEIC and other unreadable images on every surface, but the dashboard still offers and uploads them and hides the refusal. [w2/128](../../../w5/done/128.md) (done) moved the page's own refusals in-page. [w5/1449](../../../w5/blocked/1449.md) covers empty files on Upload Receipt and, with its 2026-12-06 addendum, on Smart Import's non-CSV path. [w5/1313](source-w5-1313.md) covers re-choosing a refused file. Nothing covers which image types Smart Import accepts or how it shows a server refusal.

## Unverified

The real server answer for a HEIC upload: this run sends no parse request, so the refusal above is the one the backend tests assert, replayed in the browser. A real `.svg` or `.avif` was not tried (the same `image/*` branch takes them).
