import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import { restErrorMiddleware } from "@/server/error-middleware";

// w31-routine/103: both engines honor `option "inferred_tolerance_default"` only in
// the entry point. The balance precheck read it only from the files a batch
// writes to, so an entry routed away from main.bean got no tolerance: the
// preview (which skips the precheck) said valid and the commit refused it
// UNBALANCED. The engine is scripted here (unit tests are WASM-free); what is
// under test is where the handler reads the option from.
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const fromB64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

const OPTION = 'option "inferred_tolerance_default" "USD:0.01"\n';
const OPENS =
  "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Transport USD\n";

// The repository's files; a path missing here is a 404.
let repo = new Map<string, string>();
const committed: { files: { path: string; content: string }[] }[] = [];
// What the post-write gate's parse reports on the projected ledger.
let projected: {
  message: string;
  source: { filename: string; lineno: number };
}[] = [];

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    repos: {
      repoGetContents: async (_owner: string, _repo: string, path: string) => {
        const content = repo.get(decodeURIComponent(path));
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

jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      // A ledger that sets no `currency-column`: Fava's 61.
      getFavaOptions: async () => ({ currency_column: 61 }),
      getErrors: async () => [],
      checkProjectedErrors: async () => projected,
      // The entry point and what its `include` lines name, as projected.
      projectedSourceFiles: async ({
        overlays,
      }: {
        overlays: { path: string; content: string }[];
      }) => {
        const overlay = overlays.find(({ path }) => path === "main.bean");
        const main = overlay ? fromB64(overlay.content) : repo.get("main.bean");
        if (main === undefined) return [];
        return [
          "main.bean",
          ...[...main.matchAll(/^include "([^"]+)"$/gm)].map((m) => m[1]),
        ];
      },
      projectedEntryIds: async ({ ranges }: { ranges: unknown[] }) =>
        ranges.map((_range, index) => `hash-${index}`),
    },
  }),
}));

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("bulk entries read the tolerance from the entry point", () => {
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
    repo = new Map();
    committed.length = 0;
    projected = [];
  });

  const post = (body: Record<string, unknown>) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  // -10.00 against `paid`: 9.99 leaves -0.01 USD, inside USD:0.01.
  const fare = (paid: string, filename: string) => ({
    type: "transaction",
    filename,
    item: {
      date: "2026-08-30",
      flag: "*",
      narration: "fare",
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "-10.00", currency: "USD" },
        },
        {
          account: "Expenses:Transport",
          units: { number: paid, currency: "USD" },
        },
      ],
    },
  });
  const committedFiles = () =>
    Object.fromEntries(
      committed[0]!.files.map(({ path, content }) => [path, fromB64(content)]),
    );

  it("applies main.bean's option to a batch routed to an included file", async () => {
    const main = `${OPTION}${OPENS}include "txns/2026.bean"\n`;
    repo.set("main.bean", main);
    repo.set("txns/2026.bean", "");

    const response = await post({ entries: [fare("9.99", "txns/2026.bean")] });

    expect(response.status).toBe(200);
    const files = committedFiles();
    // The entry point is read for its option, never rewritten.
    expect(Object.keys(files)).toEqual(["txns/2026.bean"]);
    expect(files["txns/2026.bean"]).toContain("Expenses:Transport");
  });

  // w31-routine/552: glued and escaped tolerance options (with or without a
  // leading UTF-8 BOM) apply to the bulk-entries balance precheck too.
  it.each([
    'option"inferred_tolerance_default""USD:0.01"\n',
    'option "inferred_toler\\ance_default" "U\\SD:0.01"\n',
    'option"tolerance_multiplier""5"\n',
    '\uFEFFoption"inferred_tolerance_default""USD:0.01"\n',
  ])(
    "honors glued/escaped tolerance option %j on bulk entries",
    async (opt) => {
      repo.set("main.bean", `${opt}${OPENS}include "txns/2026.bean"\n`);
      repo.set("txns/2026.bean", "");

      const response = await post({
        entries: [fare("9.99", "txns/2026.bean")],
      });

      expect(response.status).toBe(200);
    },
  );

  // backend-v2's pre-write guard dry-runs before the routed file exists; the
  // commit runs after it created the file empty.
  it("applies main.bean's option to a batch routed to a file the write creates", async () => {
    repo.set("main.bean", `${OPTION}${OPENS}`);

    const preview = await post({
      entries: [fare("9.99", "txns/2026.bean")],
      dryRun: true,
    });
    const previewed = (await preview.json()) as Record<string, any>;
    expect(preview.status).toBe(200);
    expect(previewed.data.included_files).toEqual(["txns/2026.bean"]);
    expect(committed).toEqual([]);

    repo.set("txns/2026.bean", "");
    const response = await post({ entries: [fare("9.99", "txns/2026.bean")] });

    expect(response.status).toBe(200);
    const files = committedFiles();
    expect(files["main.bean"]).toBe(
      `${OPTION}${OPENS}include "txns/2026.bean"\n`,
    );
    expect(files["txns/2026.bean"]).toContain("Expenses:Transport");
  });

  // The engines ignore an option outside the entry point, so the check does too.
  it.each([false, true])(
    "ignores an option written only in the routed target (dryRun: %s)",
    async (dryRun) => {
      repo.set("main.bean", `${OPENS}include "txns/2026.bean"\n`);
      repo.set("txns/2026.bean", OPTION);

      const response = await post({
        entries: [fare("9.99", "txns/2026.bean")],
        dryRun,
      });
      const body = (await response.json()) as Record<string, any>;

      expect(response.status).toBe(400);
      expect(body.code).toBe("UNBALANCED");
      expect(body.error).toBe(
        "entry 0: Transaction does not balance: residual -0.01 USD",
      );
      expect(committed).toEqual([]);
    },
  );

  it("still refuses a routed residual outside main.bean's tolerance", async () => {
    repo.set("main.bean", `${OPTION}${OPENS}include "txns/2026.bean"\n`);
    repo.set("txns/2026.bean", "");

    const response = await post({ entries: [fare("9.98", "txns/2026.bean")] });
    const body = (await response.json()) as Record<string, any>;

    expect(response.status).toBe(400);
    expect(body.code).toBe("UNBALANCED");
    expect(body.error).toBe(
      "entry 0: Transaction does not balance: residual -0.02 USD",
    );
    expect(committed).toEqual([]);
  });

  it("still reads the option when the batch writes to main.bean", async () => {
    repo.set("main.bean", `${OPTION}${OPENS}`);

    const response = await post({ entries: [fare("9.99", "main.bean")] });

    expect(response.status).toBe(200);
    expect(Object.keys(committedFiles())).toEqual(["main.bean"]);
  });

  // The precheck refused whatever the default 0.5 implied, so a ledger on
  // tolerance_multiplier 2.0 could not write the dust both engines accept.
  it("applies main.bean's tolerance_multiplier to a routed batch", async () => {
    const main =
      'option "tolerance_multiplier" "2.0"\n2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Transport USD\ninclude "txns/2026.bean"\n';
    repo.set("main.bean", main);
    repo.set("txns/2026.bean", "");

    // 0.008 dust: refused at the default 0.5, accepted at 2.0.
    const response = await post({ entries: [fare("9.992", "txns/2026.bean")] });

    expect(response.status).toBe(200);
    expect(Object.keys(committedFiles())).toEqual(["txns/2026.bean"]);
  });

  // Likewise for infer_tolerance_from_cost: the cost leg's share widens USD
  // past the 0.10 residual, as the engine and stock read it.
  it("applies main.bean's infer_tolerance_from_cost to a routed batch", async () => {
    const main =
      'option "infer_tolerance_from_cost" "TRUE"\n2026-01-01 open Assets:Cash USD\n2026-01-01 open Assets:Stock HOOL\ninclude "txns/2026.bean"\n';
    repo.set("main.bean", main);
    repo.set("txns/2026.bean", "");

    const response = await post({
      entries: [
        {
          type: "transaction",
          filename: "txns/2026.bean",
          item: {
            date: "2026-08-30",
            flag: "*",
            narration: "buy",
            postings: [
              {
                account: "Assets:Cash",
                units: { number: "-999.90", currency: "USD" },
              },
              {
                account: "Assets:Stock",
                units: { number: "10.0", currency: "HOOL" },
                cost: { number: "100.00", currency: "USD" },
              },
            ],
          },
        },
      ],
    });

    expect(response.status).toBe(200);
    expect(Object.keys(committedFiles())).toEqual(["txns/2026.bean"]);
  });

  /**
   * w31-routine/233: stock books a sale at cost that takes a whole lot at the lot's
   * units, so after `6.0 QAY {465 USD}` the sale `-6 QAY {465 USD} @ 240.31
   * USD` is booked `-6.0` and widens USD by 0.5 + 0.5 under the option:
   * stock accepts it against `2789.5 USD`. The precheck sees the entry alone
   * and refused it `residual -0.5 USD`. It now leaves such a residual to the
   * post-write gate, whose parse books the sale against the lots. That parse
   * is scripted here with stock 3.2.3's verdict on each ledger; `yarn
   * verify:rustledger` pins the live one. REST, GraphQL and MCP all write
   * through this route.
   */
  describe("a sale at cost that takes a whole lot (w31-routine/233)", () => {
    const FROM_COST = 'option "infer_tolerance_from_cost" "TRUE"\n';
    const ledger = (lot: string, option = FROM_COST) =>
      `${option}2026-01-01 open Assets:Cash\n2026-01-01 open Assets:Broker\n\n2026-01-02 * "buy"\n  Assets:Broker  ${lot} QAY {465 USD}\n  Assets:Cash  -2790 USD\n`;
    const sale = (units: string, cash: string, price = true) => ({
      type: "transaction",
      item: {
        date: "2026-01-09",
        flag: "*",
        narration: "sell",
        postings: [
          {
            account: "Assets:Broker",
            units: { number: units, currency: "QAY" },
            cost: { number: "465", currency: "USD" },
            ...(price ? { price: { number: "240.31", currency: "USD" } } : {}),
          },
          {
            account: "Assets:Cash",
            units: { number: cash, currency: "USD" },
          },
        ],
      },
    });
    // The sale's line once appended to main.bean below a blank line.
    const imbalance = (residual: string) => [
      {
        message: `Transaction does not balance: residual ${residual} USD`,
        source: { filename: "main.bean", lineno: 9 },
      },
    ];

    it("writes the sale stock books -6.0 from a 6.0 lot", async () => {
      repo.set("main.bean", ledger("6.0"));

      const response = await post({ entries: [sale("-6", "2789.5")] });

      expect(response.status).toBe(200);
      expect(committedFiles()["main.bean"]).toContain(
        "-6 QAY {465 USD} @ 240.31 USD",
      );
    });

    it("refuses one off by more than 0.5 + 0.5 at the gate", async () => {
      repo.set("main.bean", ledger("6.0"));
      projected = imbalance("1.1");

      const response = await post({ entries: [sale("-6", "2791.1")] });
      const body = (await response.json()) as Record<string, any>;

      expect(response.status).toBe(400);
      expect(body.code).toBe("UNBALANCED");
      // main.bean has 7 lines: the sale was never written (w23-routine/431).
      expect(body.error).toBe(
        "Transaction does not balance: residual 1.1 USD (in the entry being added to main.bean)",
      );
      expect(body.details).toEqual({ residual: "1.1 USD" });
      expect(committed).toEqual([]);
    });

    it("refuses -6.0 from a 6 lot, which stock books -6", async () => {
      repo.set("main.bean", ledger("6"));
      projected = imbalance("-0.4");

      const response = await post({ entries: [sale("-6.0", "2789.6", false)] });
      const body = (await response.json()) as Record<string, any>;

      expect(response.status).toBe(400);
      expect(body.code).toBe("UNBALANCED");
      expect(body.details).toEqual({ residual: "-0.4 USD" });
      expect(committed).toEqual([]);
    });

    // Without the option the booked units never reach USD's tolerance.
    it("still refuses the sale up front without infer_tolerance_from_cost", async () => {
      repo.set("main.bean", ledger("6.0", ""));

      const response = await post({ entries: [sale("-6", "2789.5")] });
      const body = (await response.json()) as Record<string, any>;

      expect(response.status).toBe(400);
      expect(body.code).toBe("UNBALANCED");
      expect(body.error).toBe(
        "entry 0: Transaction does not balance: residual -0.5 USD",
      );
      expect(committed).toEqual([]);
    });
  });
});
