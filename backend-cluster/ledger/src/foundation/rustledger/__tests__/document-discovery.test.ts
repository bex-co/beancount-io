import type { DirectiveJson } from "@rustledger/wasm";
import {
  discoverDocuments,
  hasDocumentsOption,
  MAX_DISCOVERED_DOCUMENTS,
  MAX_DOCUMENTS_ROOTS,
  mergeDiscoveredDocuments,
} from "../document-discovery";
import { MAX_PLUGIN_ERRORS } from "../plugins";
import { entryDocumentFiles } from "../document-files";
import { isGeneratedDirective } from "../plugins/provenance";
import { scaled } from "./growth";

/**
 * w21/738: `option "documents"` discovery never ran (the engine has no
 * filesystem), so a statement in the documents folder never reached its
 * account. The repository's file list stands in for the disk.
 */
const open = (account: string, date = "2024-01-01"): DirectiveJson => ({
  type: "open",
  date,
  account,
  currencies: [],
});
const OPTION = 'option "documents" "documents"\n';
const discover = (
  paths: string[],
  directives: DirectiveJson[] = [open("Assets:Bank:Checking")],
  source = OPTION,
  entryPoint = "main.beancount",
) => discoverDocuments(directives, source, entryPoint, paths);

describe("discoverDocuments", () => {
  it("makes a document of each dated file in an account's folder", () => {
    const { documents, errors } = discover([
      "main.beancount",
      "documents/Assets/Bank/Checking/2024-02-01.statement.pdf",
      "documents/Assets/Bank/Checking/notes.txt",
      "documents/Assets/Bank/Savings/2024-02-01.pdf",
      "documents/Assets/Bank/2024-03-01.pdf",
      "receipts/Assets/Bank/Checking/2024-04-01.pdf",
    ]);
    expect(errors).toEqual([]);
    // Undated files, unnamed accounts and other folders are left out.
    expect(documents).toEqual([
      {
        type: "document",
        date: "2024-02-01",
        account: "Assets:Bank:Checking",
        path: "documents/Assets/Bank/Checking/2024-02-01.statement.pdf",
      },
    ]);
    // No source text: nothing to edit or delete.
    expect(isGeneratedDirective(documents[0]!)).toBe(true);
  });

  it("resolves the folder against the entry point's directory, every root", () => {
    const { documents } = discover(
      [
        "books/documents/Assets/Bank/Checking/2024-02-01.pdf",
        "books/scans/Assets/Bank/Checking/2024-02-02.pdf",
        "documents/Assets/Bank/Checking/2024-02-03.pdf",
      ],
      undefined,
      'option "documents" "documents"\noption "documents" "./scans/"\n',
      "books/main.beancount",
    );
    expect(documents.map((document) => document.date)).toEqual([
      "2024-02-01",
      "2024-02-02",
    ]);
  });

  it("raises Beancount's error for a date that does not exist", () => {
    const { documents, errors } = discover([
      "documents/Assets/Bank/Checking/0000-01-01.statement.pdf",
      "documents/Assets/Bank/Checking/2024-02-30.statement.pdf",
      "documents/Assets/Bank/Checking/2024-13-01.statement.pdf",
    ]);
    expect(documents).toEqual([]);
    // bean-check 3.2.3's words.
    expect(errors.map((error) => [error.file, error.message])).toEqual([
      [
        "main.beancount",
        "Invalid date on document file '0000-01-01.statement.pdf': year 0 is out of range",
      ],
      [
        "main.beancount",
        "Invalid date on document file '2024-02-30.statement.pdf': day is out of range for month",
      ],
      [
        "main.beancount",
        "Invalid date on document file '2024-13-01.statement.pdf': month must be in 1..12",
      ],
    ]);
  });

  // w31-routine/184: text after the value is a syntax error stock drops.
  it("takes no folder from an option with text after its value", () => {
    const path = ["documents/Assets/Bank/Checking/2024-02-01.pdf"];
    expect(
      discover(path, undefined, 'option "documents" "documents" extra\n')
        .documents,
    ).toEqual([]);
    expect(
      discover(path, undefined, 'option "documents" "documents" ; ok\n')
        .documents,
    ).toHaveLength(1);
  });

  it("does nothing without the option or the repository's file list", () => {
    const path = ["documents/Assets/Bank/Checking/2024-02-01.pdf"];
    expect(discover(path, undefined, "")).toEqual({
      documents: [],
      errors: [],
      reported: new Set(),
    });
    expect(
      discoverDocuments(
        [open("Assets:Bank:Checking")],
        'option "documents" "missing"\n',
        "main.beancount",
        undefined,
      ),
    ).toEqual({ documents: [], errors: [], reported: new Set() });
  });
});

