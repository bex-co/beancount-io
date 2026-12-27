import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import { restErrorMiddleware } from "@/server/error-middleware";

// The bulk endpoint now checks its projection before committing, the order
// the text-append route uses (w0/m2). The engine's diagnosis is scripted here
// (unit tests are WASM-free); what is under test is the handler: baseline vs
// projection, the refusal envelope, allowInvalid, and that a refusal commits
// nothing.
const LF_MAIN =
  "2026-01-01 open Assets:Cash USD\n2026-01-01 open Equity:Opening\n";
let MAIN = LF_MAIN;
// Raw bytes for main.bean when a test needs a file that is not valid UTF-8.
let mainBytes: Buffer | null = null;
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const fromB64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

let baselineErrors: {
  message: string;
  source?: { filename: string; lineno: number };
}[] = [];
const committed: { files: { path: string; content: string }[] }[] = [];
// Paths the handler read; a refused amount must not read any file.
const reads: string[] = [];
// Repository files besides main.bean, and the paths the include closure
// leaves out (w23-routine/062); by default everything the write touches is loaded.
const mockFiles = new Map<string, string>();
let unincluded = new Set<string>();
// The ranges each committed write asked to locate (w23-routine/060), and whether the
// scripted locator fails or finds nothing.
const located: { file: string; startLine: number; lineCount: number }[][] = [];
let locator: "lines" | "throws" | "misses" | "swallowed" = "lines";

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    repos: {
      repoGetContents: async (_owner: string, _repo: string, path: string) => {
        reads.push(path);
        if (path === "main.bean" && mainBytes) {
          return {
            data: {
              content: mainBytes.toString("base64"),
              sha: "sha-main.bean",
            },
          };
        }
        const content = path === "main.bean" ? MAIN : mockFiles.get(path);
        if (content === undefined)
          throw Object.assign(new Error("404"), { status: 404 });
        return { data: { content: b64(content), sha: `sha-${path}` } };
      },
      repoChangeFiles: async (
        _owner: string,
        _repo: string,
        body: { files: { path: string; content: string }[] },
      ) => {
        committed.push(body);
        return { data: {} };
      },
    },
  }),
}));

jest.mock("@/core/ledger-limits", () => ({
  checkLedgerLimitsForFileChanges: async () => undefined,
}));

/** When set, the errors each check reports for main.bean's text, stock's own (w31-routine/282). */
let scriptedErrorsOf:
  | ((text: string) => {
      message: string;
      source?: { filename: string; lineno: number };
    }[])
  | null = null;

// A stand-in for bean-check: a second `open` of one account is the engine's
// duplicate-open error on the line that repeats it.
function errorsOf(text: string) {
  if (scriptedErrorsOf) return scriptedErrorsOf(text);
  const seen = new Set<string>();
  const errors = [...baselineErrors];
  text.split("\n").forEach((line, index) => {
    const account = /\bopen (\S+)/.exec(line)?.[1];
    if (!account) return;
    if (seen.has(account)) {
      errors.push({
        message: `Duplicate open directive for ${account}`,
        source: { filename: "main.bean", lineno: index + 1 },
      });
    }
    seen.add(account);
  });
  return errors;
}

jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      // A ledger that sets no `currency-column`: Fava's 61.
      getFavaOptions: async () => ({ currency_column: 61 }),
      getErrors: async () => {
        return errorsOf(MAIN);
      },
      checkProjectedErrors: async ({
        overlays,
      }: {
        overlays: { path: string; content: string }[];
      }) => {
        const main = overlays.find((overlay) => overlay.path === "main.bean");
        return errorsOf(main ? fromB64(main.content) : MAIN);
      },
      projectedSourceFiles: async ({
        overlays,
      }: {
        overlays: { path: string }[];
      }) =>
        ["main.bean", ...overlays.map((overlay) => overlay.path)].filter(
          (path) => !unincluded.has(path),
        ),
      // A stand-in for the engine's entry IDs: the dated line a range starts
      // on, so a test sees which line each entry was located at.
      projectedEntryIds: async ({
        overlays,
        ranges,
      }: {
        overlays: { path: string; content: string }[];
        ranges: { file: string; startLine: number; lineCount: number }[];
      }) => {
        located.push(ranges);
        if (locator === "throws") throw new Error("parse failed");
        // Everything written sits after text the parser cannot get past.
        if (locator === "swallowed") return ranges.map(() => null);
        return ranges.map(({ file, startLine, lineCount }, index) => {
          if (locator === "misses" && index === 1) return null;
          const overlay = overlays.find((candidate) => candidate.path === file);
          const lines = fromB64(overlay?.content ?? "").split("\n");
          return (
            lines
              .slice(startLine, startLine + lineCount)
              .find((line) => /^\d{4}-/.test(line)) ?? null
          );
        });
      },
    },
  }),
}));

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("bulk entries refuse amounts that are not decimals (w3-routine/641)", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    MAIN = LF_MAIN;
    mainBytes = null;
    baselineErrors = [];
    committed.length = 0;
    reads.length = 0;
  });

  const post = (entries: unknown[]) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries }),
    });
  const transaction = (first: string, second: string) => ({
    type: "transaction",
    item: {
      date: "2026-10-17",
      flag: "*",
      narration: "synthetic",
      postings: [
        { account: "Assets:Cash", units: { number: first, currency: "USD" } },
        {
          account: "Equity:Opening",
          units: { number: second, currency: "USD" },
        },
      ],
    },
  });

  // w31-routine/457: each refusal states the rule after a colon, with the
  // rewrite first when the value spells a plain decimal another way.
  const RULE =
    "a number in a structured entry is digits with an optional leading `-` or `+` and an optional `.` fraction, as in 1234.56 or -12.50, with no currency, space or `_`; unlike a Beancount file, it takes no thousands separator, parentheses or arithmetic";

  it.each([
    [
      "(12.50)",
      "-(12.50)",
      'postings[0].units.number "(12.50)"',
      "write it as -12.50 if the parentheses mark a negative amount, as on a bank statement, or as 12.50 if they only group it, as Beancount's syntax reads them; ",
    ],
    [
      "-1,234.56",
      "1,234.56",
      'postings[0].units.number "-1,234.56"',
      "write it as -1234.56; ",
    ],
    [
      "12.50",
      "$-12.50",
      'postings[1].units.number "$-12.50"',
      "write it as -12.50; ",
    ],
  ])(
    "refuses posting %s / %s as bad input naming the field",
    async (first, second, field, rewrite) => {
      const response = await post([transaction(first, second)]);
      const body = (await response.json()) as Record<string, any>;

      // A plain refusal: 400, not the 500 a throwing parse became.
      expect(response.status).toBe(400);
      expect(body.error).toBe(
        `entry 0: ${field} is not a decimal number: ${rewrite}${RULE}`,
      );
      expect(reads).toEqual([]);
      expect(committed).toEqual([]);
    },
  );

  // w23-routine/m6/t002: cost numbers get the same up-front decimal refusal.
  it("refuses a cost number that is not a decimal, naming the field", async () => {
    const response = await post([
      {
        type: "transaction",
        item: {
          date: "2026-10-17",
          flag: "*",
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "10", currency: "HOOLI" },
              cost: { number: "abc", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1000", currency: "USD" },
            },
          ],
        },
      },
    ]);
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.error).toBe(
      `entry 0: postings[0].cost.number "abc" is not a decimal number: ${RULE}`,
    );
    expect(committed).toEqual([]);
  });

  it.each([
    [
      "balance",
      {
        date: "2026-09-07",
        account: "Assets:Cash",
        amount: { number: "abc", currency: "USD" },
      },
    ],
    [
      "price",
      {
        date: "2026-09-07",
        currency: "XYZ",
        amount: { number: "1,5", currency: "USD" },
      },
    ],
  ])("refuses a %s amount that is not a number", async (type, item) => {
    const response = await post([{ type, item }]);
    const body = (await response.json()) as Record<string, any>;

    expect(response.status).toBe(400);
    expect(body.error).toBe(
      `entry 0: amount.number ${JSON.stringify(item.amount.number)} is not a decimal number: ${RULE}`,
    );
    expect(committed).toEqual([]);
  });

  // w23-routine/m6/t009: a balance tolerance gets the same up-front decimal refusal.
  it("refuses a tolerance that is not a decimal, naming the field", async () => {
    const response = await post([
      {
        type: "balance",
        item: {
          date: "2026-09-07",
          account: "Assets:Cash",
          amount: { number: "100", currency: "USD" },
          tolerance: "abc",
        },
      },
    ]);
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.error).toBe(
      `entry 0: tolerance "abc" is not a decimal number: ${RULE}`,
    );
    expect(committed).toEqual([]);
  });

  // w23-routine/m6/t007: total-price numbers get the same up-front decimal refusal.
  it("refuses a total price that is not a decimal, naming the field", async () => {
    const response = await post([
      {
        type: "transaction",
        item: {
          date: "2026-10-17",
          flag: "*",
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "10", currency: "HOOLI" },
              totalPrice: { number: "abc", currency: "USD" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1000", currency: "USD" },
            },
          ],
        },
      },
    ]);
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.error).toBe(
      `entry 0: postings[0].totalPrice.number "abc" is not a decimal number: ${RULE}`,
    );
    expect(committed).toEqual([]);
  });

  it.each([
    ["-3.21", "3.21"],
    ["1e-7", "-1e-7"],
  ])("still writes %s / %s", async (first, second) => {
    const response = await post([transaction(first, second)]);

    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
  });

  // w31-routine/120: stock refuses a negative price, and the engine weighed one with
  // its sign, so a sign typo read as money received on both legs.
  const exchange = (
    key: "price" | "totalPrice",
    number: unknown,
    counter?: string,
  ) => ({
    type: "transaction",
    item: {
      date: "2026-09-01",
      flag: "*",
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "10", currency: "EUR" },
          [key]: { number, currency: "USD" },
        },
        {
          account: "Equity:Opening",
          ...(counter !== undefined && {
            units: { number: counter, currency: "USD" },
          }),
        },
      ],
    },
  });

  it.each([
    ["price", "-1.10"],
    ["totalPrice", "-11.00"],
    ["price", "-1e-7"],
    ["price", -2],
  ] as const)(
    "refuses a negative %s %p before reading a file, naming the posting",
    async (key, number) => {
      const response = await post([
        transaction("1", "-1"),
        exchange(key, number),
      ]);
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.error).toBe(
        `entry 1: postings[0].${key}.number ${JSON.stringify(number)} is negative; Beancount allows no negative price, so write the rate as a positive number and put any sign on the units`,
      );
      expect(reads).toEqual([]);
      expect(committed).toEqual([]);
    },
  );

  it.each([
    ["price", "1.10", "-11.00"],
    ["price", "0", "0"],
    ["price", "-0", "0"],
    ["totalPrice", "-0.00", "0"],
  ] as const)("still writes a %s of %s", async (key, number, counter) => {
    const response = await post([exchange(key, number, counter)]);

    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
  });

  // w31-routine/148: stock refuses a cost and a price in two currencies, and the
  // engine booked `10 QAXR {100.00 USD} @ 90.00 EUR` clean.
  const costed = (key: "price" | "totalPrice", currency: string) => ({
    type: "transaction",
    item: {
      date: "2026-09-01",
      flag: "*",
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "10", currency: "QAXR" },
          cost: { number: "100.00", currency: "USD" },
          [key]: {
            number: key === "price" ? "90.00" : "900.00",
            currency,
          },
        },
        { account: "Equity:Opening" },
      ],
    },
  });

  it.each(["price", "totalPrice"] as const)(
    "refuses a %s in another currency than the cost before reading a file, naming the posting",
    async (key) => {
      const response = await post([transaction("1", "-1"), costed(key, "EUR")]);
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.error).toBe(
        `entry 1: postings[0].${key}.currency "EUR" differs from postings[0].cost.currency "USD"; Beancount requires a cost and a price in the same currency`,
      );
      expect(reads).toEqual([]);
      expect(committed).toEqual([]);
    },
  );

  it.each(["price", "totalPrice"] as const)(
    "still writes a %s in the cost's currency",
    async (key) => {
      const response = await post([costed(key, "USD")]);

      expect(response.status).toBe(200);
      expect(committed).toHaveLength(1);
    },
  );

  // w21/997: the engine holds 28 digits. At 29 it raises P0012, and a fraction
  // past 28 places is cut off, so neither is written.
  // It is a decimal number, so the refusal names the digits (w2/129).
  it.each([
    ["9".repeat(29), `-${"9".repeat(29)}`],
    [`${"9".repeat(27)}.99`, `-${"9".repeat(27)}.99`],
    ["0.0000000000000000000000000000001", "-0.0000000000000000000000000000001"],
  ])(
    "refuses %s as more than the engine's 28 digits",
    async (first, second) => {
      const response = await post([transaction(first, second)]);
      const body = (await response.json()) as Record<string, any>;

      expect(response.status).toBe(400);
      expect(body.error).toBe(
        `entry 0: postings[0].units.number "${first}" has more than 28 significant digits`,
      );
      expect(committed).toEqual([]);
    },
  );

  it("still writes an amount of 28 digits", async () => {
    const response = await post([
      transaction("9".repeat(28), `-${"9".repeat(28)}`),
    ]);

    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
  });

  // w23-routine/043: accepted by the decimal check, unreadable to Beancount as typed.
  it("writes a leading-dot amount with its zero", async () => {
    const response = await post([transaction(".5", "-.5")]);
    expect(response.status).toBe(200);
    const written = fromB64(committed[0]!.files[0]!.content);
    expect(written).toMatch(/Assets:Cash +0\.5 USD/);
    expect(written).toMatch(/Equity:Opening +-0\.5 USD/);
  });
});

