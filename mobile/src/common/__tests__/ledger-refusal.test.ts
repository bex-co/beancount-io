import {
  describeLedgerRefusal,
  ledgerOwnerLimit,
  ledgerWriteFailureMessage,
  mayBeMadeAnyway,
  ownerLimitMessage,
} from "../ledger-refusal";
import { runLedgerWrite, type LedgerWriteDeps } from "../ledger-write";
import { setNumberLocale } from "../number-locale";

// A write that would add bean-check errors is refused as VALIDATION_FAILED,
// each new error named in `extensions.newLedgerErrors` (w0/m2). The app shows
// what it would break instead of a generic failure.
const refusal = (extensions: Record<string, unknown>) =>
  Object.assign(new Error("Validation failed for entries"), {
    graphQLErrors: [{ message: "Validation failed", extensions }],
  });
const wouldBreak = (named: string) =>
  refusal({
    code: "VALIDATION_FAILED",
    field: "entries",
    newLedgerErrors: named,
  });
const DUPLICATE_OPEN =
  "Duplicate open directive for Assets:Cash (main.bean:74)";
const i18n = {
  t: (key: string, params?: Record<string, string>) =>
    key === "ledgerWouldBreak" ? `Would break: ${params?.detail}` : key,
};

describe("describeLedgerRefusal", () => {
  it("names the error a refused write would add", () => {
    expect(describeLedgerRefusal(wouldBreak(DUPLICATE_OPEN), i18n)).toBe(
      `Would break: ${DUPLICATE_OPEN}`,
    );
  });

  it("keeps several named errors together, on either write path", () => {
    expect(
      describeLedgerRefusal(
        refusal({
          code: "VALIDATION_FAILED",
          field: "text",
          newLedgerErrors: "A (main.bean:1); B (main.bean:2)",
        }),
        i18n,
      ),
    ).toBe("Would break: A (main.bean:1); B (main.bean:2)");
  });

  it("ignores other refusals and failures", () => {
    expect(
      describeLedgerRefusal(
        refusal({ code: "VALIDATION_FAILED", field: "username" }),
        i18n,
      ),
    ).toBe(null);
    expect(
      describeLedgerRefusal(
        refusal({ code: "BAD_USER_INPUT", newLedgerErrors: DUPLICATE_OPEN }),
        i18n,
      ),
    ).toBe(null);
    expect(
      describeLedgerRefusal(
        refusal({ code: "VALIDATION_FAILED", newLedgerErrors: "  " }),
        i18n,
      ),
    ).toBe(null);
    expect(
      describeLedgerRefusal(new Error("Network request failed"), i18n),
    ).toBe(null);
    expect(describeLedgerRefusal(undefined, i18n)).toBe(null);
  });
});

// The ledger words its advice for an API caller, and cannot always tell a right
// entry from a wrong one (w31-routine/808). The texts are the services' own.
describe("a refusal that the user may overrule", () => {
  const SPOILS_A_BALANCE =
    "That balance has to change too: delete it and the pad first, and add the balance above after this write. Or send this write with allowInvalid and do that next (main.bean:16)";
  const TAKES_A_LOT =
    "That entry has to change too: send this write with allowInvalid and correct that entry next, or delete that entry first and add it again after (main.bean:14)";
  const NAMES_NO_LOT =
    "Assets:Broker -4 QAACME @ 110 USD names no lot, and Assets:Broker holds QAACME at cost (main.bean:14)";

  it("says to press what the screen offers, and never to send allowInvalid", () => {
    const named = wouldBreak(`${TAKES_A_LOT}; ${SPOILS_A_BALANCE}`);
    const says = (words: string) =>
      `Would break: That entry has to change too: ${words} and correct that entry next, or delete that entry first and add it again after (main.bean:14); That balance has to change too: delete it and the pad first, and add the balance above after this write. Or ${words} and do that next (main.bean:16)`;
    for (const [anyway, words] of [
      ["save", "save this anyway"],
      ["delete", "delete this anyway"],
      // No question on this screen; Files takes what it is given.
      [undefined, "make this change in Files"],
    ] as const) {
      expect(describeLedgerRefusal(named, i18n, { anyway })).toBe(says(words));
      expect(ledgerWriteFailureMessage(named, i18n, { anyway })).toBe(
        says(words),
      );
    }
  });

  it("is any that names an error the ledger would get", () => {
    for (const named of [
      SPOILS_A_BALANCE,
      TAKES_A_LOT,
      NAMES_NO_LOT,
      `${NAMES_NO_LOT}; Transaction does not balance: residual -40.00 USD (main.bean:13)`,
      "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD (main.bean:87)",
      "Account Assets:Bank:Savings was never opened (main.bean:11)",
      'Invalid account name "Bank:Checking": account must start with one of: Assets, Liabilities, Equity, Income, Expenses (main.bean:11)',
      'Not enough units in Assets:Broker: requested 4, available 3; not enough to reduce (2024-06-03, "parse error") (main.bean:14)',
    ]) {
      expect(mayBeMadeAnyway(wouldBreak(named))).toBe(true);
    }
  });

  // The service wrote each of these under `allowInvalid`, and read no entry there.
  it("is not one of text that the ledger cannot read", () => {
    for (const named of [
      "parse error: unexpected input: invalid token 'usd' (main.bean:12)",
      "parse errors in main.bean",
      "invalid date: day 30 out of range for 2026-02 (main.bean:11)",
      `${SPOILS_A_BALANCE}; parse error: unexpected input (main.bean:12)`,
    ]) {
      const refused = wouldBreak(named);
      expect(mayBeMadeAnyway(refused)).toBe(false);
      expect(
        describeLedgerRefusal(refused, i18n, { anyway: "save" })?.includes(
          "save this anyway",
        ),
      ).toBe(false);
    }
  });

  it("is not an imbalance, nor any other failure", () => {
    for (const error of [
      refusal({ code: "UNBALANCED", residual: "0.45 USD" }),
      refusal({ code: "VALIDATION_FAILED", field: "requestId" }),
      refusal({ code: "CONFLICT" }),
      refusal({ code: "NOT_FOUND" }),
      new Error("Network request failed"),
      undefined,
    ]) {
      expect(mayBeMadeAnyway(error)).toBe(false);
    }
  });
});

