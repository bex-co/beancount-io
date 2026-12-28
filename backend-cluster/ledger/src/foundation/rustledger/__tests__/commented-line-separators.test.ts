import type { DirectiveJson } from "@rustledger/wasm";
import { collectLedgerPricePairs } from "@/foundation/managed-prices/managed-price-overlay";
import { discoverDocuments } from "../document-discovery";
import { collectSourceFiles, extractIncludeTargets } from "../file-map-loader";
import { orderMetaAsWritten } from "../meta-order";

/**
 * w31-routine/401: a comment that holds U+2028 or U+2029 read as two lines to the
 * line scanners, whose patterns had the `m` flag, though stock's lexer and
 * the engine end a line at `\n` alone: the text after the separator was a
 * live `include` or `option`. A lone `\r` did too, in a file read as
 * committed. Each scanner below reads the comment as one line, as it reads
 * the comment with a space there; with a line feed in the separator's place
 * the same text is live, so each probe reads what it is meant to. U+0085
 * never ended a line here and stays so. The cheap pre-checks a real read
 * follows (`cross-file-lots.ts`, `stock-implicit-prices.ts`,
 * `stock-posting-order.ts`) take their patterns the same way, which
 * `stock-lines.test.ts` checks for every scanner.
 */
const SEPARATORS = [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
  ["U+0085", "\u0085"],
  ["a lone \\r", "\r"],
] as const;

const invoice = (): DirectiveJson =>
  ({
    type: "transaction",
    date: "2026-10-01",
    flag: "*",
    narration: "Paper",
    tags: [],
    links: [],
    meta: { po: "PO-7", invoice: "INV-1" },
    postings: [
      { account: "Expenses:Office", units: { number: "42", currency: "USD" } },
      { account: "Assets:Cash" },
    ],
  }) as unknown as DirectiveJson;

/** Each scanner, what it reads of `; note<separator><line>`, and what it reads of the line live. */
const SCANNERS: Array<
  [name: string, read: (separator: string) => unknown, live: unknown]
> = [
  [
    "an include (file-map-loader INCLUDE_RE)",
    (separator) =>
      extractIncludeTargets(`; note${separator}include "old.bean"\n`),
    ["old.bean"],
  ],
  [
    "an include past a refused token (LATER_INCLUDE_RE, w31-routine/285)",
    (separator) =>
      extractIncludeTargets(`; note${separator}// include "old.bean"\n`),
    ["old.bean"],
  ],
  [
    "the source-files list a write's reach check reads (w23-routine/035)",
    (separator) =>
      collectSourceFiles(
        {
          "main.bean": `; note${separator}include "old.bean"\n`,
          "old.bean": "",
        },
        "main.bean",
      ),
    ["main.bean", "old.bean"],
  ],
  [
    "a documents root (document-discovery DOCUMENTS_OPTION)",
    (separator) =>
      discoverDocuments(
        [],
        `; note${separator}option "documents" "nowhere"\n`,
        "main.bean",
        ["main.bean"],
      ).errors.map((error) => error.message),
    ["Document root 'nowhere' does not exist"],
  ],
  [
    "a ledger price that shadows a managed one (managed-price-overlay)",
    (separator) => [
      ...collectLedgerPricePairs(
        { "main.bean": `; note${separator}2026-01-02 price BTC 50000 USD\n` },
        ["main.bean"],
      ),
    ],
    ["2026-01-02\0BTC\0USD"],
  ],
  [
    "a metadata key's place (meta-order)",
    (separator) => {
      const entry = invoice();
      orderMetaAsWritten(
        [entry],
        {
          "main.bean": [
            '2026-10-01 * "Paper"',
            `  ; note${separator}  po: "PO-7"`,
            '  invoice: "INV-1"',
            '  po: "PO-7"',
            "  Expenses:Office  42 USD",
            "  Assets:Cash",
            "",
          ].join("\n"),
        },
        "main.bean",
      );
      return Object.keys(entry.meta ?? {});
    },
    ["po", "invoice"],
  ],
];

describe("a comment that holds a separator (w31-routine/401)", () => {
  describe.each(SCANNERS)("%s", (_name, read, live) => {
    it("reads the line after a line feed", () => {
      expect(read("\n")).toEqual(live);
    });

    it.each(SEPARATORS)("reads no line after %s", (_separator, char) => {
      expect(read(char)).not.toEqual(live);
      expect(read(char)).toEqual(read(" "));
    });
  });
});
