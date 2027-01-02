// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createCspReportReceiver } from "../csp-report";
import { Route } from "@/routes/auth.csp-report";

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
    /** Posts one report as if the proxy saw `address`; answers its status. */
    from: (address: string) =>
      receive(post(CSP_REPORT, { forwardedFor: address })).then(
        (response) => response.status,
      ),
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
  return new Request("https://beancount.io/auth/csp-report", {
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
      new Request("https://beancount.io/auth/csp-report", { method }),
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
    const undeclared = new Request("https://beancount.io/auth/csp-report", {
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
    const { from, lines, advance } = receiver({
      postsPerWindow: 3,
      windowMs: 60_000,
    });
    for (let i = 0; i < 3; i += 1) {
      expect(await from("203.0.113.7")).toBe(204);
    }
    expect(await from("203.0.113.7")).toBe(429);
    // Another visitor still gets through.
    expect(await from("198.51.100.2")).toBe(204);
    advance(60_000);
    expect(await from("203.0.113.7")).toBe(204);
    expect(
      lines.filter((line) => line.startsWith("csp-report {")),
    ).toHaveLength(5);
  });

  it("says how many posts it refused once the next window opens", async () => {
    const { from, lines, advance } = receiver({
      postsPerWindow: 1,
      maxAddresses: 2,
    });
    const summaries = () =>
      lines.filter((line) => !line.startsWith("csp-report {"));
    expect(await from("203.0.113.7")).toBe(204);
    expect(await from("198.51.100.2")).toBe(204);
    // One over its budget, one refused because the table is full.
    expect(await from("203.0.113.7")).toBe(429);
    expect(await from("192.0.2.1")).toBe(429);
    expect(summaries()).toEqual([]);

    advance(60_000);
    expect(await from("203.0.113.7")).toBe(204);
    expect(await from("203.0.113.7")).toBe(429);
    expect(summaries()).toEqual(['csp-report refused {"posts":2}']);

    // The count starts over with each window.
    advance(60_000);
    expect(await from("203.0.113.7")).toBe(204);
    expect(summaries()).toEqual([
      'csp-report refused {"posts":2}',
      'csp-report refused {"posts":1}',
    ]);
  });

  it("says so even when the next window opens with a refusal", async () => {
    const { from, lines, advance } = receiver({ postsPerWindow: 1 });
    expect(await from("198.51.100.2")).toBe(204);
    advance(30_000);
    expect(await from("203.0.113.7")).toBe(204);
    expect(await from("203.0.113.7")).toBe(429);
    advance(30_000);
    expect(await from("203.0.113.7")).toBe(429);
    expect(lines.slice(2)).toEqual(['csp-report refused {"posts":1}']);
  });

  it("logs no summary after a window that refused nothing", async () => {
    const { from, lines, advance } = receiver();
    for (let i = 0; i < 3; i += 1) {
      expect(await from("203.0.113.7")).toBe(204);
      advance(60_000);
    }
    expect(lines).toHaveLength(3);
    expect(lines.every((line) => line.startsWith("csp-report {"))).toBe(true);
  });

  it("counts an address by what the proxy saw, not what the client claims", async () => {
    const { from } = receiver({ postsPerWindow: 2 });
    // A client can write anything left of the proxy's own entry.
    expect(await from("10.0.0.1, 203.0.113.7")).toBe(204);
    expect(await from("x, 203.0.113.7")).toBe(204);
    expect(await from("10.0.0.3, 203.0.113.7")).toBe(429);
  });

  it("counts posts without a readable address together", async () => {
    const { from, receive } = receiver({ postsPerWindow: 1 });
    expect(await from("203.0.113.7, unknown")).toBe(204);
    expect((await receive(post(CSP_REPORT))).status).toBe(429);
    expect(await from("203.0.113.7")).toBe(204);
  });

  it("stops taking new addresses while too many are tracked", async () => {
    const { from, advance } = receiver({
      maxAddresses: 2,
      windowMs: 60_000,
    });
    expect(await from("192.0.2.1")).toBe(204);
    expect(await from("192.0.2.2")).toBe(204);
    expect(await from("192.0.2.3")).toBe(429);
    // Once their windows end, the old addresses make room.
    advance(60_000);
    expect(await from("192.0.2.3")).toBe(204);
  });

  it("logs at most its ceiling in one window, from every address together", async () => {
    const { lines, from } = receiver();
    for (let i = 0; i < 12_000; i += 1) {
      await from(`10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`);
    }
    expect(lines).toHaveLength(1_000);
  });

  it("says how many violations it left out once the next window opens", async () => {
    const { lines, from, advance } = receiver({ linesPerWindow: 2 });
    for (const address of ["192.0.2.1", "192.0.2.2", "192.0.2.3"]) {
      expect(await from(address)).toBe(204);
    }
    expect(lines).toHaveLength(2);

    advance(60_000);
    await from("192.0.2.4");
    expect(lines.slice(2)).toEqual([
      'csp-report suppressed {"violations":1}',
      expect.stringMatching(/^csp-report \{/),
    ]);
  });

  it("counts an IPv6 address by its /64", async () => {
    const { from } = receiver();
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

  it.each([
    "::ffff:203.0.113.7",
    "0:0:0:0:0:ffff:203.0.113.7",
    "::ffff:cb00:7107",
  ])("counts the IPv4-mapped %s as its IPv4 address", async (mapped) => {
    const { from } = receiver({ postsPerWindow: 1 });
    expect(await from("203.0.113.7")).toBe(204);
    expect(await from(mapped)).toBe(429);
  });

  it("is what the /auth/csp-report route serves", async () => {
    const handlers = Route.options.server?.handlers as {
      ANY: (context: { request: Request }) => Promise<Response>;
    };
    const response = await handlers.ANY({
      request: new Request("https://beancount.io/auth/csp-report"),
    });
    expect(response.status).toBe(405);
  });
});
