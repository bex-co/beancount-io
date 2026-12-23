import fs from "fs";
import path from "path";
import { getFormatDate } from "../../../../common/format-util";
import {
  MAX_PATTERN_LENGTH,
  patternRefusal,
} from "../../../../common/pattern-complexity";
import { foldWidth } from "../../../../common/width-fold";
import { makeAccountMatcher } from "../account-matcher";
import {
  countActiveFilters,
  formatTimeFilter,
  isDateRangeValid,
  calendarMonthsStart,
  resolveDateRange,
  selectFiltersForLedger,
  toFilterQuery,
} from "../select-filter-query";
import {
  NO_FILTERS,
  type ScopedTransactionFilters,
  type TransactionFilters,
} from "../types";

// Local noon keeps the date the same no matter the runner's timezone.
const TODAY = new Date(2026, 6, 22, 12);

const filters = (
  overrides: Partial<TransactionFilters>,
): TransactionFilters => ({
  ...NO_FILTERS,
  ...overrides,
});

describe("resolveDateRange", () => {
  it("returns null for the unbounded range", () => {
    expect(resolveDateRange(NO_FILTERS, TODAY)).toBe(null);
  });

  // w21/646: the label names the same window as on Reports: whole calendar
  // months through today, not a rolling 30 or 90 days.
  it("covers this calendar month for 1M", () => {
    expect(resolveDateRange(filters({ range: "1M" }), TODAY)).toEqual({
      start: "2026-07-01",
      end: "2026-07-22",
    });
  });

  it("covers the last three calendar months for 3M", () => {
    expect(resolveDateRange(filters({ range: "3M" }), TODAY)).toEqual({
      start: "2026-05-01",
      end: "2026-07-22",
    });
  });

  it("keeps last month's days out of 1M (Food $60, not $100)", () => {
    const oct22 = new Date(2026, 9, 22, 12);
    expect(resolveDateRange(filters({ range: "1M" }), oct22)?.start).toBe(
      "2026-10-01",
    );
    expect(resolveDateRange(filters({ range: "3M" }), oct22)?.start).toBe(
      "2026-08-01",
    );
  });

  it("crosses the year boundary", () => {
    const feb = new Date(2026, 1, 10, 12);
    expect(resolveDateRange(filters({ range: "3M" }), feb)?.start).toBe(
      "2025-12-01",
    );
  });

  it("starts YTD on January 1st", () => {
    expect(resolveDateRange(filters({ range: "YTD" }), TODAY)).toEqual({
      start: "2026-01-01",
      end: "2026-07-22",
    });
  });

  it("returns the stored pair for a custom range", () => {
    const custom = filters({
      range: "custom",
      startDate: "2025-01-01",
      endDate: "2025-03-31",
    });
    expect(resolveDateRange(custom, TODAY)).toEqual({
      start: "2025-01-01",
      end: "2025-03-31",
    });
  });

  it("returns null when a custom range is missing an end", () => {
    const halfFilled = filters({ range: "custom", startDate: "2025-01-01" });
    expect(resolveDateRange(halfFilled, TODAY)).toBe(null);
  });

  it("returns null when a custom range is missing a start", () => {
    const halfFilled = filters({ range: "custom", endDate: "2025-03-31" });
    expect(resolveDateRange(halfFilled, TODAY)).toBe(null);
  });

  it("accepts a single-day custom range", () => {
    const sameDay = filters({
      range: "custom",
      startDate: "2026-09-10",
      endDate: "2026-09-10",
    });
    expect(resolveDateRange(sameDay, TODAY)).toEqual({
      start: "2026-09-10",
      end: "2026-09-10",
    });
  });

  it("never serializes a reversed custom range", () => {
    // The backend answers `Failed to parse date: 2026-10-10 - 2026-09-10` and
    // replaces the journal with an error, so nothing may reach it.
    const reversed = filters({
      range: "custom",
      startDate: "2026-10-10",
      endDate: "2026-09-10",
    });
    expect(resolveDateRange(reversed, TODAY)).toBe(null);
  });

  it("does not swap the ends of a reversed range", () => {
    const reversed = filters({
      range: "custom",
      startDate: "2026-10-10",
      endDate: "2026-09-10",
    });
    expect(toFilterQuery(reversed, TODAY).time).toBe(undefined);
  });
});

