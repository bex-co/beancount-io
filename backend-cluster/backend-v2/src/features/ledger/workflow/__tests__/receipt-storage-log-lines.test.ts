import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import winston from "winston";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import type { Identity } from "@/server/api/identity";
import { logger } from "@/shared/logger";

// The deployed logger: production's winston JSON format, one line per entry.
jest.mock("@/config/config", () => {
  const actual =
    jest.requireActual<typeof import("@/config/config")>("@/config/config");
  return { ...actual, config: { ...actual.config, env: "production" } };
});

/**
 * Every line a receipt insert writes when storage refuses its clean-up, as the
 * production logger writes it. The real S3 client calls a loopback store that
 * refuses a request's signature the way S3 does: its answer repeats the access
 * key id and the request that was signed, and the client copies each of them
 * onto the error. No line may carry any of it, and each keeps what diagnoses
 * the failure.
 */

const ACCESS_KEY_ID = "fixtureAccessKeyId";
const REQUEST_ID = "fixtureRequest42";
const SENT = [ACCESS_KEY_ID, "AWS4-HMAC-SHA256", "CanonicalRequest"];

const RECEIPT_KEY = "tmp/usr_1/2026-12-20-abcdefgh.pdf";
const ETAG = '"fixture-etag"';
const IDENTITY: Identity = {
  userId: "usr_1",
  method: "session",
  scopes: new Set(),
};

/** The method the store refuses; it answers every other one. */
let refused = "";
/** What the store answered a refused request with. */
const refusals: string[] = [];
const written: string[] = [];
const lines = () =>
  written.map((line) => JSON.parse(line) as Record<string, unknown>);

let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.setHeader("x-amz-request-id", REQUEST_ID);
      if (request.method === refused) {
        const signed = request.headers.authorization ?? "";
        const keyId = /Credential=([^/]+)/.exec(signed)?.[1] ?? "";
        const answer = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>SignatureDoesNotMatch</Code><Message>The signature does not match</Message><AWSAccessKeyId>${keyId}</AWSAccessKeyId><StringToSign>${signed}</StringToSign><CanonicalRequest>${request.method} ${request.url}</CanonicalRequest></Error>`;
        refusals.push(answer);
        response.writeHead(403, { "content-type": "application/xml" });
        response.end(answer);
        return;
      }
      response.setHeader("etag", ETAG);
      if (request.method === "HEAD") response.setHeader("content-length", 10);
      response.end(
        request.method === "PUT"
          ? `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${ETAG}</ETag></CopyObjectResult>`
          : undefined,
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const winstonInstance = (
    logger as unknown as { winstonInstance: winston.Logger }
  ).winstonInstance;
  winstonInstance.clear();
  winstonInstance.add(
    new winston.transports.Stream({
      stream: new Writable({
        write(chunk, _encoding, done) {
          written.push(...String(chunk).trim().split("\n"));
          done();
        },
      }),
    }),
  );
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  written.length = 0;
  refusals.length = 0;
});

function receiptWorkflow() {
  const tempAssetMaxBytes = 1024;
  const storage = new AssetStorageService(
    {
      region: "us-east-1",
      bucket: "fixture",
      accessKeyId: ACCESS_KEY_ID,
      secretAccessKey: "fixture-secret-key",
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
    },
    {} as never,
    { tempAssetMaxBytes },
  );
  return new LedgerReceiptWorkflow(
    {
      getAdminClient: () => ({
        ledgers: {
          getLedger: async () => ({
            data: { success: true, data: { id: 42 } },
          }),
        },
      }),
      getPublicApiClient: async () => ({
        reports: {
          getLedgerBcioOptions: async () => ({
            data: {
              success: true,
              data: { receipt_storage: "s3", default_file: "main.bean" },
            },
          }),
        },
      }),
    } as never,
    storage,
    { writeBulkEntries: async () => ({ success: true }) } as never,
    { dashboard: { url: "https://dash.example" }, tempAssetMaxBytes },
    { authorizeOrThrow: jest.fn() } as never,
  );
}

it.each([
  ["PUT", "error", "Receipt entry committed but its upload was not promoted"],
  ["DELETE", "warn", "Failed to delete temp receipt asset after promotion"],
])(
  "a %s that storage refuses is logged by its status and request id, without the request it signed",
  async (method, level, message) => {
    refused = method;

    await expect(
      receiptWorkflow().insertReceiptTransaction({
        ledgerId: "alice/books",
        receiptObjectKey: RECEIPT_KEY,
        input: {
          date: "2026-12-20",
          payee: "Synthetic Cafe",
          description: "Coffee",
          postings: [
            {
              account: "Expenses:Food",
              amountNumber: "5.00",
              amountCurrency: "USD",
            },
            {
              account: "Assets:Cash",
              amountNumber: "-5.00",
              amountCurrency: "USD",
            },
          ],
          documentAccount: "Assets:Cash",
        },
        identity: IDENTITY,
      }),
    ).resolves.toMatchObject({ success: true });

    // The store's answer named the key id, so the client's error did too.
    expect(refusals.join("\n")).toContain(ACCESS_KEY_ID);
    for (const line of written) {
      for (const sent of SENT) expect(line).not.toContain(sent);
    }
    expect(lines()).toEqual([
      expect.objectContaining({
        level,
        message,
        receiptObjectKey: RECEIPT_KEY,
        error: {
          name: "SignatureDoesNotMatch",
          message: "The signature does not match",
          status: 403,
          requestId: REQUEST_ID,
        },
      }),
    ]);
  },
);
