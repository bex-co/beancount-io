import { withDocumentPathFor } from "../moved-document-path";

/**
 * w31-routine/133: a relative `document` filename resolves against the folder of the
 * file that declares it, so an entry moved to another folder has it written
 * for that folder, naming the same repository file.
 */
describe("withDocumentPathFor", () => {
  const files = new Set([
    "books/receipt.txt",
    "receipt.txt",
    "shared/s.pdf",
    'books/we"ird\\x.txt',
    "books/a\tb.txt",
    "books/a\nb.txt",
    "books/a\rb.txt",
    "books/aub.txt",
  ]);
  const exists = (path: string) => files.has(path);
  const header = (filename: string, rest = "") =>
    `2026-08-30 document Assets:Cash "${filename}"${rest}`;

  it.each([
    ["books/docs.bean", "main.bean", "receipt.txt", "books/receipt.txt"],
    ["books/docs.bean", "books/sub/x.bean", "receipt.txt", "../receipt.txt"],
    ["books/docs.bean", "other/x.bean", "receipt.txt", "../books/receipt.txt"],
    ["books/docs.bean", "main.bean", "./receipt.txt", "./books/receipt.txt"],
    ["books/docs.bean", "main.bean", "../shared/s.pdf", "shared/s.pdf"],
    ["main.bean", "books/x.bean", "receipt.txt", "../receipt.txt"],
  ])("moves %s's entry to %s: %p reads %p", (from, to, target, written) => {
    expect(withDocumentPathFor(header(target), from, to, exists)).toBe(
      header(written),
    );
  });

  it("keeps the date spelling, spacing, tags, links, comment and line ending", () => {
    const text = [
      '2026/8/30\tdocument  Assets:Cash   "receipt.txt" #trip ^r1 ; kept\r',
      '  note: "x"\r',
    ].join("\n");
    expect(withDocumentPathFor(text, "books/d.bean", "main.bean", exists)).toBe(
      text.replace('"receipt.txt"', '"books/receipt.txt"'),
    );
  });

  it("decodes the filename's escapes and writes the new one escaped", () => {
    expect(
      withDocumentPathFor(
        '2026-08-30 document Assets:Cash "we\\"ird\\\\x.txt"',
        "books/d.bean",
        "main.bean",
        exists,
      ),
    ).toBe('2026-08-30 document Assets:Cash "books/we\\"ird\\\\x.txt"');
  });

  // w31-routine/571: date-glued, tight-quoted, indented, BOM-line-1, and
  // control-character/identity escapes in `document` slices.
  it.each([
    [
      "date-glued",
      '2026-01-15document Assets:Cash "receipt.txt" #trip',
      '2026-01-15document Assets:Cash "books/receipt.txt" #trip',
    ],
    [
      "date-glued tight-quoted",
      '2026-01-15document Assets:Cash"receipt.txt"',
      '2026-01-15document Assets:Cash"books/receipt.txt"',
    ],
    [
      "indented with spaces",
      '  2026-01-16 document Assets:Cash "receipt.txt"\n  note: "x"',
      '  2026-01-16 document Assets:Cash "books/receipt.txt"\n  note: "x"',
    ],
    [
      "indented with tab and date-glued",
      '\t2026-01-16document Assets:Cash "./receipt.txt" ; kept\r',
      '\t2026-01-16document Assets:Cash "./books/receipt.txt" ; kept\r',
    ],
    [
      "BOM-prefixed line 1",
      '\uFEFF2026-01-17 document Assets:Cash "receipt.txt"',
      '\uFEFF2026-01-17 document Assets:Cash "books/receipt.txt"',
    ],
    [
      "BOM-prefixed date-glued",
      '\uFEFF2026-01-17document Assets:Cash "receipt.txt"',
      '\uFEFF2026-01-17document Assets:Cash "books/receipt.txt"',
    ],
    [
      "BOM-prefixed indented",
      '\uFEFF  2026-01-17 document Assets:Cash "receipt.txt"',
      '\uFEFF  2026-01-17 document Assets:Cash "books/receipt.txt"',
    ],
    [
      "tab escape re-encoded cleanly",
      '2026-01-18 document Assets:Cash "a\\tb.txt"',
      '2026-01-18 document Assets:Cash "books/a\\tb.txt"',
    ],
    [
      "newline escape re-encoded cleanly",
      '2026-01-18 document Assets:Cash "a\\nb.txt"',
      '2026-01-18 document Assets:Cash "books/a\\nb.txt"',
    ],
    [
      "carriage-return escape re-encoded cleanly",
      '2026-01-18 document Assets:Cash "a\\rb.txt"',
      '2026-01-18 document Assets:Cash "books/a\\rb.txt"',
    ],
    [
      "identity escape decoded",
      '2026-01-18document Assets:Cash "a\\ub.txt"',
      '2026-01-18document Assets:Cash "books/aub.txt"',
    ],
  ])(
    "rewrites %s document slice (w31-routine/571)",
    (_label, text, written) => {
      expect(
        withDocumentPathFor(text, "books/d.bean", "main.bean", exists),
      ).toBe(written);
    },
  );

  it.each([
    ["the same folder", header("receipt.txt"), "books/d.bean", "books/e.bean"],
    [
      "a root-anchored filename",
      header("/books/receipt.txt"),
      "books/d.bean",
      "main.bean",
    ],
    ["a URL", header("https://example.com/r.txt"), "books/d.bean", "main.bean"],
    [
      "a filename that names no file",
      header("missing.txt"),
      "books/d.bean",
      "main.bean",
    ],
    [
      "a filename outside the repository",
      header("../../r.txt"),
      "books/d.bean",
      "main.bean",
    ],
    [
      "a filename that resolves the same",
      header("../shared/s.pdf"),
      "a/d.bean",
      "b/e.bean",
    ],
    ["an empty filename", header(""), "books/d.bean", "main.bean"],
    [
      "a note",
      '2026-08-30 note Assets:Cash "receipt.txt"',
      "books/d.bean",
      "main.bean",
    ],
    [
      "a transaction",
      '2026-08-30 * "receipt.txt"\n  Assets:Cash',
      "books/d.bean",
      "main.bean",
    ],
    [
      "an unclosed filename",
      '2026-08-30 document Assets:Cash "receipt.txt',
      "books/d.bean",
      "main.bean",
    ],
    [
      "document glued to the account name",
      '2026-08-30 documentAssets:Cash "receipt.txt"',
      "books/d.bean",
      "main.bean",
    ],
    [
      "a BOM after leading spaces",
      '  \uFEFF2026-08-30 document Assets:Cash "receipt.txt"',
      "books/d.bean",
      "main.bean",
    ],
    [
      "a missing newline-escaped filename",
      '2026-08-30 document Assets:Cash "missing\\nfile.txt"',
      "books/d.bean",
      "main.bean",
    ],
  ])("leaves %s as written", (_label, text, from, to) => {
    expect(withDocumentPathFor(text, from, to, exists)).toBe(text);
  });
});