// w21/673: an entry added to a CRLF file was appended with bare LFs.
describe("bulk entries keep the file's line ending", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    MAIN = LF_MAIN;
    mainBytes = null;
    baselineErrors = [];
    committed.length = 0;
  });

  const add = () =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entries: [
          {
            type: "transaction",
            item: {
              date: "2026-10-22",
              flag: "*",
              narration: "Coffee",
              postings: [
                {
                  account: "Assets:Cash",
                  units: { number: "-3.00", currency: "USD" },
                },
                {
                  account: "Equity:Opening",
                  units: { number: "3.00", currency: "USD" },
                },
              ],
            },
          },
        ],
      }),
    });

  it("writes CRLF throughout a CRLF file", async () => {
    MAIN = LF_MAIN.replace(/\n/g, "\r\n");
    expect((await add()).status).toBe(200);
    const written = fromB64(committed[0]!.files[0]!.content);
    expect(written).toContain("Coffee");
    expect(written.replace(/\r\n/g, "")).not.toContain("\n");
  });

  // w21/679: a Latin-1 file was decoded leniently and written back with U+FFFD.
  // w21/680: a NUL in the narration was committed and the file stopped loading.
  it("refuses a NUL in the narration, committing nothing", async () => {
    const response = await fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entries: [
          {
            type: "transaction",
            item: {
              date: "2026-10-22",
              flag: "*",
              narration: "qa nul a\u0000b",
              postings: [],
            },
          },
        ],
      }),
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(
      "narration contains the control character U+0000",
    );
    expect(committed).toEqual([]);
  });

  it("refuses a file that is not valid UTF-8, committing nothing", async () => {
    mainBytes = Buffer.from("; Caf\xe9 latin-1\n", "latin1");
    const response = await add();
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(
      "main.bean is not valid UTF-8",
    );
    expect(committed).toEqual([]);
  });

  it("keeps a leading byte order mark", async () => {
    mainBytes = Buffer.from(`\ufeff${LF_MAIN}`, "utf8");
    expect((await add()).status).toBe(200);
    expect(fromB64(committed[0]!.files[0]!.content).startsWith("\ufeff")).toBe(
      true,
    );
  });

  it("leaves an LF file LF", async () => {
    expect((await add()).status).toBe(200);
    const written = fromB64(committed[0]!.files[0]!.content);
    expect(written).not.toContain("\r");
  });
});

