import { BadUserInputError } from "@/shared/errors";

const MIB = 1024 * 1024;

/**
 * The cap as the refusal's hint and the upload-URL descriptions both spell it:
 * `20 MiB (20,971,520 bytes)`.
 */
export function formatTempAssetLimit(maxBytes: number): string {
  return `${maxBytes / MIB} MiB (${maxBytes.toLocaleString("en-US")} bytes)`;
}

/**
 * The refusal for an upload larger than the API reads (`tempAssetMaxBytes`).
 * The upload URL signs no length, so only the reader can enforce the cap;
 * the hint names it.
 */
export function tempAssetTooLargeError(
  field: string,
  maxBytes: number,
): BadUserInputError {
  const limit = formatTempAssetLimit(maxBytes);
  return new BadUserInputError(
    `${field} names a file larger than ${limit}`,
    field,
    `Upload a file of at most ${limit}: export a long statement as shorter date ranges, or save a scan or photo at a lower resolution.`,
  );
}

/**
 * Refuse an upload whose stored size is over `maxBytes` before it is
 * downloaded. The download is capped as well: the upload URL can replace the
 * object after this check, until it expires.
 */
export function assertTempAssetSize(
  contentLength: number | undefined,
  maxBytes: number,
  field: string,
): void {
  if (contentLength !== undefined && contentLength > maxBytes) {
    throw tempAssetTooLargeError(field, maxBytes);
  }
}
