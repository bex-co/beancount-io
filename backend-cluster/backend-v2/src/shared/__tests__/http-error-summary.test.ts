import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import axios, { AxiosError, AxiosHeaders } from "axios";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { DatabaseError } from "pg";
import { InternalServerError } from "@/shared/errors";
import {
  queryFailureCause,
  stackFrames,
  summarizeHttpError,
} from "../http-error-summary";

/**
 * What a log line may say about a failed outbound call (w2/m2/008): the
 * summary of a real axios error names the call and the provider's answer, and
 * nothing the request carried.
 */

const SECRET = "fixture-secret-header";
const ACCESS_TOKEN = "fixture-access-token";
const SENT = [SECRET, ACCESS_TOKEN, "access_token", "X-Secret"];

function expectNothingSent(summary: unknown): void {
  const text = JSON.stringify(summary);
  for (const sent of SENT) expect(text).not.toContain(sent);
}

/** POST `access_token` to `url` with a secret header, as the Plaid SDK does. */
function post(url: string): Promise<unknown> {
  return axios
    .post(
      url,
      { access_token: ACCESS_TOKEN },
      { headers: { "X-Secret": SECRET }, timeout: 2000 },
    )
    .then(
      () => undefined,
      (error: unknown) => error,
    );
}

let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((_request, response) => {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        error_type: "INVALID_INPUT",
        error_code: "INVALID_ACCESS_TOKEN",
        error_message: "provided access token is in an invalid format",
        display_message: null,
        request_id: "fixtureRequest7",
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("summarizeHttpError", () => {
  it("names the call and the provider's error for a refused request, and nothing it sent", async () => {
    const error = await post(`${base}/accounts/get?client=fixture#part`);
    // The error itself carries the secret header and the body.
    expect(JSON.stringify(error)).toContain(SECRET);

    const summary = summarizeHttpError(error);

    expect(summary).toEqual({
      name: "AxiosError",
      message: "Request failed with status code 400",
      code: "ERR_BAD_REQUEST",
      method: "POST",
      url: `${base}/accounts/get`,
      status: 400,
      errorType: "INVALID_INPUT",
      errorCode: "INVALID_ACCESS_TOKEN",
      requestId: "fixtureRequest7",
    });
  });

  it("names the call and the system error for a request that never got an answer", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, "127.0.0.1", resolve),
    );
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));

    const error = await post(`http://127.0.0.1:${port}/item/remove`);
    expect(JSON.stringify(error)).toContain(SECRET);

    const summary = summarizeHttpError(error);

    expect(summary).toMatchObject({
      code: "ECONNREFUSED",
      method: "POST",
      url: `http://127.0.0.1:${port}/item/remove`,
      cause: expect.objectContaining({ code: "ECONNREFUSED" }),
    });
    expect(summary).not.toHaveProperty("status");
    expectNothingSent(summary);
  });

  it("keeps no URL's credentials, query or fragment", () => {
    const config = {
      method: "get",
      baseURL: "https://api.example.invalid/v1",
      url: "items/42?token=fixture-query-value",
      headers: new AxiosHeaders({ "X-Secret": SECRET }),
    };
    const error = new AxiosError(
      "Request to https://user:pw@api.example.invalid/v1/items/42?token=fixture-query-value#top failed",
      "ERR_FIXTURE",
      config,
    );

    const summary = summarizeHttpError(error);

    expect(summary).toEqual({
      name: "AxiosError",
      message: "Request to https://api.example.invalid/v1/items/42 failed",
      code: "ERR_FIXTURE",
      method: "GET",
      url: "https://api.example.invalid/v1/items/42",
    });
    expect(JSON.stringify(summary)).not.toContain("fixture-query-value");
    expect(JSON.stringify(summary)).not.toContain("pw@");
  });

  it("keeps a relative URL's path when it has no base", () => {
    const summary = summarizeHttpError({
      name: "AxiosError",
      message: "failed",
      config: { method: "post", url: "/item/get?secret=fixture-query-value" },
    });

    expect(summary.url).toBe("/item/get");
  });

  it("summarises an error that is not an HTTP error by its name, code, status and message", () => {
    expect(
      summarizeHttpError(
        new InternalServerError("Transaction sync failed: timeout"),
      ),
    ).toEqual({
      name: "InternalServerError",
      message: "Transaction sync failed: timeout",
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(
      summarizeHttpError(
        Object.assign(new Error("Not found"), {
          name: "FavaApiError",
          status: 404,
          body: { error: "Not found" },
        }),
      ),
    ).toEqual({ name: "FavaApiError", message: "Not found", status: 404 });
    expect(summarizeHttpError("plain failure")).toEqual({
      name: "string",
      message: "plain failure",
    });
  });

  it("reads a storage error's status and request id, not the signed request it repeats", () => {
    const summary = summarizeHttpError(
      Object.assign(new Error("The signature does not match"), {
        name: "SignatureDoesNotMatch",
        $metadata: { httpStatusCode: 403, requestId: "fixtureRequest7" },
        AWSAccessKeyId: SECRET,
        CanonicalRequest: `x-amz-security-token:${ACCESS_TOKEN}`,
      }),
    );

    expect(summary).toEqual({
      name: "SignatureDoesNotMatch",
      message: "The signature does not match",
      status: 403,
      requestId: "fixtureRequest7",
    });
  });

  it("follows a bounded chain of causes", () => {
    let error: Error = new Error("root");
    for (let depth = 1; depth <= 5; depth += 1) {
      error = new Error(`wrapper ${depth}`, { cause: error });
    }

    const summary = summarizeHttpError(error);

    expect(summary.cause?.cause?.cause).toEqual({
      name: "Error",
      message: "wrapper 2",
    });
  });

  it("bounds the message and drops a code that is not identifier-shaped", () => {
    const summary = summarizeHttpError(
      Object.assign(new Error("x".repeat(2000)), { code: "not a code {}" }),
    );

    expect(summary.message).toHaveLength(501);
    expect(summary).not.toHaveProperty("code");
  });

  it("bounds the message in characters, cutting at whole characters", () => {
    const emoji = "\u{1F600}";
    const summary = summarizeHttpError(
      new Error("x".repeat(499) + emoji + "y".repeat(20)),
    );

    expect(summary.message).toBe(`${"x".repeat(499)}${emoji}…`);
  });
});