// w23-routine/033: tags, links, flags, accounts, currencies, meta keys and dates were
// written raw, so a newline in one smuggled whole directives into the ledger.
describe("bulk entries refuse tokens that would not lex as written", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    baselineErrors = [];
    committed.length = 0;
    reads.length = 0;
  });

  const post = (entries: unknown[]) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries }),
    });
  const transaction = (overrides: Record<string, unknown> = {}) => ({
    type: "transaction",
    item: {
      date: "2026-03-20",
      flag: "*",
      payee: "qa-tag",
      narration: "qa",
      postings: [
        { account: "Assets:Cash", units: { number: "-0.01", currency: "USD" } },
        {
          account: "Equity:Opening",
          units: { number: "0.01", currency: "USD" },
        },
      ],
      ...overrides,
    },
  });
  const posting = (overrides: Record<string, unknown>) => ({
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "-0.01", currency: "USD" },
        ...overrides,
      },
      { account: "Equity:Opening", units: { number: "0.01", currency: "USD" } },
    ],
  });
  const INJECTED = '\n2026-03-20 note Assets:Cash "qa-injected"\n2026-03-20 *';

  it.each([
    ["tags[0]", { tags: [`qa${INJECTED}`] }],
    ["links[0]", { links: ["two words"] }],
    ["flag", { flag: `*${INJECTED}` }],
    ["date", { date: "2026-03-20 open Assets:Evil\n2026-03-20" }],
    ["meta.bad key", { meta: { "bad key": "x" } }],
    ["postings[0].account", posting({ account: `Assets:Cash${INJECTED}` })],
    ["postings[0].flag", posting({ flag: "! x" })],
    [
      "postings[0].units.currency",
      posting({ units: { number: "-0.01", currency: "USD\n2026" } }),
    ],
    // w1/217: these four reached the file and failed as a parse error.
    ["postings[0].meta.Bad", posting({ meta: { Bad: "x" } })],
    [
      "postings[0].cost.currency",
      posting({ cost: { number: "1", currency: "usd" } }),
    ],
    [
      "postings[0].totalPrice.currency",
      posting({ totalPrice: { number: "1", currency: "usd" } }),
    ],
    // w1/217: written as nothing, with a success.
    ["meta.filename", { meta: { filename: "receipt.pdf" } }],
    ["postings[0].meta.lineno", posting({ meta: { lineno: "7" } })],
    // w31-routine/252: no option can name this root, so no ledger opens it.
    ["postings[0].account", posting({ account: "资产:现金" })],
  ])("refuses %s before reading anything", async (field, overrides) => {
    const response = await post([transaction(overrides)]);
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.error).toMatch(
      new RegExp(
        `^entry 0: ${field.replace(/[[\].]/g, "\\$&")} .* is not a valid `,
      ),
    );
    expect(reads).toEqual([]);
    expect(committed).toEqual([]);
  });

  it.each([
    [
      "open",
      {
        date: "2026-03-20",
        account: "Assets:Cash",
        currencies: ["USD", "EUR GBP"],
      },
      "currencies[1]",
    ],
    [
      "note",
      { date: "2026-03-20", account: "Assets:Cash\nx", comment: "c" },
      "account",
    ],
    ["commodity", { date: "2026-03-20", currency: "usd" }, "currency"],
    [
      "pad",
      {
        date: "2026-03-20",
        account: "Assets:Cash",
        sourceAccount: "equity:bad",
      },
      "sourceAccount",
    ],
  ])("refuses a bad token in a %s", async (type, item, field) => {
    const response = await post([{ type, item }]);
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.error).toContain(`entry 0: ${field} `);
    expect(committed).toEqual([]);
  });

  it("still writes Unicode accounts, and tags, links and meta", async () => {
    const response = await post([
      transaction({
        tags: ["trip-2026"],
        links: ["inv/2026.03"],
        meta: { "receipt-id": "A1" },
        postings: [
          {
            account: "Assets:Café",
            units: { number: "-0.01", currency: "USD" },
          },
          {
            account: "Assets:Cash:现金",
            units: { number: "0.01", currency: "USD" },
          },
        ],
      }),
    ]);
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
    const written = fromB64(committed[0]!.files[0]!.content);
    expect(written).toContain(
      '2026-03-20 * "qa-tag" "qa" #trip-2026 ^inv/2026.03',
    );
    expect(written).toContain("Assets:Cash:现金");
  });

  // w23-routine/581: a ledger that opens `Assets:现金` loads with no error, and
  // yet no entry on it could be added.
  describe("an account stock Beancount refuses and the engine loads", () => {
    const opened = "2026-01-01 open Assets:现金\n";
    const onIt = transaction(posting({ account: "Assets:现金" }));
    const openIt = {
      type: "open",
      item: { date: "2026-03-20", account: "Assets:现金" },
    };
    beforeEach(() => {
      // The engine's words for a posting whose account no line opens.
      scriptedErrorsOf = (text) =>
        text.includes(opened)
          ? []
          : text.split("\n").flatMap((line, index) =>
              line.startsWith("  Assets:现金")
                ? [
                    {
                      message: "Account Assets:现金 was never opened",
                      source: { filename: "main.bean", lineno: index },
                    },
                  ]
                : [],
            );
    });
    afterEach(() => {
      MAIN = LF_MAIN;
      scriptedErrorsOf = null;
    });

    it("takes an entry when the ledger opens it", async () => {
      MAIN = `${LF_MAIN}${opened}`;
      const response = await post([onIt]);
      expect(response.status).toBe(200);
      expect(fromB64(committed[0]!.files[0]!.content)).toMatch(
        /^ {2}Assets:现金 +-0\.01 USD$/m,
      );
    });

    it("refuses an entry when it does not, as for any unopened account", async () => {
      const response = await post([onIt]);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "NEW_LEDGER_ERRORS",
        details: {
          detail: expect.stringContaining(
            "Account Assets:现金 was never opened",
          ),
        },
      });
      expect(committed).toEqual([]);
    });

    it.each([
      ["the open alone", [openIt], 0],
      ["a batch that opens it and posts to it", [openIt, onIt], 0],
      ["a batch that posts to it and opens it", [onIt, openIt], 1],
    ])("refuses %s before reading anything", async (_name, rows, index) => {
      const response = await post(rows);
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toContain(
        `entry ${index}: account "Assets:现金" is not a valid account: stock Beancount reports it as an invalid account name`,
      );
      expect(reads).toEqual([]);
      expect(committed).toEqual([]);
    });
  });

  // w21/649: a ZWNJ is part of the Persian word; both engines read it.
  it("opens an account whose name holds a ZWNJ", async () => {
    const response = await post([
      {
        type: "open",
        item: { date: "2026-03-20", account: "Assets:Bank:خانه\u200cها" },
      },
    ]);
    expect(response.status).toBe(200);
    expect(fromB64(committed[0]!.files[0]!.content)).toContain(
      "2026-03-20 open Assets:Bank:خانه\u200cها",
    );
  });

  // w21/653: the engines' lexers read tags as ASCII, so `#旅行` was dropped
  // (and `#café` read as `#caf`); the validator names the field instead.
  it("refuses a non-ASCII tag with the validator's message", async () => {
    const response = await post([transaction({ tags: ["旅行"] })]);
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.error).toContain('entry 0: tags[0] "旅行" is not a valid tag');
    expect(committed).toEqual([]);
  });
});