describe("a refusal at the ledger owner's limit (ADR 001 D14)", () => {
  const atLimit = (extensions: Record<string, unknown>) =>
    refusal({ code: "RESOURCE_LIMIT_REACHED", limit: 1000, ...extensions });
  const words = {
    t: (key: string, params?: Record<string, string>) =>
      `${key} ${params?.limit ?? ""}`.trim(),
  };

  it("says only the owner can raise it, with the limit", () => {
    expect(
      ledgerWriteFailureMessage(atLimit({ limitOwner: "LEDGER_OWNER" }), words),
    ).toBe("ledgerOwnerLimitReached 1,000");
  });

  // w7/013: the limit followed the device's locale (`toLocaleString()`), so a
  // Russian app on an English device read "1,000" here and "1 000" in every
  // amount around it.
  it("writes the limit as the app's language does, not the device's", () => {
    const deviceFormat = Number.prototype.toLocaleString;
    // An English device, whatever the machine running the test is set to.
    Number.prototype.toLocaleString = function (this: number) {
      return deviceFormat.call(this, "en-US");
    };
    try {
      const written: [string, string][] = [
        ["en", "1,000"],
        ["ru", "1 000"],
        ["de", "1.000"],
        ["fa", "۱٬۰۰۰"],
      ];
      for (const [language, limit] of written) {
        setNumberLocale(language);
        expect(
          ledgerWriteFailureMessage(
            atLimit({ limitOwner: "LEDGER_OWNER" }),
            words,
          ),
        ).toBe(`ledgerOwnerLimitReached ${limit}`);
      }
    } finally {
      Number.prototype.toLocaleString = deviceFormat;
      setNumberLocale("en");
    }
  });

  it("leaves a limit no plan sets to the server's words", () => {
    expect(ledgerWriteFailureMessage(atLimit({}), words)).toBe(null);
  });

  it("does not read the requester's own limit as the owner's", () => {
    expect(
      ledgerWriteFailureMessage(atLimit({ limitOwner: "REQUESTER" }), words),
    ).toBe(null);
  });

  it("gives the owner's limit to the offer of the plan sheet, and nothing else", () => {
    expect(ledgerOwnerLimit(atLimit({ limitOwner: "LEDGER_OWNER" }))).toEqual({
      resource: "entries",
      limit: 1000,
    });
    expect(
      ledgerOwnerLimit(
        atLimit({ limitOwner: "LEDGER_OWNER", resource: "directives" }),
      ),
    ).toEqual({ resource: "entries", limit: 1000 });
    expect(ledgerOwnerLimit(atLimit({ limitOwner: "REQUESTER" }))).toBe(null);
    expect(ledgerOwnerLimit(atLimit({}))).toBe(null);
    expect(
      ledgerOwnerLimit(
        refusal({ code: "RESOURCE_LIMIT_REACHED", limitOwner: "LEDGER_OWNER" }),
      ),
    ).toBe(null);
    expect(ledgerOwnerLimit(new Error("Network request failed"))).toBe(null);
  });
});

/**
 * w7/m10: the ledger owner's plan limits the ledger's size too. The refusal
 * says `resource: "ledgerSizeKb"`, the limit and the size the write would
 * bring the ledger to in KB, and it read as the entry limit ("its owner's
 * limit of 102,400 entries").
 */
