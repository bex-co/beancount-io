import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * An `open` after a close makes the account active again (w23-routine/538).
 * The engine is stubbed (WASM-free) with the errors it reports: it reads the
 * account closed from its first close on. What the real engine and Beancount
 * make of such ledgers is in `scripts/kept-behaviour.ts`.
 */
type Entry = [date: string, type: "open" | "close", account?: string];
const COFFEE = "Expenses:Coffee";

const entries = (...changes: Entry[]): DirectiveJson[] =>
  changes.map(([date, type, account = COFFEE]) =>
    type === "open"
      ? { type, date, account, currencies: [] }
      : { type, date, account },
  );
const error = (code: string, message: string) =>
  ({ code, message, phase: "validate", severity: "error" }) as BeancountError;

const openedTwice = (account = COFFEE) =>
  error("E1002", `Account ${account} is already open (opened on 2026-01-01)`);
const posting = (date: string, account = COFFEE) =>
  error(
    "E1003",
    `Posting to inactive account ${account} on ${date} (closed on 2026-06-30)`,
  );
const pad = (side: "target" | "source", date: string) =>
  error(
    "E1003",
    `Pad ${side} account ${COFFEE} is inactive on ${date} (closed on 2026-06-30)`,
  );

const REOPENED = entries(
  ["2026-01-01", "open"],
  ["2026-06-30", "close"],
  ["2026-09-01", "open"],
);

let mockLedger: { directives: DirectiveJson[]; errors: BeancountError[] };
let mockRuns = 0;

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (_files: FileMap) => {
        const { directives, errors } = mockLedger;
        mockRuns += 1;
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

import { toBeancountErrorsPublic } from "@/features/ledger/service/ledger-data-mappers";
import { newLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { withoutErrorsOnReopened } from "@/foundation/rustledger/active-accounts";
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

describe("an account opened again after its close", () => {
  const kept = (directives: DirectiveJson[], ...errors: BeancountError[]) =>
    withoutErrorsOnReopened([openedTwice(), ...errors], directives)
      .slice(1)
      .map(({ message }) => /\d{4}-\d\d-\d\d/u.exec(message)?.[0]);

  it("takes postings and pads from the day of the second open", () => {
    expect(
      kept(
        REOPENED,
        posting("2026-09-01"),
        posting("2026-09-15"),
        pad("target", "2026-09-10"),
        pad("source", "2026-09-10"),
      ),
    ).toEqual([]);
  });

  it("takes none between the close and that open", () => {
    expect(
      kept(
        REOPENED,
        posting("2026-07-01"),
        pad("target", "2026-07-10"),
        pad("source", "2026-08-31"),
      ),
    ).toEqual(["2026-07-01", "2026-07-10", "2026-08-31"]);
  });

  it("takes none after a second close, but still on its day", () => {
    const closedAgain = [...REOPENED, ...entries(["2026-10-01", "close"])];
    expect(
      kept(
        closedAgain,
        posting("2026-09-15"),
        posting("2026-10-01"),
        posting("2026-10-02"),
      ),
    ).toEqual(["2026-10-02"]);
    // Whatever order the entries are listed in.
    expect(kept(closedAgain.reverse(), posting("2026-10-02"))).toEqual([
      "2026-10-02",
    ]);
  });

  // A day's opens come before its closes.
  it("stays closed when the second open is on the day of the close", () => {
    expect(
      kept(
        entries(
          ["2026-01-01", "open"],
          ["2026-06-30", "close"],
          ["2026-06-30", "open"],
        ),
        posting("2026-07-01"),
      ),
    ).toEqual(["2026-07-01"]);
  });

  it("leaves the other errors, and those of other accounts", () => {
    const errors = [
      error("E2001", `Balance failed for ${COFFEE}: expected 1 USD, got 2 USD`),
      openedTwice(),
      error("E1003", `Account ${COFFEE} already closed`),
      posting("2026-09-15", "Expenses:Tea"),
      posting("2026-09-15", `${COFFEE}:Beans`),
    ];
    expect(
      withoutErrorsOnReopened(
        errors,
        REOPENED.concat(
          entries(
            ["2026-01-01", "open", "Expenses:Tea"],
            ["2026-06-30", "close", "Expenses:Tea"],
          ),
        ),
      ),
    ).toEqual(errors);
  });

  it("costs a ledger without a second open nothing", () => {
    const unread = new Proxy([] as DirectiveJson[], {
      get: () => {
        throw new Error("the entries were read");
      },
    });
    const errors = [posting("2026-07-15")];
    expect(withoutErrorsOnReopened(errors, unread)).toBe(errors);
    expect(() =>
      withoutErrorsOnReopened([openedTwice(), ...errors], unread),
    ).toThrow("the entries were read");
  });
});

describe("a write to an account opened again", () => {
  async function errorsOf(...errors: BeancountError[]) {
    clearLedgerSnapshotCache();
    mockRuns = 0;
    mockLedger = { directives: REOPENED, errors: [openedTwice(), ...errors] };
    const parsed = await parseLedgerFilesInProcess(
      { "main.bean": "" },
      "main.bean",
    );
    expect(mockRuns).toBe(1);
    return toBeancountErrorsPublic(parsed.errors);
  }

  it("adds no error while the account is active, and one while it is not", async () => {
    const before = await errorsOf();
    expect(before.map(({ code }) => code)).toEqual(["E1002"]);
    expect(
      newLedgerErrors(before, await errorsOf(posting("2026-12-25"))),
    ).toEqual([]);
    expect(
      newLedgerErrors(before, await errorsOf(posting("2026-07-15"))),
    ).toMatchObject([{ message: posting("2026-07-15").message }]);
  });
});