// w23-routine/058: a receipt insert stored its file before the entry was checked, so
// a refused entry left an orphan. A dry run answers first, committing nothing.
describe("bulk entries dry run", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    baselineErrors = [];
    committed.length = 0;
  });

  const post = (body: Record<string, unknown>) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const txn = (second: string) => ({
    type: "transaction",
    item: {
      date: "2026-08-30",
      flag: "*",
      narration: "receipt",
      postings: [
        { account: "Assets:Cash", units: { number: "-2.00", currency: "USD" } },
        {
          account: "Equity:Opening",
          units: { number: second, currency: "USD" },
        },
      ],
    },
  });

  it("accepts a valid entry and commits nothing", async () => {
    const response = await post({ entries: [txn("2.00")], dryRun: true });
    expect(response.status).toBe(200);
    expect(committed).toEqual([]);
  });

  // w23-routine/m7/t002: a dry run previews the per-file appended entry text.
  it("previews the appended entry text per file", async () => {
    const response = await post({ entries: [txn("2.00")], dryRun: true });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { preview: { path: string; text: string }[] };
    };
    expect(body.data.preview).toHaveLength(1);
    expect(body.data.preview[0]?.path).toBe("main.bean");
    expect(body.data.preview[0]?.text).toContain('"receipt"');
    expect(committed).toEqual([]);
  });

  it("refuses an unbalanced entry exactly as the write would", async () => {
    const response = await post({ entries: [txn("1.00")], dryRun: true });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe(
      "UNBALANCED",
    );
    expect(committed).toEqual([]);
  });

  // w21/647: a balanced exchange at a price was refused as UNBALANCED.
  it("balances a priced posting by its weight", async () => {
    const exchange = (price: string) => ({
      type: "transaction",
      item: {
        date: "2026-08-30",
        flag: "*",
        narration: "exchange",
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "-110.00", currency: "USD" },
          },
          {
            account: "Equity:Opening",
            units: { number: "100.00", currency: "EUR" },
            price: { number: price, currency: "USD" },
          },
        ],
      },
    });
    expect(
      (await post({ entries: [exchange("1.10")], dryRun: true })).status,
    ).toBe(200);
    const refused = await post({ entries: [exchange("1.20")], dryRun: true });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "UNBALANCED",
    );
  });

  // w23-routine/163: a cost posting weighs units × cost — the pre-check used to sum
  // raw units and refuse stock-valid cost transactions as UNBALANCED.
  it("balances a cost posting by its weight", async () => {
    const costed = (cost: string) => ({
      type: "transaction",
      item: {
        date: "2026-08-30",
        flag: "*",
        narration: "cost",
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "-20", currency: "USD" },
          },
          {
            account: "Expenses:Food",
            units: { number: "10", currency: "USD" },
            cost: { number: cost, currency: "USD" },
          },
        ],
      },
    });
    expect((await post({ entries: [costed("2")], dryRun: true })).status).toBe(
      200,
    );
    const refused = await post({ entries: [costed("3")], dryRun: true });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "UNBALANCED",
    );
  });

  // w23-routine/163: a total-price posting weighs its face value.
  it("balances a total-price posting by its face value", async () => {
    const totaled = (total: string) => ({
      type: "transaction",
      item: {
        date: "2026-08-30",
        flag: "*",
        narration: "total",
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "-20", currency: "USD" },
          },
          {
            account: "Expenses:Food",
            units: { number: "10", currency: "USD" },
            totalPrice: { number: total, currency: "USD" },
          },
        ],
      },
    });
    expect(
      (await post({ entries: [totaled("20")], dryRun: true })).status,
    ).toBe(200);
    const refused = await post({ entries: [totaled("21")], dryRun: true });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "UNBALANCED",
    );
  });

  it("checks against an empty file when the routed target does not exist yet", async () => {
    const response = await post({
      entries: [{ ...txn("2.00"), filename: "txns/2026.bean" }],
      dryRun: true,
    });
    expect(response.status).toBe(200);
    expect(committed).toEqual([]);
  });

  it("still commits without dryRun", async () => {
    expect((await post({ entries: [txn("2.00")] })).status).toBe(200);
    expect(committed).toHaveLength(1);
  });
});

