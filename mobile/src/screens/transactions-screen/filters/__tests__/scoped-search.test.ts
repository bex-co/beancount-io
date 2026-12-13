import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as apollo from "@apollo/client";
import * as ledgerOwnerRename from "../../../../common/ledger-owner-rename";
import * as filterTypes from "../types";
import {
  searchFilterForLedger,
  searchForLedger,
  type ScopedSearch,
} from "../scoped-search";
import { toWordsSearchFilter } from "../../utils/plain-search-filter";

// w21/786: a journal link replaced the filters and kept the search typed
// before it, so the linked account and month could read "No transactions
// match". The tab needs the native runtime; its wiring is checked on the
// source.
describe("searchForLedger", () => {
  const typed = { ledgerId: "alice/books", text: "cafe", reset: 0 };

  it("keeps the search on its ledger until a link resets it", () => {
    expect(searchForLedger(typed, "alice/books", 0)).toBe("cafe");
    expect(searchForLedger(typed, "alice/books", 1)).toBe("");
    expect(searchForLedger(typed, "alice/other", 0)).toBe("");
  });

  it("keeps a search typed after the link", () => {
    expect(searchForLedger({ ...typed, reset: 1 }, "alice/books", 1)).toBe(
      "cafe",
    );
  });

  it("is empty before anything is typed", () => {
    expect(searchForLedger(null, "alice/books", 0)).toBe("");
    expect(searchForLedger(null, "alice/books", 3)).toBe("");
  });
});

// w23-routine/347: a transaction's `#tag` and `^link` chips did nothing, and
// the search they needed was the tab's own state, which no other screen
// could set.
describe("a search opened from outside the tab", () => {
  const opened = { ledgerId: "alice/books", text: "^trip-booking", reset: 1 };

  it("replaces what was typed before it", () => {
    const before = { ledgerId: "alice/books", text: "cafe", reset: 0 };
    expect(searchForLedger(before, "alice/books", 1, opened)).toBe(
      "^trip-booking",
    );
    expect(searchForLedger(null, "alice/books", 1, opened)).toBe(
      "^trip-booking",
    );
  });

  it("gives way to what is typed after it, an emptied box included", () => {
    expect(
      searchForLedger(
        { ledgerId: "alice/books", text: "", reset: 1 },
        "alice/books",
        1,
        opened,
      ),
    ).toBe("");
    expect(
      searchForLedger(
        { ledgerId: "alice/books", text: "^trip", reset: 1 },
        "alice/books",
        1,
        opened,
      ),
    ).toBe("^trip");
  });

  it("stays on its ledger", () => {
    expect(searchForLedger(null, "alice/other", 1, opened)).toBe("");
    expect(
      searchForLedger(
        { ledgerId: "alice/other", text: "rent", reset: 1 },
        "alice/other",
        1,
        opened,
      ),
    ).toBe("rent");
  });

  it("is dropped by a later reset, such as a journal link's", () => {
    expect(searchForLedger(null, "alice/books", 2, opened)).toBe("");
  });
});

/** The real `var.ts`, with its `@/` import resolved for this runner. */
function loadVars(): typeof import("../var") {
  const deps: Record<string, unknown> = {
    "@apollo/client": apollo,
    "@/common/ledger-owner-rename": ledgerOwnerRename,
    "./types": filterTypes,
  };
  const { outputText } = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "var.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  );
  const exports = {};
  vm.runInThisContext(`(function (exports, require) {${outputText}\n})`)(
    exports,
    (id: string) => {
      if (!(id in deps)) throw new Error(`Unexpected dependency: ${id}`);
      return deps[id];
    },
  );
  return exports as typeof import("../var");
}

