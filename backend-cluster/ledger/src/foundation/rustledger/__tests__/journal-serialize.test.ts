import type { DirectiveJson } from "@rustledger/wasm";
import {
  CustomSubtype,
  DirectiveType,
  DocumentSubtype,
  TransactionSubtype,
} from "@/foundation/ledger-api-types";
import {
  directiveToText,
  filterCustomSubtypes,
  filterDirectiveTypes,
  filterDocumentSubtypes,
  filterTransactionSubtypes,
  matchesJournalDisplayFilters,
  serializeDirective,
  type JournalItem,
} from "../journal-serialize";
import type { EntryDocumentFiles } from "../document-files";
import golden from "./journal-serialize.golden.json";

/**
 * Golden-validated against the REAL Python fava-slim + beancount: both sides
 * parse the SAME source (`golden.source`); `golden.rustledger` is the
 * `@rustledger/wasm` `getDirectives()` output and `golden.pythonSerialized` /
 * `golden.pythonPlaintext` are `serialize_directive()` / `to_string(_,_indent=2)`
 * captured from the venv. See journal-serialize.ts PARITY NOTES for the three
 * documented divergences normalized below.
 */

const rustledger = golden.rustledger as unknown as DirectiveJson[];
const pythonSerialized = golden.pythonSerialized as Array<
  Record<string, unknown>
>;
const pythonPlaintext = golden.pythonPlaintext as Array<{
  type: string;
  text?: string;
}>;

/** Drop `filename`/`lineno`/dunder from a Python golden meta (unavailable from rustledger). */
function normalizeGoldenMeta(
  meta: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!meta) return null;
  const out: Record<string, unknown> = {};
  let has = false;
  Object.keys(meta).forEach((key) => {
    if (key === "filename" || key === "lineno") return;
    if (key.startsWith("__") && key.endsWith("__")) return;
    out[key] = meta[key];
    has = true;
  });
  return has ? out : null;
}

/**
 * Normalize a serialized item to the fields both sides can produce identically:
 * strip `entry_hash` (hash-input divergence), reduce `meta` to user keys, and
 * for documents drop `filename` (rustledger has the relative path, Python the
 * Gitea-resolved absolute path).
 */
function normalizeItem(item: Record<string, unknown>): Record<string, unknown> {
  const { entry_hash: _hash, ...rest } = item;
  const normalized: Record<string, unknown> = {
    ...rest,
    meta: normalizeGoldenMeta(item.meta as Record<string, unknown> | null),
  };
  if (Array.isArray(item.postings)) {
    normalized.postings = (item.postings as Array<Record<string, unknown>>).map(
      (posting) => ({
        ...posting,
        meta: normalizeGoldenMeta(
          posting.meta as Record<string, unknown> | null,
        ),
      }),
    );
  }
  if (item.directive_type === DirectiveType.Document) {
    delete normalized.filename;
  }
  // The Python serializer dropped a Balance's asserted amount; ours adds it
  // (w3-routine/556) and the dedicated test below pins it.
  if (item.directive_type === DirectiveType.Balance) {
    delete normalized.amount;
    delete normalized.tolerance;
  }
  // It dropped a Note's tags and links too; Fava 1.31 serialises both, and so
  // do we (w31-routine/341), pinned by the dedicated test below.
  if (item.directive_type === DirectiveType.Note) {
    delete normalized.tags;
    delete normalized.links;
  }
  return normalized;
}

