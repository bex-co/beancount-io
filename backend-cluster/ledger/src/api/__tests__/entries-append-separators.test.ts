import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import { restErrorMiddleware } from "@/server/error-middleware";

// w5/1260: every add ended the file with a blank line, and the next add put
// its own separator after it, so a ledger kept through the app grew two blank
// lines before each entry. Fava's insert_entry appends "\n" + the entry: one
// blank line between entries and a single newline at the end of the file.
// The engine is scripted here (unit tests are WASM-free); what is under test
// is the text the handler commits, add after add.
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const fromB64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

// The repository's files; a commit writes back, so the next add reads it.
let repo = new Map<string, string>();
// The first line each returned range starts on, per write.
let located: string[][] = [];
// The committed ledger's `currency-column` and `indent`, and the ledgers they
// were read for.
let currencyColumn = 61;
let indent = 2;
let optionReads: string[] = [];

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
        for (const { path, content } of body.files) {
          repo.set(path, fromB64(content));
        }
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
      getFavaOptions: async ({ ledgerId }: { ledgerId: string }) => {
        optionReads.push(ledgerId);
        return { currency_column: currencyColumn, indent };
      },
      getErrors: async () => [],
      checkProjectedErrors: async () => [],
      projectedSourceFiles: async ({
        overlays,
      }: {
        overlays: { path: string }[];
      }) => ["main.bean", ...overlays.map(({ path }) => path)],
      // Each range's first line, so a test sees where the hashes are read.
      projectedEntryIds: async ({
        overlays,
        ranges,
      }: {
        overlays: { path: string; content: string }[];
        ranges: { file: string; startLine: number }[];
      }) => {
        const lines = ranges.map(({ file, startLine }) => {
          const overlay = overlays.find(({ path }) => path === file);
          return fromB64(overlay!.content).split(/\r?\n/u)[startLine]!;
        });
        located.push(lines);
        return lines.map((_line, index) => `hash-${index}`);
      },
    },
  }),
}));

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

const MAIN = "2026-01-01 open Assets:Cash\n";
const open = (account: string) => ({
  type: "open",
  item: { date: "2026-11-27", account },
});
const close = (account: string) => ({
  type: "close",
  item: { date: "2026-11-28", account },
});