describe("setTransactionSearchForLedger", () => {
  const books = "alice/books";
  let vars: typeof import("../var");
  /** What the tab's box shows on `ledgerId`, given what was typed there. */
  const shown = (ledgerId: string, typed: ScopedSearch | null = null) =>
    searchForLedger(
      typed,
      ledgerId,
      vars.transactionSearchResetVar(),
      vars.transactionSearchVar(),
    );

  beforeEach(() => {
    vars = loadVars();
  });

  it("opens the search on the mark, with the filters cleared", () => {
    vars.transactionFiltersVar({
      ledgerId: books,
      filters: { statuses: ["pending"], range: "1M", account: "Assets:Cash" },
    });
    const typed = {
      ledgerId: books,
      text: "cafe",
      reset: vars.transactionSearchResetVar(),
    };
    expect(shown(books, typed)).toBe("cafe");

    vars.setTransactionSearchForLedger(books, "#trip");

    expect(vars.transactionFiltersVar()).toEqual({
      ledgerId: books,
      filters: filterTypes.NO_FILTERS,
    });
    // A tab already mounted, holding the old text, and one mounted after.
    expect(shown(books, typed)).toBe("#trip");
    expect(shown(books)).toBe("#trip");
  });

  it("keeps it on that ledger", () => {
    vars.setTransactionSearchForLedger(books, "^inv-1");
    expect(shown("alice/other")).toBe("");
    expect(shown(books)).toBe("^inv-1");
  });

  it("lets the box be cleared, and a journal link empty it", () => {
    vars.setTransactionSearchForLedger(books, "#trip");
    const cleared = {
      ledgerId: books,
      text: "",
      reset: vars.transactionSearchResetVar(),
    };
    expect(shown(books, cleared)).toBe("");

    vars.setTransactionSearchForLedger(books, "#work");
    expect(shown(books, cleared)).toBe("#work");
    vars.setTransactionFiltersForLedger(books, filterTypes.NO_FILTERS);
    expect(shown(books, cleared)).toBe("");
    expect(shown(books)).toBe("");
  });

  it("writes an example's search to its own vars", () => {
    const example = {
      transactionFilters: apollo.makeVar(filterTypes.NO_SCOPED_FILTERS),
      transactionSearch: apollo.makeVar<ScopedSearch | null>(null),
    };
    vars.setTransactionSearchForLedger("open_ledger/example", "#trip", example);
    expect(example.transactionSearch()).toEqual({
      ledgerId: "open_ledger/example",
      text: "#trip",
      reset: vars.transactionSearchResetVar(),
      exact: true,
    });
    expect(example.transactionFilters()).toEqual({
      ledgerId: "open_ledger/example",
      filters: filterTypes.NO_FILTERS,
    });
    expect(vars.transactionSearchVar()).toBe(null);
    expect(vars.transactionFiltersVar()).toEqual(filterTypes.NO_SCOPED_FILTERS);
  });

  it("is forgotten at sign-out", () => {
    vars.setTransactionSearchForLedger(books, "#trip");
    vars.resetTransactionFilters();
    expect(vars.transactionSearchVar()).toBe(null);
    expect(shown(books)).toBe("");
  });
});