describe("isDateRangeValid", () => {
  it("accepts an increasing custom range", () => {
    expect(
      isDateRangeValid(
        filters({
          range: "custom",
          startDate: "2026-09-10",
          endDate: "2026-10-10",
        }),
      ),
    ).toBe(true);
  });

  it("accepts a same-day custom range", () => {
    expect(
      isDateRangeValid(
        filters({
          range: "custom",
          startDate: "2026-09-10",
          endDate: "2026-09-10",
        }),
      ),
    ).toBe(true);
  });

  it("rejects a reversed custom range", () => {
    expect(
      isDateRangeValid(
        filters({
          range: "custom",
          startDate: "2026-10-10",
          endDate: "2026-09-10",
        }),
      ),
    ).toBe(false);
  });

  it("rejects a reversal of one day, and of one year", () => {
    expect(
      isDateRangeValid(
        filters({
          range: "custom",
          startDate: "2026-09-11",
          endDate: "2026-09-10",
        }),
      ),
    ).toBe(false);
    expect(
      isDateRangeValid(
        filters({
          range: "custom",
          startDate: "2027-01-01",
          endDate: "2026-12-31",
        }),
      ),
    ).toBe(false);
  });

  it("treats a half-filled custom range as valid — it just filters nothing", () => {
    expect(
      isDateRangeValid(filters({ range: "custom", startDate: "2026-09-10" })),
    ).toBe(true);
    expect(
      isDateRangeValid(filters({ range: "custom", endDate: "2026-09-10" })),
    ).toBe(true);
  });

  it("accepts every computed range, whatever stale custom dates remain", () => {
    for (const range of ["all", "1M", "3M", "YTD"] as const) {
      expect(
        isDateRangeValid(
          filters({ range, startDate: "2026-10-10", endDate: "2026-09-10" }),
        ),
      ).toBe(true);
    }
  });
});

describe("formatTimeFilter", () => {
  it("writes the Fava range expression", () => {
    expect(formatTimeFilter({ start: "2026-01-01", end: "2026-07-22" })).toBe(
      "2026-01-01 - 2026-07-22",
    );
  });
});