describe("bulk entries append the way Fava does", () => {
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
    repo = new Map([["main.bean", MAIN]]);
    located = [];
    currencyColumn = 61;
    indent = 2;
    optionReads = [];
  });

  const add = async (
    entries: Record<string, unknown>[],
    extra: Record<string, unknown> = {},
  ) => {
    const response = await fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries, ...extra }),
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    return body;
  };

  it("leaves one blank line between two single-entry adds and one newline at the end", async () => {
    await add([open("Assets:Qa")]);
    expect(repo.get("main.bean")).toBe(`${MAIN}\n2026-11-27 open Assets:Qa\n`);

    await add([close("Assets:Qa")]);
    expect(repo.get("main.bean")).toBe(
      `${MAIN}\n2026-11-27 open Assets:Qa\n\n2026-11-28 close Assets:Qa\n`,
    );
    expect(located).toEqual([
      ["2026-11-27 open Assets:Qa"],
      ["2026-11-28 close Assets:Qa"],
    ]);
  });

  it("keeps one blank line between the entries of one batch", async () => {
    await add([open("Assets:Qa"), close("Assets:Qa")]);
    expect(repo.get("main.bean")).toBe(
      `${MAIN}\n2026-11-27 open Assets:Qa\n\n2026-11-28 close Assets:Qa\n`,
    );
    expect(located).toEqual([
      ["2026-11-27 open Assets:Qa", "2026-11-28 close Assets:Qa"],
    ]);
  });

  it("adds no second blank line to a file that already ends with one", async () => {
    repo.set("main.bean", `${MAIN}\n\n`);
    await add([open("Assets:Qa")]);
    expect(repo.get("main.bean")).toBe(`${MAIN}\n2026-11-27 open Assets:Qa\n`);
    expect(located).toEqual([["2026-11-27 open Assets:Qa"]]);
  });

  it("starts an empty routed file with the entry, not a blank line", async () => {
    repo.set("txns/2026.bean", "");
    await add([{ ...open("Assets:Qa"), filename: "txns/2026.bean" }]);
    expect(repo.get("txns/2026.bean")).toBe("2026-11-27 open Assets:Qa\n");
    expect(located).toEqual([["2026-11-27 open Assets:Qa"]]);
  });

  it("separates the entry from a last line that has no newline", async () => {
    repo.set("main.bean", "2026-01-01 open Assets:Cash");
    await add([open("Assets:Qa")]);
    expect(repo.get("main.bean")).toBe(`${MAIN}\n2026-11-27 open Assets:Qa\n`);
  });

  it("keeps a CRLF file CRLF, add after add", async () => {
    repo.set("main.bean", "2026-01-01 open Assets:Cash\r\n");
    await add([open("Assets:Qa")]);
    await add([close("Assets:Qa")]);
    expect(repo.get("main.bean")).toBe(
      "2026-01-01 open Assets:Cash\r\n\r\n2026-11-27 open Assets:Qa\r\n\r\n2026-11-28 close Assets:Qa\r\n",
    );
    expect(located).toEqual([
      ["2026-11-27 open Assets:Qa"],
      ["2026-11-28 close Assets:Qa"],
    ]);
  });

  it("previews the entries without the file's separator or a trailing blank line", async () => {
    const body = await add([open("Assets:Qa"), close("Assets:Qa")], {
      dryRun: true,
    });
    expect(body.data.preview).toEqual([
      {
        path: "main.bean",
        text: "2026-11-27 open Assets:Qa\n\n2026-11-28 close Assets:Qa\n",
      },
    ]);
    expect(repo.get("main.bean")).toBe(MAIN);
  });

  // w3-routine/691: every structured write aligned to column 61, so on a
  // ledger that sets `currency-column 50` the editor and New Entry or an
  // agent left one file with two alignments. Fava's insert_entry aligns to
  // the ledger's option; the text below is `bea format -c 50` (and `-c 61`).
  const groceries = {
    type: "transaction",
    item: {
      date: "2026-11-27",
      flag: "*",
      payee: "Grocer",
      narration: "Weekly shop",
      postings: [
        {
          account: "Expenses:Food",
          units: { number: "12.50", currency: "USD" },
        },
        {
          account: "Assets:Cash",
          units: { number: "-12.50", currency: "USD" },
        },
      ],
    },
  };

  it("aligns a written entry to the ledger's currency-column", async () => {
    currencyColumn = 50;
    await add([groceries]);
    expect(repo.get("main.bean")).toBe(
      `${MAIN}\n` +
        '2026-11-27 * "Grocer" "Weekly shop"\n' +
        "  Expenses:Food                            12.50 USD\n" +
        "  Assets:Cash                             -12.50 USD\n",
    );
    expect(optionReads).toEqual(["alice/books"]);
  });

  it("keeps column 61 on a ledger that sets no currency-column", async () => {
    await add([groceries]);
    expect(repo.get("main.bean")).toBe(
      `${MAIN}\n` +
        '2026-11-27 * "Grocer" "Weekly shop"\n' +
        "  Expenses:Food                                       12.50 USD\n" +
        "  Assets:Cash                                        -12.50 USD\n",
    );
  });

  it("previews a dry run at the ledger's column too", async () => {
    currencyColumn = 50;
    const body = await add([groceries], { dryRun: true });
    expect(body.data.preview[0].text).toContain(
      "  Expenses:Food                            12.50 USD\n",
    );
    expect(repo.get("main.bean")).toBe(MAIN);
  });

  // w31-routine/424: every structured write indented 2 deep, so a ledger
  // that sets `indent 4` mixed two indents. Fava's insert_entry indents to
  // the ledger's option; the text below is Fava 1.31's `to_string(entry, 50,
  // 4)`, posting metadata 4 deep as stock's printer writes it.
  const indented = [
    {
      type: "transaction",
      item: {
        date: "2026-09-03",
        flag: "*",
        payee: "qa-20261209 indent",
        narration: "probe",
        tags: ["qa-indent"],
        meta: { ref: "qa-20261209" },
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "-1.25", currency: "USD" },
            meta: { memo: "posting meta" },
          },
          {
            account: "Expenses:Food:Groceries",
            units: { number: "1.25", currency: "USD" },
          },
        ],
      },
    },
    {
      type: "balance",
      item: {
        date: "2026-09-04",
        account: "Assets:Checking",
        amount: { number: "1000.00", currency: "USD" },
        meta: { source: "bank" },
      },
    },
    {
      type: "note",
      item: {
        date: "2026-09-05",
        account: "Assets:Checking",
        comment: "called the bank",
        meta: { who: "me" },
      },
    },
  ];
  const favaIndented =
    '2026-09-03 * "qa-20261209 indent" "probe" #qa-indent\n' +
    '    ref: "qa-20261209"\n' +
    "    Assets:Cash                            -1.25 USD\n" +
    '    memo: "posting meta"\n' +
    "    Expenses:Food:Groceries                 1.25 USD\n" +
    "\n" +
    "2026-09-04 balance Assets:Checking       1000.00 USD\n" +
    '    source: "bank"\n' +
    "\n" +
    '2026-09-05 note Assets:Checking "called the bank"\n' +
    '    who: "me"\n';

  it("indents a written entry to the ledger's indent", async () => {
    currencyColumn = 50;
    indent = 4;
    await add(indented);
    expect(repo.get("main.bean")).toBe(`${MAIN}\n${favaIndented}`);
  });

  it("previews a dry run at the ledger's indent too", async () => {
    currencyColumn = 50;
    indent = 4;
    const body = await add(indented, { dryRun: true });
    expect(body.data.preview).toEqual([
      { path: "main.bean", text: favaIndented },
    ]);
    expect(repo.get("main.bean")).toBe(MAIN);
  });

  it("keeps 2 spaces on a ledger whose indent is 0 or negative", async () => {
    for (const value of [0, -1]) {
      repo = new Map([["main.bean", MAIN]]);
      indent = value;
      await add([groceries]);
      expect(repo.get("main.bean")).toBe(
        `${MAIN}\n` +
          '2026-11-27 * "Grocer" "Weekly shop"\n' +
          "  Expenses:Food                                       12.50 USD\n" +
          "  Assets:Cash                                        -12.50 USD\n",
      );
    }
  });

  // w31-routine/570: POST /entries/:owner/:repo_name/bulk must isolate appended
  // entries from unpopped pushtag/pushmeta scopes active at EOF so added entries
  // never silently inherit tags or metadata, while keeping preview, ranges
  // (entry_hashes), BOM, and CRLF accurate.
  describe("isolates appended entries from unpopped pushtag/pushmeta at EOF (w31-routine/570)", () => {
    const BOM = String.fromCharCode(0xfeff);
    const CRLF = "\r\n";
    const coffee = (narration = "untagged bulk add") => ({
      type: "transaction",
      item: {
        date: "2026-12-13",
        flag: "*",
        payee: "qa-20261214-bulk",
        narration,
        postings: [
          {
            account: "Expenses:Food:Coffee",
            units: { number: "5.00", currency: "USD" },
          },
          {
            account: "Assets:Bank:Checking",
            units: { number: "-5.00", currency: "USD" },
          },
        ],
      },
    });
    const coffeeText = (narration = "untagged bulk add") =>
      `2026-12-13 * "qa-20261214-bulk" ${JSON.stringify(narration)}\n` +
      "  Expenses:Food:Coffee                                 5.00 USD\n" +
      "  Assets:Bank:Checking                                -5.00 USD";

    it("steps above trailing column-0 pushes on dryRun and commit, sharing one gap across repeated adds", async () => {
      const initial = [
        "2026-01-01 open Assets:Bank:Checking USD",
        "2026-01-01 open Expenses:Food:Coffee USD",
        "",
        "pushtag #qa-20261214-work",
        'pushmeta qa_project: "alpha"',
        "",
      ].join("\n");
      repo.set("main.bean", initial);

      const preview = await add([coffee()], { dryRun: true });
      expect(preview.data.preview).toEqual([
        { path: "main.bean", text: `${coffeeText()}\n` },
      ]);
      expect(repo.get("main.bean")).toBe(initial);

      const first = await add([coffee()]);
      expect(first.data.entry_hashes).toEqual(["hash-0"]);
      expect(repo.get("main.bean")).toBe(
        [
          "2026-01-01 open Assets:Bank:Checking USD",
          "2026-01-01 open Expenses:Food:Coffee USD",
          "",
          coffeeText(),
          "",
          "pushtag #qa-20261214-work",
          'pushmeta qa_project: "alpha"',
          "",
        ].join("\n"),
      );

      await add([coffee("second bulk add")]);
      expect(repo.get("main.bean")).toBe(
        [
          "2026-01-01 open Assets:Bank:Checking USD",
          "2026-01-01 open Expenses:Food:Coffee USD",
          "",
          coffeeText(),
          "",
          coffeeText("second bulk add"),
          "",
          "pushtag #qa-20261214-work",
          'pushmeta qa_project: "alpha"',
          "",
        ].join("\n"),
      );
      expect(located).toEqual([
        ['2026-12-13 * "qa-20261214-bulk" "untagged bulk add"'],
        ['2026-12-13 * "qa-20261214-bulk" "second bulk add"'],
      ]);
    });

    it("pops open scopes before a batch and re-pushes after when an entry sits inside the scope", async () => {
      const scoped = [
        "pushtag #qa-20261214-work",
        'pushmeta qa_project: "alpha"',
        "",
        '2026-12-12 * "scoped"',
        "  Expenses:Food:Coffee  3.00 USD",
        "  Assets:Bank:Checking -3.00 USD",
        "",
      ].join("\n");
      repo.set("main.bean", scoped);

      const expectedInserted = [
        "popmeta qa_project:",
        "poptag #qa-20261214-work",
        coffeeText("first"),
        "",
        coffeeText("second"),
        "pushtag #qa-20261214-work",
        'pushmeta qa_project: "alpha"',
        "",
      ].join("\n");

      const preview = await add([coffee("first"), coffee("second")], {
        dryRun: true,
      });
      expect(preview.data.preview).toEqual([
        { path: "main.bean", text: expectedInserted },
      ]);
      expect(repo.get("main.bean")).toBe(scoped);

      const committed = await add([coffee("first"), coffee("second")]);
      expect(committed.data.entry_hashes).toEqual(["hash-0", "hash-1"]);
      expect(repo.get("main.bean")).toBe(`${scoped}\n${expectedInserted}`);

      // A follow-up add steps above the re-pushed lines instead of stacking pop/push pairs.
      await add([coffee("third")]);
      const finalText = repo.get("main.bean")!;
      expect(
        (finalText.match(/^poptag #qa-20261214-work$/gmu) ?? []).length,
      ).toBe(1);
      expect((finalText.match(/^popmeta qa_project:$/gmu) ?? []).length).toBe(
        1,
      );
      expect(located).toEqual([
        [
          '2026-12-13 * "qa-20261214-bulk" "first"',
          '2026-12-13 * "qa-20261214-bulk" "second"',
        ],
        ['2026-12-13 * "qa-20261214-bulk" "third"'],
      ]);
    });

    it("isolates indented and syntax-recovered open pushes at EOF", async () => {
      for (const [line, pop, push] of [
        ["  pushtag #indented", "poptag #indented", "pushtag #indented"],
        ["#TODO pushtag #recovered", "poptag #recovered", "pushtag #recovered"],
        [
          '  pushmeta qa_ind: "yes"',
          "popmeta qa_ind:",
          'pushmeta qa_ind: "yes"',
        ],
        [
          '#TODO pushmeta qa_rec: "val"',
          "popmeta qa_rec:",
          'pushmeta qa_rec: "val"',
        ],
      ] as const) {
        located = [];
        repo.set("main.bean", `${MAIN}${line}\n`);
        const preview = await add([coffee()], { dryRun: true });
        const expectedInserted = [pop, coffeeText(), push, ""].join("\n");
        expect(preview.data.preview).toEqual([
          { path: "main.bean", text: expectedInserted },
        ]);

        await add([coffee()]);
        expect(repo.get("main.bean")).toBe(
          `${MAIN}${line}\n\n${expectedInserted}`,
        );
        expect(located).toEqual([
          ['2026-12-13 * "qa-20261214-bulk" "untagged bulk add"'],
        ]);
      }
    });

    it("preserves leading UTF-8 BOM and CRLF when isolating or stepping above pushes", async () => {
      const bomScoped = [
        `${BOM}pushtag #work`,
        '2026-12-12 * "scoped"',
        "  Expenses:Food:Coffee  3.00 USD",
        "  Assets:Bank:Checking -3.00 USD",
        "",
      ].join(CRLF);
      repo.set("main.bean", bomScoped);
      await add([coffee("one")]);
      expect(repo.get("main.bean")).toBe(
        [
          `${BOM}pushtag #work`,
          '2026-12-12 * "scoped"',
          "  Expenses:Food:Coffee  3.00 USD",
          "  Assets:Bank:Checking -3.00 USD",
          "",
          "poptag #work",
          coffeeText("one").replace(/\n/g, CRLF),
          "pushtag #work",
          "",
        ].join(CRLF),
      );
      await add([coffee("two")]);
      expect(repo.get("main.bean")).toBe(
        [
          `${BOM}pushtag #work`,
          '2026-12-12 * "scoped"',
          "  Expenses:Food:Coffee  3.00 USD",
          "  Assets:Bank:Checking -3.00 USD",
          "",
          "poptag #work",
          coffeeText("one").replace(/\n/g, CRLF),
          "",
          coffeeText("two").replace(/\n/g, CRLF),
          "",
          "pushtag #work",
          "",
        ].join(CRLF),
      );
      expect(located).toEqual([
        ['2026-12-13 * "qa-20261214-bulk" "one"'],
        ['2026-12-13 * "qa-20261214-bulk" "two"'],
      ]);
    });

    it("keeps a balanced pushtag/poptag file unchanged at EOF and isolates multi-file batches independently", async () => {
      const balanced = [
        MAIN.trimEnd(),
        "pushtag #work",
        '2026-12-12 * "scoped"',
        "  Expenses:Food:Coffee  3.00 USD",
        "  Assets:Bank:Checking -3.00 USD",
        "poptag #work",
        "",
      ].join("\n");
      repo.set("main.bean", balanced);
      repo.set("other.bean", "pushtag #other\n");

      await add([
        { ...coffee("in-main"), filename: "main.bean" },
        { ...coffee("in-other"), filename: "other.bean" },
      ]);
      expect(repo.get("main.bean")).toBe(
        `${balanced}\n${coffeeText("in-main")}\n`,
      );
      expect(repo.get("other.bean")).toBe(
        `${coffeeText("in-other")}\n\npushtag #other\n`,
      );
      expect(located).toEqual([
        [
          '2026-12-13 * "qa-20261214-bulk" "in-main"',
          '2026-12-13 * "qa-20261214-bulk" "in-other"',
        ],
      ]);
    });
  });
});
