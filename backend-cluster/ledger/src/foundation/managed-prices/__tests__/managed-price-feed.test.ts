import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  fetchManagedPriceFeed,
  validateManagedPriceText,
} from "../managed-price-feed";

const FIXTURE = readFileSync(
  join(__dirname, "fixtures", "btcusd.feed.txt"),
  "utf8",
);

const GOOD = `; commodity: BTC
; quote: USD
; source: example
; revision: r1

2026-09-14 price BTC 76000.00 USD
  price-source: "example"
  price-kind: "daily-close"
  observed-at: "2026-09-14T23:59:59Z"
  provisional: FALSE

2026-09-15 price BTC 76841.85 USD
  observed-at: "2026-09-15T08:29:24Z"
  provisional: TRUE
`;

describe("validateManagedPriceText", () => {
  it("accepts the real BTC-USD feed and summarizes it", () => {
    const result = validateManagedPriceText(FIXTURE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.feed).toMatchObject({
      alias: "BTCUSD",
      commodity: "BTC",
      quote: "USD",
      source: "binance.us",
    });
    expect(result.feed.revision).toMatch(/^btcusd-\d{8}T\d{6}Z$/u);
    expect(result.feed.prices.length).toBeGreaterThan(50);
    expect(result.feed.latestObservedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
    const last = result.feed.prices[result.feed.prices.length - 1];
    expect(last.observedAt).toBe(result.feed.latestObservedAt);
  });

  it("records each price's line so precedence can address it", () => {
    const result = validateManagedPriceText(GOOD);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.feed.prices.map((p) => [p.line, p.date])).toEqual([
      [6, "2026-09-14"],
      [12, "2026-09-15"],
    ]);
    expect(result.feed.latestObservedAt).toBe("2026-09-15T08:29:24Z");
  });

  it.each([
    [
      "a transaction",
      '2026-09-15 * "Coffee"\n  Assets:Cash -1 USD\n  Expenses:Food 1 USD\n',
      1,
    ],
    ["an open", "2026-09-15 open Assets:Cash USD\n", 1],
    ["an option", 'option "operating_currency" "EUR"\n', 1],
    ["a plugin", 'plugin "beancount.plugins.auto"\n', 1],
    ["a nested include", 'include "other.bean"\n', 1],
    ["a pushtag", "pushtag #x\n", 1],
    ["an unknown metadata key", '2026-09-15 price BTC 1 USD\n  note: "x"\n', 2],
    [
      "a metadata value that is not a literal",
      "2026-09-15 price BTC 1 USD\n  price-source: Assets:Cash\n",
      2,
    ],
    ["a zero price", "2026-09-15 price BTC 0 USD\n", 1],
    ["a negative price", "2026-09-15 price BTC -5 USD\n", 1],
    ["exponent notation", "2026-09-15 price BTC 1e5 USD\n", 1],
    ["an impossible date", "2026-02-30 price BTC 1 USD\n", 1],
    ["a self-quote", "2026-09-15 price USD 1 USD\n", 1],
    [
      "mixed pairs",
      "2026-09-15 price BTC 1 USD\n2026-09-15 price ETH 1 USD\n",
      2,
    ],
  ])("rejects %s", (_label, text, line) => {
    const result = validateManagedPriceText(`${GOOD}${text}`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.line).toBe(GOOD.split("\n").length - 1 + line);
  });

  // Beancount reads `BTC-` as `BTC` and a minus sign (a negative price), and
  // `BTC.`/`BTC_`/`BTC'`/`USD-` as invalid tokens (w5/377). Each is a whole
  // feed on its own, so no mixed-pair check can be what refuses it.
  it.each([
    ["BTC-", "2026-09-15 price BTC- 100000 USD"],
    ["BTC.", "2026-09-15 price BTC. 100000 USD"],
    ["BTC_", "2026-09-15 price BTC_ 100000 USD"],
    ["BTC'", "2026-09-15 price BTC' 100000 USD"],
    ["USD-", "2026-09-15 price BTC 100000 USD-"],
  ])("rejects a commodity ending in a symbol: %s", (_label, line) => {
    const result = validateManagedPriceText(`; alias: BTC-USD\n${line}\n`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.line).toBe(2);
  });

  it("rejects metadata that precedes any price directive", () => {
    expect(
      validateManagedPriceText(
        "  provisional: TRUE\n2026-09-15 price BTC 1 USD\n",
      ),
    ).toMatchObject({
      ok: false,
      reason: "metadata without a preceding price directive",
      line: 1,
    });
  });

  // Beancount ends a directive at a blank line and at a comment in column 0,
  // and reads an indented line after either as `unexpected INDENT` (w5/629).
  it.each([
    ["a blank line", '2026-09-15 price BTC 1 USD\n\n  observed-at: "x"\n', 3],
    [
      "a whitespace-only line",
      '2026-09-15 price BTC 1 USD\n \t\n  observed-at: "x"\n',
      3,
    ],
    [
      "a column-0 comment",
      '2026-09-15 price BTC 1 USD\n; note\n  observed-at: "x"\n',
      3,
    ],
  ])("rejects metadata after %s", (_label, text, line) => {
    expect(validateManagedPriceText(text)).toMatchObject({
      ok: false,
      reason: "metadata without a preceding price directive",
      line,
    });
  });

  it("rejects an indented comment before the first price", () => {
    expect(
      validateManagedPriceText(
        "; alias: BTC-USD\n  ; note\n2026-09-15 price BTC 1 USD\n",
      ),
    ).toMatchObject({
      ok: false,
      reason: "indented comment without a preceding price directive",
      line: 2,
    });
  });

  it("accepts an indented comment between a price's metadata lines", () => {
    const result = validateManagedPriceText(
      '2026-09-15 price BTC 1 USD\n  ; note\n  observed-at: "2026-09-15T00:00:00Z"\n\n; next\n2026-09-16 price BTC 2 USD\n',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.feed.latestObservedAt).toBe("2026-09-15T00:00:00Z");
    expect(result.feed.prices.map((p) => p.line)).toEqual([1, 6]);
  });

  // A lone CR ends no line for rustledger or Beancount: the body parsed as
  // `unexpected input`, keeping only the first price (w5/844).
  it.each([
    [
      '2026-09-10 price BTC 70000 USD\r  observed-at: "2026-09-10T00:00:00Z"\n',
      1,
    ],
    [
      "; alias: BTC-USD\n2026-09-10 price BTC 70000 USD\r2026-09-11 price BTC 71000 USD\r",
      2,
    ],
  ])("rejects a carriage return without a line feed: %j", (text, line) => {
    expect(validateManagedPriceText(text)).toEqual({
      ok: false,
      reason:
        "a carriage return without a line feed (lines must end in LF or CRLF)",
      line,
    });
  });

  it("still accepts CRLF line endings", () => {
    const result = validateManagedPriceText(
      "; alias: BTC-USD\r\n2026-09-10 price BTC 70000 USD\r\n",
    );
    expect(result.ok).toBe(true);
  });

  it("rejects an empty or comment-only body", () => {
    expect(validateManagedPriceText("")).toMatchObject({
      ok: false,
      reason: "no price directives",
    });
    expect(validateManagedPriceText("; nothing here\n\n")).toMatchObject({
      ok: false,
      reason: "no price directives",
    });
  });

  it("rejects a body whose header names a different pair than its directives", () => {
    expect(
      validateManagedPriceText(
        "; commodity: ETH\n; quote: USD\n2026-09-15 price BTC 1 USD\n",
      ),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("header commodity ETH"),
    });
    expect(
      validateManagedPriceText(
        "; commodity: BTC\n; quote: EUR\n2026-09-15 price BTC 1 USD\n",
      ),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("header quote EUR"),
    });
  });

  it("accepts a bare feed with no header comments and no metadata", () => {
    const result = validateManagedPriceText("2026-09-15 price BTC 1.5 USD\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.feed).toMatchObject({
      alias: null,
      source: null,
      revision: null,
      latestObservedAt: null,
    });
    expect(result.feed.prices).toHaveLength(1);
  });

  it.each([
    ["nbsp separator", "2026-09-16\u00a0price BTC 1 USD"],
    ["em-space separator", "2026-09-16 price\u2003BTC 1 USD"],
    ["form-feed separator", "2026-09-16\fprice BTC 1 USD"],
    ["trailing nbsp", "2026-09-16 price BTC 1 USD\u00a0"],
    ["nbsp-only line", "\u00a0"],
    ["space before metadata colon", '  observed-at :"2026-09-16T00:00:00Z"'],
    ["nbsp metadata value", '  observed-at:\u00a0"2026-09-16T00:00:00Z"'],
  ])("rejects a line Beancount cannot lex: %s (w1/081)", (_name, line) => {
    const body = `2026-09-15 price BTC 1 USD\n${line}\n`;
    const result = validateManagedPriceText(body);
    expect(result).toMatchObject({ ok: false, line: 2 });
  });

  it("still accepts tab separators and an attached metadata colon (w1/081)", () => {
    const result = validateManagedPriceText(
      '2026-09-15\tprice\tBTC\t1\tUSD\t; c\n\tobserved-at:\t"2026-09-15T00:00:00Z"\n',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.feed.latestObservedAt).toBe("2026-09-15T00:00:00Z");
  });
});