// w31-routine/428: discovery sorted the repository's paths as strings, joined
// folder names as stored and read only ASCII digits. Every expected value
// below is what Beancount 3.2.3's loader (`find_documents`) gave for the same
// tree on disk, and the link is Fava 1.31's `statement_path`.
describe("the documents folder, read as stock's find_documents reads it", () => {
  const opens = (...accounts: string[]) =>
    accounts.map((account) => open(account, "2026-01-01"));
  const ARABIC = "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669";
  const arabic = (text: string) =>
    text.replace(/[0-9]/gu, (digit) => ARABIC[Number(digit)]!);

  it("takes a folder's own files first, then each subfolder's, names by code point", () => {
    const { documents, errors } = discover(
      [
        "documents/Assets/Bank-Old/2026-01-05.c.pdf",
        "documents/Assets/Bank/1st/2026-01-05.b.pdf",
        "documents/Assets/Bank/2026-01-05.z.pdf",
        "documents/Assets/Bank/2026-01-05.\u{1F4C4}.pdf",
        "documents/Assets/Bank/2026-01-05.\uFF58.pdf",
        "documents/Assets/Bank/2026-01-05.a.pdf",
      ],
      opens("Assets:Bank", "Assets:Bank:1st", "Assets:Bank-Old"),
    );
    expect(errors).toEqual([]);
    // Path order put `Bank-Old/` (`-`) before `Bank/` (`/`), `1st/` before
    // `Bank/`'s own files, and the emoji (a surrogate pair) before U+FF58.
    expect(
      documents.map(
        (document) => document.type === "document" && document.path,
      ),
    ).toEqual([
      "documents/Assets/Bank/2026-01-05.a.pdf",
      "documents/Assets/Bank/2026-01-05.z.pdf",
      "documents/Assets/Bank/2026-01-05.\uFF58.pdf",
      "documents/Assets/Bank/2026-01-05.\u{1F4C4}.pdf",
      "documents/Assets/Bank/1st/2026-01-05.b.pdf",
      "documents/Assets/Bank-Old/2026-01-05.c.pdf",
    ]);
  });

  it("files a decomposed or full-width folder under its NFKC account, at the stored path", () => {
    const cafe = "documents/Expenses/Food/Cafe\u0301/2026-08-12.receipt.pdf";
    const transport = "documents/Expenses/\uFF34ransport/2026-08-22.pass.pdf";
    const { documents, errors } = discover(
      [cafe, transport],
      opens("Expenses:Food:Caf\u00E9", "Expenses:Transport"),
    );
    expect(errors).toEqual([]);
    expect(documents).toEqual([
      {
        type: "document",
        date: "2026-08-12",
        account: "Expenses:Food:Caf\u00E9",
        path: cafe,
      },
      {
        type: "document",
        date: "2026-08-22",
        account: "Expenses:Transport",
        path: transport,
      },
    ]);
  });

  it("files a folder under each nested root whose names below it are an account", () => {
    const bank = "docs/Assets/Bank/2026-01-05.a.pdf";
    const colon = "docs/Assets:Bank/2026-01-06.b.pdf";
    const fullWidth = "docs/Assets\uFF1ABank/2026-01-07.c.pdf";
    const { documents, errors } = discover(
      [bank, colon, fullWidth],
      opens("Assets:Bank", "Bank"),
      ["docs/Assets", "docs", "."]
        .map((root) => `option "documents" "${root}"\n`)
        .join(""),
    );
    expect(errors).toEqual([]);
    // From `.`, each folder reads `docs:…`, which no entry names; a `:` in a
    // folder's name, or one NFKC makes of U+FF1A, divides it as `/` does.
    expect(
      documents.map(
        (document) =>
          document.type === "document" && [document.account, document.path],
      ),
    ).toEqual([
      ["Bank", bank],
      ["Assets:Bank", bank],
      ["Assets:Bank", colon],
      ["Assets:Bank", fullWidth],
    ]);
  });

  it("reads a date in any script's digits, and refuses one that does not exist", () => {
    const folder = "documents/Expenses/Food/Coffee/";
    const { documents, errors } = discover(
      [
        `${folder}${arabic("2026-08-12")}.pdf`,
        `${folder}${arabic("2026-02-30")}.pdf`,
        `${folder}${arabic("2026")}-08-1${ARABIC[3]}.mixed.pdf`,
        `${folder}\uFF12\uFF10\uFF12\uFF16-08-14.full-width.pdf`,
        // Python's `.` after the day takes a `\r`, and no `\n`.
        `${folder}2026-08-15\r`,
        `${folder}2026-08-16\n.pdf`,
      ],
      opens("Expenses:Food:Coffee"),
    );
    expect(
      documents.map(
        (document) =>
          document.type === "document" && [document.date, document.path],
      ),
    ).toEqual([
      ["2026-08-12", `${folder}${arabic("2026-08-12")}.pdf`],
      ["2026-08-13", `${folder}${arabic("2026")}-08-1${ARABIC[3]}.mixed.pdf`],
      ["2026-08-14", `${folder}\uFF12\uFF10\uFF12\uFF16-08-14.full-width.pdf`],
      ["2026-08-15", `${folder}2026-08-15\r`],
    ]);
    expect(errors.map((error) => error.message)).toEqual([
      `Invalid date on document file '${arabic("2026-02-30")}.pdf': day is out of range for month`,
    ]);
  });

  it("links a same-day statement of two accounts to the one Fava links", () => {
    const transfer: DirectiveJson = {
      type: "transaction",
      date: "2026-08-20",
      flag: "*",
      payee: "qa transfer",
      narration: "probe",
      tags: [],
      links: [],
      meta: { document: "2026-08-20.stmt.pdf" },
      postings: [
        {
          account: "Assets:Bank:Checking",
          units: { number: "-1.00", currency: "USD" },
        },
        {
          account: "Assets:Bank:Checking-Old",
          units: { number: "1.00", currency: "USD" },
        },
      ],
    } as DirectiveJson;
    const directives = [
      ...opens("Assets:Bank:Checking", "Assets:Bank:Checking-Old"),
      transfer,
    ];
    const { documents } = discover(
      [
        "documents/Assets/Bank/Checking-Old/2026-08-20.stmt.pdf",
        "documents/Assets/Bank/Checking/2026-08-20.stmt.pdf",
      ],
      directives,
    );
    const files = entryDocumentFiles(
      mergeDiscoveredDocuments(directives, documents),
    );
    expect(files.get(transfer)).toEqual({
      entry: { document: "documents/Assets/Bank/Checking/2026-08-20.stmt.pdf" },
    });
  });
});