describe("serializeDirective (golden parity)", () => {
  it("has aligned golden fixtures", () => {
    expect(rustledger.length).toBe(pythonSerialized.length);
    expect(rustledger.length).toBeGreaterThan(10);
  });

  rustledger.forEach((directive, index) => {
    it(`matches Python serialize_directive for #${index} (${directive.type})`, () => {
      const actual = serializeDirective(directive) as unknown as Record<
        string,
        unknown
      >;
      const expected = pythonSerialized[index];
      expect(normalizeItem(actual)).toEqual(normalizeItem(expected));
    });
  });

  it("maps directive_type for every directive", () => {
    rustledger.forEach((directive, index) => {
      expect(
        (serializeDirective(directive) as JournalItem).directive_type,
      ).toBe(pythonSerialized[index].directive_type);
    });
  });

  it("produces a stable 32-hex entry_hash", () => {
    rustledger.forEach((directive) => {
      const item = serializeDirective(directive);
      expect(item.entry_hash).toMatch(/^[0-9a-f]{32}$/);
      // deterministic
      expect(serializeDirective(directive).entry_hash).toBe(item.entry_hash);
    });
  });

  it("serializes a Balance's asserted amount and explicit tolerance", () => {
    const balance = rustledger.find((d) => d.type === "balance");
    expect(serializeDirective(balance as DirectiveJson)).toMatchObject({
      directive_type: DirectiveType.Balance,
      account: "Assets:Checking",
      amount: { number: "0.00", currency: "USD" },
      tolerance: null,
    });
    expect(
      serializeDirective({
        type: "balance",
        date: "2026-08-29",
        account: "Assets:Cash",
        amount: { number: "49.75", currency: "USD" },
        tolerance: "0.01",
      }),
    ).toMatchObject({
      amount: { number: "49.75", currency: "USD" },
      tolerance: "0.01",
    });
  });

  // Fava 1.31 serialises a Note with `tags` and `links`, as a Document. The
  // engine's note has neither; the parse restores them from source and
  // link_documents adds its `dok-` link onto the same fields (w31-routine/341).
  it("serializes a Note's restored tags and links, and [] when it has none", () => {
    const plain: DirectiveJson = {
      type: "note",
      date: "2026-08-30",
      account: "Assets:Cash",
      comment: "qa-20261204-r21 tagged note",
    };
    const restored = {
      ...plain,
      tags: ["qa-20261204-r21"],
      links: ["qa-20261204-r21-call"],
    } as DirectiveJson;

    expect(serializeDirective(restored)).toMatchObject({
      directive_type: DirectiveType.Note,
      account: "Assets:Cash",
      comment: "qa-20261204-r21 tagged note",
      tags: ["qa-20261204-r21"],
      links: ["qa-20261204-r21-call"],
    });
    expect(serializeDirective(plain)).toMatchObject({ tags: [], links: [] });
    // The entry's ID does not move: a note's hash has never read them.
    expect(serializeDirective(restored).entry_hash).toBe(
      serializeDirective(plain).entry_hash,
    );
  });

  // w31-routine/389: the file a `document*` value names rides the entry and the
  // posting the key is on, and only an entry that has one carries the field.
  it("adds document_files to the entry and the posting a key is on, and nothing else", () => {
    const receipt: DirectiveJson = {
      type: "transaction",
      date: "2024-01-06",
      flag: "*",
      narration: "receipts",
      tags: [],
      links: [],
      meta: { document: "receipts/a.pdf" },
      postings: [
        { account: "Assets:Cash", units: { number: "-2", currency: "USD" } },
        {
          account: "Expenses:Food",
          units: { number: "2", currency: "USD" },
          meta: { document: "b.pdf" },
        },
      ],
    };
    const note: DirectiveJson = {
      type: "note",
      date: "2024-01-07",
      account: "Expenses:Food",
      comment: "scan",
      meta: { document_scan: "b.pdf" },
    };
    const files = new Map<DirectiveJson, EntryDocumentFiles>([
      [
        receipt,
        {
          entry: { document: "receipts/a.pdf" },
          postings: new Map([[1, { document: "books/b.pdf" }]]),
        },
      ],
      [note, { entry: { document_scan: "books/b.pdf" } }],
    ]);

    const item = serializeDirective(
      receipt,
      undefined,
      files,
    ) as import("@/foundation/ledger-api-types").JournalTransactionPublic;
    expect(item.document_files).toEqual({ document: "receipts/a.pdf" });
    expect(item.postings[0]).not.toHaveProperty("document_files");
    expect(item.postings[1].document_files).toEqual({
      document: "books/b.pdf",
    });
    expect(serializeDirective(note, undefined, files)).toMatchObject({
      document_files: { document_scan: "books/b.pdf" },
    });
    // The ID and every other field are as without it.
    const { document_files: _files, postings, ...rest } = item;
    const plain = serializeDirective(
      receipt,
    ) as import("@/foundation/ledger-api-types").JournalTransactionPublic;
    expect({
      ...rest,
      postings: postings.map(({ document_files: _p, ...p }) => p),
    }).toEqual(plain);
    expect(plain).not.toHaveProperty("document_files");
    expect(plain.postings[1]).not.toHaveProperty("document_files");
    expect(serializeDirective(receipt, undefined, new Map())).toEqual(plain);
  });

  it("serializes transaction tags/links/postings and flags", () => {
    const txnIndex = rustledger.findIndex(
      (d) => d.type === "transaction" && d.tags.includes("income"),
    );
    const item = serializeDirective(
      rustledger[txnIndex],
    ) as import("@/foundation/ledger-api-types").JournalTransactionPublic;
    expect(item.flag).toBe("*");
    expect(item.payee).toBe("Employer");
    expect(item.narration).toBe("Salary");
    expect(item.tags).toEqual(["income"]);
    expect(item.links).toEqual(["ref-1"]);
    expect(item.postings).toHaveLength(2);
    expect(item.postings[0].units).toEqual({
      number: "3000.00",
      currency: "USD",
    });
  });

  it("serializes cost on a posting (per-unit number, currency, date, label)", () => {
    const txn = rustledger.find(
      (d) => d.type === "transaction" && d.postings.some((p) => p.cost),
    );
    const item = serializeDirective(
      txn as DirectiveJson,
    ) as import("@/foundation/ledger-api-types").JournalTransactionPublic;
    const withCost = item.postings.find((p) => p.cost);
    expect(withCost?.cost).toEqual({
      number: "150.00",
      currency: "USD",
      date: "2024-01-16",
      label: "lot1",
    });
  });

  it("flattens custom values (account/string/amount/bool/date)", () => {
    const custom = rustledger.find((d) => d.type === "custom");
    const item = serializeDirective(
      custom as DirectiveJson,
    ) as import("@/foundation/ledger-api-types").JournalCustomPublic;
    expect(item.type).toBe("budget");
    expect(item.values).toEqual([
      "Expenses:Food",
      "monthly",
      { number: "100.00", currency: "USD" },
      true,
      "2024-01-01",
    ]);
  });

  it("serializes open currencies=null when there are none", () => {
    const openNoCcy: DirectiveJson = {
      type: "open",
      date: "2024-01-01",
      account: "Assets:X",
      currencies: [],
    };
    const item = serializeDirective(
      openNoCcy,
    ) as import("@/foundation/ledger-api-types").JournalOpenPublic;
    expect(item.currencies).toBeNull();
    expect(item.booking).toBeNull();
  });
});