// w21/682: an entry added after an unclosed quote was "saved" and never read.
describe("bulk entries that the ledger would not read", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  // The same parse error before and after the write: its message is all the
  // comparison sees, so nothing reads as new.
  const parseError = {
    message: "parse error: unexpected input",
    source: { filename: "main.bean", lineno: 3 },
  };

  beforeEach(() => {
    MAIN = LF_MAIN;
    mainBytes = null;
    baselineErrors = [parseError];
    committed.length = 0;
    locator = "lines";
  });
  afterAll(() => {
    locator = "lines";
  });

  const add = (extra: Record<string, unknown> = {}) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entries: [
          {
            type: "transaction",
            item: {
              date: "2026-10-22",
              flag: "*",
              narration: "QA NEWUNCLOSED",
              postings: [
                {
                  account: "Assets:Cash",
                  units: { number: "-3.00", currency: "USD" },
                },
                {
                  account: "Equity:Opening",
                  units: { number: "3.00", currency: "USD" },
                },
              ],
            },
          },
        ],
        ...extra,
      }),
    });

  it("refuses an add the reparsed ledger does not contain, committing nothing", async () => {
    locator = "swallowed";
    const response = await add();
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain(
      "would not read what is added",
    );
    expect(committed).toEqual([]);
  });

  it("still adds to a ledger with an unrelated parse error elsewhere", async () => {
    expect((await add()).status).toBe(200);
    expect(committed).toHaveLength(1);
  });

  it("does not refuse when the engine cannot say", async () => {
    locator = "throws";
    expect((await add()).status).toBe(200);
  });
});

