import http from "node:http";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";

export type StoreBehaviour = {
  /** Refuse a copy whose `x-amz-copy-source-if-match` names another ETag. */
  honoursCopyIfMatch?: boolean;
  /** A copy keeps the source's ETag (an MD5), or gets one of its own. */
  copyKeepsEtag?: boolean;
};

function errorXml(code: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`;
}

/** When a presigned URL's link ends, in epoch milliseconds. */
function expiryOf(link: URL): number {
  const signedAt = (link.searchParams.get("X-Amz-Date") ?? "").replace(
    /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
    "$1-$2-$3T$4:$5:$6Z",
  );
  return (
    Date.parse(signedAt) +
    Number(link.searchParams.get("X-Amz-Expires")) * 1_000
  );
}

/**
 * A path-style object store on loopback holding one bucket in memory, for
 * tests that run the real S3 client. It checks a presigned GET's expiry, not
 * its signature.
 */
export async function startObjectStore({
  honoursCopyIfMatch = true,
  copyKeepsEtag = true,
}: StoreBehaviour = {}) {
  const objects = new Map<string, { body: Buffer; etag: string }>();
  const refusedCopies: string[] = [];
  /** Every key a GET asked for, in order. */
  const reads: string[] = [];
  /** What a GET or a HEAD answers instead of the object, or of its absence. */
  const answers: {
    read?: number;
    missing: number;
    /** Send an object, and answer its HEAD, without its length. */
    chunked?: boolean;
  } = { missing: 404 };
  let copies = 0;
  const put = (key: string, body: Buffer) =>
    objects.set(key, {
      body,
      etag: `"${createHash("md5").update(body).digest("hex")}"`,
    });
  const keyOf = (path: string) =>
    path
      .replace(/^\//, "")
      .split("/")
      .slice(1)
      .map(decodeURIComponent)
      .join("/");

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://store");
    const key = keyOf(url.pathname);
    const object = objects.get(key);
    const copySource = request.headers["x-amz-copy-source"];
    if (request.method === "GET") {
      reads.push(key);
      if (answers.read) {
        response.writeHead(answers.read).end(errorXml("SlowDown"));
        return;
      }
      if (!(expiryOf(url) > Date.now())) {
        response.writeHead(403).end(errorXml("AccessDenied"));
        return;
      }
      if (!object) {
        response
          .writeHead(answers.missing)
          .end(
            errorXml(answers.missing === 404 ? "NoSuchKey" : "AccessDenied"),
          );
        return;
      }
      response
        .writeHead(200, {
          ...(!answers.chunked && { "Content-Length": object.body.length }),
          "Content-Type":
            url.searchParams.get("response-content-type") ??
            "binary/octet-stream",
        })
        .end(object.body);
      return;
    }
    if (request.method === "HEAD") {
      if (answers.read || !object) {
        response.writeHead(answers.read ?? answers.missing).end();
        return;
      }
      response
        .writeHead(200, {
          ...(!answers.chunked && { "Content-Length": object.body.length }),
          "Content-Type": "application/pdf",
          ETag: object.etag,
        })
        .end();
      return;
    }
    if (request.method === "PUT" && typeof copySource === "string") {
      const source = objects.get(keyOf(copySource));
      if (!source) {
        response.writeHead(404).end(errorXml("NoSuchKey"));
        return;
      }
      const ifMatch = request.headers["x-amz-copy-source-if-match"];
      if (
        honoursCopyIfMatch &&
        ifMatch !== undefined &&
        ifMatch !== source.etag
      ) {
        refusedCopies.push(key);
        response.writeHead(412).end(errorXml("PreconditionFailed"));
        return;
      }
      copies += 1;
      const etag = copyKeepsEtag ? source.etag : `"copy-${copies}"`;
      objects.set(key, { body: source.body, etag });
      response
        .writeHead(200, { "Content-Type": "application/xml" })
        .end(
          `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${etag.replaceAll('"', "&quot;")}</ETag><LastModified>2026-12-20T00:00:00.000Z</LastModified></CopyObjectResult>`,
        );
      return;
    }
    if (request.method === "DELETE") {
      objects.delete(key);
      response.writeHead(204).end();
      return;
    }
    response.writeHead(501).end(errorXml("NotImplemented"));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    put,
    get: (key: string) => objects.get(key)?.body,
    delete: (key: string) => objects.delete(key),
    keys: (prefix: string) =>
      [...objects.keys()].filter((key) => key.startsWith(prefix)),
    refusedCopies: () => refusedCopies,
    reads,
    answers,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
