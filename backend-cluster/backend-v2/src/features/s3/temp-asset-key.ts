import { posix } from "node:path";
import { BadUserInputError } from "@/shared/errors";

export const S3_PREFIX_TMP = "tmp";

/**
 * One segment of a temporary key, the owner or the name before its
 * extension: nanoid's URL alphabet. It spells every user id (ObjectId hex,
 * prefixed base58 nanoids) and the upload's `{date}-{nanoid}` name, and holds
 * no separator, dot, escape, or control character.
 */
const KEY_SEGMENT = "[A-Za-z0-9_-]+";
const KEY_EXTENSION = "\\.[A-Za-z0-9]{1,16}";

/**
 * The extension an upload key may carry: the filename's, when it is 1 to 16
 * ASCII letters or digits after the dot. The upload URL refuses any other,
 * keeping keys URL- and S3-safe and well under S3's 1,024-byte ceiling
 * (w31-routine/043).
 */
export const SAFE_EXTENSION_RE = new RegExp(`^${KEY_EXTENSION}$`);

/** A user id the upload URL can bind a key to: one key segment. */
export const TEMP_ASSET_OWNER_RE = new RegExp(`^${KEY_SEGMENT}$`);

/**
 * The keys the upload URL mints, and only those: `tmp/{ownerId}/{name}`, the
 * name one segment with at most the one extension above. Sharing these parts
 * with the upload URL keeps every key it issues inside the shape.
 */
const TEMP_ASSET_KEY_RE = new RegExp(
  `^${S3_PREFIX_TMP}/(${KEY_SEGMENT})/${KEY_SEGMENT}(?:${KEY_EXTENSION})?$`,
);

/**
 * The extension the upload URL gave `objectKey`, lowercased, or `""` when it
 * has none {@link SAFE_EXTENSION_RE} allows.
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
 * A key outside the minted shape (a dot segment, a nested or escaped path, a
 * query, fragment, or control character) belongs to no one, so it is refused
 * exactly as a foreign or missing key is (w23-routine/066).
 */
export function isTempAssetOwnedBy(
  objectKey: string,
  ownerId: string,
): boolean {
  return TEMP_ASSET_KEY_RE.exec(objectKey)?.[1] === ownerId;
}

/**
 * A blank key is a malformed request, not an authorization question.
 *
 * Passed on, it fails the ownership check above and comes back as FORBIDDEN
 * with advice about ledger permissions — for a caller whose only mistake was
 * sending an empty string (w5/054). Services call this before authorizing, so
 * the refusal names the argument instead.
 *
 * Any other key goes on to authorization, which refuses one outside the
 * minted shape through {@link isTempAssetOwnedBy}: the concealed NOT_FOUND a
 * foreign key gets, after the credential's own checks, on every surface.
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