describe("toFilterQuery", () => {
  it("omits every field when nothing is filtered", () => {
    expect(toFilterQuery(NO_FILTERS, TODAY)).toEqual({});
  });

  it("passes selected statuses as transaction subtypes", () => {
    const query = toFilterQuery(
      filters({ statuses: ["pending", "other"] }),
      TODAY,
    );
    expect(query.transactionSubtypes).toEqual(["pending", "other"]);
    expect(query.time).toBe(undefined);
  });

  it("passes a resolved range as the time expression", () => {
    expect(toFilterQuery(filters({ range: "YTD" }), TODAY).time).toBe(
      "2026-01-01 - 2026-07-22",
    );
  });

  // w21/959: a path from a root is a whole account and its children; as a bare
  // name the server found it as a run of components anywhere, so Expenses:Travel
  // also returned Assets:Reimbursable:Expenses:Travel.
  it("anchors a picked path from a root to that account and its children", () => {
    const query = toFilterQuery(
      filters({ account: "Assets:Bank:Checking" }),
      TODAY,
    );
    expect(query.account).toBe("^Assets:Bank:Checking(:|$)");
    const pattern = new RegExp(query.account!, "i");
    expect(pattern.test("Assets:Bank:Checking")).toBe(true);
    expect(pattern.test("Assets:Bank:Checking:Joint")).toBe(true);
    expect(pattern.test("Liabilities:Assets:Bank:Checking")).toBe(false);
    expect(pattern.test("Assets:Bank:Checking-Old")).toBe(false);
  });

  // w31-routine/481: a trailing colon is already the component boundary, so
  // the anchored pattern drops its `(:|$)` suffix and selects the parent's
  // sub-accounts, as the ledger reads the plain name.
  it("anchors a trailing-colon path to its sub-accounts", () => {
    const query = toFilterQuery(filters({ account: "Assets:Bank:" }), TODAY);
    expect(query.account).toBe("^Assets:Bank:");
    const pattern = new RegExp(query.account!, "i");
    expect(pattern.test("Assets:Bank:Checking")).toBe(true);
    expect(pattern.test("Assets:Bank")).toBe(false);
  });

  it("keeps a full-width trailing colon in a journal link in step with local matching", () => {
    const account = "Assets:Bank：";
    const query = toFilterQuery(filters({ account }), TODAY);
    const pattern = new RegExp(foldWidth(query.account!), "i");
    const matches = makeAccountMatcher(account);
    expect(matches("Assets:Bank:Checking")).toBe(true);
    expect(pattern.test("Assets:Bank:Checking")).toBe(true);
    expect(pattern.test("Assets:Bank")).toBe(false);
  });

  // w23-routine/455: the ledger folds ß and ẞ to ss in a plain value but not in
  // a regex, so the anchored path found only the spelling that was typed.
  it("selects every spelling of ß and ss, as the row matcher does", () => {
    const accounts = [
      "Expenses:Straße",
      "Expenses:STRAẞE",
      "Expenses:Strasse",
      "Expenses:Straße:Bus",
      "Expenses:Strassen",
      "Assets:Reimbursable:Expenses:Straße",
    ];
    for (const account of [
      "Expenses:Strasse",
      "Expenses:Straße",
      "Expenses:STRASSE",
      "Expenses:STRAẞE",
    ]) {
      const query = toFilterQuery(filters({ account }), TODAY);
      const pattern = new RegExp(query.account!, "i");
      const selected = accounts.filter((name) => pattern.test(name));
      expect(selected).toEqual(accounts.slice(0, 4));
      expect(selected).toEqual(accounts.filter(makeAccountMatcher(account)));
    }
  });

  it("lists the ß spellings in names only, never in the root", () => {
    expect(
      toFilterQuery(filters({ account: "Assets:Sparkasse:" }), TODAY).account,
    ).toBe("^Assets:Sparka(?:ss|[ßẞ])e:");
  });

  it("keeps the typed spelling when listing ß would pass the length limit", () => {
    const longest = `Expenses:Strasse:${"a".repeat(224)}`;
    const listed = toFilterQuery(filters({ account: longest }), TODAY).account!;
    expect(listed.startsWith("^Expenses:Stra(?:ss|[ßẞ])e:")).toBe(true);
    expect([...listed].length).toBe(MAX_PATTERN_LENGTH);
    expect(patternRefusal(listed, "i", listed)).toBe(undefined);

    const account = `${longest}a`;
    expect(toFilterQuery(filters({ account }), TODAY).account).toBe(
      `^${account}(:|$)`,
    );
  });

  it("honours a renamed root", () => {
    expect(
      toFilterQuery(filters({ account: "Gastos:Comida" }), TODAY, {
        expenses: "Gastos",
      }).account,
    ).toBe("^Gastos:Comida(:|$)");
  });

  // w21/983: a dashboard link carries the server's own regex syntax; escaping
  // and anchoring it matched no account.
  it("passes a pattern from a link through untouched", () => {
    for (const account of [
      "Expenses:Food.*",
      "Expenses:Food|Expenses:Rent",
      "^Expenses:(Food|Rent)",
      "Expenses:Food+Drink",
    ]) {
      expect(toFilterQuery(filters({ account }), TODAY).account).toBe(account);
    }
  });

  it("leaves a bare component, as a link carries it, the looser match", () => {
    expect(toFilterQuery(filters({ account: "Food" }), TODAY).account).toBe(
      "Food",
    );
    expect(
      toFilterQuery(filters({ account: "Food:Groceries" }), TODAY).account,
    ).toBe("Food:Groceries");
  });

  it("combines every filter group", () => {
    const query = toFilterQuery(
      filters({
        statuses: ["cleared"],
        range: "custom",
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        account: "Expenses:Food",
      }),
      TODAY,
    );
    expect(query).toEqual({
      transactionSubtypes: ["cleared"],
      time: "2026-01-01 - 2026-01-31",
      account: "^Expenses:Food(:|$)",
    });
  });
});