describe("a failed query", () => {
  const VALUE = "fixture-value";
  /** Postgres's error as `pg` reads it: every field set, absent ones undefined. */
  const refusal = (message: string, fields: Record<string, unknown>) =>
    Object.assign(new DatabaseError(message, 100, "error"), {
      severity: "ERROR",
      detail: undefined,
      where: undefined,
      routine: "fixture",
      ...fields,
    });
  const failure = (cause: Error) =>
    new DrizzleQueryError('insert into "t" values ($1)', [VALUE], cause);

  it("keeps the statement and what Postgres names, and no value", () => {
    const error = failure(
      refusal('null value in column "c" violates not-null constraint', {
        code: "23502",
        detail: `Failing row contains (${VALUE}, null).`,
        table: "t",
        column: "c",
      }),
    );

    expect(summarizeHttpError(error)).toEqual({
      name: "Error",
      message: 'Failed query: insert into "t" values ($1)',
      cause: {
        name: "error",
        message: 'null value in column "c" violates not-null constraint',
        code: "23502",
        table: "t",
        column: "c",
      },
    });
  });

  it("leaves out the value a data exception quotes", () => {
    const error = failure(
      refusal(`invalid input syntax for type uuid: "a "${VALUE}""`, {
        code: "22P02",
        where: `unnamed portal parameter $1 = '${VALUE}'`,
      }),
    );

    expect(queryFailureCause(error)).toEqual({
      name: "error",
      message: 'invalid input syntax for type uuid: "…"',
      code: "22P02",
    });
  });

  it("is told from any other failure, and found behind a wrapper", () => {
    const lost = Object.assign(new Error("read ECONNRESET"), {
      code: "ECONNRESET",
    });
    const cause = { name: "Error", message: lost.message, code: lost.code };

    expect(queryFailureCause(failure(lost))).toEqual(cause);
    expect(
      queryFailureCause(new Error("not saved", { cause: failure(lost) })),
    ).toEqual({
      name: "Error",
      message: 'Failed query: insert into "t" values ($1)',
      cause,
    });
    expect(
      queryFailureCause(new Error("not sent", { cause: lost })),
    ).toBeUndefined();
    expect(queryFailureCause(undefined)).toBeUndefined();
  });
});

describe("stackFrames", () => {
  it("keeps the call sites, not the message line", () => {
    const error = new Error(`refused ${ACCESS_TOKEN}`);

    const frames = stackFrames(error);

    expect(frames).toContain("http-error-summary.test.ts");
    expect(frames).not.toContain(ACCESS_TOKEN);
    for (const line of frames?.split("\n") ?? []) {
      expect(line).toMatch(/^\s+at /);
    }
  });

  it("keeps at most fifteen frames, and nothing for a value without a stack", () => {
    const error = new Error("deep");
    error.stack = [
      "Error: deep",
      ...Array.from({ length: 40 }, (_, i) => `    at frame${i} (f.ts:1:1)`),
    ].join("\n");

    expect(stackFrames(error)?.split("\n")).toHaveLength(15);
    expect(stackFrames("not an error")).toBeUndefined();
    expect(stackFrames({ stack: "no frames here" })).toBeUndefined();
  });
});