describe("directiveToText (golden parity vs to_string _indent=2)", () => {
  rustledger.forEach((directive, index) => {
    it(`matches Python to_string for #${index} (${directive.type})`, () => {
      let expected = pythonPlaintext[index].text as string;
      // Documented gap: Python resolves the document path to a Gitea absolute
      // path; rustledger keeps the source-relative path. Normalize the expected
      // path back to rustledger's relative one before comparing the render.
      if (directive.type === "document") {
        expected = expected.replace(
          /"[^"]*statement\.pdf"/,
          `"${directive.path}"`,
        );
      }
      expect(directiveToText(directive)).toBe(expected);
    });
  });

  it("normalizes a defensive raw total cost to its per-unit value", () => {
    const directive: DirectiveJson = {
      type: "transaction",
      date: "2024-01-01",
      flag: "*",
      narration: "total cost",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "10", currency: "HOOL" },
          cost: {
            number: { kind: "total", value: "1000.00" },
            currency: "USD",
          },
        },
      ],
    };
    const item = serializeDirective(
      directive,
    ) as import("@/foundation/ledger-api-types").JournalTransactionPublic;
    expect(item.postings[0].cost?.number).toBe("100.00");
    expect(directiveToText(directive)).toContain("10 HOOL {100.00 USD}");
  });
});