// w31-routine/282: a `"` no later one closes, as a half-typed note leaves it, is an
// invalid token to Beancount. The first quote an added entry holds closed it,
// so the entry was the string's text: never booked, and refused, if at all,
// for the invalid tokens its own words became. Under allowInvalid, and in a
// preview, nothing looked.
describe("bulk entries a quote left open above them would take in", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const NOTE = '2026-02-01 note Assets:Cash "call bank about';
  const at = (lineno: number, message: string, filename = "main.bean") => ({
    message,
    source: { filename, lineno },
  });
  // Stock bean-check 3.2.3 on each text: the note's three tokens, until a
  // quote below closes its string. Then the error is where the string ends.
  const stock = (text: string) => {
    const lines = text.split("\n");
    const note = lines.indexOf(NOTE);
    const closer = lines.findIndex(
      (line, index) => index > note && line.includes('"'),
    );
    if (note === -1) return [];
    return closer === -1
      ? ["'\"call'", "'bank'", "'about'"].map((token) =>
          at(note + 1, `Invalid token: ${token}`),
        )
      : [
          at(
            closer + 1,
            "syntax error, unexpected CURRENCY, expecting end of file or EOL or TAG or LINK",
          ),
          at(closer + 1, "Invalid token: '\"'"),
        ];
  };

  beforeEach(() => {
    MAIN = `${LF_MAIN}${NOTE}\n`;
    mainBytes = null;
    baselineErrors = [];
    committed.length = 0;
    mockFiles.clear();
    unincluded = new Set();
    locator = "lines";
    scriptedErrorsOf = stock;
  });
  afterAll(() => {
    MAIN = LF_MAIN;
    scriptedErrorsOf = null;
    mockFiles.clear();
    unincluded = new Set();
  });

  const transaction = (filename?: string) => ({
    type: "transaction",
    ...(filename && { filename }),
    item: {
      date: "2026-10-22",
      flag: "*",
      narration: "QA NEWUNCLOSED",
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "-3.00", currency: "USD" },
        },
        {
          account: "Equity:Opening",
          units: { number: "3.00", currency: "USD" },
        },
      ],
    },
  });
  const add = (entries: unknown[], extra: Record<string, unknown> = {}) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries, ...extra }),
    });
  const refusal = async (response: Response) => {
    expect(response.status).toBe(400);
    return ((await response.json()) as { error: string }).error;
  };
  const NAMED =
    'main.bean:3 opens a string no later quote closes (`"call bank about`)';

  it.each([
    ["a commit", {}],
    ["a commit with allowInvalid", { allowInvalid: true }],
    // backend-v2 previews with allowInvalid, so the preview reports errors.
    ["a preview", { dryRun: true, allowInvalid: true }],
    ["a pre-write guard", { dryRun: true }],
  ])(
    "refuses %s, naming the line that opens the string, not the entry's words",
    async (_case, extra) => {
      const error = await refusal(await add([transaction()], extra));
      expect(error).toContain(NAMED);
      expect(error).toContain("Close or escape that quote first");
      expect(error).not.toContain("Invalid token");
      expect(error).not.toContain("main.bean:5");
      expect(committed).toEqual([]);
    },
  );

  it("names the line in a CRLF file without its line break", async () => {
    MAIN = `${LF_MAIN}${NOTE}\n`.replace(/\n/g, "\r\n");
    const error = await refusal(
      await add([transaction()], { allowInvalid: true }),
    );
    expect(error).toContain(NAMED);
    expect(committed).toEqual([]);
  });

  it("cuts a long line short", async () => {
    MAIN = `${LF_MAIN}2026-02-01 note Assets:Cash "${"word ".repeat(20)}\n`;
    scriptedErrorsOf = null;
    const error = await refusal(
      await add([transaction()], { allowInvalid: true }),
    );
    expect(error).toContain(
      'main.bean:3 opens a string no later quote closes (`"word word word word word word word word…`)',
    );
  });

  it("refuses the include a routed entry's file would need, which would go below the quote", async () => {
    mockFiles.set("txns/2027.bean", "");
    unincluded = new Set(["txns/2027.bean"]);
    const error = await refusal(
      await add([transaction("txns/2027.bean")], { allowInvalid: true }),
    );
    expect(error).toContain(NAMED);
    expect(committed).toEqual([]);
  });

  it("names the line as the file stands when the write adds an include above it", async () => {
    MAIN = `include "txns/2026.bean"\n${LF_MAIN}${NOTE}\n`;
    mockFiles.set("txns/2027.bean", "");
    unincluded = new Set(["txns/2027.bean"]);
    const error = await refusal(
      await add([transaction("txns/2027.bean"), transaction()], {
        allowInvalid: true,
      }),
    );
    // The include goes in after line 1; the note is line 4 as the file stands.
    expect(error).toContain(
      'main.bean:4 opens a string no later quote closes (`"call bank about`)',
    );
    expect(committed).toEqual([]);
  });

  it("still adds an entry that holds no quote below the note, which the ledger reads", async () => {
    const response = await add([
      {
        type: "balance",
        item: {
          date: "2026-10-22",
          account: "Assets:Cash",
          amount: { number: "0.00", currency: "USD" },
        },
      },
    ]);
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
    expect(fromB64(committed[0]!.files[0]!.content)).toContain(
      `${NOTE}\n\n2026-10-22 balance Assets:Cash`,
    );
  });

  it("still adds below a quote stock reads inside an invalid token, which a later quote does not reopen", async () => {
    MAIN = [
      LF_MAIN.trimEnd(),
      '2026-02-01 * "BESTBUY" "Dell 27" Monitor"',
      "  Assets:Cash  -1.00 USD",
      "  Equity:Opening",
      "",
    ].join("\n");
    scriptedErrorsOf = () => [at(3, "Invalid token: 'Monitor\"'")];
    const response = await add([transaction()]);
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
  });

  // w31-routine/570: open-scope isolation must still trigger refuseTakenIntoString
  // when an unclosed quote sits above trailing pushes or when a re-pushed
  // pushmeta quote would close an unclosed quote above a quoteless entry.
  it("still refuses an unclosed quote above trailing pushes when stepping above them", async () => {
    MAIN = `${LF_MAIN}${NOTE}\npushtag #work\n`;
    const error = await refusal(
      await add([transaction()], { allowInvalid: true }),
    );
    expect(error).toContain(NAMED);
    expect(committed).toEqual([]);
  });

  it("refuses a quoteless entry inside an open pushmeta scope when re-pushing the pushmeta would close an earlier unclosed quote", async () => {
    MAIN = `${LF_MAIN}pushmeta qa_project: "alpha"\n${NOTE}\n`;
    const error = await refusal(
      await add(
        [
          {
            type: "balance",
            item: {
              date: "2026-10-22",
              account: "Assets:Cash",
              amount: { number: "0.00", currency: "USD" },
            },
          },
        ],
        { allowInvalid: true },
      ),
    );
    expect(error).toContain(
      'main.bean:4 opens a string no later quote closes (`"call bank about`)',
    );
    expect(committed).toEqual([]);
  });
});