describe("a refusal at the ledger owner's size limit", () => {
  const atSize = (extensions: Record<string, unknown>) =>
    refusal({
      code: "RESOURCE_LIMIT_REACHED",
      limitOwner: "LEDGER_OWNER",
      resource: "ledgerSizeKb",
      limit: 102400,
      current: 154112,
      ...extensions,
    });
  const words = {
    t: (key: string, params?: Record<string, string>) =>
      `${key}: ${params?.size} over ${params?.limit}`,
  };
  const nbsp = (text: string) => text.replace(/ (?=[A-Z])/g, "\u00a0");

  afterEach(() => setNumberLocale("en"));

  it("names the size, the limit, and that only the owner can raise it", () => {
    expect(ledgerWriteFailureMessage(atSize({}), words)).toBe(
      nbsp("ledgerOwnerSizeLimitReached: 150.5 MB over 100 MB"),
    );
  });

  it("gives the offer of the plan sheet the size and the limit", () => {
    expect(ledgerOwnerLimit(atSize({}))).toEqual({
      resource: "size",
      sizeKb: 154112,
      limitKb: 102400,
    });
  });

  it("words the owner's own limit with the plan, and a collaborator's with the owner", () => {
    const limit = ledgerOwnerLimit(
      atSize({ limit: 1048576, current: 1572864 }),
    )!;
    expect(ownerLimitMessage(limit, words, true)).toBe(
      nbsp("ledgerOwnSizeLimitReached: 1.5 GB over 1 GB"),
    );
    expect(ownerLimitMessage(limit, words, false)).toBe(
      nbsp("ledgerOwnerSizeLimitReached: 1.5 GB over 1 GB"),
    );
    const entries = ledgerOwnerLimit(
      refusal({
        code: "RESOURCE_LIMIT_REACHED",
        limitOwner: "LEDGER_OWNER",
        resource: "directives",
        limit: 1000,
      }),
    )!;
    expect(ownerLimitMessage(entries, words, true)).toBe(
      "ledgerOwnLimitReached: undefined over 1,000",
    );
  });

  it("writes the sizes as the app's language does", () => {
    const written: [string, string][] = [
      ["de", "150,5\u00a0MB over 100\u00a0MB"],
      ["fr", "150,5\u00a0Mo over 100\u00a0Mo"],
      ["ru", "150,5\u00a0МБ over 100\u00a0МБ"],
      ["fa", "۱۵۰٫۵\u00a0مگابایت over ۱۰۰\u00a0مگابایت"],
    ];
    for (const [language, sizes] of written) {
      setNumberLocale(language);
      expect(ledgerWriteFailureMessage(atSize({}), words)).toBe(
        `ledgerOwnerSizeLimitReached: ${sizes}`,
      );
    }
  });

  it("leaves a size refusal without the size, or a limit the app has no words for, to the screen", () => {
    expect(ledgerOwnerLimit(atSize({ current: undefined }))).toBe(null);
    expect(
      ledgerWriteFailureMessage(atSize({ current: undefined }), words),
    ).toBe(null);
    const other = atSize({ resource: "collaborators" });
    expect(ledgerOwnerLimit(other)).toBe(null);
    expect(ledgerWriteFailureMessage(other, words)).toBe(null);
  });
});

describe("runLedgerWrite with a refusal it can describe", () => {
  const deps = (toasts: string[]): LedgerWriteDeps => ({
    showToast: (message) => {
      toasts.push(message);
      return () => undefined;
    },
    haptics: { success: () => undefined, error: () => undefined },
    goBack: () => undefined,
    describeRefusal: (error) => describeLedgerRefusal(error, i18n),
  });
  const failWith = (error: unknown) => async () => {
    throw error;
  };

  it("toasts what the write would break instead of the generic failure", async () => {
    const toasts: string[] = [];
    const outcome = await runLedgerWrite(deps(toasts), {
      perform: failWith(wouldBreak(DUPLICATE_OPEN)),
      successMessage: "Saved",
      failureMessage: "Could not save",
    });
    expect(outcome.ok).toBe(false);
    expect(toasts).toEqual([`Would break: ${DUPLICATE_OPEN}`]);
  });

  it("keeps the generic failure for anything else", async () => {
    const toasts: string[] = [];
    await runLedgerWrite(deps(toasts), {
      perform: failWith(new Error("Network request failed")),
      successMessage: "Saved",
      failureMessage: "Could not save",
    });
    expect(toasts).toEqual(["Could not save"]);
  });

  it("lets a screen's own failure copy win", async () => {
    const toasts: string[] = [];
    await runLedgerWrite(deps(toasts), {
      perform: failWith(wouldBreak(DUPLICATE_OPEN)),
      successMessage: "Saved",
      failureMessage: "Could not save",
      failureMessageFor: () => "Delete failed: entry changed",
    });
    expect(toasts).toEqual(["Delete failed: entry changed"]);
  });
});

