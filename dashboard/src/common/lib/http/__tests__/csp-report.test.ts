// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createCspReportReceiver } from "../csp-report";
import { Route } from "@/routes/csp-report";

const CSP_REPORT = {
  "csp-report": {
    "document-uri":
      "https://beancount.io/auth/reset-password/?token=synthetic-token#x",
    referrer: "",
    "violated-directive": "script-src-elem",
    "effective-directive": "script-src-elem",
    "original-policy": "script-src 'nonce-abc' 'strict-dynamic' https:",
    disposition: "report",
    "blocked-uri": "inline",
    "line-number": 12,
    "column-number": 3,
    "source-file": "https://beancount.io/lgassets/main-HASH.js?v=1",
    "status-code": 200,
    "script-sample": "",
  },
};

const REPORTS_BATCH = [
  {
    type: "csp-violation",
    age: 10,
    url: "https://beancount.io/ledger/alice/books",
    user_agent: "Synthetic",
    body: {
      documentURL: "https://beancount.io/ledger/alice/books?query=secret",
      blockedURL: "https://frames.example.com/widget?session=secret",
      effectiveDirective: "frame-src",
      originalPolicy: "frame-src 'self'",
      sourceFile: "chrome-extension://abcdef/content.js",
      lineNumber: 4,
      disposition: "report",
      statusCode: 200,
    },
  },
  { type: "deprecation", age: 1, url: "https://beancount.io/", body: {} },
];

