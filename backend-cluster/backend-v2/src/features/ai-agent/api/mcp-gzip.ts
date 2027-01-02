import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { PassThrough, pipeline } from "node:stream";
import { constants, createGzip } from "node:zlib";

/**
 * Stands in for `res` as what the MCP transport writes its answer to, and
 * gzips the answer's event stream on the way to `res`. Each event is flushed
 * as it is written, so progress and keep-alives are not held back. Any other
 * answer (a refusal in JSON, an empty 202) passes through unchanged.
 *
 * Compressing is safe here although answers hold private data beside text that
 * others may have written (BREACH): the endpoint refuses browser sessions, so
 * no web page can make a client ask again and again with its credential.
 */
export function gzipEventStream(res: ServerResponse): ServerResponse {
  const answer = new PassThrough();
  const outgoing = Object.assign(answer, {
    writeHead(status: number, headers: OutgoingHttpHeaders = {}) {
      // The transport hands over lower-case names.
      const { "content-length": _, ...rest } = headers;
      // A client that hung up, before this or later, destroys `answer` too,
      // which is how the transport learns of it. There is no one to tell.
      const done = () => {};
      if (String(rest["content-type"]).startsWith("text/event-stream")) {
        res.writeHead(status, { ...rest, "content-encoding": "gzip" });
        const gzip = createGzip({ flush: constants.Z_SYNC_FLUSH });
        pipeline(answer, gzip, res, done);
      } else {
        res.writeHead(status, headers);
        pipeline(answer, res, done);
      }
      return outgoing;
    },
    flushHeaders: () => res.flushHeaders(),
  });
  Object.defineProperty(outgoing, "headersSent", {
    get: () => res.headersSent,
  });
  // The transport needs a writable with these three members, not all of
  // ServerResponse.
  return outgoing as unknown as ServerResponse;
}
