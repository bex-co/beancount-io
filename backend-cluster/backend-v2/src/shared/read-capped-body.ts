/**
 * A download that passed its byte cap. Its body was cancelled at the cap,
 * which ends the request, so nothing past the cap is read. `readBytes` were
 * downloaded by then: none when the declared length was over the cap.
 */
export class BodyTooLargeError extends Error {
  constructor(
    readonly maxBytes: number,
    readonly readBytes = 0,
  ) {
    super(`download is larger than ${maxBytes} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/**
 * `response`'s body, read whole only while it stays within `maxBytes`. A
 * declared `Content-Length` over the cap is refused before a byte is read;
 * otherwise the bytes are counted as they stream and the body is cancelled
 * once they pass the cap, so an object swapped for a larger one after its
 * size was checked is never buffered whole.
 */
export async function readCappedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw new BodyTooLargeError(maxBytes);
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new BodyTooLargeError(maxBytes, size);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
