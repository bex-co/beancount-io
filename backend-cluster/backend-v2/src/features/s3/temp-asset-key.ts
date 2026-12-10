import { posix } from "node:path";
import { BadUserInputError } from "@/shared/errors";

export const S3_PREFIX_TMP = "tmp";

/**
 * The extension an upload key may carry: the filename's, when it is 1 to 16
 * ASCII letters or digits after the dot. The upload URL refuses any other,
 * keeping keys URL- and S3-safe and well under S3's 1,024-byte ceiling
 * (w31-routine/043).
 */
export const SAFE_EXTENSION_RE = /^\.[A-Za-z0-9]{1,16}$/;

/**
 * The extension the upload URL gave `objectKey`, lowercased, or `""` when it
 * has none the rule above allows.
 */
export function tempAssetKeyExtension(objectKey: string): string {
  const extension = posix.extname(objectKey);
  return SAFE_EXTENSION_RE.test(extension) ? extension.toLowerCase() : "";
}

/**
 * The filename the temporary `objectKey` is promoted under: the key past
 * `tmp/` and its owner segment. The owner is addressing, not content, so it
 * never becomes part of the permanent key or the served filename; keys
 * without the segment (minted before owner binding) pass through whole. Known
 * before the copy, so an entry can name its receipt before the receipt is
 * promoted (w31-routine/433).
 */
export function promotedAssetFilename(objectKey: string): string {
  const relativePath = objectKey.slice(`${S3_PREFIX_TMP}/`.length);
  return relativePath.slice(relativePath.indexOf("/") + 1);
}

/**
 * Temporary objects are bound to their uploader by their trusted key shape.
 * The owner segment is never accepted from a request independently of the key.
 */
export function isTempAssetOwnedBy(
  objectKey: string,
  ownerId: string,
): boolean {
  const expected = `${S3_PREFIX_TMP}/${ownerId}/`;
  return objectKey.startsWith(expected) && objectKey.length > expected.length;
}

/**
 * A blank key is a malformed request, not an authorization question.
 *
 * Passed on, it fails the ownership check above and comes back as FORBIDDEN
 * with advice about ledger permissions — for a caller whose only mistake was
 * sending an empty string (w5/054). Services call this before authorizing, so
 * the refusal names the argument instead.
 */
export function assertTempAssetKey(objectKey: string, field: string): void {
  if (typeof objectKey !== "string" || objectKey.trim() === "") {
    throw new BadUserInputError(
      `${field} must not be empty`,
      field,
      `Pass the object key of an upload you made: it starts with \`${S3_PREFIX_TMP}/\` and is returned when the upload URL is created.`,
    );
  }
}