// w31-routine/021: rustledger 0.24 stopped reporting a documents root that does not
// exist, so a mistyped one found nothing and the check stayed clean.
describe("a documents root that does not exist", () => {
  const located = (paths: string[], source: string, entryPoint?: string) =>
    discover(paths, undefined, source, entryPoint).errors.map((error) => [
      error.code,
      error.file,
      error.line,
      error.column,
      error.severity,
      error.message,
    ]);

  it("raises Beancount's error on the option that names it", () => {
    expect(
      located(
        ["main.beancount", "receipts/Assets/Bank/Checking/2024-02-01.pdf"],
        'option "title" "Books"\noption "documents" "qa-receipts"\n',
      ),
    ).toEqual([
      [
        "E7006",
        "main.beancount",
        2,
        1,
        "error",
        "Document root 'qa-receipts' does not exist",
      ],
    ]);
  });

  it("names the root resolved against the entry point's directory", () => {
    // Only a root-level `scans/` exists; Beancount looks in `books/scans`.
    expect(
      located(
        ["books/main.beancount", "scans/Assets/Bank/Checking/2024-02-01.pdf"],
        'option "documents" "./scans/"\n',
        "books/main.beancount",
      ),
    ).toEqual([
      [
        "E7006",
        "books/main.beancount",
        1,
        1,
        "error",
        "Document root 'books/scans' does not exist",
      ],
    ]);
  });

  it("reports each missing root and still discovers the others", () => {
    const { documents, errors } = discover(
      ["main.beancount", "documents/Assets/Bank/Checking/2024-02-01.pdf"],
      undefined,
      'option "documents" "missing"\noption "documents" "documents"\n',
    );
    expect(errors.map((error) => [error.line, error.message])).toEqual([
      [1, "Document root 'missing' does not exist"],
    ]);
    expect(documents).toEqual([
      expect.objectContaining({
        path: "documents/Assets/Bank/Checking/2024-02-01.pdf",
      }),
    ]);
  });

  it.each([
    ["a folder with files in it", "docs", ["main.beancount", "docs/x.pdf"]],
    [
      "a folder whose files are deeper",
      "docs",
      ["main.beancount", "docs/a/b/c.pdf"],
    ],
    ["the repository root", ".", ["main.beancount"]],
    ["an empty value (the entry point's folder)", "", ["main.beancount"]],
    ["a file, as bean-check accepts", "main.beancount", ["main.beancount"]],
  ])("accepts %s", (_name, root, paths) => {
    expect(located(paths, `option "documents" "${root}"\n`)).toEqual([]);
  });

  it("does not take a sibling sharing the root's name as a prefix", () => {
    expect(
      located(
        ["main.beancount", "docs-old/x.pdf", "docs.pdf"],
        'option "documents" "docs"\n',
      ),
    ).toEqual([
      [
        "E7006",
        "main.beancount",
        1,
        1,
        "error",
        "Document root 'docs' does not exist",
      ],
    ]);
  });
});