describe("filterDirectiveTypes", () => {
  const txn = serializeDirective(
    rustledger.find((d) => d.type === "transaction") as DirectiveJson,
  );
  const open = serializeDirective(
    rustledger.find((d) => d.type === "open") as DirectiveJson,
  );

  it("passes everything when no types requested", () => {
    expect(filterDirectiveTypes(txn, [])).toBe(true);
  });
  it("keeps matching types only", () => {
    expect(filterDirectiveTypes(txn, [DirectiveType.Transaction])).toBe(true);
    expect(filterDirectiveTypes(open, [DirectiveType.Transaction])).toBe(false);
    expect(
      filterDirectiveTypes(open, [
        DirectiveType.Transaction,
        DirectiveType.Open,
      ]),
    ).toBe(true);
  });
});

describe("filterTransactionSubtypes", () => {
  function txnWithFlag(flag: string): JournalItem {
    return serializeDirective({
      type: "transaction",
      date: "2024-01-01",
      flag,
      tags: [],
      links: [],
      postings: [],
    });
  }
  const openItem = serializeDirective(
    rustledger.find((d) => d.type === "open") as DirectiveJson,
  );

  it("passes when no subtypes", () => {
    expect(filterTransactionSubtypes(txnWithFlag("*"), [])).toBe(true);
  });
  it("lets non-transactions pass through", () => {
    expect(
      filterTransactionSubtypes(openItem, [TransactionSubtype.Cleared]),
    ).toBe(true);
  });
  it("matches cleared (*), pending (!), other", () => {
    expect(
      filterTransactionSubtypes(txnWithFlag("*"), [TransactionSubtype.Cleared]),
    ).toBe(true);
    expect(
      filterTransactionSubtypes(txnWithFlag("*"), [TransactionSubtype.Pending]),
    ).toBe(false);
    expect(
      filterTransactionSubtypes(txnWithFlag("!"), [TransactionSubtype.Pending]),
    ).toBe(true);
    expect(
      filterTransactionSubtypes(txnWithFlag("P"), [TransactionSubtype.Other]),
    ).toBe(true);
    expect(
      filterTransactionSubtypes(txnWithFlag("*"), [TransactionSubtype.Other]),
    ).toBe(false);
  });
});

describe("filterDocumentSubtypes", () => {
  function docWithTags(tags: string[]): JournalItem {
    return serializeDirective({
      type: "document",
      date: "2024-01-01",
      account: "Assets:X",
      path: "x.pdf",
      tags,
    });
  }
  it("passes when no subtypes / non-documents", () => {
    expect(filterDocumentSubtypes(docWithTags(["discovered"]), [])).toBe(true);
    const txn = serializeDirective(
      rustledger.find((d) => d.type === "transaction") as DirectiveJson,
    );
    expect(filterDocumentSubtypes(txn, [DocumentSubtype.Discovered])).toBe(
      true,
    );
  });
  it("matches discovered / linked tags", () => {
    expect(
      filterDocumentSubtypes(docWithTags(["discovered"]), [
        DocumentSubtype.Discovered,
      ]),
    ).toBe(true);
    expect(
      filterDocumentSubtypes(docWithTags(["linked"]), [DocumentSubtype.Linked]),
    ).toBe(true);
    expect(
      filterDocumentSubtypes(docWithTags(["other"]), [
        DocumentSubtype.Discovered,
        DocumentSubtype.Linked,
      ]),
    ).toBe(false);
  });
});

describe("filterCustomSubtypes", () => {
  it("passes when no subtypes / non-customs", () => {
    const custom = serializeDirective(
      rustledger.find((d) => d.type === "custom") as DirectiveJson,
    );
    expect(filterCustomSubtypes(custom, [])).toBe(true);
    const txn = serializeDirective(
      rustledger.find((d) => d.type === "transaction") as DirectiveJson,
    );
    expect(filterCustomSubtypes(txn, [CustomSubtype.Budget])).toBe(true);
  });
  it("matches budget customs only", () => {
    const budget = serializeDirective(
      rustledger.find((d) => d.type === "custom") as DirectiveJson,
    );
    expect(filterCustomSubtypes(budget, [CustomSubtype.Budget])).toBe(true);
    const other = serializeDirective({
      type: "custom",
      date: "2024-01-01",
      custom_type: "note",
      values: [],
    });
    expect(filterCustomSubtypes(other, [CustomSubtype.Budget])).toBe(false);
  });
});