// Open Account and Add Budget show the failure inline rather than through
// runLedgerWrite's toast.
describe("ledgerWriteFailureMessage", () => {
  it("describes a would-break refusal", () => {
    expect(ledgerWriteFailureMessage(wouldBreak(DUPLICATE_OPEN), i18n)).toBe(
      `Would break: ${DUPLICATE_OPEN}`,
    );
  });

  // w21/117: transport text reached the screen raw, in English, as if the
  // ledger had refused the write. w21/351: a dropped connection looks the same
  // as an offline one and the write may have committed, so only a failure
  // before the request left says nothing was saved.
  it("says nothing was saved only for a write that never left", () => {
    expect(
      ledgerWriteFailureMessage(new Error("OAuth refresh failed"), i18n),
    ).toBe(i18n.t("ledgerWriteOffline"));
    expect(
      ledgerWriteFailureMessage(
        Object.assign(new Error("Network request failed"), {
          networkError: new Error("OAuth refresh failed"),
        }),
        i18n,
      ),
    ).toBe(i18n.t("ledgerWriteOffline"));
  });

  it("cannot confirm a write whose connection failed", () => {
    expect(
      ledgerWriteFailureMessage(new Error("Network request failed"), i18n),
    ).toBe(i18n.t("ledgerWriteUnconfirmed"));
    expect(ledgerWriteFailureMessage(new Error("Failed to fetch"), i18n)).toBe(
      i18n.t("ledgerWriteUnconfirmed"),
    );
    expect(
      ledgerWriteFailureMessage(
        Object.assign(new Error("Network request failed"), {
          networkError: new Error("Network request failed"),
        }),
        i18n,
      ),
    ).toBe(i18n.t("ledgerWriteUnconfirmed"));
  });

  // w21/327: a response means the server was reached, so a gateway 5xx may have
  // committed the write; "Nothing was saved" invited a duplicate.
  it("says the save is unconfirmed for any non-2xx response, not offline", () => {
    const respondedWith = (status: number) =>
      Object.assign(new Error("Response not successful"), {
        networkError: Object.assign(
          new Error(`Received status code ${status}`),
          {
            statusCode: status,
          },
        ),
      });
    for (const status of [400, 413, 500, 502, 504]) {
      expect(ledgerWriteFailureMessage(respondedWith(status), i18n)).toBe(
        i18n.t("ledgerWriteUnconfirmed"),
      );
    }
    // Carried only in the text, as a thrown error from the link has it.
    expect(
      ledgerWriteFailureMessage(
        Object.assign(new Error("Response not successful"), {
          networkError: new Error("Received status code 502"),
        }),
        i18n,
      ),
    ).toBe(i18n.t("ledgerWriteUnconfirmed"));
    expect(i18n.t("ledgerWriteUnconfirmed")).not.toBe(
      i18n.t("ledgerWriteOffline"),
    );
  });

  // w23-routine/314: Update Budget sent `FISCAL_YEAR`, which `BudgetInterval`
  // does not have. GraphQL refused the variable with a 400 before running
  // anything, and the form said the server "didn't confirm the save".
  it("does not call a request GraphQL refused before running it unconfirmed", () => {
    const refusedWith = (status: number, code: string) =>
      Object.assign(new Error("Response not successful"), {
        networkError: Object.assign(
          new Error(`Received status code ${status}`),
          {
            statusCode: status,
            result: {
              errors: [
                {
                  message:
                    'Variable "$entries" got invalid value "FISCAL_YEAR"; Value "FISCAL_YEAR" does not exist in "BudgetInterval" enum.',
                  extensions: { code },
                },
              ],
            },
          },
        ),
      });
    for (const code of [
      "BAD_USER_INPUT",
      "GRAPHQL_VALIDATION_FAILED",
      "GRAPHQL_PARSE_FAILED",
    ]) {
      expect([
        code,
        ledgerWriteFailureMessage(refusedWith(400, code), i18n),
      ]).toEqual([code, null]);
      expect([
        code,
        ledgerWriteFailureMessage(
          refusedWith(400, code),
          i18n,
          undefined,
          "delete",
        ),
      ]).toEqual([code, null]);
    }
    // A body GraphQL did not write, or a gateway's status, may still have run.
    expect(
      ledgerWriteFailureMessage(
        refusedWith(400, "INTERNAL_SERVER_ERROR"),
        i18n,
      ),
    ).toBe(i18n.t("ledgerWriteUnconfirmed"));
    expect(
      ledgerWriteFailureMessage(refusedWith(502, "BAD_USER_INPUT"), i18n),
    ).toBe(i18n.t("ledgerWriteUnconfirmed"));
  });

  it("keeps a ledger validation's own text", () => {
    const refused = Object.assign(new Error("Transaction does not balance"), {
      graphQLErrors: [
        {
          message: "Transaction does not balance",
          extensions: { code: "UNBALANCED" },
        },
      ],
    });
    expect(ledgerWriteFailureMessage(refused, i18n)).toBe(
      "Transaction does not balance",
    );
  });

  // w21/858: the server's hop to the ledger service timed out, in a 200 reply.
  it("says an internal or unavailable failure on a write is unconfirmed", () => {
    for (const code of ["SERVICE_UNAVAILABLE", "INTERNAL_SERVER_ERROR"]) {
      const failed = Object.assign(new Error("Service unavailable"), {
        graphQLErrors: [{ message: "x", extensions: { code } }],
      });
      expect(ledgerWriteFailureMessage(failed, i18n)).toBe(
        i18n.t("ledgerWriteUnconfirmed"),
      );
    }
  });

  it("names rate limiting, and leaves anything else to the screen", () => {
    const limited = Object.assign(new Error("Too many requests"), {
      graphQLErrors: [
        { message: "Too many requests", extensions: { code: "RATE_LIMITED" } },
      ],
    });
    expect(ledgerWriteFailureMessage(limited, i18n)).toBe(
      i18n.t("ledgerWriteRateLimited"),
    );
    expect(
      ledgerWriteFailureMessage(new Error("Internal server error"), i18n),
    ).toBe(null);
  });

  it("returns null when there is nothing to say, so the screen's copy shows", () => {
    expect(ledgerWriteFailureMessage("boom", i18n)).toBe(null);
  });
});

// w21/351: New Transaction said "Failed to save" for a dropped connection; the
// shared write hook now words every write failure through this module.
describe("useLedgerWrite", () => {
  it("describes a failed write with ledgerWriteFailureMessage", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs
      .readFileSync(
        path.join(__dirname, "../hooks/use-ledger-write.ts"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      src.includes(
        "describeRefusal:(error)=>ledgerWriteFailureMessage(error,i18n)",
      ),
    ).toBe(true);
  });
});

