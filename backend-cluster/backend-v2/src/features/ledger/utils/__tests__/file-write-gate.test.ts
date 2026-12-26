import { NewLedgerErrorsError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import {
  gateFileWrite,
  unloadedLedgerFiles,
  unopenedBudgets,
  withCachedProjection,
  type FileWriteGateServices,
} from "../file-write-gate";

const identity = { userId: "usr_alice" } as Identity;
const overlays = [{ path: "a.bean", content: "x" }];
const error = (message: string) => ({
  message,
  source: { filename: "a.bean", lineno: 1 },
});

/** An error as the ledger service reports it, with or without a location. */
type Reported = {
  message: string;
  source?: { filename: string; lineno: number };
};

function services(
  baseline: () => Promise<Reported[]>,
  projected: Reported[],
): FileWriteGateServices {
  return {
    ledgerRepo: { checkProjectedFiles: jest.fn(async () => projected) },
    ledgerData: { getErrors: jest.fn(baseline) },
  } as unknown as FileWriteGateServices;
}

describe("gateFileWrite", () => {
  it("passes a write that adds nothing, whatever the ledger already had", async () => {
    const result = await gateFileWrite(
      services(async () => [error("old")], [error("old")]),
      identity,
      "alice/main",
      overlays,
      false,
    );
    expect(result).toMatchObject({ newErrors: [], valid: true });
    expect(result.checked).toBeUndefined();
  });

  it("refuses an error the write adds", async () => {
    await expect(
      gateFileWrite(
        services(async () => [error("old")], [error("old"), error("new")]),
        identity,
        "alice/main",
        overlays,
        false,
      ),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
  });

  // w31-routine/113: a file write above an assertion that already fails changes the
  // figure it quotes; updateLedgerFiles refused the edit for that old error.
  it("passes an edit that only moves a failing assertion's reached figure", async () => {
    const failed = (got: string) =>
      error(`Balance failed for Assets:Cash: expected 40.00 USD, got ${got}`);
    const result = await gateFileWrite(
      services(async () => [failed("49.75 USD")], [failed("44.75 USD")]),
      identity,
      "alice/main",
      overlays,
      false,
    );
    expect(result).toMatchObject({
      errorsBefore: 1,
      errorsAfter: 1,
      newErrors: [],
      valid: true,
    });
  });

  // w31-routine/115: inserting a missing buy above a sale that fails to book changes
  // the lots its error quotes; updateLedgerFiles refused the edit for it.
  it("passes an edit that only moves a lot error's available figure or lot count", async () => {
    const short = (available: string) =>
      error(
        `Not enough units in Assets:Broker: requested 10, available ${available}; not enough to reduce (2026-03-01, "sell-a")`,
      );
    const ambiguous = (lots: number) =>
      error(
        `Ambiguous lot match for HOOL: ${lots} lots match in Assets:Strict (2026-03-01, "sell-s")`,
      );
    const result = await gateFileWrite(
      services(
        async () => [short("5"), ambiguous(2)],
        [short("7"), ambiguous(3)],
      ),
      identity,
      "alice/main",
      overlays,
      false,
    );
    expect(result).toMatchObject({
      errorsBefore: 2,
      errorsAfter: 2,
      newErrors: [],
      valid: true,
    });
  });

  // w31-routine/127: opening an account that sorts before the first one using a
  // currency relabels check_commodity's error, and posting to a mixed account
  // later in another file moves onecommodity's; updateLedgerFiles refused both.
  it("passes an edit that only relabels or moves a commodity-plugin error", async () => {
    const missing = (account: string) => ({
      message: `Missing Commodity directive for 'USD' in '${account}'`,
    });
    const mixed = (currencies: string, filename: string) => ({
      message: `More than one currency in account 'Expenses:Travel': ${currencies}`,
      source: { filename, lineno: 1 },
    });
    const result = await gateFileWrite(
      services(
        async () => [
          missing("Assets:US:BofA:Checking"),
          mixed("USD,EUR", "main.bean"),
        ],
        [missing("Assets:US:Ally:Savings"), mixed("EUR,USD", "2027.bean")],
      ),
      identity,
      "alice/main",
      overlays,
      false,
    );
    expect(result).toMatchObject({
      errorsBefore: 2,
      errorsAfter: 2,
      newErrors: [],
      valid: true,
    });
  });

  it("still refuses a new undeclared currency beside a known one (w31-routine/127)", async () => {
    const missing = (currency: string, account: string) => ({
      message: `Missing Commodity directive for '${currency}' in '${account}'`,
    });
    await expect(
      gateFileWrite(
        services(
          async () => [missing("USD", "Assets:Bank")],
          [missing("USD", "Assets:Ally"), missing("GBP", "Assets:UK:Cash")],
        ),
        identity,
        "alice/main",
        overlays,
        false,
      ),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
  });

  // w31-routine/128: one updateLedgerFiles commit that writes an uncosted VTI holding
  // dated earlier, and lines above a price, into the other file moves both
  // coherent_cost's and unique_prices' errors there.
  describe("over a plugin error the edit moves to another file", () => {
    const placed = (message: string, filename: string, lineno: number) => ({
      message,
      source: { filename, lineno },
    });
    const VTI = "Currency 'VTI' is used both with and without cost";
    const PRICES = "Disagreeing price entries";
    const before = async () => [
      placed(VTI, "main.bean", 98),
      placed(PRICES, "qa-other.bean", 7),
    ];

    it("passes it", async () => {
      const result = await gateFileWrite(
        services(before, [
          placed(VTI, "qa-other.bean", 3),
          placed(PRICES, "main.bean", 10),
        ]),
        identity,
        "alice/main",
        overlays,
        false,
      );
      expect(result).toMatchObject({
        errorsBefore: 2,
        errorsAfter: 2,
        newErrors: [],
        valid: true,
      });
    });

    it("still refuses a second currency held both ways, or a second disagreeing day", async () => {
      for (const added of [
        placed(
          "Currency 'BND' is used both with and without cost",
          "a.bean",
          4,
        ),
        placed(PRICES, "qa-other.bean", 12),
      ]) {
        await expect(
          gateFileWrite(
            services(before, [
              placed(VTI, "qa-other.bean", 3),
              placed(PRICES, "main.bean", 10),
              added,
            ]),
            identity,
            "alice/main",
            overlays,
            false,
          ),
        ).rejects.toBeInstanceOf(NewLedgerErrorsError);
      }
    });
  });

  // w31-routine/208: the ledger engine's errors for the note's four ledgers, before
  // and after a valid write above the entry each sits on. A pad into a lot
  // held at cost quotes the account's inventory, a reduction at cost beside an
  // uncosted position quotes the balance or the lots, and a day's later
  // balance figure moves to main.bean. updateLedgerFiles refused all four.
  describe("over a pad, a reduction at cost or a duplicate balance already refused", () => {
    const placed = (message: string, filename: string, lineno: number) => ({
      message,
      source: { filename, lineno },
    });
    const padded = (inventory: string) =>
      placed(
        `Attempt to pad an entry with cost for balance: (${inventory})`,
        "main.bean",
        12,
      );
    const unmatched = (balance: string) =>
      placed(
        `No position matches "1 QAV {10 USD}" against balance (${balance})`,
        "main.bean",
        14,
      );
    const short = (lots: string) =>
      placed(
        `Not enough lots to reduce "1 QAV {30 USD}": ${lots}`,
        "b.bean",
        14,
      );
    const twoFigures = (filename: string, lineno: number) =>
      placed(
        "Duplicate balance assertion with different amounts",
        filename,
        lineno,
      );
    const before = async () => [
      padded("5 QAPADC {10 USD, 2026-11-02}"),
      unmatched("-2 QAV, 6 QAV {30 USD, 2026-11-02}"),
      short("6 QAV {30 USD, 2026-11-02}"),
      twoFigures("other.bean", 6),
    ];
    const after = [
      padded("4 QAPADC {10 USD, 2026-11-02}"),
      unmatched(
        "-2 QAV, 6 QAV {30 USD, 2026-11-02}, 2 QAV {31 USD, 2026-11-01}",
      ),
      short("2 QAV {30 USD, 2026-11-01}, 6 QAV {30 USD, 2026-11-02}"),
      twoFigures("main.bean", 8),
    ];

    it("passes it", async () => {
      const result = await gateFileWrite(
        services(before, after),
        identity,
        "alice/main",
        overlays,
        false,
      );
      expect(result).toMatchObject({
        errorsBefore: 4,
        errorsAfter: 4,
        newErrors: [],
        valid: true,
      });
    });

    it("still refuses a second one of each", async () => {
      for (const added of [
        padded("5 QAPADC {10 USD, 2026-11-02}"),
        unmatched("-2 QAV"),
        short("6 QAV {30 USD, 2026-11-02}"),
        twoFigures("main.bean", 6),
      ]) {
        await expect(
          gateFileWrite(
            services(before, [...after, added]),
            identity,
            "alice/main",
            overlays,
            false,
          ),
        ).rejects.toBeInstanceOf(NewLedgerErrorsError);
      }
    });
  });

  // w23-routine/233: an unreadable baseline read as "no errors", so each error the
  // ledger already had counted as new.
  it("says it was not checked, and refuses nothing, when the baseline cannot be read", async () => {
    const result = await gateFileWrite(
      services(async () => {
        throw new Error("ledger service unavailable");
      }, [error("old")]),
      identity,
      "alice/main",
      overlays,
      false,
    );
    expect(result).toEqual({
      errorsBefore: 0,
      errorsAfter: 0,
      newErrors: [],
      valid: false,
      checked: false,
      checkError: "the ledger check failed",
    });
  });
});

// w31-routine/102: a delete's removeIncludes rewrites the includer without its
// include line, so bean-check names a line one above the one the caller has.
describe("gateFileWrite with dropped lines", () => {
  const never = {
    message: "Account Assets:Gone was never opened",
    source: { filename: "main.bean", lineno: 89 },
  };
  const above = {
    message: "Account Assets:Above was never opened",
    source: { filename: "main.bean", lineno: 3 },
  };
  const droppedLines = new Map([["main.bean", [7]]]);
  const gate = (allowInvalid: boolean, dryRun?: boolean) =>
    gateFileWrite(
      services(async () => [], [never, above]),
      identity,
      "alice/main",
      overlays,
      allowInvalid,
      { droppedLines, ...(dryRun !== undefined && { dryRun }) },
    );

  it("refuses naming each new error at its line in the file as it stands", async () => {
    const refusal = gate(false);
    await expect(refusal).rejects.toBeInstanceOf(NewLedgerErrorsError);
    await expect(refusal).rejects.toThrow(
      "Account Assets:Gone was never opened (main.bean:90); Account Assets:Above was never opened (main.bean:3)",
    );
  });

  it("previews the same lines", async () => {
    expect((await gate(true, true)).newErrors).toEqual([
      { message: never.message, source: "main.bean:90" },
      { message: above.message, source: "main.bean:3" },
    ]);
  });

  it("keeps the line after the write on a commit it lets through", async () => {
    expect((await gate(true)).newErrors).toEqual([
      { message: never.message, source: "main.bean:89" },
      { message: above.message, source: "main.bean:3" },
    ]);
  });
});

// w31-routine/549: unopenedBudgets scanned every overlay regardless of whether
// the ledger loads it, refusing unloaded README.md / unincluded .bean writes
// and letting open/close directives in unloaded files mask or block loaded budgets.
describe("unopenedBudgets with loaded and unloaded files (w31-routine/549)", () => {
  const MAIN = [
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Rent USD",
    "2026-03-31 close Expenses:Rent",
    "",
  ].join("\n");
  const BUDGET = (account: string, currency = "USD", day = "2026-09-01") =>
    `${day} custom "budget" ${account} "monthly" 100.00 ${currency}`;

  function budgetServices(opts: {
    files: Record<string, string>;
    loadedBefore: string[];
    loadedAfter?: (
      overlays: { path: string; content: string | null }[],
    ) => string[];
    accounts?: string[];
    opensUnder?: Record<
      string,
      {
        account: string;
        date?: string;
        currencies: string[];
        path?: string;
        where?: string;
      }[]
    >;
    closesUnder?: Record<
      string,
      { account: string; date: string; path?: string; where?: string }[]
    >;
    omitProjected?: boolean;
  }): FileWriteGateServices {
    const projectedSourceFiles = opts.omitProjected
      ? undefined
      : jest.fn(
          async ({
            overlays,
          }: {
            overlays: { path: string; content: string | null }[];
          }) =>
            opts.loadedAfter
              ? opts.loadedAfter(overlays)
              : opts.loadedBefore.filter(
                  (path) =>
                    !overlays.some(
                      (o) => o.path === path && o.content === null,
                    ),
                ),
        );
    return {
      ledgerRepo: {
        checkProjectedFiles: jest.fn(async () => []),
        getFilesContent: jest.fn(async ({ paths }: { paths: string[] }) =>
          paths
            .filter((path) => Object.hasOwn(opts.files, path))
            .map((path) => ({
              path,
              sha: `sha-${path}`,
              content: opts.files[path],
            })),
        ),
        ...(projectedSourceFiles && { projectedSourceFiles }),
      },
      ledgerData: {
        getErrors: jest.fn(async () => []),
        ...(!opts.omitProjected && {
          getSourceFiles: jest.fn(async () => opts.loadedBefore),
        }),
      },
      ledgerAccount: {
        getAccounts: jest.fn(
          async () =>
            opts.accounts ?? ["Expenses:Food:Groceries", "Expenses:Rent"],
        ),
        getOpensUnder: jest.fn(async (_owner, _name, account) =>
          (
            opts.opensUnder?.[account] ?? [
              {
                account: "Expenses:Food:Groceries",
                currencies: ["USD"],
                path: "main.bean",
                where: "main.bean:1",
              },
            ]
          ).map((open) => ({ date: "2020-01-01", ...open })),
        ),
        getClosesUnder: jest.fn(
          async (_owner, _name, root) =>
            opts.closesUnder?.[root] ?? [
              {
                account: "Expenses:Rent",
                date: "2026-03-31",
                path: "main.bean",
                where: "main.bean:3",
              },
            ],
        ),
      },
    };
  }

  it.each([
    [
      "unopened account in README.md",
      "README.md",
      BUDGET("Expenses:NeverOpened"),
    ],
    [
      "currency-mismatched budget in README.md",
      "README.md",
      BUDGET("Expenses:Food:Groceries", "EUR"),
    ],
    [
      "closed-account budget in unincluded .bean",
      "qa-unloaded.bean",
      BUDGET("Expenses:Rent", "USD", "2026-04-01"),
    ],
  ])("ignores %s", async (_label, path, line) => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      { path, content: `# Notes\n${line}\n` },
    ]);
    expect(errors).toEqual([]);
  });

  it("does not let an open in an unloaded file suppress an unopened budget in main.bean", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN, "notes.md": "# notes\n" },
      loadedBefore: ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: `${MAIN}${BUDGET("Expenses:NeverOpened")}\n`,
      },
      {
        path: "notes.md",
        content: "2020-01-01 open Expenses:NeverOpened USD\n",
      },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:NeverOpened is not opened",
        ),
        source: "main.bean:4",
      },
    ]);
  });

  it("does not let a currency-widening open in an unloaded file suppress a currency mismatch in main.bean", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN, "notes.md": "# notes\n" },
      loadedBefore: ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: `${MAIN}${BUDGET("Expenses:Food:Groceries", "EUR")}\n`,
      },
      {
        path: "notes.md",
        content: "2020-01-01 open Expenses:Food:Groceries EUR\n",
      },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "Expenses:Food:Groceries is opened at main.bean:1 for USD only",
        ),
        source: "main.bean:4",
      },
    ]);
  });

  it("does not let a close in an unloaded file block a valid budget in main.bean", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN, "notes.md": "# notes\n" },
      loadedBefore: ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: `${MAIN}${BUDGET("Expenses:Food:Groceries")}\n`,
      },
      {
        path: "notes.md",
        content: "2020-01-01 close Expenses:Food:Groceries\n",
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("does not orphan a budget when deleting an unloaded file that contains an open", async () => {
    // Expenses:Auto is opened by a plugin (in getAccounts, not an explicit open
    // in main.bean). Deleting an unloaded file that happened to contain an open
    // for it must not mark it dropped/gone.
    const svc = budgetServices({
      files: {
        "main.bean":
          'plugin "beancount.plugins.auto_accounts"\ninclude "budgets.bean"\n',
        "budgets.bean": `${BUDGET("Expenses:Auto")}\n`,
        "notes.md": "2020-01-01 open Expenses:Auto USD\n",
      },
      loadedBefore: ["main.bean", "budgets.bean"],
      accounts: ["Expenses:Auto"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      { path: "notes.md", content: null },
    ]);
    expect(errors).toEqual([]);
  });

  it("does not treat a budget in a previously unloaded file as a pre-existing ledger error", async () => {
    const line = BUDGET("Expenses:NeverOpened");
    const svc = budgetServices({
      files: { "main.bean": MAIN, "notes.md": `${line}\n` },
      loadedBefore: ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      { path: "notes.md", content: "# moved\n" },
      { path: "main.bean", content: `${MAIN}${line}\n` },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:NeverOpened is not opened",
        ),
        source: "main.bean:4",
      },
    ]);
  });

  it("checks budgets inside an existing file newly brought into the loaded closure via include", async () => {
    const svc = budgetServices({
      files: {
        "main.bean": MAIN,
        "extra-budgets.bean": `${BUDGET("Expenses:NeverOpened")}\n`,
      },
      loadedBefore: ["main.bean"],
      loadedAfter: (overlays) =>
        overlays.some(
          (o) =>
            o.path === "main.bean" &&
            o.content?.includes('include "extra-budgets.bean"'),
        )
          ? ["main.bean", "extra-budgets.bean"]
          : ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: `include "extra-budgets.bean"\n${MAIN}`,
      },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:NeverOpened is not opened",
        ),
        source: "extra-budgets.bean:1",
      },
    ]);
  });

  it("checks orphaned budgets when an include is removed without deleting the file", async () => {
    const svc = budgetServices({
      files: {
        "main.bean": 'include "opens.bean"\ninclude "budgets.bean"\n',
        "opens.bean": "2026-01-01 open Expenses:Food:Groceries USD\n",
        "budgets.bean": `${BUDGET("Expenses:Food:Groceries")}\n`,
      },
      loadedBefore: ["main.bean", "opens.bean", "budgets.bean"],
      loadedAfter: (overlays) =>
        overlays.some(
          (o) =>
            o.path === "main.bean" &&
            !o.content?.includes('include "opens.bean"'),
        )
          ? ["main.bean", "budgets.bean"]
          : ["main.bean", "opens.bean", "budgets.bean"],
      accounts: ["Expenses:Food:Groceries"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      { path: "main.bean", content: 'include "budgets.bean"\n' },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:Food:Groceries is not opened",
        ),
        source: "budgets.bean:1",
      },
    ]);
  });

  it("preserves fallback checking when projectedSourceFiles is absent on minimal stubs", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
      omitProjected: true,
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: `${MAIN}${BUDGET("Expenses:NeverOpened")}\n`,
      },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:NeverOpened is not opened",
        ),
        source: "main.bean:4",
      },
    ]);
  });

  it("recognizes opens inside a newly included existing file", async () => {
    const svc = budgetServices({
      files: {
        "main.bean": MAIN,
        "extra-opens.bean": "2020-01-01 open Expenses:Travel USD\n",
      },
      loadedBefore: ["main.bean"],
      loadedAfter: (overlays) =>
        overlays.some(
          (o) =>
            o.path === "main.bean" &&
            o.content?.includes('include "extra-opens.bean"'),
        )
          ? ["main.bean", "extra-opens.bean"]
          : ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: `include "extra-opens.bean"\n${MAIN}${BUDGET("Expenses:Travel")}\n`,
      },
    ]);
    expect(errors).toEqual([]);
  });

  it("reuses one projectedSourceFiles RPC across gateFileWrite and unloadedLedgerFiles via withCachedProjection", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
    });
    const writeOverlays = [
      {
        path: "qa-unloaded.bean",
        content: `${BUDGET("Expenses:NeverOpened")}\n`,
      },
    ];
    const gated = withCachedProjection(svc, writeOverlays);
    const validation = await gateFileWrite(
      gated,
      identity,
      "alice/main",
      writeOverlays,
      false,
    );
    const notLoaded = await unloadedLedgerFiles(
      gated,
      identity,
      "alice/main",
      writeOverlays,
    );
    expect(validation).toMatchObject({ valid: true, newErrors: [] });
    expect(notLoaded).toEqual(["qa-unloaded.bean"]);
    expect(svc.ledgerRepo.projectedSourceFiles).toHaveBeenCalledTimes(1);
  });

  // w31-routine/568: date-glued, indented, and recovered budgets, opens, and closes
  // must participate in unopenedBudgets checks identically to spaced directives.
  it.each([
    [
      "date-glued budget",
      '2026-09-01custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
    ],
    [
      "date-glued tight budget",
      '2026-09-01custom"budget"Expenses:NeverOpened"monthly"100.00USD',
    ],
    [
      "indented budget",
      '  2026-09-01 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
    ],
    [
      "recovered budget",
      'junk 2026-09-01 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
    ],
  ])("refuses an unopened %s at its file:line", async (_label, line) => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
    });
    const errors = await unopenedBudgets(svc, identity, "alice/main", [
      { path: "main.bean", content: `${MAIN}\n${line}\n` },
    ]);
    expect(errors).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:NeverOpened is not opened",
        ),
        source: "main.bean:5",
      },
    ]);
  });

  it("reads date-glued opens and closes for currency and close-date budget checks (w31-routine/568)", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
    });
    // Date-glued open in same write opens the account with USD-only currency constraint:
    const mismatch = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: [
          MAIN.trimEnd(),
          "2026-01-01open Expenses:Glued USD",
          '2026-02-01custom "budget" Expenses:Glued "monthly" 100.00 EUR',
          "",
        ].join("\n"),
      },
    ]);
    expect(mismatch).toEqual([
      {
        message: expect.stringContaining(
          "Expenses:Glued is opened at main.bean:4 for USD only",
        ),
        source: "main.bean:5",
      },
    ]);

    // Date-glued close in same write closes the account on or before the budget date:
    const closed = await unopenedBudgets(svc, identity, "alice/main", [
      {
        path: "main.bean",
        content: [
          MAIN.trimEnd(),
          "2026-02-28close Expenses:Food:Groceries",
          '2026-03-01custom "budget" Expenses:Food:Groceries "monthly" 100.00 USD',
          "",
        ].join("\n"),
      },
    ]);
    expect(closed).toEqual([
      {
        message: expect.stringContaining(
          "budget account Expenses:Food:Groceries is closed on 2026-02-28 at main.bean:4",
        ),
        source: "main.bean:5",
      },
    ]);
  });

  // w31-routine/576: extended zero-padded dates on budget, open, and close must
  // normalize to YYYY-MM-DD so unopened budgets are caught, extended opens avoid
  // false-positive refusals, and extended closes compare chronologically.
  it.each([
    [
      "5-digit year budget",
      '02026-12-12 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
    ],
    [
      "3-digit month/day budget",
      '2026-012-012 custom "budget" Expenses:NeverOpened "monthly" 100.00 USD',
    ],
  ])(
    "refuses an unopened %s at its file:line (w31-routine/576)",
    async (_label, line) => {
      const svc = budgetServices({
        files: { "main.bean": MAIN },
        loadedBefore: ["main.bean"],
      });
      const errors = await unopenedBudgets(svc, identity, "alice/main", [
        { path: "main.bean", content: `${MAIN}\n${line}\n` },
      ]);
      expect(errors).toEqual([
        {
          message: expect.stringContaining(
            "budget account Expenses:NeverOpened is not opened",
          ),
          source: "main.bean:5",
        },
      ]);
    },
  );

  it("handles extended zero-padded opens, closes, and invalid dates accurately (w31-routine/576)", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
    });
    // Extended open + canonical budget: valid (no false positive).
    expect(
      await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: [
            MAIN.trimEnd(),
            "02026-01-01 open Expenses:QA20261214Ext USD",
            '2026-07-01 custom "budget" Expenses:QA20261214Ext "monthly" 100.00 USD',
            "",
          ].join("\n"),
        },
      ]),
    ).toEqual([]);

    // Extended close (02026-06-01) + budget before it (2026-05-01): valid!
    // Raw string comparison ("02026-06-01" <= "2026-05-01") would falsely refuse this.
    expect(
      await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: [
            MAIN.trimEnd(),
            "02026-06-01 close Expenses:Food:Groceries",
            '2026-05-01 custom "budget" Expenses:Food:Groceries "monthly" 100.00 USD',
            "",
          ].join("\n"),
        },
      ]),
    ).toEqual([]);

    // Extended close (02026-06-01) + budget after it (2026-07-01 and 02026-07-01): refused!
    for (const budgetDate of ["2026-07-01", "02026-07-01", "2026-007-001"]) {
      const closed = await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: [
            MAIN.trimEnd(),
            "02026-06-01 close Expenses:Food:Groceries",
            `${budgetDate} custom "budget" Expenses:Food:Groceries "monthly" 100.00 USD`,
            "",
          ].join("\n"),
        },
      ]);
      expect(closed).toEqual([
        {
          message: expect.stringContaining(
            "budget account Expenses:Food:Groceries is closed on 2026-06-01 at main.bean:4, on or before the budget's date 2026-07-01",
          ),
          source: "main.bean:5",
        },
      ]);
    }

    // Out-of-range / year-0 opens (10000-01-01, 0000-01-01) must NOT open an account:
    for (const badOpenDate of ["10000-01-01", "0000-01-01"]) {
      const stillUnopened = await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: [
            MAIN.trimEnd(),
            `${badOpenDate} open Expenses:BadDate USD`,
            '2026-07-01 custom "budget" Expenses:BadDate "monthly" 100.00 USD',
            "",
          ].join("\n"),
        },
      ]);
      expect(stillUnopened).toEqual([
        {
          message: expect.stringContaining(
            "budget account Expenses:BadDate is not opened",
          ),
          source: "main.bean:5",
        },
      ]);
    }
  });

  // w31-routine/602: directiveHeaders must match parseDirectiveText and
  // withDeclarationsRecovered on custom-line, double-date, and brace-preceded
  // syntax-recovered budgets, opens, and closes.
  it.each([
    [
      "custom line missing type string",
      '2026-01-01 custom 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "custom line past refused token",
      '2026-01-01 custom "x" * 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "double-date header",
      '2026-01-01 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "brace-preceded note line",
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
  ])(
    "refuses an unopened budget recovered from %s (w31-routine/602)",
    async (_label, line) => {
      const svc = budgetServices({
        files: { "main.bean": MAIN },
        loadedBefore: ["main.bean"],
      });
      const errors = await unopenedBudgets(svc, identity, "alice/main", [
        { path: "main.bean", content: `${MAIN}\n${line}\n` },
      ]);
      expect(errors).toEqual([
        {
          message: expect.stringContaining(
            "budget account Expenses:NeverOpened is not opened",
          ),
          source: "main.bean:5",
        },
      ]);
    },
  );

  it("ignores a non-recovered date argument on custom lines and honors recovered opens and closes (w31-routine/602)", async () => {
    const svc = budgetServices({
      files: { "main.bean": MAIN },
      loadedBefore: ["main.bean"],
    });

    // Date value of `custom "x"` is not recovered as a budget:
    expect(
      await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: [
            MAIN.trimEnd(),
            '2026-01-01 custom "x" 2026-01-02 custom "budget" Expenses:NotRecovered "monthly" 100 USD',
            "",
          ].join("\n"),
        },
      ]),
    ).toEqual([]);

    // Recovered `open` across all three shapes opens the account for a USD
    // budget and enforces its USD currency constraint against a EUR budget:
    for (const openLine of [
      "2026-01-01 custom 2026-01-02 open Expenses:Recovered USD",
      '2026-01-01 custom "x" * 2026-01-02 open Expenses:Recovered USD',
      "2026-01-01 2026-01-02 open Expenses:Recovered USD",
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 open Expenses:Recovered USD',
    ]) {
      expect(
        await unopenedBudgets(svc, identity, "alice/main", [
          {
            path: "main.bean",
            content: [
              MAIN.trimEnd(),
              openLine,
              '2026-02-01 custom "budget" Expenses:Recovered "monthly" 100 USD',
              "",
            ].join("\n"),
          },
        ]),
      ).toEqual([]);

      expect(
        await unopenedBudgets(svc, identity, "alice/main", [
          {
            path: "main.bean",
            content: [
              MAIN.trimEnd(),
              openLine,
              '2026-02-01 custom "budget" Expenses:Recovered "monthly" 100 EUR',
              "",
            ].join("\n"),
          },
        ]),
      ).toEqual([
        {
          message: expect.stringContaining(
            "Expenses:Recovered is opened at main.bean:4 for USD only",
          ),
          source: "main.bean:5",
        },
      ]);
    }

    // Recovered `close` across all three shapes closes the account for a later budget:
    for (const closeLine of [
      "2026-01-01 custom 2026-02-28 close Expenses:Food:Groceries",
      '2026-01-01 custom "x" * 2026-02-28 close Expenses:Food:Groceries',
      "2026-01-01 2026-02-28 close Expenses:Food:Groceries",
      '2026-01-01 note Assets:Cash "ok" { 2026-02-28 close Expenses:Food:Groceries',
    ]) {
      expect(
        await unopenedBudgets(svc, identity, "alice/main", [
          {
            path: "main.bean",
            content: [
              MAIN.trimEnd(),
              closeLine,
              '2026-03-01 custom "budget" Expenses:Food:Groceries "monthly" 100 USD',
              "",
            ].join("\n"),
          },
        ]),
      ).toEqual([
        {
          message: expect.stringContaining(
            "budget account Expenses:Food:Groceries is closed on 2026-02-28 at main.bean:4",
          ),
          source: "main.bean:5",
        },
      ]);
    }
  });

  // w23-routine/542: the close counted whatever opened the account after it.
  describe("a budget on an account opened again after its close", () => {
    const CLOSED = [
      "2026-01-01 open Expenses:Rent USD",
      "2026-03-31 close Expenses:Rent",
      "",
    ].join("\n");
    const REOPEN = "2026-09-01 open Expenses:Rent USD\n";
    const LATE = `${BUDGET("Expenses:Rent", "USD", "2026-10-15")}\n`;
    const added = (
      files: Record<string, string>,
      overlays: { path: string; content: string }[],
      opensUnder?: Parameters<typeof budgetServices>[0]["opensUnder"],
    ) =>
      unopenedBudgets(
        budgetServices({
          files,
          loadedBefore: Object.keys(files),
          accounts: ["Expenses:Rent"],
          opensUnder,
        }),
        identity,
        "alice/main",
        overlays,
      );

    it("is accepted when the same file opens it again, and refused when it does not", async () => {
      const files = { "main.bean": CLOSED };
      expect(
        await added(files, [
          { path: "main.bean", content: `${CLOSED}${REOPEN}${LATE}` },
        ]),
      ).toEqual([]);
      expect(
        await added(files, [
          { path: "main.bean", content: `${CLOSED}${LATE}` },
        ]),
      ).toEqual([
        {
          message: expect.stringContaining(
            "budget account Expenses:Rent is closed on 2026-03-31 at main.bean:2",
          ),
          source: expect.stringContaining("main.bean:"),
        },
      ]);
    });

    it("is accepted when another loaded file opens it again", async () => {
      const files = { "main.bean": `${CLOSED}${REOPEN}`, "budgets.bean": "" };
      expect(
        await added(files, [{ path: "budgets.bean", content: LATE }], {
          Expenses: [
            {
              account: "Expenses:Rent",
              date: "2026-09-01",
              currencies: ["USD"],
              path: "main.bean",
              where: "main.bean:3",
            },
          ],
          "Expenses:Rent": [
            {
              account: "Expenses:Rent",
              currencies: ["USD"],
              path: "main.bean",
            },
          ],
        }),
      ).toEqual([]);
    });
  });

  // w31-routine/603: unmatchedBudgetCurrency must run for new or forward-dated
  // budgets even when an earlier budget already used the same (account, currency)
  // before a currency-bearing child account closed.
  describe("currency check on new or moved budget dates after a child account closes (w31-routine/603)", () => {
    const BASE_ACCOUNTS = [
      "2026-01-01 open Expenses:Food:USD USD",
      "2026-01-01 open Expenses:Food:EUR EUR",
      "2026-03-01 close Expenses:Food:USD",
    ].join("\n");
    const EXISTING_VALID = `${BASE_ACCOUNTS}\n2026-01-01 custom "budget" Expenses:Food "monthly" 100 USD\n`;
    const EXPECTED_EUR_ONLY =
      "Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:EUR at main.bean:2 for EUR), so a USD budget on Expenses:Food would match no spending: budget reports never convert currencies. Budget in EUR, or widen one of those opens.";

    const foodServices = (
      files: Record<string, string>,
      loadedBefore = Object.keys(files),
    ) =>
      budgetServices({
        files,
        loadedBefore,
        accounts: ["Expenses:Food:USD", "Expenses:Food:EUR"],
        opensUnder: {
          "Expenses:Food": [
            {
              account: "Expenses:Food:USD",
              currencies: ["USD"],
              path: "main.bean",
              where: "main.bean:1",
            },
            {
              account: "Expenses:Food:EUR",
              currencies: ["EUR"],
              path: "main.bean",
              where: "main.bean:2",
            },
          ],
        },
        closesUnder: {
          Expenses: [
            {
              account: "Expenses:Food:USD",
              date: "2026-03-01",
              path: "main.bean",
              where: "main.bean:3",
            },
          ],
        },
      });

    it.each(["2026-06-01", "2026-03-01"])(
      "refuses adding a new %s USD budget when 2026-01-01 USD already existed before Expenses:Food:USD closed",
      async (day) => {
        const svc = foodServices({ "main.bean": EXISTING_VALID });
        const errors = await unopenedBudgets(svc, identity, "alice/main", [
          {
            path: "main.bean",
            content: `${EXISTING_VALID}${day} custom "budget" Expenses:Food "monthly" 200 USD\n`,
          },
        ]);
        expect(errors).toEqual([
          {
            message: EXPECTED_EUR_ONLY,
            source: "main.bean:5",
          },
        ]);
      },
    );

    it("refuses adding a post-close USD budget in a separate budgets file using opens/closes from accounts.bean", async () => {
      const budgetsFile =
        '2026-01-01 custom "budget" Expenses:Food "monthly" 100 USD\n';
      const svc = budgetServices({
        files: {
          "accounts.bean": `${BASE_ACCOUNTS}\n`,
          "budgets.bean": budgetsFile,
        },
        loadedBefore: ["accounts.bean", "budgets.bean"],
        accounts: ["Expenses:Food:USD", "Expenses:Food:EUR"],
        opensUnder: {
          "Expenses:Food": [
            {
              account: "Expenses:Food:USD",
              currencies: ["USD"],
              path: "accounts.bean",
              where: "accounts.bean:1",
            },
            {
              account: "Expenses:Food:EUR",
              currencies: ["EUR"],
              path: "accounts.bean",
              where: "accounts.bean:2",
            },
          ],
        },
        closesUnder: {
          Expenses: [
            {
              account: "Expenses:Food:USD",
              date: "2026-03-01",
              path: "accounts.bean",
              where: "accounts.bean:3",
            },
          ],
        },
      });
      const errors = await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "budgets.bean",
          content: `${budgetsFile}2026-06-01 custom "budget" Expenses:Food "monthly" 200 USD\n`,
        },
      ]);
      expect(errors).toEqual([
        {
          message:
            "Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:EUR at accounts.bean:2 for EUR), so a USD budget on Expenses:Food would match no spending: budget reports never convert currencies. Budget in EUR, or widen one of those opens.",
          source: "budgets.bean:2",
        },
      ]);
    });

    it("refuses moving an existing budget date from 2026-01-01 to 2026-06-01 past the child account close", async () => {
      const svc = foodServices({ "main.bean": EXISTING_VALID });
      const errors = await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: EXISTING_VALID.replace(
            "2026-01-01 custom",
            "2026-06-01 custom",
          ),
        },
      ]);
      expect(errors).toEqual([
        {
          message: EXPECTED_EUR_ONLY,
          source: "main.bean:4",
        },
      ]);
    });

    it("does not newly flag a pre-existing broken post-close budget when editing an unrelated transaction", async () => {
      const legacyBroken = [
        BASE_ACCOUNTS,
        '2026-06-01 custom "budget" Expenses:Food "monthly" 100 USD',
        '2026-04-01 * "Cafe" "lunch"',
        "  Expenses:Food:EUR  12.00 EUR",
        "  Assets:Cash",
        "",
      ].join("\n");
      const svc = foodServices({ "main.bean": legacyBroken });
      const errors = await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: legacyBroken.replace('"lunch"', '"coffee and lunch"'),
        },
      ]);
      expect(errors).toEqual([]);
    });

    it("accepts adding a new 2026-02-01 USD budget dated before the 2026-03-01 child account close", async () => {
      const svc = foodServices({ "main.bean": EXISTING_VALID });
      const errors = await unopenedBudgets(svc, identity, "alice/main", [
        {
          path: "main.bean",
          content: `${EXISTING_VALID}2026-02-01 custom "budget" Expenses:Food "monthly" 200 USD\n`,
        },
      ]);
      expect(errors).toEqual([]);
    });
  });
});