function response(
  status: number,
  body: string | null,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, { status, headers });
}

describe("fetchManagedPriceFeed", () => {
  const options = { timeoutMs: 1000, maxBodyBytes: 1024 };

  it("sends a plain GET with If-None-Match and returns the text and ETag", async () => {
    const fetchImpl = jest.fn(async () =>
      response(200, GOOD, { etag: '"abc"' }),
    );
    const result = await fetchManagedPriceFeed("https://x/prices/A", {
      ...options,
      etag: '"old"',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ kind: "fetched", text: GOOD, etag: '"abc"' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://x/prices/A");
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("manual");
    expect(init.headers).toEqual({
      accept: "text/plain",
      "user-agent": "beancount-ledger-v2 managed-prices",
      "if-none-match": '"old"',
    });
  });

  it("omits If-None-Match when there is no prior ETag", async () => {
    const fetchImpl = jest.fn(async () => response(200, GOOD));
    await fetchManagedPriceFeed("https://x/prices/A", {
      ...options,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.headers).not.toHaveProperty("if-none-match");
  });

  it("sends the Cookie header when one is supplied, and omits it otherwise", async () => {
    const fetchImpl = jest.fn(async () => response(200, GOOD));
    const call = (cookie: string | null) =>
      fetchManagedPriceFeed("https://beancount.io/prices/BTC-USD", {
        ...options,
        cookie,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
    await call("authSess:beancount.io=tok-abc");
    await call(null);
    const headersOf = (index: number) =>
      (fetchImpl.mock.calls[index] as unknown as [string, RequestInit])[1]
        .headers;
    expect(headersOf(0)).toMatchObject({
      cookie: "authSess:beancount.io=tok-abc",
    });
    expect(headersOf(1)).not.toHaveProperty("cookie");
  });

  it("sends the cookie alongside If-None-Match on a conditional GET", async () => {
    const fetchImpl = jest.fn(async () => response(304, null));
    const result = await fetchManagedPriceFeed(
      "https://beancount.io/prices/BTC-USD",
      {
        ...options,
        etag: '"e1"',
        cookie: "authSess:beancount.io=tok-abc",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    );
    expect(result).toEqual({ kind: "not-modified" });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.headers).toEqual({
      accept: "text/plain",
      "user-agent": "beancount-ledger-v2 managed-prices",
      "if-none-match": '"e1"',
      cookie: "authSess:beancount.io=tok-abc",
    });
  });

  it("omits the Cookie header when none is supplied at all", async () => {
    const fetchImpl = jest.fn(async () => response(200, GOOD));
    await fetchManagedPriceFeed("https://beancount.io/prices/BTC-USD", {
      ...options,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(init.headers).toEqual({
      accept: "text/plain",
      "user-agent": "beancount-ledger-v2 managed-prices",
    });
  });

  it("refuses a redirect without re-sending the cookie to the new location", async () => {
    // The gate answers a signed-out caller with a redirect; nothing may follow
    // it, so the credential never reaches the Location host and never surfaces
    // in the failure the caller sees.
    const fetchImpl = jest.fn(async () =>
      response(302, null, { location: "https://evil.example/login" }),
    );
    const result = await fetchManagedPriceFeed(
      "https://beancount.io/prices/BTC-USD",
      {
        ...options,
        cookie: "authSess:beancount.io=tok-abc",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    );
    expect(result).toEqual({
      kind: "failed",
      reason: "redirect",
      message: "redirects are not followed (HTTP 302)",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://beancount.io/prices/BTC-USD");
    expect(init.redirect).toBe("manual");
    expect(JSON.stringify(result)).not.toContain("tok-abc");
  });

  it("reports 304 as not-modified", async () => {
    const fetchImpl = async () => response(304, null);
    await expect(
      fetchManagedPriceFeed("https://x/prices/A", {
        ...options,
        etag: '"a"',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ kind: "not-modified" });
  });

  it.each([
    [301, "redirect"],
    [302, "redirect"],
    [429, "http"],
    [500, "http"],
  ])(
    "fails a %s response as %s without reading a body",
    async (status, reason) => {
      const fetchImpl = async () =>
        response(status, "x", status === 429 ? { "retry-after": "30" } : {});
      const result = await fetchManagedPriceFeed("https://x/prices/A", {
        ...options,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      expect(result).toMatchObject({ kind: "failed", reason });
      if (result.kind === "failed") {
        expect(result.message).toBe(
          status === 429
            ? "HTTP 429 (retry after 30)"
            : reason === "redirect"
              ? `redirects are not followed (HTTP ${status})`
              : `HTTP ${status}`,
        );
      }
    },
  );

  // w31-routine/670: the answers beancount.io gives a name that is no pair.
  describe("a name that is no pair", () => {
    const fetched = (status: number, body: string, url = "VTI") =>
      fetchManagedPriceFeed(`https://beancount.io/prices/${url}`, {
        ...options,
        fetchImpl: (async () =>
          response(status, body)) as unknown as typeof fetch,
      });
    const listed = (...aliases: string[]) =>
      aliases.map((alias) => `https://beancount.io/prices/${alias}\n`).join("");

    it.each([
      'unknown price pair "NOPE-XXX": no price path for NOPE-XXX: no native or inverse leg, and no pivot path (see /prices for the index)\n',
      'unknown price alias "NOPE" (pairs are BASE-QUOTE; see /prices)\n',
    ])("says so for the server's 404: %s", async (body) => {
      await expect(fetched(404, body)).resolves.toEqual({
        kind: "no-such-pair",
        message:
          "no such price pair; choose one at https://beancount.io/live-prices",
      });
    });

    it.each([
      ["a missing route", "<html>Not Found</html>"],
      ["an empty body", ""],
      [
        "a page longer than the server's line",
        `unknown price pair "A"${" ".repeat(5000)}`,
      ],
    ])("keeps any other 404 a failed fetch: %s", async (_label, body) => {
      await expect(fetched(404, body)).resolves.toEqual({
        kind: "failed",
        reason: "http",
        message: "HTTP 404",
      });
    });

    it.each([
      [["VTI-USD"], "https://beancount.io/prices/VTI-USD"],
      [
        ["A-EUR", "A-USD"],
        "https://beancount.io/prices/A-USD or https://beancount.io/prices/A-EUR",
      ],
      [
        ["BTC-AUD", "BTC-AUSD", "BTC-CAD", "BTC-USD", "BTC-USDT"],
        "https://beancount.io/prices/BTC-USD, https://beancount.io/prices/BTC-AUD or https://beancount.io/prices/BTC-AUSD",
      ],
    ])("names pairs of the %j a 200 lists", async (aliases, named) => {
      await expect(fetched(200, listed(...aliases))).resolves.toEqual({
        kind: "no-such-pair",
        message: `no such price pair; did you mean ${named}? Choose one at https://beancount.io/live-prices`,
      });
    });

    it.each([
      ["another host's URLs", "https://other.example/prices/VTI-USD\n"],
      ["a line that is no price URL", `${listed("VTI-USD")}Service down\n`],
      ["a URL that is no price path", "https://beancount.io/auth/login\n"],
      ["a blank body", "\n"],
    ])("leaves a 200 with %s to the validator", async (_label, body) => {
      await expect(fetched(200, body)).resolves.toMatchObject({
        kind: "fetched",
        text: body,
      });
    });
  });

  it("stops reading past the byte cap", async () => {
    const fetchImpl = async () => response(200, "x".repeat(2048));
    await expect(
      fetchManagedPriceFeed("https://x/prices/A", {
        ...options,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toMatchObject({ kind: "failed", reason: "too-large" });
  });

  it("rejects a body that is not UTF-8", async () => {
    const fetchImpl = async () =>
      new Response(new Uint8Array([0xff, 0xfe, 0x20]), { status: 200 });
    await expect(
      fetchManagedPriceFeed("https://x/prices/A", {
        ...options,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toMatchObject({ kind: "failed", reason: "not-utf8" });
  });

  it("turns an abort into a timeout failure", async () => {
    const fetchImpl = async (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    await expect(
      fetchManagedPriceFeed("https://x/prices/A", {
        timeoutMs: 20,
        maxBodyBytes: 1024,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toMatchObject({ kind: "failed", reason: "timeout" });
  });

  it("reports a thrown network error", async () => {
    const fetchImpl = async () => {
      throw new Error("ECONNREFUSED");
    };
    await expect(
      fetchManagedPriceFeed("https://x/prices/A", {
        ...options,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toMatchObject({
      kind: "failed",
      reason: "network",
      message: "ECONNREFUSED",
    });
  });
});
