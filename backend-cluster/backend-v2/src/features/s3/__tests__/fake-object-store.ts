import http from "node:http";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";

export type StoreBehaviour = {
  /** Refuse a copy whose `x-amz-copy-source-if-match` names another ETag. */
  honoursCopyIfMatch?: boolean;
  /** A copy keeps the source's ETag (an MD5), or gets one of its own. */
  copyKeepsEtag?: boolean;
  /** The most keys one answer to a list holds; S3's own is 1,000. */
  pageSize?: number;
};

type StoredObject = {
  body: Buffer;
  etag: string;
  /** `null`: a list names the object without the time it was written. */
  lastModified: Date | null;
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
  pageSize = 1_000,
}: StoreBehaviour = {}) {
  const objects = new Map<string, StoredObject>();
  const refusedCopies: string[] = [];
  /** Every key a GET asked for, in order. */
  const reads: string[] = [];
  /** The method and key of every request, a list's with its prefix. */
  const requests: string[] = [];
  /** What a request is answered instead of the object, or of its absence. */
  const answers: {
    read?: number;
    missing: number;
    /** Send an object, and answer its HEAD, without its length. */
    chunked?: boolean;
    list?: number;
    delete?: number;
    /** Accept every request, or every delete, and never answer it. */
    never?: boolean | "delete";
    /** List the whole bucket, whatever prefix is asked for. */
    ignoresPrefix?: boolean;
    /** Begin a list again after its last page, for ever. */
    listsForEver?: boolean;
  } = { missing: 404 };
  let copies = 0;
  const put = (
    key: string,
    body: Buffer,
    lastModified: Date | null = new Date(),
  ) =>
    objects.set(key, {
      body,
      etag: `"${createHash("md5").update(body).digest("hex")}"`,
      lastModified,
    });
  /** One page of a ListObjectsV2, in key order; its token is the last key. */
  const listXml = (query: URLSearchParams) => {
    const prefix = answers.ignoresPrefix ? "" : (query.get("prefix") ?? "");
    const after = query.get("continuation-token") ?? "";
    const all = [...objects.keys()]
      .filter((key) => key.startsWith(prefix))
      .sort();
    let left = all.filter((key) => key > after);
    if (answers.listsForEver && left.length === 0) left = all;
    const page = left.slice(0, pageSize);
    const truncated = answers.listsForEver || left.length > page.length;
    const contents = page.map((key) => {
      const written = objects.get(key)?.lastModified;
      return `<Contents><Key>${key}</Key>${written ? `<LastModified>${written.toISOString()}</LastModified>` : ""}</Contents>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>${truncated}</IsTruncated>${truncated ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : ""}${contents.join("")}</ListBucketResult>`;
  };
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
    const isList =
      request.method === "GET" && url.searchParams.has("list-type");
    requests.push(
      isList
        ? `LIST ${url.searchParams.get("prefix")}`
        : `${request.method} ${key}`,
    );
    if (answers.never === true) return;
    if (answers.never === "delete" && request.method === "DELETE") return;
    const fail = (status: number) =>
      response
        .writeHead(status)
        .end(errorXml(status === 403 ? "AccessDenied" : "SlowDown"));
    if (isList) {
      if (answers.list) {
        fail(answers.list);
        return;
      }
      response
        .writeHead(200, { "Content-Type": "application/xml" })
        .end(listXml(url.searchParams));
      return;
    }
    if (request.method === "GET") {
      reads.push(key);
      if (answers.read) {
        fail(answers.read);
        return;
      }
      if (!(expiryOf(url) > Date.now())) {
        fail(403);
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
      const lastModified = new Date();
      objects.set(key, { body: source.body, etag, lastModified });
      response
        .writeHead(200, { "Content-Type": "application/xml" })
        .end(
          `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${etag.replaceAll('"', "&quot;")}</ETag><LastModified>${lastModified.toISOString()}</LastModified></CopyObjectResult>`,
        );
      return;
    }
    if (request.method === "DELETE") {
      if (answers.delete) {
        fail(answers.delete);
        return;
      }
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
    requests,
    answers,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