// w21/369: the refusal cited lines of the file (often the next entry's) that the
// editor does not show, and repeated the same parse error.
describe("a refusal read in the editor's terms", () => {
  const words = {
    t: (key: string, params?: Record<string, string>) =>
      key === "ledgerWouldBreak"
        ? `Would break: ${params?.detail}`
        : key === "ledgerRefusalLine"
          ? `line ${params?.line}`
          : key === "ledgerRefusalQuoteHint"
            ? "HINT"
            : key === "ledgerRefusalNearEntry"
              ? "near this entry"
              : key,
  };
  const parse =
    'parse error: unexpected "J" in transaction header (2024.bean:7); ' +
    "parse error: unexpected input (2024.bean:7); " +
    "parse error: unexpected input (2024.bean:7); " +
    "parse error: unexpected input (2024.bean:7)";
  const where = { filename: "2024.bean", lineno: 7, lineCount: 3 };

  it("shows each message once", () => {
    expect(describeLedgerRefusal(wouldBreak(parse), words)).toBe(
      'Would break: parse error: unexpected "J" in transaction header (2024.bean:7); parse error: unexpected input (2024.bean:7)',
    );
  });

  it("names the editor's line for a line inside the entry", () => {
    expect(describeLedgerRefusal(wouldBreak(parse), words, { where })).toBe(
      'Would break: parse error: unexpected "J" in transaction header (line 1); parse error: unexpected input (line 1)',
    );
    expect(
      describeLedgerRefusal(
        wouldBreak("Transaction does not balance (2024.bean:9)"),
        words,
        { where },
      ),
    ).toBe("Would break: Transaction does not balance (line 3)");
  });

  // w21/464: the hint was glued on with a bare space.
  it("ends the refusal before the quote hint", () => {
    const draft = '2024-03-05 * "Shop" "Dinner at "Joe\'s""\n';
    const refusal = describeLedgerRefusal(
      wouldBreak("parse errors in main.bean"),
      words,
      { draft },
    );
    expect(refusal).toBe("Would break: parse errors in main.bean. HINT");
    // A message that already ends a sentence is not given a second stop.
    const stopped = describeLedgerRefusal(
      wouldBreak("parse error: bad quote."),
      words,
      { draft },
    );
    expect(stopped).toBe("Would break: parse error: bad quote. HINT");
  });

  it("says near this entry for a line just outside it", () => {
    for (const line of [6, 10, 12]) {
      expect(
        describeLedgerRefusal(
          wouldBreak(`parse error: unexpected input (2024.bean:${line})`),
          words,
          { where },
        ),
      ).toBe("Would break: parse error: unexpected input (near this entry)");
    }
  });

  // w21/619: a far-away balance assertion, or another file, was "near this
  // entry", and since w21/507 its real location appeared nowhere.
  it("keeps the location of a line far from the entry or in another file", () => {
    expect(
      describeLedgerRefusal(
        wouldBreak("Balance failed for Assets:Cash (2024.bean:87)"),
        words,
        { where },
      ),
    ).toBe("Would break: Balance failed for Assets:Cash (2024.bean:87)");
    expect(
      describeLedgerRefusal(
        wouldBreak("Duplicate open directive (main.bean:7)"),
        words,
        { where },
      ),
    ).toBe("Would break: Duplicate open directive (main.bean:7)");
  });

  it("suggests escaping a quote when the header's quotes do not pair up", () => {
    const hinted = (draft: string) =>
      describeLedgerRefusal(wouldBreak(parse), words, { where, draft }) ?? "";
    expect(
      hinted('2024-03-05 * "Shop" "Dinner at "Joe\'s""\n').endsWith(" HINT"),
    ).toBe(true);
    expect(hinted('2024-03-05 * "Shop" "Dinner\\"\n').endsWith(" HINT")).toBe(
      true,
    );
    expect(
      hinted('2024-03-05 * "Shop" "Dinner at \\"Joe\\""\n').endsWith(" HINT"),
    ).toBe(false);
    // Not for an error that is not a parse error.
    expect(
      describeLedgerRefusal(
        wouldBreak("Transaction does not balance (2024.bean:9)"),
        words,
        { where, draft: '2024-03-05 * "Shop" "x' },
      )!.endsWith("HINT"),
    ).toBe(false);
  });

  it("is what Edit Transaction reports", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs
      .readFileSync(
        path.join(
          __dirname,
          "../../screens/edit-transaction-screen/edit-transaction-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      src.includes("selectOutcomeFailure(outcome,i18n,{draft:content,"),
    ).toBe(true);
  });
});

// w23-routine/447: since w23-routine/087 an edit whose one new error is
// imbalance is refused UNBALANCED, not VALIDATION_FAILED, and Edit Transaction
// showed the server's English with the file's line: "Transaction does not
// balance: residual 0.45 USD (main.bean:95)" over an entry it numbers from 1.
describe("an imbalance refusal", () => {
  const words = {
    t: (key: string, params?: Record<string, string>) =>
      key === "ledgerWouldBreak"
        ? `Would break: ${params?.detail}`
        : key === "ledgerRefusalUnbalanced"
          ? `off by ${params?.residual}`
          : key === "ledgerRefusalLine"
            ? `line ${params?.line}`
            : key === "ledgerRefusalNearEntry"
              ? "near this entry"
              : key,
  };
  const unbalanced = (message: string, residual?: unknown) =>
    Object.assign(new Error(message), {
      graphQLErrors: [
        {
          message,
          extensions: {
            code: "UNBALANCED",
            ...(residual !== undefined && { residual }),
            hint: `residual ${String(residual)}; add a posting or pass allowInvalid: true`,
          },
        },
      ],
    });
  const REPLY = unbalanced(
    "Transaction does not balance: residual 0.45 USD (main.bean:95)",
    "0.45 USD",
  );
  const where = { filename: "main.bean", lineno: 95, lineCount: 3 };

  it("says it in the app's words, at the editor's line", () => {
    const shown = ledgerWriteFailureMessage(REPLY, words, { where });
    expect(shown).toBe("Would break: off by 0.45 USD (line 1)");
    expect(shown?.includes("main.bean:95")).toBe(false);
  });

  it("maps the line as the other refusals do", () => {
    // Below a blank line the server dropped from the top of the draft.
    expect(
      ledgerWriteFailureMessage(
        unbalanced(
          "Transaction does not balance: residual 1 EUR (main.bean:96)",
          "1 EUR",
        ),
        words,
        { where: { ...where, lineCount: 4 }, draft: "\n2026-12-20 *\n  A\n" },
      ),
    ).toBe("Would break: off by 1 EUR (line 3)");
    // Another file keeps its citation.
    expect(
      ledgerWriteFailureMessage(
        unbalanced(
          "Transaction does not balance: residual 1 EUR (2025.bean:4)",
          "1 EUR",
        ),
        words,
        { where },
      ),
    ).toBe("Would break: off by 1 EUR (2025.bean:4)");
  });

  it("names every currency left over", () => {
    expect(
      ledgerWriteFailureMessage(
        unbalanced(
          "Transaction does not balance: residual 0.003 EUR, -1 JPY (main.bean:96)",
          "0.003 EUR, -1 JPY",
        ),
        words,
        { where },
      ),
    ).toBe("Would break: off by 0.003 EUR, -1 JPY (line 2)");
  });

  it("keeps the file's line where no editor numbers the entry", () => {
    expect(ledgerWriteFailureMessage(REPLY, words)).toBe(
      "Would break: off by 0.45 USD (main.bean:95)",
    );
    // A structured add cites no line, and an appended entry has none yet.
    for (const message of [
      "entry 0: Transaction does not balance: residual 5 USD",
      "Transaction does not balance: residual 5 USD (in the entry being added to main.bean)",
    ]) {
      expect(
        ledgerWriteFailureMessage(unbalanced(message, "5 USD"), words, {
          where,
        }),
      ).toBe("Would break: off by 5 USD");
    }
  });

  it("keeps an older server's text, which names no residual apart", () => {
    const message = "Transaction does not balance: residual 0.45 USD";
    for (const residual of [undefined, message, "", 5]) {
      expect(
        ledgerWriteFailureMessage(unbalanced(message, residual), words, {
          where,
        }),
      ).toBe(message);
    }
  });
});

// w21/659: the ledger's entry-token refusal reached the screen as English API
// text naming wire fields ("entry 0: postings[0].account … is not a valid
// account") in every language.
describe("ledgerWriteFailureMessage with a token refusal", () => {
  const named = {
    t: (key: string, params?: Record<string, string>) =>
      `${key}(${params?.value ?? ""})`,
  };
  const badInput = (message: string) =>
    Object.assign(new Error(message), {
      graphQLErrors: [{ message, extensions: { code: "BAD_USER_INPUT" } }],
    });

  it("names the value of each kind, not its field", () => {
    const cases: [string, string][] = [
      [
        'entry 0: postings[0].account "Assets:Bank:x y" is not a valid account',
        "ledgerInvalidAccount(Assets:Bank:x y)",
      ],
      [
        'entry 0: postings[1].units.currency "usd" is not a valid currency',
        "ledgerInvalidCurrency(usd)",
      ],
      ['entry 0: tags[0] "旅行" is not a valid tag', "ledgerInvalidTag(旅行)"],
      ['entry 2: links[0] "a b" is not a valid link', "ledgerInvalidLink(a b)"],
      [
        'entry 0: postings[0].flag "%" is not a valid flag: the ledger engine cannot read a "%" flag yet, and would drop the posting; use another flag',
        "ledgerInvalidFlag(%)",
      ],
      [
        'entry 0: flag "\'X" is not a valid transaction flag',
        "ledgerInvalidFlag('X)",
      ],
      [
        'entry 0: account "Assets:\\"Q\\"" is not a valid account',
        'ledgerInvalidAccount(Assets:"Q")',
      ],
    ];
    for (const [message, expected] of cases) {
      expect(ledgerWriteFailureMessage(badInput(message), named)).toBe(
        expected,
      );
    }
  });

  it("shows the generic failure for a kind it has no words for", () => {
    expect(
      ledgerWriteFailureMessage(
        badInput('entry 0: meta.Key "Key" is not a valid metadata key'),
        named,
      ),
    ).toBe(null);
  });

  it("keeps the ledger's text for any other bad input", () => {
    expect(
      ledgerWriteFailureMessage(
        badInput("entry 0: renders as more than one directive"),
        named,
      ),
    ).toBe("entry 0: renders as more than one directive");
  });
});

// w21/620: the server's single-entry check (w23-routine/036) put API wording ("newContent
// must be one dated directive", "use updateLedgerFiles") on the Edit banner.
describe("ledgerWriteFailureMessage with a single-entry refusal", () => {
  const keyed = { t: (key: string) => key };
  const badInput = (message: string) =>
    Object.assign(new Error(message), {
      graphQLErrors: [{ message, extensions: { code: "BAD_USER_INPUT" } }],
    });

  it("is the app's own copy, without API names", () => {
    const cases: [string, string][] = [
      [
        "newContent must be one dated directive: Assets:Cash -23.50 USD",
        "ledgerEntryIndent",
      ],
      [
        "newContent holds 2 entries; edit them one at a time or use updateLedgerFiles",
        "ledgerEntryOneAtATime",
      ],
      [
        "newContent holds no entry; remove the entry with deleteEntrySource instead",
        "editTransactionEmpty",
      ],
      // w21/814: an indented date line is not an empty entry.
      [
        `newContent's date line is indented; a dated directive starts at column zero: 2026-10-20 * "Qa20261020 Cafe" "Lunch"`,
        "ledgerEntryDateIndented",
      ],
      [
        '`option` configures the ledger and is not an entry; change it with updateLedgerFiles: option "title" "x"',
        "ledgerEntryNotAnEntry",
      ],
    ];
    for (const [message, expected] of cases) {
      expect(ledgerWriteFailureMessage(badInput(message), keyed)).toBe(
        expected,
      );
    }
  });

  // w23-routine/343: a pad's editor has no Delete to point an empty edit to.
  it("says an emptied entry in the editor's own words", () => {
    const empty = badInput(
      "newContent holds no entry; remove the entry with deleteEntrySource instead",
    );
    expect(
      ledgerWriteFailureMessage(empty, keyed, { emptyKey: "editEntryEmpty" }),
    ).toBe("editEntryEmpty");
    // Only that refusal: the others keep their own copy.
    expect(
      ledgerWriteFailureMessage(
        badInput(
          "newContent holds 2 entries; edit them one at a time or use updateLedgerFiles",
        ),
        keyed,
        { emptyKey: "editEntryEmpty" },
      ),
    ).toBe("ledgerEntryOneAtATime");
  });

  // w31-routine/110: an entry dated 2026/08/25 keeps its spelling in an edit. It read
  // as the indent refusal, though the postings were indented.
  it("names the dashed date for an edit that keeps another spelling", () => {
    const words = {
      t: (key: string, params?: Record<string, string>) =>
        `${key} ${JSON.stringify(params ?? {})}`,
    };
    for (const [written, dashed] of [
      ["2026/08/25", "2026-08-25"],
      ["2026-8-5", "2026-08-05"],
    ]) {
      expect(
        ledgerWriteFailureMessage(
          badInput(
            `newContent dates its entry ${written}; an entry edit takes YYYY-MM-DD: write ${written} as ${dashed}`,
          ),
          words,
        ),
      ).toBe(`ledgerEntryDashedDate {"date":"${dashed}"}`);
    }
  });

  // The ledger refuses a new control character outright, in server English
  // naming the field (w21/816). Entry Context maps it to its own copy; the
  // Edit banner here showed the raw text.
  it("names a refused control character in the app's words", () => {
    const words = {
      t: (key: string, params?: Record<string, string>) =>
        `${key} ${JSON.stringify(params ?? {})}`,
    };
    for (const [message, code] of [
      [
        "newContent contains the control character U+001B, which the ledger cannot store as text",
        "U+001B",
      ],
      [
        "entry 0: narration contains the control character U+0000, which the ledger cannot store as text",
        "U+0000",
      ],
    ]) {
      expect(ledgerWriteFailureMessage(badInput(message), words)).toBe(
        `ledgerEntryControlCharacter {"code":"${code}"}`,
      );
    }
  });

  it("leaves other bad input as the server wrote it", () => {
    expect(
      ledgerWriteFailureMessage(badInput("limit must be positive"), keyed),
    ).toBe("limit must be positive");
  });
});

// The chain's order is the copy: each rule below pins one precedence the
// next edit must keep.
describe("ledgerWriteFailureMessage precedence", () => {
  const words = { t: (key: string) => key };
  const coded = (message: string, codes: string[]) =>
    Object.assign(new Error(message), {
      graphQLErrors: codes.map((code) => ({ message, extensions: { code } })),
    });
  const withRefusal = (error: Error) =>
    Object.assign(error, {
      graphQLErrors: [
        {
          message: "Validation failed",
          extensions: {
            code: "VALIDATION_FAILED",
            field: "entries",
            newLedgerErrors: DUPLICATE_OPEN,
          },
        },
        ...((error as unknown as { graphQLErrors: unknown[] }).graphQLErrors ??
          []),
      ],
    });

  it("reads a would-break refusal before any code copy", () => {
    const detail = {
      t: (key: string, params?: Record<string, string>) =>
        key === "ledgerWouldBreak" ? `Would break: ${params?.detail}` : key,
    };
    for (const codes of [["RATE_LIMITED"], ["SERVICE_UNAVAILABLE"]]) {
      expect(
        ledgerWriteFailureMessage(withRefusal(coded("x", codes)), detail),
      ).toBe(`Would break: ${DUPLICATE_OPEN}`);
    }
  });

  it("reads the owner's limit before the refusal", () => {
    const atLimit = withRefusal(new Error("Ledger limit reached"));
    atLimit.graphQLErrors.push({
      message: "Ledger limit reached",
      extensions: {
        code: "RESOURCE_LIMIT_REACHED",
        limitOwner: "LEDGER_OWNER",
        limit: 1000,
      },
    });
    expect(ledgerWriteFailureMessage(atLimit, words)).toBe(
      "ledgerOwnerLimitReached",
    );
  });

  it("names a token refusal before a 5xx copy", () => {
    const named = {
      t: (key: string, params?: Record<string, string>) =>
        `${key}(${params?.value ?? ""})`,
    };
    expect(
      ledgerWriteFailureMessage(
        coded(
          'entry 0: postings[0].account "Assets:Cash" is not a valid account',
          ["BAD_USER_INPUT", "SERVICE_UNAVAILABLE"],
        ),
        named,
      ),
    ).toBe("ledgerInvalidAccount(Assets:Cash)");
  });

  it("names rate limiting before the transport copy", () => {
    expect(
      ledgerWriteFailureMessage(
        Object.assign(coded("Too many requests", ["RATE_LIMITED"]), {
          networkError: new Error("Network request failed"),
        }),
        words,
      ),
    ).toBe("ledgerWriteRateLimited");
  });

  it("keeps a maybe-saved write unconfirmed even when it looks pre-send", () => {
    const maybe = new Error("OAuth refresh failed");
    maybe.name = "EntryWriteMaybeSavedError";
    expect(ledgerWriteFailureMessage(maybe, words)).toBe(
      "ledgerWriteUnconfirmed",
    );
  });

  it("says a delete is unconfirmed when a response came back, even unsent", () => {
    expect(
      ledgerWriteFailureMessage(
        Object.assign(new Error("Response not successful"), {
          networkError: new Error("Received status code 502"),
        }),
        words,
        undefined,
        "delete-unsent",
      ),
    ).toBe("ledgerDeleteUnconfirmed");
  });

  it("leaves a ledger validation with no text to the screen", () => {
    expect(ledgerWriteFailureMessage(coded("", ["UNBALANCED"]), words)).toBe(
      null,
    );
  });
});

// w21/935: every offline delete said "The server didn't confirm the save".
describe("ledgerWriteFailureMessage for a delete", () => {
  const offline = new Error("Network request failed");

  it("says the delete, never the save, when the connection drops after it went out", () => {
    expect(ledgerWriteFailureMessage(offline, i18n, undefined, "delete")).toBe(
      "ledgerDeleteUnconfirmed",
    );
    expect(
      ledgerWriteFailureMessage(
        Object.assign(new Error("Response not successful"), {
          networkError: new Error("Received status code 502"),
        }),
        i18n,
        undefined,
        "delete",
      ),
    ).toBe("ledgerDeleteUnconfirmed");
  });

  it("says nothing was deleted when it failed before the request went out", () => {
    expect(
      ledgerWriteFailureMessage(offline, i18n, undefined, "delete-unsent"),
    ).toBe("ledgerDeleteOffline");
  });

  it("keeps the save wording for a save", () => {
    expect(ledgerWriteFailureMessage(offline, i18n)).toBe(
      "ledgerWriteUnconfirmed",
    );
  });

  it("is worded for a delete in every language", () => {
    const { en } = require("../../translations/en");
    expect(en.ledgerDeleteOffline).toBe("You're offline. Nothing was deleted.");
    expect(en.ledgerDeleteUnconfirmed.includes("save")).toBe(false);
  });

  it("is what the budget, transaction and file deletes ask for", () => {
    const fs = require("fs");
    const path = require("path");
    const read = (...parts: string[]) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
        .replace(/\s+/g, "");
    expect(
      read(
        "screens",
        "budget-screen",
        "hooks",
        "use-delete-budget-entry.ts",
      ).includes('sent?"delete":"delete-unsent"'),
    ).toBe(true);
    expect(
      read(
        "screens",
        "transaction-detail-screen",
        "transaction-detail-screen.tsx",
      ).includes(
        'ledgerWriteFailureMessage(e,i18n,{anyway:"delete"},"delete")',
      ),
    ).toBe(true);
    expect(
      read("screens", "ledger-file-browser-screen", "index.tsx").includes(
        'ledgerWriteFailureMessage(deleteError,{t},undefined,"delete",)',
      ),
    ).toBe(true);
  });
});

// w21/939: the server drops a draft's leading blank lines before it validates,
// so its line numbers start that far above the editor's.
describe("describeLedgerRefusal for a draft with leading blank lines", () => {
  const words = {
    t: (key: string, params?: Record<string, string>) =>
      key === "ledgerRefusalLine"
        ? `line ${params?.line}`
        : key === "ledgerWouldBreak"
          ? `Would break: ${params?.detail}`
          : key,
  };
  const where = { filename: "main.bean", lineno: 3, lineCount: 6 };

  it("maps the entry's first line to the editor line it is on", () => {
    // The entry's header is on line 3 of the editor after two blank lines.
    const draft =
      '\n\n2026-10-20 * "Cafe"\n  Expenses:Food  6.00 USD\n  Assets:Cash  -5.00 USD';
    expect(
      describeLedgerRefusal(
        wouldBreak("Transaction does not balance (main.bean:3)"),
        words,
        { where: { ...where, lineCount: draft.split("\n").length }, draft },
      ),
    ).toBe("Would break: Transaction does not balance (line 3)");
  });

  it("is unchanged for a draft with none", () => {
    const draft = '2026-10-20 * "Cafe"\n  Expenses:Food  6.00 USD';
    expect(
      describeLedgerRefusal(
        wouldBreak("Transaction does not balance (main.bean:3)"),
        words,
        { where: { ...where, lineCount: 2 }, draft },
      ),
    ).toBe("Would break: Transaction does not balance (line 1)");
  });

  it("still sees an unbalanced quote in the header after blank lines", () => {
    const draft = '\n\n2026-10-20 * "Joe"s"\n  Expenses:Food  5 USD';
    const message = describeLedgerRefusal(
      wouldBreak("parse error: unexpected input (main.bean:3)"),
      words,
      { where: { ...where, lineCount: 4 }, draft },
    );
    expect(message?.includes("ledgerRefusalQuoteHint")).toBe(true);
  });
});
