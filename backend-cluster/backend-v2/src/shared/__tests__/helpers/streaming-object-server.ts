import http from "node:http";
import type { AddressInfo } from "node:net";

const CHUNK_BYTES = 64 * 1024;

/**
 * A loopback object store that serves one `size`-byte body of ASCII `1`s at
 * any path, written with backpressure, so `sent()` counts only what the
 * client has pulled (plus socket buffers). `declareLength: false` sends no
 * `Content-Length`, as a store that lies about or omits it would, so only a
 * streaming cap can stop the read. `closedEarly` settles once the response
 * closes, true when the client hung up before the whole body was written.
 */
export async function startStreamingObjectServer({
  size,
  declareLength = true,
  contentType = "text/csv",
}: {
  size: number;
  declareLength?: boolean;
  contentType?: string;
}) {
  let sent = 0;
  let settleClosed: (early: boolean) => void = () => undefined;
  const closedEarly = new Promise<boolean>((resolve) => {
    settleClosed = resolve;
  });
  const chunk = Buffer.alloc(CHUNK_BYTES, "1");
  const server = http.createServer((_request, response) => {
    response.writeHead(200, {
      "Content-Type": contentType,
      ...(declareLength && { "Content-Length": size }),
    });
    response.on("close", () => settleClosed(!response.writableFinished));
    const pump = () => {
      while (sent < size) {
        const n = Math.min(CHUNK_BYTES, size - sent);
        sent += n;
        if (!response.write(n === CHUNK_BYTES ? chunk : chunk.subarray(0, n))) {
          response.once("drain", pump);
          return;
        }
      }
      response.end();
    };
    pump();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/object`,
    sent: () => sent,
    closedEarly,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
