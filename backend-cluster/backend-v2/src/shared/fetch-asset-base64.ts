/**
 * Fetch an asset (data: URI or remote/presigned URL): its content as base64,
 * and the media type it was served with, when it names one. `missing` is what
 * a 404 throws, so the caller says what was absent instead of an unexpected
 * download failure (w1/190).
 */
export async function fetchAssetAsBase64(
  url: string,
  missing?: () => Error,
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
  const res = await fetch(url);
  if (res.status === 404 && missing) throw missing();
  if (!res.ok)
    throw new Error(`asset download failed with status ${res.status}`);
  const contentType = res.headers.get("content-type");
  return {
    base64: Buffer.from(await res.arrayBuffer()).toString("base64"),
    ...(contentType && { contentType }),
  };
}
