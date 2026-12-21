import { posix } from "node:path";
import { mediaTypeEssence } from "@/shared/media-type";

/**
 * The media types a download a person opens may be served as, and the type
 * each is served with: documents, images and plain text, which browsers
 * preview without running script, and HTML e-receipts, which keep previewing
 * on the storage host's origin, never the dashboard's. Bank CSVs read as text.
 */
const VIEW_TYPES: Readonly<Record<string, string>> = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  // Not registered, but what some browsers and pickers declare for a JPEG.
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/gif": "image/gif",
  "image/webp": "image/webp",
  "image/heic": "image/heic",
  "image/heif": "image/heif",
  "image/avif": "image/avif",
  "image/bmp": "image/bmp",
  "image/tiff": "image/tiff",
  "text/plain": "text/plain",
  "text/csv": "text/plain",
  "text/html": "text/html; charset=utf-8",
};

/** The media type each extension names, by the lowercased extension. */
const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".html": "text/html",
  ".htm": "text/html",
};

/**
 * The extensions a download previews under, matched in any case, in the
 * order above. The download-URL descriptions name them from this list.
 */
export const PREVIEW_EXTENSIONS: readonly string[] = Object.entries(
  EXTENSION_TYPES,
)
  .filter(([, mediaType]) => Object.hasOwn(VIEW_TYPES, mediaType))
  .map(([extension]) => extension);

const DEFAULT_DOWNLOAD_NAME = "download";

/** RFC 8187 `value-chars`: percent-encode everything outside `attr-char`. */
function encodeExtValue(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * `attachment` naming the file: a quoted ASCII `filename` without quotes,
 * backslashes or control characters and with other non-ASCII characters as
 * `_`, followed by the exact name as `filename*=UTF-8''…` whenever the two
 * differ (RFC 6266 §4.3). The header is ASCII whatever the name.
 */
function attachmentDisposition(basename: string): string {
  const name =
    basename.toWellFormed().replace(/\p{Cc}/gu, "") || DEFAULT_DOWNLOAD_NAME;
  const fallback =
    name.replace(/["\\]/g, "").replace(/[^\x20-\x7e]/g, "_") ||
    DEFAULT_DOWNLOAD_NAME;
  const quoted = `attachment; filename="${fallback}"`;
  return fallback === name
    ? quoted
    : `${quoted}; filename*=UTF-8''${encodeExtValue(name)}`;
}

/** The essence of the stored type, or undefined when it cannot be read. */
async function readEssence(
  readStoredType: () => Promise<string | undefined>,
): Promise<string | undefined> {
  try {
    return mediaTypeEssence(await readStoredType());
  } catch {
    return undefined;
  }
}

/**
 * The response overrides a presigned GET a person opens is signed with.
 *
 * A key with an extension is served by its extension alone, never by the type
 * stored with the object, which the uploader chose, and `readStoredType` is
 * not called. A key without one (an upload made without a filename) is served
 * by its stored type, read once through `readStoredType`, when that type is
 * on the same list. Anything else, and a read that fails, downloads as
 * `application/octet-stream` under the key's own file name.
 */
export async function viewResponseOverrides(
  objectKey: string,
  readStoredType: () => Promise<string | undefined>,
): Promise<{
  ResponseContentType: string;
  ResponseContentDisposition?: string;
}> {
  const basename = posix.basename(objectKey);
  const extension = posix.extname(basename);
  const mediaType = extension
    ? EXTENSION_TYPES[extension.toLowerCase()]
    : await readEssence(readStoredType);
  const type = mediaType && VIEW_TYPES[mediaType];
  if (type) return { ResponseContentType: type };
  return {
    ResponseContentType: "application/octet-stream",
    ResponseContentDisposition: attachmentDisposition(basename),
  };
}