// w23-routine/060: the write returned no hashes, so an agent could not verify or undo
// the entry it had just added without guessing through a listing.
describe("bulk entries return the hashes they wrote", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    baselineErrors = [];
    committed.length = 0;
    located.length = 0;
    locator = "lines";
  });

  const post = async (entries: unknown[]) => {
    const response = await fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries }),
    });
    expect(response.status).toBe(200);
    return (
      (await response.json()) as { data: { entry_hashes: (string | null)[] } }
    ).data.entry_hashes;
  };
  const txn = (date: string, narration: string) => ({
    type: "transaction",
    item: {
      date,
      flag: "*",
      narration,
      postings: [
        { account: "Assets:Cash", units: { number: "-2.00", currency: "USD" } },
        {
          account: "Equity:Opening",
          units: { number: "2.00", currency: "USD" },
        },
      ],
    },
  });
  const entries = [
    txn("2026-08-30", "first"),
    {
      type: "balance",
      item: {
        date: "2026-08-31",
        account: "Assets:Cash",
        amount: { number: "-2.00", currency: "USD" },
      },
    },
    txn("2026-09-01", "third"),
  ];

  it("locates every entry on its own lines and answers in request order", async () => {
    const hashes = await post(entries);

    expect(hashes).toHaveLength(3);
    expect(hashes[0]).toMatch(/^2026-08-30 \* "first"/);
    expect(hashes[1]).toMatch(/^2026-08-31 balance Assets:Cash/);
    expect(hashes[2]).toMatch(/^2026-09-01 \* "third"/);
    // Each range ends before the next begins, inside the committed text.
    const [ranges] = located;
    ranges.slice(1).forEach((range, index) => {
      const previous = ranges[index];
      expect(previous.startLine + previous.lineCount).toBeLessThanOrEqual(
        range.startLine,
      );
    });
    expect(committed).toHaveLength(1);
  });

  it("keeps the commit and answers no hashes when they cannot be resolved", async () => {
    locator = "throws";
    expect(await post(entries)).toEqual([]);
    locator = "misses";
    expect(await post(entries)).toEqual([]);
    expect(committed).toHaveLength(2);
  });
});

// w23-routine/062: a routed write to a file nothing includes committed entries that
// no report loaded, and said "No new bean-check errors" about them.
describe("bulk entries include a routed file the ledger does not load", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    baselineErrors = [];
    committed.length = 0;
    mockFiles.clear();
    mockFiles.set("txns/2027.bean", "");
    unincluded = new Set(["txns/2027.bean"]);
  });

  afterEach(() => {
    mockFiles.clear();
    unincluded = new Set();
  });

  const post = (body: Record<string, unknown>) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const routed = (filename: string) => ({
    type: "transaction",
    filename,
    item: {
      date: "2027-01-03",
      flag: "*",
      narration: "new year",
      postings: [
        { account: "Assets:Cash", units: { number: "-5.00", currency: "USD" } },
        {
          account: "Equity:Opening",
          units: { number: "5.00", currency: "USD" },
        },
      ],
    },
  });

  it("adds the entry point's include in the same commit and names it", async () => {
    const response = await post({ entries: [routed("txns/2027.bean")] });

    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { data: { included_files: string[] } }).data
        .included_files,
    ).toEqual(["txns/2027.bean"]);
    expect(committed).toHaveLength(1);
    const files = Object.fromEntries(
      committed[0]!.files.map((file) => [file.path, fromB64(file.content)]),
    );
    expect(Object.keys(files).sort()).toEqual(["main.bean", "txns/2027.bean"]);
    expect(files["main.bean"]).toBe(`${MAIN}include "txns/2027.bean"\n`);
    expect(files["txns/2027.bean"]).toContain('2027-01-03 * "new year"');
  });

  it("includes a file a dry run would create, committing nothing", async () => {
    mockFiles.clear();
    const response = await post({
      entries: [routed("txns/2027.bean")],
      dryRun: true,
    });
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { data: { included_files: string[] } }).data
        .included_files,
    ).toEqual(["txns/2027.bean"]);
    expect(committed).toEqual([]);
  });

  it("leaves the entry point alone when the file is already loaded", async () => {
    unincluded = new Set();
    const response = await post({ entries: [routed("txns/2027.bean")] });
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { data: { included_files: string[] } }).data
        .included_files,
    ).toEqual([]);
    expect(committed[0]!.files.map((file) => file.path)).toEqual([
      "txns/2027.bean",
    ]);
  });
});