describe("matchesJournalDisplayFilters", () => {
  function txnWithFlag(flag: string): JournalItem {
    return serializeDirective({
      type: "transaction",
      date: "2024-01-01",
      flag,
      tags: [],
      links: [],
      postings: [],
    });
  }
  const openItem = serializeDirective(
    rustledger.find((d) => d.type === "open") as DirectiveJson,
  );

  it("keeps all rows when selectors are omitted or empty", () => {
    expect(matchesJournalDisplayFilters(txnWithFlag("*"), {})).toBe(true);
    expect(
      matchesJournalDisplayFilters(txnWithFlag("*"), {
        directiveTypes: [],
        transactionSubtypes: [],
      }),
    ).toBe(true);
  });

  it("filters pending transactions without changing retained row identity", () => {
    const cleared = {
      entry: txnWithFlag("*"),
      change: { USD: "10" },
      balance: { USD: "100" },
    };
    const pending = {
      entry: txnWithFlag("!"),
      change: { USD: "5" },
      balance: { USD: "105" },
    };
    const openRow = {
      entry: openItem,
      change: {},
      balance: { USD: "0" },
    };
    const rows = [cleared, pending, openRow].filter((row) =>
      matchesJournalDisplayFilters(row.entry, {
        directiveTypes: [DirectiveType.Transaction],
        transactionSubtypes: [TransactionSubtype.Pending],
      }),
    );
    expect(rows).toEqual([pending]);
    expect(rows[0].change).toEqual({ USD: "5" });
    expect(rows[0].balance).toEqual({ USD: "105" });
  });

  it("keeps open-only selections without transactions", () => {
    const rows = [
      {
        entry: txnWithFlag("*"),
        change: { USD: "10" },
        balance: { USD: "10" },
      },
      { entry: openItem, change: {}, balance: { USD: "0" } },
    ].filter((row) =>
      matchesJournalDisplayFilters(row.entry, {
        directiveTypes: [DirectiveType.Open],
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].entry.directive_type).toBe(DirectiveType.Open);
  });
});

// w21/778: the journal lists metadata in the order the engine's directive
// holds it, which `orderMetaAsWritten` makes the source's.
describe("serializeDirective metadata order", () => {
  it("keeps the entry's and each posting's key order", () => {
    const directive: DirectiveJson = {
      type: "transaction",
      date: "2026-10-01",
      flag: "*",
      payee: "Supplier",
      narration: "Paper",
      tags: [],
      links: [],
      meta: { invoice: "INV-1", po: "PO-7", due: "2026-11-01", paid: true },
      postings: [
        {
          account: "Expenses:Office",
          units: { number: "42.00", currency: "USD" },
          meta: { step1: "a", step2: "b", step3: "c" },
        },
        { account: "Assets:Cash" },
      ],
    };
    const item = serializeDirective(directive) as {
      meta: Record<string, unknown>;
      postings: { meta: Record<string, unknown> | null }[];
    };
    expect(Object.keys(item.meta)).toEqual(["invoice", "po", "due", "paid"]);
    expect(Object.keys(item.postings[0]!.meta ?? {})).toEqual([
      "step1",
      "step2",
      "step3",
    ]);
  });
});

// w23-routine/544: units times a quotient cut to 28 digits can miss the total.
describe("a total for the engine to read back", () => {
  const UNIT = "28.57142857142857142857142857";
  type Posting = Partial<
    Extract<DirectiveJson, { type: "transaction" }>["postings"][number]
  >;
  const text = (units: string, posting: Posting, totals = true) =>
    directiveToText(
      {
        type: "transaction",
        date: "2026-01-02",
        flag: "*",
        tags: [],
        links: [],
        postings: [
          {
            account: "Assets:Broker",
            units: { number: units, currency: "ACME" },
            ...posting,
          },
        ],
      },
      { totals },
    )
      .split("\n")[1]!
      .replace(/ +/gu, " ")
      .trim();
  const cost: Posting["cost"] = {
    number: { kind: "per_unit_from_total", per_unit: UNIT, total: "200" },
    currency: "USD",
    date: "2026-01-01",
    label: "a",
  };
  const price = { number: UNIT, currency: "USD" };

  it("is written for a cost and for a price", () => {
    expect(text("7", { cost })).toBe(
      'Assets:Broker 7 ACME {{200 USD, 2026-01-01, "a"}}',
    );
    expect(text("-7", { price })).toBe("Assets:Broker -7 ACME @@ 200 USD");
  });

  it("is a cost's alone where a posting has both", () => {
    expect(text("7", { cost, price })).toContain(`"a"}} @ ${UNIT} USD`);
  });

  it("is not the whole's for a part of a purchase", () => {
    expect(text("2", { cost })).toContain(`2 ACME {${UNIT} USD, `);
    expect(text("2", { price })).toContain(`2 ACME @ ${UNIT} USD`);
  });

  it("weighs a part the same at a cost and at a price", () => {
    // Close enough to a round number to be read as one: both legs are.
    const [per_unit, units] = ["1666.666666666666666666666667", "0.6"];
    const number = { kind: "per_unit_from_total" as const, per_unit };
    expect(
      text(units, { cost: { ...cost, number: { ...number, total: "5000" } } }),
    ).toContain("{{1000 USD, ");
    expect(text(units, { price: { ...price, number: per_unit } })).toContain(
      "@@ 1000 USD",
    );
  });

  it("is only written when asked for", () => {
    expect(text("7", { cost }, false)).toContain(`{${UNIT} USD, 2026-01-01`);
    expect(text("7", { price }, false)).toContain(`@ ${UNIT} USD`);
  });
});

describe("a one-letter currency (w6/m14)", () => {
  // Stock's lexer, and the engine's since 0.25, reads one only before a blank.
  it("is written with a blank before a cost's date or brace", () => {
    const text = (date?: string) =>
      directiveToText({
        type: "transaction",
        date: "2026-01-02",
        flag: "*",
        payee: null,
        narration: "buy",
        tags: [],
        links: [],
        meta: {},
        postings: [
          {
            account: "Assets:Broker",
            units: { number: "5", currency: "VTI" },
            cost: {
              number: { kind: "per_unit", value: "100" },
              currency: "X",
              ...(date !== undefined && { date }),
            },
          },
        ],
      } as unknown as DirectiveJson);
    expect(text("2026-01-02")).toContain("5 VTI {100 X , 2026-01-02}");
    expect(text()).toContain("5 VTI {100 X }");
  });

  it("is written with a blank before the next currency of an open", () => {
    expect(
      directiveToText({
        type: "open",
        date: "2026-01-01",
        account: "Assets:Cash",
        currencies: ["X", "USD", "Y"],
        booking: null,
        meta: {},
      } as unknown as DirectiveJson),
    ).toMatch(/ X ,USD,Y$/mu);
  });
});

describe("an account that ends in a no-break or full-width space (w31-routine/667)", () => {
  // Beancount reads such a space as part of the name, so text without it names
  // another account. Only the blanks the printer adds are layout.
  const entry = (rest: object) =>
    ({ date: "2026-01-02", meta: {}, ...rest }) as unknown as DirectiveJson;

  it.each([
    ["U+00A0", "\u00a0"],
    ["U+2003", "\u2003"],
    ["U+3000", "\u3000"],
  ])("keeps its name: %s", (_name, space) => {
    const account = `Assets:Cash${space}`;
    const usd = (number: string) => ({ number, currency: "USD" });
    expect(
      directiveToText(
        entry({
          type: "transaction",
          flag: "*",
          narration: "pasted",
          tags: [],
          links: [],
          postings: [
            { account, units: usd("-5.00") },
            { account: `Expenses:Food${space}` },
          ],
        }),
      ),
    ).toBe(
      '2026-01-02 * "pasted"\n' +
        `  ${account}                                        -5.00 USD\n` +
        `  Expenses:Food${space}\n`,
    );
    expect(
      directiveToText(entry({ type: "balance", account, amount: usd("0") })),
    ).toBe(`2026-01-02 balance ${account}                           0 USD\n`);
    expect(
      directiveToText(entry({ type: "open", account, currencies: [] })),
    ).toBe(`2026-01-02 open ${account}\n`);
    expect(directiveToText(entry({ type: "close", account }))).toBe(
      `2026-01-02 close ${account}\n`,
    );
  });
});
