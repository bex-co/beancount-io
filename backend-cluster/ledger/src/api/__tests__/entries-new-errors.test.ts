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
const DEFAULT_MAIN =
  "2026-01-01 open Assets:Cash USD\n2026-01-01 open Equity:Opening\n";
let mainContent = DEFAULT_MAIN;
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const fromB64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

let baselineErrors: {
  message: string;
  source?: { filename: string; lineno: number };
}[] = [];
const committed: { files: { path: string; content: string }[] }[] = [];
let fileReads = 0;

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    repos: {
      repoGetContents: async (_owner: string, _repo: string, path: string) => {
        fileReads += 1;
        const decoded = decodeURIComponent(path);
        if (decoded === "main.bean")
          return { data: { content: b64(mainContent), sha: "sha-main" } };
        if (Object.hasOwn(extraFiles, decoded))
          return {
            data: { content: b64(extraFiles[decoded]), sha: `sha-${decoded}` },
          };
        throw Object.assign(new Error("404"), { status: 404 });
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

// A stand-in for bean-check: a second `open` of one account is the engine's
// duplicate-open error on the line that repeats it, a year-end assertion
// in main.bean fails once a routed file opens its account (w31-routine/116),
// and a posting to a closed account is an error on its transaction's first
// line (w23-routine/431).
function errorsOf(text: string, routed = "") {
  const seen = new Set<string>();
  const closed = new Set<string>();
  let header = 0;
  const errors = [...baselineErrors];
  text.split("\n").forEach((line, index) => {
    const closing = /^\d{4}-\d{2}-\d{2} close (\S+)/.exec(line)?.[1];
    if (closing) closed.add(closing);
    if (/^\d{4}-\d{2}-\d{2} \*/.test(line)) header = index + 1;
    const posted = /^ +(\S+)/.exec(line)?.[1];
    if (posted && closed.has(posted)) {
      errors.push({
        message: `Posting to inactive account ${posted}`,
        source: { filename: "main.bean", lineno: header },
      });
    }
    const asserted = /^2026-12-31 balance (\S+)/.exec(line)?.[1];
    if (asserted && routed.includes(`open ${asserted}`)) {
      errors.push({
        message: `Balance failed for ${asserted}: expected 5.00 USD, got 0 USD`,
        source: { filename: "main.bean", lineno: index + 1 },
      });
    }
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

const UNNAMED = "Assets:Cash -5 ACME @ 120 USD names no lot";
const PRICED = "Assets:Cash 100 USD @ 1.08 USD is priced in its own currency";
/** The lines the last check was asked to judge for the lots they name. */
let judged:
  { file: string; startLine: number; lineCount: number }[] | undefined;
let baselineReads = 0;
let unloadedPaths = new Set<string>();
let extraFiles: Record<string, string> = {};

jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      // A ledger that sets no `currency-column`: Fava's 61.
      getFavaOptions: async () => ({ currency_column: 61 }),
      getErrors: async () => {
        baselineReads += 1;
        return errorsOf(mainContent);
      },
      checkProjectedErrors: async ({
        overlays,
        written,
      }: {
        overlays: { path: string; content: string }[];
        written?: { file: string; startLine: number; lineCount: number }[];
      }) => {
        judged = written;
        const main = overlays.find((overlay) => overlay.path === "main.bean");
        const routed = overlays
          .filter((overlay) => overlay.path !== "main.bean")
          .map((overlay) => fromB64(overlay.content))
          .join("\n");
        return [
          // A sale of what Assets:Cash holds at cost, when asked to look.
          ...(written && main && fromB64(main.content).includes("-5 ACME @")
            ? [{ message: UNNAMED, code: "UNNAMED_LOT" }]
            : []),
          ...(written && main && /USD (?:@@?|\{)/.test(fromB64(main.content))
            ? [{ message: PRICED, code: "SELF_PRICED" }]
            : []),
          ...errorsOf(main ? fromB64(main.content) : mainContent, routed),
        ];
      },
      // Every file the write touches is already included unless marked unloaded.
      projectedSourceFiles: async ({
        overlays,
      }: {
        overlays: { path: string }[];
      }) =>
        overlays
          .map((overlay) => overlay.path)
          .filter((path) => !unloadedPaths.has(path)),
    },
  }),
}));

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("bulk entries refuse a write that adds ledger errors", () => {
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
    mainContent = DEFAULT_MAIN;
    baselineErrors = [];
    baselineReads = 0;
    fileReads = 0;
    committed.length = 0;
    unloadedPaths = new Set();
    extraFiles = {};
  });

  const post = (body: Record<string, unknown>) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const open = (account: string) => ({
    type: "open",
    item: { date: "2026-10-17", account, currencies: ["USD"] },
  });

  it("refuses a second open of an open account and commits nothing", async () => {
    const response = await post({ entries: [open("Assets:Cash")] });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.code).toBe("NEW_LEDGER_ERRORS");
    expect(body.details.count).toBe(1);
    expect(body.details.detail).toBe(
      "Duplicate open directive for Assets:Cash (in the entry being added to main.bean)",
    );
    expect(body.error).toMatch(/would introduce 1 new bean-check error/);
    expect(committed).toEqual([]);
  });

  // w23-routine/431: the refused entry was never written, so the file has no
  // line for its error. The refusal cited the line it would have had, one
  // past a blank line after the end of the file.
  describe("an error in an entry the add would write", () => {
    const CLOSE = "2026-02-01 close Assets:Old";
    const toClosed = (narration: string) => ({
      type: "transaction",
      item: {
        date: "2026-12-13",
        flag: "*",
        narration,
        postings: [
          { account: "Assets:Old", units: { number: "-5", currency: "USD" } },
          { account: "Assets:Cash", units: { number: "5", currency: "USD" } },
        ],
      },
    });
    const refusal = async (body: Record<string, unknown>) => {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect(committed).toEqual([]);
      return ((await response.json()) as Record<string, any>).details
        .detail as string;
    };

    beforeEach(() => {
      mainContent = `${DEFAULT_MAIN}2026-01-01 open Assets:Old USD\n${CLOSE}\n`;
    });

    it("names the entry, not a line past the end of the file", async () => {
      const detail = await refusal({ entries: [toClosed("Jar")] });
      expect(detail).toBe(
        "Posting to inactive account Assets:Old (in the entry being added to main.bean)",
      );
      expect(detail).not.toMatch(/main\.bean:\d/);
    });

    it("names which of several entries, by its index in the request", async () => {
      const detail = await refusal({
        entries: [open("Assets:Savings"), toClosed("Jar")],
      });
      expect(detail).toBe(
        "Posting to inactive account Assets:Old (in entry 1 being added to main.bean)",
      );
    });

    it("keeps the line of an error the file has, below an include it adds", async () => {
      // The routed open fails main.bean's assertion, which the include line
      // moves one lower in the checked text; the entry goes at the end.
      const ASSERTION = "2026-12-31 balance Assets:Savings 5.00 USD";
      mainContent = `include "prior.bean"\n${mainContent}${ASSERTION}\n`;
      extraFiles["txns/2026.bean"] = "";
      unloadedPaths.add("txns/2026.bean");
      const current = mainContent.split("\n").indexOf(ASSERTION) + 1;
      const detail = await refusal({
        entries: [
          { ...open("Assets:Savings"), filename: "txns/2026.bean" },
          toClosed("Jar"),
        ],
      });
      expect(detail).toBe(
        `Balance failed for Assets:Savings: expected 5.00 USD, got 0 USD (main.bean:${current}); Posting to inactive account Assets:Old (in entry 1 being added to main.bean)`,
      );
    });
  });

  // w31-routine/797: bean-check books a sale that names no lot as a short of
  // its own, so the handler asks for the entries it adds to be judged.
  describe("a sale that names no lot", () => {
    const sale = (...others: [string, string, string][]) => ({
      type: "transaction",
      item: {
        date: "2026-12-13",
        flag: "*",
        narration: "sell",
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "-5", currency: "ACME" },
            price: { number: "120", currency: "USD" },
          },
          ...others.map(([account, number, currency]) => ({
            account,
            units: { number, currency },
          })),
        ],
      },
    });
    const PAID: [string, string, string] = ["Equity:Opening", "600", "USD"];

    it("is refused for a caller that asks, at the lines it is added on", async () => {
      const response = await post({ entries: [sale(PAID)], checkLots: true });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.code).toBe("NEW_LEDGER_ERRORS");
      expect(body.details.detail).toContain(UNNAMED);
      expect(committed).toEqual([]);
      expect(judged).toEqual([
        { file: "main.bean", startLine: 3, lineCount: 3 },
      ]);
    });

    it("is refused for its lot, not for the gain typed beside it", async () => {
      const entries = [sale(PAID, ["Equity:Opening", "-100", "USD"])];
      const asked = await post({ entries, checkLots: true });
      expect(((await asked.json()) as Record<string, any>).code).toBe(
        "NEW_LEDGER_ERRORS",
      );
      const other = [sale(["Equity:Opening", "600", "EUR"])];
      other[0]!.item.postings[0]!.units.number = "-4";
      const imbalance = await post({ entries: other, checkLots: true });
      expect(((await imbalance.json()) as Record<string, any>).code).toBe(
        "UNBALANCED",
      );
      expect(committed).toEqual([]);
    });

    // w31-routine/810: the price is what is wrong, not the amount of the card.
    it.each(["price", "totalPrice", "cost"])(
      "is refused for a %s in its own currency, not for what that adds",
      async (rate) => {
        const entries = [sale(["Equity:Opening", "-100", "USD"])];
        const posting = {
          account: "Assets:Cash",
          units: { number: "100", currency: "USD" },
          [rate]: { number: "1.08", currency: "USD" },
        };
        entries[0]!.item.postings[0] = posting;
        const asked = await post({ entries, checkLots: true });
        const body = (await asked.json()) as Record<string, any>;
        expect(body.code).toBe("NEW_LEDGER_ERRORS");
        expect(body.details.detail).toContain(PRICED);
        const imbalance = await post({ entries });
        expect(((await imbalance.json()) as Record<string, any>).code).toBe(
          "UNBALANCED",
        );
        expect(committed).toEqual([]);
      },
    );

    it("is written for a caller that cannot state a cost", async () => {
      const response = await post({ entries: [sale(PAID)] });
      expect(response.status).toBe(200);
      expect(judged).toBeUndefined();
      expect(committed).toHaveLength(1);
    });
  });

  it("records the same entry when allowInvalid asks for it", async () => {
    const response = await post({
      entries: [open("Assets:Cash")],
      allowInvalid: true,
    });
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
    expect(fromB64(committed[0].files[0].content)).toMatch(/open Assets:Cash/);
  });

  it("commits a write that adds no error", async () => {
    const response = await post({ entries: [open("Assets:Savings")] });
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
    // The baseline is read for the reported counts even when the projection
    // is clean (w23-routine/161).
    expect(baselineReads).toBe(1);
  });

  it("previews and commits the same elided posting across currencies", async () => {
    mainContent = [
      'option "operating_currency" "USD"',
      "2026-01-01 open Expenses:Food:Restaurant",
      "2026-01-01 open Expenses:Food:Coffee",
      "2026-01-01 open Assets:US:BofA",
      "",
    ].join("\n");
    const entries = [
      {
        type: "transaction",
        item: {
          date: "2026-10-17",
          flag: "*",
          narration: "Multi-currency opening",
          postings: [
            {
              account: "Expenses:Food:Restaurant",
              units: { number: "10", currency: "EUR" },
            },
            {
              account: "Expenses:Food:Coffee",
              units: { number: "5", currency: "GBP" },
            },
            { account: "Assets:US:BofA" },
          ],
        },
      },
    ];
    const preview = await post({ entries, dryRun: true, allowInvalid: true });
    const previewBody = (await preview.json()) as Record<string, any>;
    expect(preview.status).toBe(200);
    expect(previewBody.data.new_errors).toEqual([]);
    expect(committed).toEqual([]);
    const previewText = previewBody.data.preview[0].text;
    expect(previewText.split("\n")).toContain("  Assets:US:BofA");

    const commit = await post({ entries });
    const commitBody = (await commit.json()) as Record<string, any>;
    expect(commit.status).toBe(200);
    expect(commitBody.data.new_errors).toEqual(previewBody.data.new_errors);
    expect(committed).toHaveLength(1);
    expect(committed[0].files[0].path).toBe("main.bean");
    expect(fromB64(committed[0].files[0].content).endsWith(previewText)).toBe(
      true,
    );
  });

  // w31-routine/456: stock books `1.00 USD`, `-1.00 USD` and a blank leg as two
  // postings, leaving the blank one out. The precheck refused the commit
  // "already balances" while the preview, which skips it, said valid.
  describe("one blank posting with nothing left to fill", () => {
    const coffee = (...legs: Record<string, unknown>[]) => ({
      type: "transaction",
      item: {
        date: "2026-12-10",
        flag: "*",
        payee: "qa",
        narration: "already balances",
        postings: [
          {
            account: "Expenses:Food:Coffee",
            units: { number: "1.00", currency: "USD" },
          },
          ...legs,
        ],
      },
    });
    const cash = (number: string) => ({
      account: "Assets:Cash",
      units: { number, currency: "USD" },
    });
    const blank = (account = "Equity:Opening") => ({ account });

    beforeEach(() => {
      mainContent = `${DEFAULT_MAIN}2026-01-01 open Expenses:Food:Coffee\n`;
    });

    it("previews and commits the same entry, the blank leg as written", async () => {
      const entries = [coffee(cash("-1.00"), blank())];
      const preview = await post({ entries, dryRun: true, allowInvalid: true });
      const previewBody = (await preview.json()) as Record<string, any>;
      expect(preview.status).toBe(200);
      expect(previewBody.data.new_errors).toEqual([]);
      expect(committed).toEqual([]);
      const previewText = previewBody.data.preview[0].text;
      expect(previewText.split("\n")).toContain("  Equity:Opening");

      const commit = await post({ entries });
      const commitBody = (await commit.json()) as Record<string, any>;
      expect(commit.status).toBe(200);
      expect(commitBody.data.new_errors).toEqual(previewBody.data.new_errors);
      expect(committed).toHaveLength(1);
      expect(fromB64(committed[0].files[0].content).endsWith(previewText)).toBe(
        true,
      );
    });

    it("still refuses two blank legs, and an imbalance with none", async () => {
      const twice = await post({
        entries: [coffee(cash("-1.00"), blank(), blank("Assets:Cash"))],
      });
      expect(twice.status).toBe(400);
      expect(((await twice.json()) as Record<string, any>).error).toBe(
        "entry 0: at most one posting may omit its amount, found 2",
      );

      const short = await post({ entries: [coffee(cash("-0.50"))] });
      const shortBody = (await short.json()) as Record<string, any>;
      expect(short.status).toBe(400);
      expect(shortBody.code).toBe("UNBALANCED");
      expect(shortBody.details).toEqual({ residual: "0.50 USD", entry: 0 });
      expect(committed).toEqual([]);
    });

    it("still commits a blank leg that fills a residual", async () => {
      const response = await post({
        entries: [coffee(cash("-0.50"), blank())],
      });
      expect(response.status).toBe(200);
      expect(committed).toHaveLength(1);
    });
  });

  // w31-routine/400: the check reads the file without its byte-order mark, as the
  // load does; the bytes committed keep it.
  it("keeps a marked file's byte-order mark in the bytes it commits", async () => {
    mainContent = `\uFEFF${DEFAULT_MAIN}`;
    const response = await post({ entries: [open("Assets:Savings")] });
    expect(response.status).toBe(200);
    const bytes = Buffer.from(committed[0].files[0].content, "base64");
    expect([...bytes.subarray(0, 4)]).toEqual([0xef, 0xbb, 0xbf, 0x32]);
    expect(fromB64(committed[0].files[0].content)).toMatch(
      /^\uFEFF2026-01-01 open Assets:Cash USD\n[^]*\n2026-10-17 open Assets:Savings +USD\n/u,
    );
  });

  it("does not blame the write for errors the ledger already had", async () => {
    baselineErrors = [
      {
        message: "Balance failed for Assets:Cash",
        source: { filename: "main.bean", lineno: 2 },
      },
    ];
    const response = await post({ entries: [open("Assets:Savings")] });
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
  });

  // w23-routine/161: allowInvalid suppresses only the refusal. The projection is
  // checked and reported either way — a forced write names what it adds.
  it("reports the projection on a forced commit", async () => {
    const response = await post({
      entries: [open("Assets:Cash")],
      allowInvalid: true,
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
    expect(body.data.errors_before).toBe(0);
    expect(body.data.errors_after).toBe(1);
    expect(body.data.new_errors).toEqual([
      {
        message: "Duplicate open directive for Assets:Cash",
        source: { filename: "main.bean", lineno: 4 },
      },
    ]);
  });

  it("reports the would-be errors on a forced dry run", async () => {
    const response = await post({
      entries: [open("Assets:Cash")],
      allowInvalid: true,
      dryRun: true,
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(committed).toEqual([]);
    expect(body.data.errors_before).toBe(0);
    expect(body.data.errors_after).toBe(1);
    expect(body.data.new_errors).toEqual([
      {
        message: "Duplicate open directive for Assets:Cash",
        source: { filename: "main.bean", lineno: 4 },
      },
    ]);
  });

  it("refuses breaking entries on a dry run without the flag", async () => {
    const response = await post({
      entries: [open("Assets:Cash")],
      dryRun: true,
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.code).toBe("NEW_LEDGER_ERRORS");
    expect(committed).toEqual([]);
  });

  it("reports a clean projection on a clean dry run", async () => {
    const response = await post({
      entries: [open("Assets:Savings")],
      dryRun: true,
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(committed).toEqual([]);
    expect(body.data.errors_before).toBe(0);
    expect(body.data.errors_after).toBe(0);
    expect(body.data.new_errors).toEqual([]);
  });

  // w31-routine/048: empty entries must be refused before reading Gitea or loading
  // ledger errors, on both commit and dry-run paths.
  it.each([false, true])(
    "refuses empty entries with 400 without reading files or errors (dryRun: %s)",
    async (dryRun) => {
      const response = await post({ entries: [], dryRun });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error).toBe("entries must contain at least one entry");
      expect(fileReads).toBe(0);
      expect(baselineReads).toBe(0);
      expect(committed).toEqual([]);
    },
  );

  // w31-routine/082: an open whose part starts with a character no new name
  // starts one with is refused upfront with 400, before reading files or
  // committing, even under dryRun or allowInvalid.
  it.each([
    { account: "Assets:Bank:épargne", dryRun: true, allowInvalid: false },
    { account: "Assets:Bank:épargne", dryRun: false, allowInvalid: false },
    { account: "Assets:Bank:😀", dryRun: false, allowInvalid: true },
  ])(
    "refuses to open $account upfront (dryRun=$dryRun, allowInvalid=$allowInvalid)",
    async ({ account, dryRun, allowInvalid }) => {
      const response = await post({
        entries: [open(account)],
        dryRun,
        allowInvalid,
      });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error).toContain(
        `entry 0: account ${JSON.stringify(account)} is not a valid account: `,
      );
      expect(fileReads).toBe(0);
      expect(baselineReads).toBe(0);
      expect(committed).toEqual([]);
    },
  );

  // w31-routine/093: an unloaded routed target containing `[` cannot be added via an
  // `include` line without being expanded as a glob pattern.
  it.each([false, true])(
    "refuses adding an include for an unloaded bracketed filename (dryRun=%s)",
    async (dryRun) => {
      extraFiles["txns/q[1].bean"] = "";
      unloadedPaths.add("txns/q[1].bean");
      const response = await post({
        entries: [{ ...open("Assets:Savings"), filename: "txns/q[1].bean" }],
        dryRun,
      });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error).toMatch(/filename.*glob metacharacter/);
      expect(committed).toEqual([]);
    },
  );

  // w31-routine/116: a routed entry adds its file's include after main.bean's last
  // include, so every main.bean line below sits one lower in the text the
  // check reads. The refusal and the preview name the line the reader has; a
  // forced commit names the line after the write.
  describe("an include line routed in above a new error", () => {
    const ASSERTION = "2026-12-31 balance Assets:Savings 5.00 USD";
    const routedOpen = (flags: Record<string, boolean> = {}) =>
      post({
        entries: [{ ...open("Assets:Savings"), filename: "txns/2026.bean" }],
        ...flags,
      });

    beforeEach(() => {
      mainContent = `include "prior.bean"\n${DEFAULT_MAIN}${ASSERTION}\n`;
      extraFiles["txns/2026.bean"] = "";
      unloadedPaths.add("txns/2026.bean");
    });
    const current = () => mainContent.split("\n").indexOf(ASSERTION) + 1;
    const failed = (lineno: number) => ({
      message:
        "Balance failed for Assets:Savings: expected 5.00 USD, got 0 USD",
      source: { filename: "main.bean", lineno },
    });

    it.each([false, true])(
      "is refused at its current line (dryRun: %s)",
      async (dryRun) => {
        const response = await routedOpen({ dryRun });
        const body = (await response.json()) as Record<string, any>;
        expect(response.status).toBe(400);
        expect(body.details.detail).toBe(
          `${failed(0).message} (main.bean:${current()})`,
        );
        expect(committed).toEqual([]);
      },
    );

    it("is previewed at its current line", async () => {
      const response = await routedOpen({ dryRun: true, allowInvalid: true });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(200);
      expect(body.data.included_files).toEqual(["txns/2026.bean"]);
      expect(body.data.new_errors).toEqual([failed(current())]);
      expect(committed).toEqual([]);
    });

    it("is reported at the line after the write on a forced commit", async () => {
      const response = await routedOpen({ allowInvalid: true });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(200);
      const main = committed[0].files.find((file) => file.path === "main.bean");
      const written = fromB64(main!.content).split("\n");
      expect(written[1]).toBe('include "txns/2026.bean"');
      expect(body.data.new_errors).toEqual([
        failed(written.indexOf(ASSERTION) + 1),
      ]);
      expect(written.indexOf(ASSERTION) + 1).toBe(current() + 1);
    });
  });

  // w31-routine/097: an auto-routed bulk entry adding an include to main.bean must not
  // splice inside a multiline narration containing an `include ...` line.
  it("appends a routed include outside a multiline string in main.bean", async () => {
    const multilineMain = [
      DEFAULT_MAIN.trimEnd(),
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      'end of memo"',
      "  Expenses:Food  1.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
    mainContent = multilineMain;
    extraFiles["txns/2026.bean"] = "";
    unloadedPaths.add("txns/2026.bean");

    const response = await post({
      entries: [{ ...open("Assets:Savings"), filename: "txns/2026.bean" }],
    });
    expect(response.status).toBe(200);
    expect(committed).toHaveLength(1);
    const mainCommit = committed[0].files.find(
      (file) => file.path === "main.bean",
    );
    expect(fromB64(mainCommit!.content)).toBe(
      `${multilineMain}include "txns/2026.bean"\n`,
    );
  });

  // w31-routine/570: an error inside an entry added between pop/push lines or
  // stepped above trailing pushes still names the entry, and pre-existing
  // unpopped-push errors do not block a clean add.
  describe("error reporting with open push scopes at EOF (w31-routine/570)", () => {
    const CLOSED_TX = {
      type: "transaction",
      item: {
        date: "2026-12-13",
        flag: "*",
        narration: "Jar",
        postings: [
          { account: "Assets:Old", units: { number: "-5", currency: "USD" } },
          { account: "Assets:Cash", units: { number: "5", currency: "USD" } },
        ],
      },
    };

    it("names the added entry when refused inside a pop/push isolation block", async () => {
      mainContent = [
        DEFAULT_MAIN.trimEnd(),
        "2026-01-01 open Assets:Old USD",
        "2026-02-01 close Assets:Old",
        "pushtag #work",
        '2026-01-10 * "scoped"',
        "  Assets:Cash  1.00 USD",
        "  Equity:Opening  -1.00 USD",
        "",
      ].join("\n");
      const response = await post({
        entries: [open("Assets:Savings"), CLOSED_TX],
      });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.code).toBe("NEW_LEDGER_ERRORS");
      expect(body.details.detail).toBe(
        "Posting to inactive account Assets:Old (in entry 1 being added to main.bean)",
      );
      expect(committed).toEqual([]);
    });

    it("names the added entry when refused while stepping above trailing pushes", async () => {
      mainContent = [
        DEFAULT_MAIN.trimEnd(),
        "2026-01-01 open Assets:Old USD",
        "2026-02-01 close Assets:Old",
        "",
        "pushtag #work",
        'pushmeta project: "alpha"',
        "",
      ].join("\n");
      const response = await post({ entries: [CLOSED_TX] });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.code).toBe("NEW_LEDGER_ERRORS");
      expect(body.details.detail).toBe(
        "Posting to inactive account Assets:Old (in the entry being added to main.bean)",
      );
      expect(committed).toEqual([]);
    });

    it("preserves pre-existing unpopped-push errors without blocking a valid dryRun or commit, and honors allowInvalid", async () => {
      mainContent = [
        DEFAULT_MAIN.trimEnd(),
        "",
        "pushtag #work",
        'pushmeta project: "alpha"',
        "",
      ].join("\n");
      baselineErrors = [
        {
          message: "pushtag 'work' was never popped",
          source: { filename: "main.bean", lineno: 4 },
        },
        {
          message: "pushmeta 'project' was never popped",
          source: { filename: "main.bean", lineno: 5 },
        },
      ];

      const preview = await post({
        entries: [open("Assets:Savings")],
        dryRun: true,
      });
      const previewBody = (await preview.json()) as Record<string, any>;
      expect(preview.status).toBe(200);
      expect(previewBody.data.errors_before).toBe(2);
      expect(previewBody.data.errors_after).toBe(2);
      expect(previewBody.data.new_errors).toEqual([]);
      expect(committed).toEqual([]);

      const commit = await post({ entries: [open("Assets:Savings")] });
      const commitBody = (await commit.json()) as Record<string, any>;
      expect(commit.status).toBe(200);
      expect(commitBody.data.errors_before).toBe(2);
      expect(commitBody.data.errors_after).toBe(2);
      expect(commitBody.data.new_errors).toEqual([]);
      expect(committed).toHaveLength(1);
      expect(fromB64(committed[0].files[0].content)).toBe(
        [
          DEFAULT_MAIN.trimEnd(),
          "",
          "2026-10-17 open Assets:Savings                                  USD",
          "",
          "pushtag #work",
          'pushmeta project: "alpha"',
          "",
        ].join("\n"),
      );

      committed.length = 0;
      const forced = await post({
        entries: [open("Assets:Cash")],
        allowInvalid: true,
      });
      const forcedBody = (await forced.json()) as Record<string, any>;
      expect(forced.status).toBe(200);
      expect(committed).toHaveLength(1);
      expect(forcedBody.data.errors_before).toBe(2);
      expect(forcedBody.data.errors_after).toBe(3);
      expect(forcedBody.data.new_errors).toHaveLength(1);
    });
  });
});