describe("mergeDiscoveredDocuments", () => {
  it("places a discovered document where Beancount sorts it", () => {
    const written: DirectiveJson = {
      type: "document",
      date: "2024-02-01",
      account: "Assets:Bank:Checking",
      path: "receipt.pdf",
    };
    const close: DirectiveJson = {
      type: "close",
      date: "2024-02-01",
      account: "Assets:Bank:Checking",
    };
    const transaction: DirectiveJson = {
      type: "transaction",
      date: "2024-02-01",
      flag: "*",
      narration: "",
      tags: [],
      links: [],
      postings: [],
    };
    const later = open("Assets:Other", "2024-03-01");
    const { documents } = discover([
      "documents/Assets/Bank/Checking/2024-02-01.pdf",
    ]);
    const merged = mergeDiscoveredDocuments(
      [open("Assets:Bank:Checking"), transaction, written, close, later],
      documents,
    );
    // After the day's entries, before its written documents and closes.
    expect(merged.map((directive) => directive.type)).toEqual([
      "open",
      "transaction",
      "document",
      "document",
      "close",
      "open",
    ]);
    expect(merged[2]).toBe(documents[0]);
  });

  it("appends 200,000 documents after the last entry", () => {
    const found = Array.from({ length: 200_000 }, (): DirectiveJson => ({
      type: "document",
      date: "2025-01-01",
      account: "Assets:Bank:Checking",
      path: "receipt.pdf",
    }));
    const merged = mergeDiscoveredDocuments(
      [open("Assets:Bank:Checking")],
      found,
    );
    expect(merged).toHaveLength(200_001);
    expect(merged.at(-1)).toBe(found.at(-1));
  });
});