// w23-routine/385: a `#trip` chip also listed entries tagged only
// `#trip-2026` or `#Trip`: its search went out as typed search, whose prefix,
// case and text alternatives suit a typed word, not one exact mark.
describe("the filter a chip's search sends", () => {
  const books = "alice/books";
  let vars: typeof import("../var");
  const filter = (typed: ScopedSearch | null = null, ledgerId = books) =>
    searchFilterForLedger(
      typed,
      ledgerId,
      vars.transactionSearchResetVar(),
      vars.transactionSearchVar(),
    );
  const typed = (text: string) => ({
    ledgerId: books,
    text,
    reset: vars.transactionSearchResetVar(),
  });

  beforeEach(() => {
    vars = loadVars();
  });

  it("is the bare mark, which the ledger compares exactly", () => {
    vars.setTransactionSearchForLedger(books, "#m1602trip");
    expect(filter()).toBe("#m1602trip");
    vars.setTransactionSearchForLedger(books, "#M1602Trip");
    expect(filter()).toBe("#M1602Trip");
    vars.setTransactionSearchForLedger(books, "^m1602-link");
    expect(filter()).toBe("^m1602-link");
  });

  it("replaces what was typed before it", () => {
    const before = typed("#m1602");
    vars.setTransactionSearchForLedger(books, "#m1602trip");
    expect(filter(before)).toBe("#m1602trip");
    expect(filter(before, "alice/other")).toBe(undefined);
  });

  it("is typed search again once anything is typed after it", () => {
    vars.setTransactionSearchForLedger(books, "#m1602trip");
    // The same text, typed, keeps typed search's alternatives (w21/640).
    expect(filter(typed("#m1602trip"))).toBe(
      '#m1602trip,tags:"(?:^|, )m1602trip","#m1602trip"',
    );
    expect(filter(typed("#m1602trip-"))).toBe(
      toWordsSearchFilter("#m1602trip-"),
    );
    expect(filter(typed("#m1602trip japan"))).toBe(
      toWordsSearchFilter("#m1602trip japan"),
    );
    expect(filter(typed(""))).toBe(undefined);
  });

  it("goes with a journal link's reset", () => {
    vars.setTransactionSearchForLedger(books, "^m1602-link");
    vars.setTransactionFiltersForLedger(books, filterTypes.NO_FILTERS);
    expect(filter()).toBe(undefined);
  });

  it("leaves a typed search as it was", () => {
    expect(searchFilterForLedger(typed(" Trader Joe's "), books, 0)).toBe(
      toWordsSearchFilter("Trader Joe's"),
    );
    expect(searchFilterForLedger(null, books, 0)).toBe(undefined);
  });
});

describe("a journal link's filters", () => {
  const read = (...parts: string[]) =>
    fs.readFileSync(path.join(__dirname, ...parts), "utf8").replace(/\s+/g, "");

  it("empty the search box when they replace the filters", () => {
    const vars = read("..", "var.ts");
    const set = vars.slice(
      vars.indexOf("functionsetTransactionFiltersForLedger("),
    );
    expect(
      set.includes("transactionSearchResetVar(transactionSearchResetVar()+1);"),
    ).toBe(true);
  });

  it("reach the tab's search, typed and debounced", () => {
    const tab = read("..", "..", "transactions-screen.tsx");
    expect(
      tab.includes(
        "constsearchReset=useReactiveVar(transactionSearchResetVar);",
      ),
    ).toBe(true);
    expect(
      tab.includes(
        "searchForLedger(scopedSearch,ledgerId,searchReset,openedSearch,)",
      ),
    ).toBe(true);
    expect(
      tab.includes("constdebouncedSearch=useDebouncedValue(scopedSearch,300);"),
    ).toBe(true);
    expect(
      tab.includes(
        "searchForLedger(debouncedSearch,ledgerId,searchReset,openedSearch,)",
      ),
    ).toBe(true);
    expect(
      tab.includes(
        "searchFilterForLedger(debouncedSearch,ledgerId,searchReset,openedSearch,)",
      ),
    ).toBe(true);
    expect(
      tab.includes("setScopedSearch({ledgerId,text,reset:searchReset})"),
    ).toBe(true);
  });
});

describe("the tab's opened search", () => {
  const tab = fs
    .readFileSync(
      path.join(__dirname, "..", "..", "transactions-screen.tsx"),
      "utf8",
    )
    .replace(/\s+/g, "");

  it("is read from the example's own var for a guest", () => {
    expect(
      tab.includes(
        "constopenedSearch=useReactiveVar(guest?.transactionSearch??transactionSearchVar,);",
      ),
    ).toBe(true);
  });

  it("shows until something is typed, even in a tab mounted after it", () => {
    expect(
      tab.includes(
        "const[scopedSearch,setScopedSearch]=useState<ScopedSearch|null>(null);",
      ),
    ).toBe(true);
  });
});
