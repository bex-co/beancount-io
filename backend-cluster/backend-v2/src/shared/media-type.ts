/**
 * One media-type rule for both ends of an upload: the URL signer checks a
 * declared type with it, and a parse reads the stored type back with it.
 *
 * The type and subtype are case-insensitive, and parameters never change the
 * format (RFC 9110 §8.3.1). The signer signs a declared type exactly as given
 * (w31-routine/043), so the stored object keeps that spelling, `Application/PDF` or
 * `image/jpeg; charset=binary` included; a parse compares only its essence
 * (w31-routine/396).
 */

// RFC 6838 §4.2 restricted-name (1..127 chars, starting with alnum).
const MEDIA_TYPE_NAME = "[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}";
// RFC 9110 §5.6.2 token (no whitespace or control characters).
const HTTP_TOKEN = "[A-Za-z0-9!#$%&'*+.^_`|~-]+";
// RFC 9110 §5.6.4 quoted-string restricted to printable ASCII and plain space.
const QUOTED_STRING =
  '"(?:[ \\x21\\x23-\\x5b\\x5d-\\x7e]|\\\\[ \\x21-\\x7e])*"';
const ESSENCE = `${MEDIA_TYPE_NAME}/${MEDIA_TYPE_NAME}`;
const ESSENCE_RE = new RegExp(`^${ESSENCE}$`);
const PARAMETER = ` *; *(${HTTP_TOKEN})=(${HTTP_TOKEN}|${QUOTED_STRING})`;
const MEDIA_TYPE_RE = new RegExp(`^${ESSENCE}(?:${PARAMETER})*$`);

/** Whether `value` is a whole media type: `type/subtype`, then any `; name=value` parameters. */
export function isMediaType(value: string): boolean {
  return MEDIA_TYPE_RE.test(value);
}

/**
 * The format a media type names: its `type/subtype` in lowercase with the
 * parameters dropped, so `Application/PDF` and `application/pdf; name="r.pdf"`
 * both read `application/pdf`. Undefined when there is no `type/subtype`.
 */
export function mediaTypeEssence(
  value: string | undefined,
): string | undefined {
  const essence = value?.split(";")[0].trim();
  return essence && ESSENCE_RE.test(essence)
    ? essence.toLowerCase()
    : undefined;
}

/** The extension a file of each common receipt type is named with. */
const RECEIPT_EXTENSIONS: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/bmp": ".bmp",
  "image/tiff": ".tif",
  "text/plain": ".txt",
  "text/html": ".html",
  "message/rfc822": ".eml",
};

/**
 * The extension a receipt of this media type is named with, read by its
 * essence, so `Image/HEIC` and `application/pdf; name="r.pdf"` both name one.
 * `""` for a type with no common receipt extension, a generic one such as
 * `binary/octet-stream`, or none (w31-routine/431).
 */
export function receiptExtensionOf(value: string | undefined): string {
  const essence = mediaTypeEssence(value);
  return (essence && RECEIPT_EXTENSIONS[essence]) ?? "";
}

/**
 * The `charset` a whole media type declares, unquoted, so
 * `text/csv; Charset="windows-1252"` reads `windows-1252`. Parameter names
 * are case-insensitive (RFC 9110 §5.6.6). Undefined when it declares none or
 * is not a whole media type. A parse decodes a text upload with it (w31-routine/412).
 */
export function mediaTypeCharset(
  value: string | undefined,
): string | undefined {
  if (!value || !isMediaType(value)) return undefined;
  const essenceEnd = value.search(/[ ;]/);
  if (essenceEnd < 0) return undefined;
  const parameters = new RegExp(PARAMETER, "y");
  parameters.lastIndex = essenceEnd;
  for (
    let match = parameters.exec(value);
    match;
    match = parameters.exec(value)
  ) {
    const [, name, raw] = match;
    if (name.toLowerCase() !== "charset") continue;
    return raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, "$1") : raw;
  }
  return undefined;
}