describe("countActiveFilters", () => {
  it("counts nothing for the empty state", () => {
    expect(countActiveFilters(NO_FILTERS, TODAY)).toBe(0);
  });

  it("counts one per active group", () => {
    const all = filters({
      statuses: ["cleared"],
      range: "1M",
      account: "Assets:Cash",
    });
    expect(countActiveFilters(all, TODAY)).toBe(3);
  });

  it("ignores a custom range that cannot be resolved", () => {
    const halfFilled = filters({ range: "custom", endDate: "2026-01-31" });
    expect(countActiveFilters(halfFilled, TODAY)).toBe(0);
  });
});

describe("selectFiltersForLedger (w?/note-115 cross-ledger filter leak)", () => {
  // The bug: one module-level filter var with no ledger identity. Picking an
  // account filter in ledger A and then switching to ledger B kept querying B's
  // journal with A's account, which matches nothing — the journal read as empty.
  const applied = (ledgerId: string | null): ScopedTransactionFilters => ({
    ledgerId,
    filters: filters({ account: "Assets:A:Cash", statuses: ["cleared"] }),
  });

  it("keeps the filters while the owning ledger stays selected", () => {
    expect(selectFiltersForLedger(applied("alice/a"), "alice/a")).toEqual(
      filters({ account: "Assets:A:Cash", statuses: ["cleared"] }),
    );
  });

  it("drops another ledger's filters after a switch with the tab mounted", () => {
    // The tab re-reads the var on every render, so the switch is visible at once.
    expect(selectFiltersForLedger(applied("alice/a"), "alice/b")).toBe(
      NO_FILTERS,
    );
  });

  it("drops them when the switch happened while the tab was unmounted", () => {
    // Nothing cleared the var — the next mount resolves it against the new
    // ledger, which is why the check lives at read time and not at write time.
    const stored = applied("alice/a");
    expect(selectFiltersForLedger(stored, "alice/b")).toBe(NO_FILTERS);
    // And back again: the stored owner is untouched, so returning restores it.
    expect(selectFiltersForLedger(stored, "alice/a")).toBe(stored.filters);
  });

  it("treats same-ledger navigation as no change", () => {
    const stored = applied("alice/a");
    // Repeated reads (push to a detail screen and back) keep the same object.
    expect(selectFiltersForLedger(stored, "alice/a")).toBe(stored.filters);
    expect(selectFiltersForLedger(stored, "alice/a")).toBe(stored.filters);
  });

  it("drops unowned filters and handles a missing selection", () => {
    expect(selectFiltersForLedger(applied(null), "alice/a")).toBe(NO_FILTERS);
    expect(selectFiltersForLedger(applied("alice/a"), null)).toBe(NO_FILTERS);
    expect(selectFiltersForLedger(applied("alice/a"), undefined)).toBe(
      NO_FILTERS,
    );
  });

  it("never yields an account for a mismatched ledger's query", () => {
    const resolved = selectFiltersForLedger(applied("alice/a"), "alice/b");
    expect(toFilterQuery(resolved, TODAY)).toEqual({});
  });
});

describe("transactionFiltersVar readers", () => {
  // Guardrail: the ledger check is only worth anything if every reader goes
  // through it. A new screen folding the raw var into a query would reintroduce
  // note 115, so the read sites are checked at the source level.
  const srcDir = path.join(__dirname, "..", "..", "..", "..");

  const collect = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collect(full));
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
        out.push(full);
    }
    return out;
  };

  it("every reader resolves the var against the selected ledger", () => {
    const offenders = collect(srcDir)
      .filter((file) => {
        const source = fs.readFileSync(file, "utf8");
        // The var's own module declares it; everyone else must scope it.
        if (!/transactionFiltersVar/.test(source)) return false;
        if (file.endsWith(path.join("filters", "var.ts"))) return false;
        return !/selectFiltersForLedger/.test(source);
      })
      .map((file) => path.relative(srcDir, file));

    expect(offenders.join(", ")).toBe("");
  });
});

