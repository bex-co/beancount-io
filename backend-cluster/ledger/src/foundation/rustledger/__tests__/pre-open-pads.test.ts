import type { DirectiveJson } from "@rustledger/wasm";
import {
  streamWithAccountsOpenFromStart,
  withAccountsOpenFromStart,
} from "../pre-open-pads";

/**
 * w31-routine/343: rustledger sizes a pad from the postings after the padded
 * account's last `open`, and skips a never-opened account in its pads and
 * balance checks, where Beancount reads every posting. The engine runs its
 * pads and balance checks again over the source with each such account open
 * from the stream's first day; these pin which accounts and how the source is
 * written for that run (WASM-free). `yarn verify:rustledger` runs the rows
 * through the live engine against stock's answers.
 */
const open = (account: string, date: string): DirectiveJson => ({
  type: "open",
  date,
  account,
  currencies: [],
});
const deposit = (account: string, date = "2026-01-02"): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "deposit",
  tags: [],
  links: [],
  postings: [
    { account, units: { number: "100.00", currency: "USD" } },
    { account: "Equity:Opening" },
  ],
});
const pad = (account: string, date = "2026-01-03"): DirectiveJson => ({
  type: "pad",
  date,
  account,
  source_account: "Equity:Opening",
});
const balance = (account: string, date = "2026-01-04"): DirectiveJson => ({
  type: "balance",
  date,
  account,
  amount: { number: "30.00", currency: "USD" },
});

const DEPOSIT = [
  "2026-01-01 open Equity:Opening",
  '2026-01-02 * "deposit"',
  "  Assets:Bank  100.00 USD",
  "  Equity:Opening",
];
const text = (...lines: string[]) => `${lines.join("\n")}\n`;

describe("withAccountsOpenFromStart", () => {
  it("dates a late open the stream's first day, on its own line", () => {
    const source = text(
      ...DEPOSIT,
      "2026/1/3 open Assets:Bank USD ; late",
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    );
    const opened = withAccountsOpenFromStart(
      { "main.bean": source },
      "main.bean",
      [
        open("Equity:Opening", "2026-01-01"),
        deposit("Assets:Bank"),
        open("Assets:Bank", "2026-01-03"),
        pad("Assets:Bank"),
        balance("Assets:Bank"),
      ],
    );
    expect(opened?.["main.bean"]).toBe(
      source.replace("2026/1/3 open", "2026-01-01 open"),
    );
  });

  it("dates every open of an account used before its last one, in any file", () => {
    const files = {
      "main.bean": text(
        'include "accounts.bean"',
        "2026-01-01 open Assets:Bank",
        ...DEPOSIT,
        "2026-01-06 pad Assets:Bank Equity:Opening",
      ),
      "accounts.bean": text("", "2026-01-05 open Assets:Bank"),
      "unrelated.bean": text("2026-01-09 open Assets:Bank"),
    };
    const opened = withAccountsOpenFromStart(files, "main.bean", [
      open("Assets:Bank", "2026-01-01"),
      open("Equity:Opening", "2026-01-01"),
      deposit("Assets:Bank"),
      open("Assets:Bank", "2026-01-05"),
      pad("Assets:Bank", "2026-01-06"),
    ]);
    expect(opened).toEqual({
      ...files,
      "accounts.bean": text("", "2026-01-01 open Assets:Bank"),
    });
  });

  it("opens an account no loaded file opens at the end of the entry point", () => {
    const source = text(
      ...DEPOSIT,
      "2026-01-03 pad Assets:Bank Equity:Opening",
      "2026-01-04 balance Assets:Bank 30.00 USD",
    );
    // `unloaded.bean` is no include of the entry point.
    const unloaded = text("2026-01-01 open Assets:Bank");
    const opened = withAccountsOpenFromStart(
      { "main.bean": source, "unloaded.bean": unloaded },
      "main.bean",
      [
        open("Equity:Opening", "2026-01-01"),
        deposit("Assets:Bank"),
        pad("Assets:Bank"),
        balance("Assets:Bank"),
      ],
    );
    expect(opened).toEqual({
      "main.bean": `${source}\n2026-01-01 open Assets:Bank\n`,
      "unloaded.bean": unloaded,
    });
  });

  it.each<[string, DirectiveJson[], string[]]>([
    [
      "a child its parent's balance reads",
      [deposit("Assets:Bank:Sub"), balance("Assets:Bank")],
      ["Assets:Bank:Sub", "Assets:Bank"],
    ],
    [
      "a child its parent's pad reads",
      [deposit("Assets:Bank:Sub"), pad("Assets:Bank")],
      ["Assets:Bank:Sub", "Equity:Opening", "Assets:Bank"],
    ],
    [
      "a pad's source",
      [open("Assets:Bank", "2026-01-01"), pad("Assets:Bank")],
      ["Equity:Opening"],
    ],
    [
      "a balance's account, never used",
      [balance("Assets:Bank")],
      ["Assets:Bank"],
    ],
  ])("opens %s", (_, directives, accounts) => {
    const opened = withAccountsOpenFromStart(
      { "main.bean": "" },
      "main.bean",
      directives,
    );
    const since = directives[0]!.date;
    expect(opened?.["main.bean"]).toBe(
      ["", ...accounts.map((account) => `${since} open ${account}`), ""].join(
        "\n",
      ),
    );
  });

  it.each<[string, DirectiveJson[]]>([
    [
      "every account open before its use",
      [
        open("Assets:Bank", "2026-01-01"),
        open("Equity:Opening", "2026-01-01"),
        deposit("Assets:Bank"),
        pad("Assets:Bank"),
        balance("Assets:Bank"),
      ],
    ],
    [
      "a late account no pad or balance reads",
      [
        open("Assets:Cash", "2026-01-01"),
        open("Equity:Opening", "2026-01-01"),
        deposit("Assets:Bank"),
        open("Assets:Bank", "2026-01-03"),
        balance("Assets:Cash"),
      ],
    ],
    ["no pad or balance", [deposit("Assets:Bank")]],
  ])("leaves the source alone with %s", (_, directives) => {
    expect(
      withAccountsOpenFromStart({ "main.bean": "" }, "main.bean", directives),
    ).toBeUndefined();
  });
});

describe("streamWithAccountsOpenFromStart", () => {
  it("dates each late open the first day, and opens the accounts none opens", () => {
    const late = open("Assets:Bank", "2026-01-03");
    const stream = [
      open("Equity:Opening", "2026-01-01"),
      deposit("Assets:Bank"),
      deposit("Assets:Cash"),
      late,
      pad("Assets:Bank"),
      balance("Assets:Cash"),
    ];
    const opened = streamWithAccountsOpenFromStart(stream);
    expect(opened).toEqual([
      open("Assets:Cash", "2026-01-01"),
      stream[0],
      stream[1],
      stream[2],
      open("Assets:Bank", "2026-01-01"),
      stream[4],
      stream[5],
    ]);
    // Every other entry is the stream's own, so a check can tell it apart.
    expect(opened![2]).toBe(stream[1]);
    expect(late.date).toBe("2026-01-03");
  });

  it("is undefined when every account a pad or balance reads is open", () => {
    expect(
      streamWithAccountsOpenFromStart([
        open("Assets:Bank", "2026-01-01"),
        open("Equity:Opening", "2026-01-01"),
        deposit("Assets:Bank"),
        pad("Assets:Bank"),
      ]),
    ).toBeUndefined();
  });
});
