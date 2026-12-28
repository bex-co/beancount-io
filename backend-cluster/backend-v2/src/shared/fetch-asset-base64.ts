import { BodyTooLargeError, readCappedBody } from "@/shared/read-capped-body";

/**
 * Fetch an asset (data: URI or remote/presigned URL): its content as base64,
 * and the media type it was served with, when it names one. `missing` is what
 * a 404 throws, so the caller says what was absent instead of an unexpected
 * download failure (w1/190). A remote body is read up to `maxBytes`: past it
 * the download is cancelled and `tooLarge` (else a `BodyTooLargeError`) is
 * thrown, so an oversized object is never buffered whole. A data: URI is
 * already in memory and is not downloaded.
 */
export async function fetchAssetAsBase64(
  url: string,
  options: {
    maxBytes: number;
    missing?: () => Error;
    tooLarge?: () => Error;
  },
): Promise<{ base64: string; contentType?: string }> {
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    const contentType = url
      .slice("data:".length, comma)
      .replace(/;base64$/, "");
    return {
      base64: url.slice(comma + 1),
      ...(contentType && { contentType }),
    };
  }
  const { maxBytes, missing, tooLarge } = options;
  const res = await fetch(url);
  if (res.status === 404 && missing) throw missing();
  if (!res.ok)
    throw new Error(`asset download failed with status ${res.status}`);
  const contentType = res.headers.get("content-type");
  const bytes = await readCappedBody(res, maxBytes).catch((error: unknown) => {
    if (error instanceof BodyTooLargeError && tooLarge) throw tooLarge();
    throw error;
  });
  return {
    base64: Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    ).toString("base64"),
    ...(contentType && { contentType }),
  };
}