// w21/067, w21/646: the Custom seed is the 1M pill's window, so 31 March seeds
// 1 March (not 3 March from an unclamped setMonth).
describe("the Custom range seed", () => {
  it("starts on the first of the current month", () => {
    const seed = (y: number, m: number, d: number) =>
      getFormatDate(calendarMonthsStart(new Date(y, m, d, 12), 1));
    expect(seed(2026, 2, 31)).toBe("2026-03-01");
    expect(seed(2026, 4, 31)).toBe("2026-05-01");
    expect(seed(2026, 11, 31)).toBe("2026-12-01");
    expect(seed(2026, 9, 1)).toBe("2026-10-01");
  });

  it("is what the filter screen seeds Custom with", () => {
    const source = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "..",
        "transaction-filters-screen",
        "transaction-filters-screen.tsx",
      ),
      "utf8",
    );
    expect(
      source
        .replace(/\s+/g, " ")
        .includes(
          "startDate: prev.startDate ?? getFormatDate(calendarMonthsStart(today, 1)),",
        ),
    ).toBe(true);
    expect(source.includes("setMonth(")).toBe(false);
  });
});

// w21/306: all three status chips match every transaction, so they filter
// nothing.
describe("selecting every status", () => {
  const all = filters({ statuses: ["cleared", "pending", "other"] });

  it("sends no subtype filter and counts as no filter", () => {
    expect(toFilterQuery(all, TODAY)).toEqual({});
    expect(countActiveFilters(all, TODAY)).toBe(0);
  });

  it("in any order", () => {
    const shuffled = filters({ statuses: ["other", "cleared", "pending"] });
    expect(toFilterQuery(shuffled, TODAY)).toEqual({});
    expect(countActiveFilters(shuffled, TODAY)).toBe(0);
  });

  it("still filters when only some are selected", () => {
    const some = filters({ statuses: ["cleared", "pending"] });
    expect(toFilterQuery(some, TODAY)).toEqual({
      transactionSubtypes: ["cleared", "pending"],
    });
    expect(countActiveFilters(some, TODAY)).toBe(1);
  });

  it("keeps the other filters when every status is on", () => {
    const both = filters({
      statuses: ["cleared", "pending", "other"],
      range: "1M",
      account: "Assets:Cash",
    });
    expect(Object.keys(toFilterQuery(both, TODAY)).sort()).toEqual([
      "account",
      "time",
    ]);
    expect(countActiveFilters(both, TODAY)).toBe(2);
  });
});

// w21/307: an end of 9999-12-31 passed validation, but the server asks for the
// day after it (year 10000), fails to parse it and takes the whole journal.
describe("the last day a custom window may reach", () => {
  const custom = (startDate: string, endDate: string) =>
    filters({ range: "custom", startDate, endDate });

  it("never sends 9999-12-31", () => {
    expect(toFilterQuery(custom("2026-01-01", "9999-12-31"), TODAY).time).toBe(
      "2026-01-01 - 9999-12-30",
    );
    expect(resolveDateRange(custom("9999-12-31", "9999-12-31"), TODAY)).toEqual(
      { start: "9999-12-30", end: "9999-12-30" },
    );
  });

  it("leaves an ordinary or far-future window as it is", () => {
    expect(toFilterQuery(custom("2026-01-01", "2030-12-31"), TODAY).time).toBe(
      "2026-01-01 - 2030-12-31",
    );
    expect(toFilterQuery(custom("2026-01-01", "9999-12-30"), TODAY).time).toBe(
      "2026-01-01 - 9999-12-30",
    );
  });

  it("caps the picker at the same day", () => {
    const sheet = fs
      .readFileSync(
        path.join(
          __dirname,
          "..",
          "..",
          "..",
          "transaction-filters-screen",
          "transaction-filters-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(sheet.includes("maximumDate={MAX_FILTER_DATE}")).toBe(true);
    expect(
      sheet.includes("constMAX_FILTER_DATE=parseFormatDate(MAX_FILTER_DAY);"),
    ).toBe(true);
  });
});