// w21/758: discovery ran after validation, so a statement dated before its
// account opened raised nothing where bean-check reports it.
describe("a discovered document dated before its account opens", () => {
  const opened = (date: string) => [open("Assets:Bank:Checking", date)];
  const statement = ["documents/Assets/Bank/Checking/2024-02-01.statement.pdf"];
  const source = `option "title" "Books"\n${OPTION}`;

  it("is an inactive reference on the option that found it, naming the file", () => {
    const { errors, reported } = discover(
      statement,
      opened("2024-03-01"),
      source,
    );
    expect(
      errors.map((error) => [
        error.code,
        error.file,
        error.line,
        error.message,
      ]),
    ).toEqual([
      [
        "E1001",
        "main.beancount",
        2,
        `Invalid reference to inactive account 'Assets:Bank:Checking' (document "${statement[0]}")`,
      ],
    ]);
    expect([...reported]).toEqual(["Assets:Bank:Checking"]);
  });

  it("is fine on or after the open", () => {
    const { errors, reported } = discover(
      statement,
      opened("2024-02-01"),
      source,
    );
    expect(errors).toEqual([]);
    expect(reported.size).toBe(0);
  });
});

// w31-routine/342: a statement of an account no entry opens raised nothing, where
// bean-check reports it beside the account's other uses, on line 0.
describe("a discovered document of an account never opened", () => {
  const note = (date: string): DirectiveJson => ({
    type: "note",
    date,
    account: "Liabilities:Card",
    comment: "card statement arrived",
  });
  const statements = [
    "docs/Liabilities/Card/2026-02-01.statement.pdf",
    "docs/Liabilities/Card/2026-03-01.statement.pdf",
  ];
  const source =
    'option "operating_currency" "USD"\noption "documents" "docs"\n';

  it("is an unknown reference on the option that found it, one per file", () => {
    const { documents, errors, reported } = discover(
      statements,
      [open("Assets:Cash", "2026-01-01"), note("2026-01-01")],
      source,
      "main.bean",
    );
    expect(documents.map((document) => document.date)).toEqual([
      "2026-02-01",
      "2026-03-01",
    ]);
    expect(
      errors.map((error) => [
        error.code,
        error.file,
        error.line,
        error.column,
        error.message,
      ]),
    ).toEqual(
      statements.map((path) => [
        "E1001",
        "main.bean",
        2,
        1,
        `Invalid reference to unknown account 'Liabilities:Card' (document "${path}")`,
      ]),
    );
    expect([...reported]).toEqual(["Liabilities:Card"]);
  });

  it("is so whether the document comes before the account's other uses or after", () => {
    expect(
      discover(statements.slice(0, 1), [note("2026-03-05")], source).errors,
    ).toHaveLength(1);
  });
});

// w31-routine/552: Beancount treats whitespace around `option` strings as
// optional and decodes string escapes, matching `scanDirectives`.
describe("option documents spacing, escapes, and multiline strings (w31-routine/552)", () => {
  const statement = "qa-docs/Assets/Bank/Checking/2026-02-01.statement.pdf";

  it.each([
    ["no space after option", 'option"documents" "qa-docs"\n'],
    ["no space between strings", 'option "documents""qa-docs"\n'],
    ["no spaces at all", 'option"documents""qa-docs"\n'],
    ["escaped char in option name", 'option "docu\\ments" "qa-docs"\n'],
    ["escaped char in value", 'option "documents" "qa-\\docs"\n'],
    [
      "glued with lone \\r in trailing comment",
      'option"documents""qa-docs" ; a\rb\r\n',
    ],
    [
      "glued with U+2028 in trailing comment",
      'option"documents""qa-docs" ; note\u2028more\n',
    ],
    ["leading UTF-8 BOM", '\uFEFFoption"documents""qa-docs"\n'],
  ])("discovers documents and detects missing root for %s", (_label, src) => {
    expect(hasDocumentsOption(src)).toBe(true);

    const found = discover(["main.beancount", statement], undefined, src);
    expect(found.errors).toEqual([]);
    expect(found.documents).toEqual([
      expect.objectContaining({
        type: "document",
        date: "2026-02-01",
        account: "Assets:Bank:Checking",
        path: statement,
      }),
    ]);

    const missingSource = src.startsWith("\uFEFF")
      ? `\uFEFFoption "title" "T"\n${src.slice(1)}`
      : `option "title" "T"\n${src}`;
    const missing = discover(["main.beancount"], undefined, missingSource);
    expect(missing.errors.map((e) => [e.code, e.line, e.message])).toEqual([
      ["E7006", 2, "Document root 'qa-docs' does not exist"],
    ]);
  });

  it("ignores control-escaped names, trailing junk after lone \\r, and options inside multiline strings", () => {
    const controlEscaped = 'option "docume\\nts" "qa-docs"\n';
    expect(hasDocumentsOption(controlEscaped)).toBe(false);
    expect(
      discover(["main.beancount"], undefined, controlEscaped).errors,
    ).toEqual([]);

    const junkAfterCr = 'option "documents" "qa-docs"\rjunk\n';
    expect(hasDocumentsOption(junkAfterCr)).toBe(false);
    expect(discover(["main.beancount"], undefined, junkAfterCr).errors).toEqual(
      [],
    );

    const inString = [
      '2026-01-01 note Assets:Bank:Checking "see',
      'option "documents" "qa-docs"',
      'end"',
      "",
    ].join("\n");
    expect(hasDocumentsOption(inString)).toBe(false);
    expect(discover(["main.beancount"], undefined, inString).errors).toEqual(
      [],
    );
  });
});