function receiver(options: Parameters<typeof createCspReportReceiver>[0] = {}) {
  const lines: string[] = [];
  let time = 1_000_000;
  const receive = createCspReportReceiver({
    now: () => time,
    log: (line) => lines.push(line),
    ...options,
  });
  return {
    lines,
    receive,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

function post(
  body: unknown,
  {
    type = "application/csp-report",
    forwardedFor,
  }: { type?: string; forwardedFor?: string } = {},
): Request {
  return new Request("https://beancount.io/csp-report", {
    method: "POST",
    headers: {
      "Content-Type": type,
      ...(forwardedFor ? { "X-Forwarded-For": forwardedFor } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function logged(line: string): Record<string, unknown> {
  expect(line.startsWith("csp-report {")).toBe(true);
  return JSON.parse(line.slice("csp-report ".length)) as Record<
    string,
    unknown
  >;
}

describe("the CSP report endpoint", () => {
  it("logs a report-uri report as one compact line", async () => {
    const { receive, lines } = receiver();
    const response = await receive(post(CSP_REPORT));
    expect(response.status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(logged(lines[0])).toEqual({
      directive: "script-src-elem",
      blocked: "inline",
      // A page URL can carry a sign-in token: query and fragment never reach the log.
      document: "https://beancount.io/auth/reset-password/",
      source: "https://beancount.io/lgassets/main-HASH.js",
      line: 12,
      disposition: "report",
    });
    expect(lines[0]).not.toContain("synthetic-token");
  });

  it("logs each CSP violation in a report-to batch and skips other reports", async () => {
    const { receive, lines } = receiver();
    const response = await receive(
      post(REPORTS_BATCH, { type: "application/reports+json" }),
    );
    expect(response.status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(logged(lines[0])).toEqual({
      directive: "frame-src",
      blocked: "https://frames.example.com/widget",
      document: "https://beancount.io/ledger/alice/books",
      // An extension's script: where it came from, not its id or path.
      source: "chrome-extension:",
      line: 4,
      disposition: "report",
    });
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("keeps a report from writing more than one line", async () => {
    const { receive, lines } = receiver();
    await receive(
      post({
        "csp-report": {
          "effective-directive": "script-src-elem\nforged",
          "blocked-uri": "inline\ncsp-report {forged}",
        },
      }),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("\n");
    expect(logged(lines[0]).directive).toBeUndefined();
  });

  it("cuts a logged field at whole characters, never splitting one", async () => {
    const { receive, lines } = receiver();
    // The emoji sits on the 300-character cut: counted in UTF-16 units it
    // was halved, leaving a lone surrogate in the log line.
    await receive(
      post({
        "csp-report": {
          "blocked-uri": `${"x".repeat(299)}😀${"y".repeat(20)}`,
        },
      }),
    );
    expect(lines).toHaveLength(1);
    expect(logged(lines[0]).blocked).toBe(`${"x".repeat(299)}😀`);
  });

  it("logs at most twenty violations from one post", async () => {
    const { receive, lines } = receiver();
    await receive(
      post(Array(50).fill(REPORTS_BATCH[0]), {
        type: "application/reports+json",
      }),
    );
    expect(lines).toHaveLength(20);
  });

  it.each([
    ["GET", 405],
    ["PUT", 405],
  ])("refuses %s", async (method, code) => {
    const { receive, lines } = receiver();
    const response = await receive(
      new Request("https://beancount.io/csp-report", { method }),
    );
    expect(response.status).toBe(code);
    expect(response.headers.get("Allow")).toBe("POST");
    expect(lines).toEqual([]);
  });

  it("refuses what is not a report", async () => {
    const { receive, lines } = receiver();
    expect(
      (await receive(post(CSP_REPORT, { type: "text/plain" }))).status,
    ).toBe(415);
    expect((await receive(post("{not json"))).status).toBe(400);
    expect(lines).toEqual([]);
  });

  it("refuses a body over 64 KiB, declared or not", async () => {
    const { receive, lines } = receiver();
    const big = JSON.stringify({
      "csp-report": { "blocked-uri": "x".repeat(70 * 1024) },
    });
    expect((await receive(post(big))).status).toBe(413);
    const undeclared = new Request("https://beancount.io/csp-report", {
      method: "POST",
      headers: { "Content-Type": "application/csp-report" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(big));
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect(undeclared.headers.has("Content-Length")).toBe(false);
    expect((await receive(undeclared)).status).toBe(413);
    expect(lines).toEqual([]);
  });

  it("limits each address to its budget per window", async () => {
    const { receive, lines, advance } = receiver({
      postsPerWindow: 3,
      windowMs: 60_000,
    });
    const from = (address: string) =>
      receive(post(CSP_REPORT, { forwardedFor: address }));
    for (let i = 0; i < 3; i += 1) {
      expect((await from("203.0.113.7")).status).toBe(204);
    }
    expect((await from("203.0.113.7")).status).toBe(429);
    // Another visitor still gets through.
    expect((await from("198.51.100.2")).status).toBe(204);
    advance(60_000);
    expect((await from("203.0.113.7")).status).toBe(204);
    expect(lines).toHaveLength(5);
  });

  it("counts an address by what the proxy saw, not what the client claims", async () => {
    const { receive } = receiver({ postsPerWindow: 2 });
    const statuses = [];
    for (let i = 0; i < 3; i += 1) {
      // A client can write anything left of the proxy's own entry.
      const response = await receive(
        post(CSP_REPORT, { forwardedFor: `10.0.0.${i}, 203.0.113.7` }),
      );
      statuses.push(response.status);
    }
    expect(statuses).toEqual([204, 204, 429]);
  });

  it("stops taking new addresses while too many are tracked", async () => {
    const { receive, advance } = receiver({
      maxAddresses: 2,
      windowMs: 60_000,
    });
    const from = (address: string) =>
      receive(post(CSP_REPORT, { forwardedFor: address })).then(
        (response) => response.status,
      );
    expect(await from("192.0.2.1")).toBe(204);
    expect(await from("192.0.2.2")).toBe(204);
    expect(await from("192.0.2.3")).toBe(429);
    // Once their windows end, the old addresses make room.
    advance(60_000);
    expect(await from("192.0.2.3")).toBe(204);
  });

  it("logs at most its ceiling in one window from every address together, then says how many it left out", async () => {
    const { receive, lines, advance } = receiver();
    for (let i = 0; i < 12_000; i += 1) {
      const address = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
      await receive(post(CSP_REPORT, { forwardedFor: address }));
    }
    expect(lines).toHaveLength(1_000);

    advance(60_000);
    expect(
      (await receive(post(CSP_REPORT, { forwardedFor: "192.0.2.1" }))).status,
    ).toBe(204);
    // 10,000 addresses were tracked; the rest were refused before logging.
    expect(lines.slice(1_000)).toEqual([
      'csp-report suppressed {"violations":9000}',
      expect.stringMatching(/^csp-report \{/),
    ]);
  });

  it("counts an IPv6 address by its /64", async () => {
    const { receive } = receiver();
    const from = (address: string) =>
      receive(post(CSP_REPORT, { forwardedFor: address })).then(
        (response) => response.status,
      );
    const statuses = [];
    for (let i = 0; i < 31; i += 1) {
      statuses.push(await from(`2001:db8:1:2::${(i % 2) + 1}`));
    }
    expect(statuses.slice(0, 30).every((code) => code === 204)).toBe(true);
    expect(statuses[30]).toBe(429);
    // The same /64 written out in full, and another /64.
    expect(await from("2001:0DB8:0001:0002:0:0:0:3")).toBe(429);
    expect(await from("2001:db8:1:3::1")).toBe(204);
  });

  it("counts an IPv4-mapped IPv6 address as its IPv4 address", async () => {
    const { receive } = receiver({ postsPerWindow: 1 });
    const from = (address: string) =>
      receive(post(CSP_REPORT, { forwardedFor: address })).then(
        (response) => response.status,
      );
    expect(await from("203.0.113.7")).toBe(204);
    expect(await from("::ffff:203.0.113.7")).toBe(429);
  });

  it("is what the /csp-report route serves", async () => {
    const handlers = Route.options.server?.handlers as {
      ANY: (context: { request: Request }) => Promise<Response>;
    };
    const response = await handlers.ANY({
      request: new Request("https://beancount.io/csp-report"),
    });
    expect(response.status).toBe(405);
  });
});