// Each declaration is walked, as stock walks it; the declarations read, the
// dated files they find and the errors they list each stop at a limit.
describe("a documents root named more than once, or past the limits", () => {
  const checking = "Assets/Bank/Checking";
  const paths = (documents: DirectiveJson[]) =>
    documents.map((document) =>
      document.type === "document" ? document.path : undefined,
    );
  const statements = (root: string, count: number, day = "2024-02-01") =>
    Array.from(
      { length: count },
      (_, at) =>
        `${root === "." ? "" : `${root}/`}${checking}/${day}.statement-${at}.pdf`,
    );
  const roots = (count: number, root = "documents") =>
    `option "documents" "${root}"\n`.repeat(count);

  it("files a document once for each declaration of its root, as stock does", () => {
    const { documents, errors } = discover(
      ["main.beancount", ...statements("documents", 10)],
      undefined,
      roots(3),
    );
    expect(errors).toEqual([]);
    expect(documents).toHaveLength(30);
    expect(new Set(paths(documents)).size).toBe(10);
  });

  it("walks each declaration, however its root is spelled", () => {
    const { documents, errors } = discover(
      ["main.beancount", ...statements("documents", 2)],
      undefined,
      [
        'option "documents" "missing"',
        'option "documents" "documents"',
        'option "documents" "./missing/"',
        'option "documents" "documents/"',
        "",
      ].join("\n"),
    );
    expect(errors.map((error) => [error.line, error.message])).toEqual([
      [1, "Document root 'missing' does not exist"],
      [3, "Document root 'missing' does not exist"],
    ]);
    expect(paths(documents)).toEqual([
      ...statements("documents", 2),
      ...statements("documents", 2),
    ]);
  });

  it(`reads ${MAX_DOCUMENTS_ROOTS} declarations without an error`, () => {
    const { documents, errors } = discover(
      ["main.beancount", ...statements("documents", 2)],
      undefined,
      roots(MAX_DOCUMENTS_ROOTS),
    );
    expect(errors).toEqual([]);
    expect(documents).toHaveLength(2 * MAX_DOCUMENTS_ROOTS);
  });

  it("reads no declaration past the limit, and counts them in one error on the first", () => {
    const { documents, errors } = discover(
      ["main.beancount", ...statements("documents", 2)],
      undefined,
      roots(MAX_DOCUMENTS_ROOTS) +
        roots(2_048 - MAX_DOCUMENTS_ROOTS, "missing"),
    );
    expect(documents).toHaveLength(2 * MAX_DOCUMENTS_ROOTS);
    expect(
      errors.map((error) => [
        error.code,
        error.file,
        error.line,
        error.column,
        error.message,
      ]),
    ).toEqual([
      [
        "TS_DOCUMENTS_ROOTS_LIMIT",
        "main.beancount",
        MAX_DOCUMENTS_ROOTS + 1,
        1,
        `Document roots not read: ${2_048 - MAX_DOCUMENTS_ROOTS}. A ledger reads at most ${MAX_DOCUMENTS_ROOTS} \`option "documents"\` declarations.`,
      ],
    ]);
  });

  it("bounds the documents of repeated roots over many files", () => {
    const { documents, errors } = discover(
      ["main.beancount", ...statements(".", 1_000)],
      undefined,
      roots(2_048, "."),
    );
    expect(documents).toHaveLength(MAX_DOCUMENTS_ROOTS * 1_000);
    expect(errors.map((error) => error.code)).toEqual([
      "TS_DOCUMENTS_ROOTS_LIMIT",
    ]);
  });

  it("reads the repository once for all its roots, not once for each", async () => {
    // `.`, `Assets`, `Assets/Assets`, …: every file lies under every root, in
    // a folder that names no account, so none spends the document limit. Read
    // again for each root, 16 times the roots over 16 times the files took 80
    // to 160 times as long, and 64 roots over 100,000 files over 10 s.
    const nested = (depth: number) =>
      Array.from({ length: depth }, () => "Assets").join("/") || ".";
    const deepest = nested(MAX_DOCUMENTS_ROOTS - 1);
    const { value, ms, limit } = await scaled(100_000, (size) =>
      discover(
        [
          "main.beancount",
          ...Array.from(
            { length: size },
            (_, at) => `${deepest}/Folder${at % 500}/2024-01-01.file-${at}.pdf`,
          ),
        ],
        undefined,
        Array.from(
          { length: (size * MAX_DOCUMENTS_ROOTS) / 100_000 },
          (_, depth) => `option "documents" "${nested(depth)}"\n`,
        ).join(""),
      ),
    );
    expect(ms).toBeLessThan(limit);
    expect(value).toEqual({ documents: [], errors: [], reported: new Set() });
  });

  it(`lists at most ${MAX_PLUGIN_ERRORS} of its errors, and counts the rest in the last`, () => {
    const { documents, errors } = discover(
      ["main.beancount", ...statements("documents", 400)],
      [open("Assets:Bank:Checking", "2025-01-01")],
      roots(MAX_DOCUMENTS_ROOTS),
    );
    // Each document is dated before its account opens.
    expect(documents).toHaveLength(400 * MAX_DOCUMENTS_ROOTS);
    expect(errors).toHaveLength(MAX_PLUGIN_ERRORS + 1);
    expect(errors.slice(0, -1).every((error) => error.code === "E1001")).toBe(
      true,
    );
    expect(errors.at(-1)).toMatchObject({
      code: "TS_PLUGIN_ERRORS_UNLISTED",
      phase: "plugin",
      message: `Document discovery errors not listed: ${400 * MAX_DOCUMENTS_ROOTS - MAX_PLUGIN_ERRORS}.`,
    });
  });

  it("stops at the limit, with one error on the option line it stopped in", () => {
    const scans = statements("scans", 2, "2024-03-01");
    const { documents, errors } = discover(
      [
        "main.beancount",
        ...statements("documents", MAX_DISCOVERED_DOCUMENTS),
        ...scans,
      ],
      undefined,
      'option "documents" "documents"\noption "documents" "scans"\n',
    );
    expect(documents).toHaveLength(MAX_DISCOVERED_DOCUMENTS);
    expect(paths(documents).some((path) => path?.startsWith("scans/"))).toBe(
      false,
    );
    expect(
      errors.map((error) => [
        error.code,
        error.file,
        error.line,
        error.column,
        error.message,
      ]),
    ).toEqual([
      [
        "TS_DOCUMENT_DISCOVERY_LIMIT",
        "main.beancount",
        2,
        1,
        `Document discovery stopped at '${scans[0]}': it reads at most ${MAX_DISCOVERED_DOCUMENTS} dated files for one ledger.`,
      ],
    ]);
  });
});
