import {
  addIncludeLines,
  assertLiteralIncludePath,
  formatDocumentLine,
  formatIncludeLine,
  formatOptionLine,
  globMatches,
  includedPath,
  includeTargetFor,
  movedDocumentTarget,
  parseIncludeLine,
  refileDocuments,
  resolveDocumentTarget,
  resolveIncludeTarget,
  scanIncludeLines,
  stripIncludeFromLine,
} from "@/features/ledger/utils/include-target";
import { BadUserInputError } from "@/shared/errors";

describe("include lines", () => {
  it.each([
    ['include "x.bean"', "x.bean", '"'],
    ['  include "my file.bean"  ; note', "my file.bean", '"'],
    ['include "c\\"x.bean"', 'c"x.bean', '"'],
    // w31-routine/553: optional horizontal whitespace before double-quoted targets,
    // C-lexer escape decoding, and U+2028/U+2029/lone-CR inside trailing comments.
    ['include"x.bean"', "x.bean", '"'],
    ['  include"my file.bean" ; note', "my file.bean", '"'],
    ['include"x.bean";note', "x.bean", '"'],
    ['include"c\\"x.bean"', 'c"x.bean', '"'],
    ['include"a\\\\b.bean"', "a\\b.bean", '"'],
    ['include"s\\ub.bean"', "sub.bean", '"'],
    ['include"s\\tb.bean"', "s\tb.bean", '"'],
    ['include"x.bean" ; note\u2028more', "x.bean", '"'],
    ['include"x.bean" ; a\rb\r', "x.bean", '"'],
    ["include 'x.bean'", "x.bean", "'"],
    ["include x.bean", "x.bean", ""],
  ])("reads the target of %p", (line, target, quote) => {
    expect(parseIncludeLine(line)).toMatchObject({ target, quote });
  });

  it.each([
    'option "title" "x"',
    "; include x.bean",
    "include",
    "included",
    'include "unclosed',
    'include"x.bean" junk',
    'include"x.bean"\rjunk',
  ])("reads %p as no include", (line) =>
    expect(parseIncludeLine(line)).toBeNull(),
  );

  // w31-routine/286: stock's grammar takes one path after `include`, then the line's
  // end or a `;` comment, and loads no file for any other line, as the
  // ledger service now reads it, so none of these includes its file here.
  it.each([
    'include "x.bean" "y.bean"',
    'include "x.bean", "y.bean"',
    'include "x.bean" #archived',
    'include "x.bean" # archived',
    'include "x.bean" // archived',
    'include "x.bean" archived',
    'include "x.bean" 2024',
  ])("reads %p, which stock refuses, as no include", (line) =>
    expect(parseIncludeLine(line)).toBeNull(),
  );

  // w31-routine/294: stock's lexer reads a token written against `include` as one of
  // its own (`include1` is the keyword and a number) and loads no file, as
  // the ledger service now reads it.
  it.each([
    'include1 "x.bean"',
    'includes "x.bean"',
    'include- "x.bean"',
    'include& "x.bean"',
    'includeX "x.bean"',
    'include"q" "x.bean"',
  ])("reads %p, a token written against the keyword, as no include", (line) =>
    expect(parseIncludeLine(line)).toBeNull(),
  );

  it.each([
    ['include "x.bean" ; keep', "y.bean", 'include "y.bean" ; keep'],
    ['include"x.bean"', "y.bean", 'include"y.bean"'],
    ['  include"x.bean" ; keep', "y.bean", '  include"y.bean" ; keep'],
    ['include"x.bean";keep', "y.bean", 'include"y.bean";keep'],
    ['include "x.bean"', 'c"x\\y.bean', 'include "c\\"x\\\\y.bean"'],
    ["include 'x.bean'", "y.bean", "include 'y.bean'"],
    ["include x.bean", "my file.bean", 'include "my file.bean"'],
  ])("rewrites %p to name %p", (line, target, written) => {
    const rewritten = formatIncludeLine(parseIncludeLine(line)!, target);
    expect(rewritten).toBe(written);
    expect(parseIncludeLine(rewritten)?.target).toBe(target);
  });

  // w31-routine/097: stateful scanning skips lines inside multiline Beancount strings.
  it("scanIncludeLines tracks multiline strings, escapes, comments, org headings, and CRLF", () => {
    const content = [
      '; comment with "unclosed',
      '* Heading with "unclosed',
      'include "before.bean"',
      '2026-08-30 * "Landlord" "Monthly rent with \\"quote\\" and \\\\',
      "include fake-bare.bean",
      "include 'fake-single.bean'",
      'include \\"fake-escaped.bean\\"',
      '* closing bullet"',
      "  Expenses:Food  1.00 USD",
      'include "after.bean"',
    ].join("\r\n");

    const found = scanIncludeLines(content)
      .filter((entry) => entry.include !== null)
      .map((entry) => ({ index: entry.index, target: entry.include!.target }));

    expect(found).toEqual([
      { index: 2, target: "before.bean" },
      { index: 9, target: "after.bean" },
    ]);
  });
});

// w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`, and a
// `"` on it opens no string, so the include after it is still an include.
describe("scanIncludeLines over lines Beancount skips (w31-routine/099)", () => {
  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )("finds the include after a %s line %s", (start, _case, quote) => {
    const content = `${start} see the 5 note${quote}\ninclude "a.bean"\n`;
    expect(
      scanIncludeLines(content)
        .filter((entry) => entry.include !== null)
        .map((entry) => [entry.index, entry.include!.target]),
    ).toEqual([[1, "a.bean"]]);
    expect(addIncludeLines(content, ["b.bean"])).toBe(
      `${start} see the 5 note${quote}\ninclude "a.bean"\ninclude "b.bean"\n`,
    );
  });

  it.each(["*", "#", ":", "!", "&", "?", "%"])(
    "reads a %s line inside a multiline string as the string's content",
    (start) => {
      const content = [
        '2026-08-30 note Assets:Cash "first line',
        `${start} still the note"`,
        'include "a.bean"',
      ].join("\n");
      expect(
        scanIncludeLines(content)
          .filter((entry) => entry.include !== null)
          .map((entry) => entry.index),
      ).toEqual([2]);
    },
  );
});

// w31-routine/266: a `"` Beancount's lexer reads inside an invalid token opens no
// string, so the include after it is still an include.
describe("scanIncludeLines after a stray quote (w31-routine/266)", () => {
  it.each([
    '2026-08-30 * "BESTBUY" "Dell 27" Monitor"',
    'option "title" "Joe"s Books"',
    '2026-08-30 * "Shop" "first line \\\nsecond line"',
  ])("finds the include after %j", (stray) => {
    const content = `${stray}\ninclude "a.bean"\n`;
    expect(
      scanIncludeLines(content)
        .filter((entry) => entry.include !== null)
        .map((entry) => entry.include!.target),
    ).toEqual(["a.bean"]);
  });
});

// w31-routine/100: the engine reads a file past a leading byte-order mark, so line 1
// behind one is read as written, and the mark survives every rewrite.
describe("scanIncludeLines behind a byte-order mark (w31-routine/100)", () => {
  it("finds the include after a first-line odd-quote # line", () => {
    const content = '\uFEFF# a 5" ruler\ninclude "a.bean"\n';
    expect(
      scanIncludeLines(content)
        .filter((entry) => entry.include !== null)
        .map((entry) => [entry.index, entry.include!.target]),
    ).toEqual([[1, "a.bean"]]);
    expect(addIncludeLines(content, ["b.bean"])).toBe(
      '\uFEFF# a 5" ruler\ninclude "a.bean"\ninclude "b.bean"\n',
    );
  });

  it("keeps the mark on a first-line include's line and its rewrite", () => {
    const content = '\uFEFFinclude "a.bean"\ninclude "b.bean"';
    const scanned = scanIncludeLines(content);
    expect(scanned.map((entry) => entry.include?.target)).toEqual([
      "a.bean",
      "b.bean",
    ]);
    expect(scanned.map((entry) => entry.line).join("\n")).toBe(content);
    expect(scanned[0]!.include!.prefix).toBe("\uFEFFinclude ");
    expect(formatIncludeLine(scanned[0]!.include!, "c.bean")).toBe(
      '\uFEFFinclude "c.bean"',
    );
  });
});

// w31-routine/133: a relative `document` filename resolves against its own file's
// folder, so a file moving to another folder has it rewritten.
describe("document lines", () => {
  const documentOf = (line: string) => scanIncludeLines(line)[0]!.document;

  it.each([
    ['2026-08-30 document Assets:Cash "receipt.txt"', "receipt.txt"],
    ['2026/08/30 document Assets:Cash "r.txt" #trip ; c', "r.txt"],
    ['2026-8-3\tdocument\tAssets:Cash\t"r.txt"\r', "r.txt"],
    ['2026-08-30 document Assets:Cash "we\\"ird.txt"', 'we"ird.txt'],
    // w31-routine/571: date-glued, tight-quoted, indented, BOM-prefixed,
    // extended-date, and C-escaped `document` directives.
    ['2026-01-15document Assets:Cash "receipt.txt"', "receipt.txt"],
    ['2026-01-15document Assets:Cash"receipt.txt"', "receipt.txt"],
    ['  2026-08-30 document Assets:Cash "receipt.txt"', "receipt.txt"],
    [
      '\t2026-01-16document Assets:Cash "receipt.txt" #trip ; c\r',
      "receipt.txt",
    ],
    ['\uFEFF2026-01-17document Assets:Cash "receipt.txt"', "receipt.txt"],
    ['\uFEFF  2026-01-17 document Assets:Cash "receipt.txt"', "receipt.txt"],
    ['02026-01-015document Assets:Cash "receipt.txt"', "receipt.txt"],
    [
      '2026-01-15 document Assets:Cash "a\\tb\\nc\\rd\\\\e\\"\\uf.txt"',
      'a\tb\nc\rd\\e"uf.txt',
    ],
    ['2026-01-15 document Assets:Cash "a\\\u2028b.txt"', "a\u2028b.txt"],
  ])("reads the filename of %p", (line, target) => {
    expect(documentOf(line)).toMatchObject({ target });
  });

  it.each([
    '2026-08-30 note Assets:Cash "receipt.txt"',
    '2026-08-30 documentAssets:Cash "receipt.txt"',
    '; 2026-08-30 document Assets:Cash "receipt.txt"',
    '20260830 document Assets:Cash "receipt.txt"',
    "2026-08-30 document Assets:Cash receipt.txt",
    '2026-08-30 document Assets:Cash "open',
  ])("reads %p as no document", (line) => expect(documentOf(line)).toBeNull());

  it("skips a document line inside a multiline string, and keeps a mark on line 1", () => {
    const scanned = scanIncludeLines(
      [
        '\uFEFF2026-08-30 document Assets:Cash "a.txt"',
        '2026-08-31 * "memo',
        '2026-08-31 document Assets:Cash "b.txt"',
        'end"',
      ].join("\n"),
    );
    expect(scanned.map((entry) => entry.document?.target ?? null)).toEqual([
      "a.txt",
      null,
      null,
      null,
    ]);
    expect(formatDocumentLine(scanned[0]!.document!, "d/a.txt")).toBe(
      '\uFEFF2026-08-30 document Assets:Cash "d/a.txt"',
    );
  });

  it("writes the filename escaped, keeping the rest of the line", () => {
    const line = '2026-08-30 document Assets:Cash "r.txt" #trip ; c\r';
    expect(formatDocumentLine(documentOf(line)!, 'd/we"ird\\x.txt')).toBe(
      '2026-08-30 document Assets:Cash "d/we\\"ird\\\\x.txt" #trip ; c\r',
    );
    const control = formatDocumentLine(
      documentOf('  2026-01-15document Assets:Cash "a\\tb.txt" ; c')!,
      "d/a\tb\nc\rd.txt",
    );
    expect(control).toBe(
      '  2026-01-15document Assets:Cash "d/a\\tb\\nc\\rd.txt" ; c',
    );
    expect(documentOf(control)?.target).toBe("d/a\tb\nc\rd.txt");
  });

  const files = new Set([
    "books/receipt.txt",
    "receipt.txt",
    "shared/s.pdf",
    "books/a\tb.txt",
    "books/a\nb.txt",
    "books/a\rb.txt",
  ]);
  const exists = (path: string) => files.has(path);
  it.each([
    ["books/docs.bean", "docs.bean", "receipt.txt", "books/receipt.txt"],
    ["books/docs.bean", "books/sub/docs.bean", "receipt.txt", "../receipt.txt"],
    [
      "books/docs.bean",
      "other/docs.bean",
      "./receipt.txt",
      "../books/receipt.txt",
    ],
    ["books/docs.bean", "docs.bean", "./receipt.txt", "./books/receipt.txt"],
    ["books/docs.bean", "docs.bean", "../shared/s.pdf", "shared/s.pdf"],
    ["docs.bean", "books/docs.bean", "receipt.txt", "../receipt.txt"],
    ["books/docs.bean", "docs.bean", "a\tb.txt", "books/a\tb.txt"],
    ["books/docs.bean", "docs.bean", "a\nb.txt", "books/a\nb.txt"],
    ["books/docs.bean", "docs.bean", "a\rb.txt", "books/a\rb.txt"],
  ])("moves %s to %s: %p reads %p", (oldPath, newPath, target, written) => {
    expect(movedDocumentTarget(oldPath, newPath, target, exists)).toBe(written);
  });

  it.each([
    ["books/docs.bean", "books/docs2.bean", "receipt.txt"],
    ["books/docs.bean", "docs.bean", "/books/receipt.txt"],
    ["books/docs.bean", "docs.bean", "https://example.com/r.txt"],
    ["books/docs.bean", "docs.bean", "missing.txt"],
    ["books/docs.bean", "docs.bean", "../../outside.txt"],
    ["a/docs.bean", "b/docs.bean", "../shared/s.pdf"],
    ["books/docs.bean", "docs.bean", ""],
  ])("leaves %s → %s's %p as written", (oldPath, newPath, target) => {
    expect(
      movedDocumentTarget(oldPath, newPath, target, exists),
    ).toBeUndefined();
  });
});

// w31-routine/214: an `option` line read as Beancount applies one, so a rename can
// rewrite the account an option names.
describe("option lines", () => {
  const optionOf = (line: string) => scanIncludeLines(line)[0]!.option;

  it.each([
    ['option "account_current_earnings" "NetIncome"', "NetIncome"],
    ['  option\t"account_current_earnings" "NetIncome" ; c\r', "NetIncome"],
    ['option"account_current_earnings""NetIncome"', "NetIncome"],
    ['option "account_current_earnings" "Net\\"Income"', 'Net"Income'],
    [
      'option "account_current_earnings" "NetIncome" ; note\u2028more',
      "NetIncome",
    ],
    ['option "account_current_earnings" "NetIncome" ; a\rb\r', "NetIncome"],
  ])("reads the value of %p", (line, value) => {
    expect(optionOf(line)).toMatchObject({
      name: "account_current_earnings",
      value,
    });
  });

  it('decodes option string escapes like decodeStringLiteral (\\n, \\t, \\r, \\b, \\f, \\\\, \\", and identity)', () => {
    expect(
      optionOf('option "docu\\ments" "a\\tb\\nc\\rd\\be\\ff\\\\g\\"h"'),
    ).toMatchObject({
      name: "documents",
      value: 'a\tb\nc\rd\be\ff\\g"h',
    });
    expect(optionOf('option "docume\\nts" "docs"')?.name).toBe("docume\nts");
  });

  it.each([
    'option "account_current_earnings" "NetIncome" extra',
    'option "account_current_earnings" "NetIncome"\rjunk',
    '; option "account_current_earnings" "NetIncome"',
    'option "account_current_earnings"',
    "option account_current_earnings NetIncome",
    '2026-08-30 document Assets:Cash "option.txt"',
  ])("reads %p as no option", (line) => expect(optionOf(line)).toBeNull());

  it("skips an option line inside a multiline string, and keeps a mark on line 1", () => {
    const scanned = scanIncludeLines(
      ['﻿option "title" "T"', '2026-08-31 * "memo', 'option "title" "U"'].join(
        "\n",
      ),
    );
    expect(scanned.map((entry) => entry.option?.value ?? null)).toEqual([
      "T",
      null,
      null,
    ]);
    expect(formatOptionLine(scanned[0]!.option!, "V")).toBe(
      '﻿option "title" "V"',
    );
  });

  it("writes the value escaped, keeping the rest of the line", () => {
    const line = '  option  "title"\t"T" ; c\r';
    expect(formatOptionLine(optionOf(line)!, 'a"b\\c')).toBe(
      '  option  "title"\t"a\\"b\\\\c" ; c\r',
    );
  });
});

// w31-routine/181: a file that stays has each `document` filename naming a moved file
// rewritten to name it where it went.
describe("refileDocuments", () => {
  const MOVES = new Map([
    [
      "docs/Assets/Bank/Checking/2026-08-15.statement.pdf",
      "docs/Assets/Bank/Main/2026-08-15.statement.pdf",
    ],
    [
      "docs/Assets/Bank/Checking/Joint/j.pdf",
      "docs/Assets/Bank/Main/Joint/j.pdf",
    ],
  ]);

  it.each([
    [
      "main.bean",
      "docs/Assets/Bank/Checking/2026-08-15.statement.pdf",
      "docs/Assets/Bank/Main/2026-08-15.statement.pdf",
    ],
    [
      "main.bean",
      "./docs/Assets/Bank/Checking/2026-08-15.statement.pdf",
      "./docs/Assets/Bank/Main/2026-08-15.statement.pdf",
    ],
    [
      "books/statements.bean",
      "../docs/Assets/Bank/Checking/Joint/j.pdf",
      "../docs/Assets/Bank/Main/Joint/j.pdf",
    ],
    [
      "books/statements.bean",
      "/docs/Assets/Bank/Checking/2026-08-15.statement.pdf",
      "/docs/Assets/Bank/Main/2026-08-15.statement.pdf",
    ],
    // A file inside the old folder stays, so it reaches the new one by `..`.
    [
      "docs/Assets/Bank/Checking/2026.bean",
      "2026-08-15.statement.pdf",
      "../Main/2026-08-15.statement.pdf",
    ],
    [
      "main.bean",
      "docs/Assets/Bank/Savings/../Checking/2026-08-15.statement.pdf",
      "docs/Assets/Bank/Main/2026-08-15.statement.pdf",
    ],
  ])("in %s rewrites %p to %p", (path, target, written) => {
    const line = (name: string) =>
      `2026-08-15 document Assets:Other "${name}" ^stmt ; kept\r`;
    expect(refileDocuments(path, `\uFEFF${line(target)}\n`, MOVES)).toBe(
      `\uFEFF${line(written)}\n`,
    );
  });

  it("rewrites date-glued, indented, BOM-prefixed, and escape-bearing document lines (w31-routine/571)", () => {
    const moves = new Map([
      ...MOVES,
      ["docs/Assets/Bank/Checking/a\tb.pdf", "docs/Assets/Bank/Main/a\tb.pdf"],
      ["docs/Assets/Bank/Checking/a\nb.pdf", "docs/Assets/Bank/Main/a\nb.pdf"],
    ]);
    const content = [
      '\uFEFF2026-08-15document Assets:Bank:Main "../docs/Assets/Bank/Checking/2026-08-15.statement.pdf" ^stmt',
      '  2026-08-16 document Assets:Bank:Main "../docs/Assets/Bank/Checking/Joint/j.pdf"',
      '\t2026-08-16document Assets:Bank:Main"../docs/Assets/Bank/Checking/a\\tb.pdf"\r',
      '2026-08-17document Assets:Bank:Main "../docs/Assets/Bank/Checking/a\\nb.pdf"',
      '2026-08-18 documentAssets:Bank:Main "../docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
      "",
    ].join("\n");
    expect(refileDocuments("books/docs.bean", content, moves)).toBe(
      [
        '\uFEFF2026-08-15document Assets:Bank:Main "../docs/Assets/Bank/Main/2026-08-15.statement.pdf" ^stmt',
        '  2026-08-16 document Assets:Bank:Main "../docs/Assets/Bank/Main/Joint/j.pdf"',
        '\t2026-08-16document Assets:Bank:Main"../docs/Assets/Bank/Main/a\\tb.pdf"\r',
        '2026-08-17document Assets:Bank:Main "../docs/Assets/Bank/Main/a\\nb.pdf"',
        '2026-08-18 documentAssets:Bank:Main "../docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
        "",
      ].join("\n"),
    );
  });

  it("leaves every other line as written, byte for byte", () => {
    const content = [
      'option "documents" "docs"',
      '2026-08-15 document Assets:Bank:Checking "docs/Assets/Bank/Checking/other.pdf"',
      '2026-08-15 document Assets:Bank:Checking "https://example.com/docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
      '2026-08-15 note Assets:Bank:Checking "docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
      '; 2026-08-15 document Assets:Bank:Checking "docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
      '2026-08-16 * "memo',
      '2026-08-15 document Assets:Bank:Checking "docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
      'end"',
      "",
    ].join("\r\n");
    expect(refileDocuments("main.bean", content, MOVES)).toBe(content);
    expect(
      refileDocuments(
        "main.bean",
        '2026-08-15 document A:B "docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
        new Map(),
      ),
    ).toBe(
      '2026-08-15 document A:B "docs/Assets/Bank/Checking/2026-08-15.statement.pdf"',
    );
  });
});

describe("include targets", () => {
  it.each([
    ["main.bean", "x.bean", "x.bean"],
    ["d/inc.bean", "x.bean", "d/x.bean"],
    ["d/inc.bean", "../b.bean", "b.bean"],
    ["inc.bean", "./b.bean", "b.bean"],
    ["d/inc.bean", "/b.bean", "b.bean"],
    ["d/inc.bean", "*.bean", "d/*.bean"],
    // w23-routine/533: the ledger service's rows for its own rule.
    ["main.bean", "txns\\2026.bean", "txns/2026.bean"],
    ["main.bean", ".\\x.bean", "x.bean"],
    ["d/inc.bean", "..\\x.bean", "x.bean"],
    ["d/inc.bean", "\\x.bean", "d/x.bean"],
    ["main.bean", "a\\b/../c.bean", "a/c.bean"],
    ["main.bean", "C:\\books\\x.bean", "C:/books/x.bean"],
    ["main.bean", "x.bean\\", "x.bean"],
    ["main.bean", "x.bean/", "x.bean"],
    ["main.bean", "..\\..\\x.bean", "../../x.bean"],
    ["main.bean", "/../x.bean", "../x.bean"],
    ["d/inc.bean", "..\\txns\\*.bean", "txns/*.bean"],
  ])("resolves %p's %p to %p", (including, target, resolved) => {
    expect(resolveIncludeTarget(including, target)).toBe(resolved);
  });

  it("leaves a `\\` in a document's filename, as the ledger does", () => {
    expect(resolveDocumentTarget("d/inc.bean", "..\\s\\jan.pdf")).toBe(
      "d/..\\s\\jan.pdf",
    );
    expect(resolveDocumentTarget("d/inc.bean", "../s/jan.pdf")).toBe(
      "s/jan.pdf",
    );
  });

  it.each([
    ["main.bean", "c.bean", "b.bean", "c.bean"],
    ["inc3.bean", "c.bean", "./b.bean", "./c.bean"],
    ["d/inc.bean", "e/c.bean", "../b.bean", "../e/c.bean"],
    ["d/inc.bean", "d/y.bean", "./x.bean", "./y.bean"],
    ["d/inc.bean", "c.bean", "./x.bean", "../c.bean"],
    ["d/inc.bean", "e/c.bean", "/b.bean", "/e/c.bean"],
    ["main.bean", "e/c.bean", "txns\\b.bean", "e/c.bean"],
    ["main.bean", "e/c.bean", ".\\b.bean", "./e/c.bean"],
    ["d/inc.bean", "e/c.bean", "..\\b.bean", "../e/c.bean"],
  ])(
    "names %p's new target %p in the style of %p",
    (including, path, previous, target) => {
      expect(includeTargetFor(including, path, previous)).toBe(target);
      expect(resolveIncludeTarget(including, target)).toBe(path);
    },
  );
});

describe("include globs", () => {
  it.each([
    ["d/*.bean", "d/x.bean", true],
    ["d/*.bean", "e/x.bean", false],
    ["d/*.bean", "d/sub/x.bean", false],
    ["d/*.bean", "d/.hidden.bean", false],
    ["d/.*.bean", "d/.hidden.bean", true],
    ["d/?.bean", "d/x.bean", true],
    ["d/?.bean", "d/xy.bean", false],
    ["d/[a-c].bean", "d/b.bean", true],
    ["d/[!a-c].bean", "d/b.bean", false],
    ["d/[]].bean", "d/].bean", true],
    ["d/[.bean", "d/[.bean", true],
    ["**/*.bean", "x.bean", true],
    ["**/*.bean", "a/b/x.bean", true],
    ["**/*.bean", "a/.git2/x.bean", false],
    ["d/**", "d/a/x.bean", true],
    ["d/**/x.bean", "d/x.bean", true],
    // A trailing `**` spans what is under the folder before it, as Python's
    // glob and the ledger's matcher read it: neither the folder's own path
    // nor a file the segment before it took is under it.
    ["d/**", "d", false],
    ["d/**", "d/a.bean", true],
    ["*/**", "a.bean", false],
    ["*/**", "d/a.bean", true],
    ["a/*/**", "a/b.bean", false],
    ["**", "a.bean", true],
    ["**", ".hidden.bean", false],
    // w31-routine/588: astral Unicode code points (emoji, CJK Ext B) in
    // literal segments, wildcards, `?`, and `[...]` classes / ranges.
    ["📒/*.bean", "📒/2026.bean", true],
    ["📒/*.bean", "archive/2026.bean", false],
    ["💰*.bean", "💰2026.bean", true],
    ["💰*.bean", "📒2026.bean", false],
    ["?.bean", "📒.bean", true],
    ["?.bean", "📒💰.bean", false],
    ["[📒💰].bean", "📒.bean", true],
    ["[📒💰].bean", "💰.bean", true],
    ["[!📒].bean", "📒.bean", false],
    ["[!📒].bean", "💰.bean", true],
    ["[💰-📒].bean", "💳.bean", true],
    ["[a-📒].bean", "！.bean", true],
    ["[\uE000-📒].bean", "📒.bean", true],
    ["𠀀/*.bean", "𠀀/2026.bean", true],
    ["d/[!]].bean", "d/].bean", false],
    ["d/[!]].bean", "d/📒.bean", true],
    ["d/[📒.bean", "d/[📒.bean", true],
  ])("%p matching %p is %p", (pattern, path, matches) => {
    expect(globMatches(pattern, path)).toBe(matches);
  });

  // w23-routine/483: an escaped name is one file; anything else with a glob
  // character left in it is a pattern.
  it.each([
    ["main.bean", "a.bean", "a.bean"],
    ["main.bean", "a[[]1].bean", "a[1].bean"],
    ["d/inc.bean", "../e[[]1]/a[[]b].bean", "e[1]/a[b].bean"],
    ["main.bean", "[*][?][[].bean", "*?[.bean"],
  ])("%p's %p names the one file %p", (including, target, path) => {
    expect(includedPath(including, target)).toBe(path);
    expect(globMatches(resolveIncludeTarget(including, target), path)).toBe(
      true,
    );
  });

  it.each([
    ["main.bean", "*.bean"],
    ["main.bean", "**/*.bean"],
    ["main.bean", "[ab].bean"],
    ["main.bean", "a[1].bean"],
    ["main.bean", "a[[1].bean"],
    ["main.bean", "a[![].bean"],
    ["main.bean", "a[][*].bean"],
    ["main.bean", "a[[]1]*.bean"],
    // The declaring folder is part of the pattern Beancount expands.
    ["d[1]/inc.bean", "a[[]1].bean"],
    ["main.bean", "https://example.com/a.bean"],
  ])("%p's %p names no single file", (including, target) => {
    expect(includedPath(including, target)).toBeNull();
  });

  it("matches a long name against many stars without backtracking", () => {
    const pattern = `d/${"*a".repeat(40)}*b`;
    expect(globMatches(pattern, `d/${"a".repeat(2000)}`)).toBe(false);
  });
});

// w23-routine/062: a routed write's new file joins the closure from the entry point.
describe("addIncludeLines", () => {
  it("adds the lines after the last include, keeping a per-year list together", () => {
    const main = [
      'include "txns/2025.bean"',
      "include 'txns/2026.bean' ; per year",
      "",
      "2020-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    expect(addIncludeLines(main, ["txns/2027.bean"])).toBe(
      [
        'include "txns/2025.bean"',
        "include 'txns/2026.bean' ; per year",
        'include "txns/2027.bean"',
        "",
        "2020-01-01 open Assets:Cash USD",
        "",
      ].join("\n"),
    );
  });

  // w31-routine/553: tight-spaced `include"..."` is also an include anchor.
  it('anchors after a tight-spaced `include"..."` directive', () => {
    const main = [
      'include"txns/2025.bean"',
      "",
      "2020-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    expect(addIncludeLines(main, ["txns/2026.bean"])).toBe(
      [
        'include"txns/2025.bean"',
        'include "txns/2026.bean"',
        "",
        "2020-01-01 open Assets:Cash USD",
        "",
      ].join("\n"),
    );
  });

  it("appends them when the file has none, and reads back what it wrote", () => {
    const written = addIncludeLines("2020-01-01 open Assets:Cash USD\n\n", [
      "a.bean",
      'odd "name".bean',
    ]);
    expect(written).toBe(
      '2020-01-01 open Assets:Cash USD\ninclude "a.bean"\ninclude "odd \\"name\\".bean"\n',
    );
    expect(
      written
        .split("\n")
        .flatMap((line) => parseIncludeLine(line)?.target ?? []),
    ).toEqual(["a.bean", 'odd "name".bean']);
    expect(addIncludeLines("x\n", [])).toBe("x\n");
  });

  // w31-routine/116: where the lines went maps an error below them back to its line.
  it("says where it put the lines", () => {
    const seen: { at: number; lines: number }[] = [];
    const record = (insertion: { at: number; lines: number }) =>
      seen.push(insertion);
    const main = 'option "title" "T"\ninclude "a.bean"\n\n2020-01-01 open A\n';
    const after = addIncludeLines(main, ["b.bean", "c.bean"], "path", record);
    expect(after.split("\n").slice(2, 4)).toEqual([
      'include "b.bean"',
      'include "c.bean"',
    ]);
    addIncludeLines("2020-01-01 open A\n\n", ["b.bean"], "path", record);
    addIncludeLines("", ["b.bean"], "path", record);
    addIncludeLines("x\n", [], "path", record);
    expect(seen).toEqual([
      { at: 2, lines: 2 },
      { at: 1, lines: 1 },
      { at: 0, lines: 1 },
    ]);
  });

  // w31-routine/093: glob metacharacters in an include target cannot be matched literally.
  it.each([
    "books/q[1].bean",
    "books/q[1.bean",
    "books/*.bean",
    "books/?.bean",
  ])("refuses glob metacharacter path %p", (badPath) => {
    expect(() => assertLiteralIncludePath(badPath, "toPath")).toThrow(
      BadUserInputError,
    );
    expect(() => addIncludeLines("", [badPath], "toPath")).toThrow(
      /toPath.*glob metacharacter/,
    );
  });

  it("allows literal paths without glob metacharacters", () => {
    expect(() =>
      assertLiteralIncludePath("books/q1.bean", "toPath"),
    ).not.toThrow();
    expect(() =>
      assertLiteralIncludePath("books/q1].bean", "toPath"),
    ).not.toThrow();
  });

  // w31-routine/097: lines inside multiline Beancount strings are content, not include directives.
  it("ignores include-like lines inside multiline strings when anchoring new includes", () => {
    const noRealIncludes = [
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      "include 'qa-sub.bean'",
      'include \\"qa-sub.bean\\"',
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    expect(addIncludeLines(noRealIncludes, ["qa-moved.bean"])).toBe(
      `${noRealIncludes}include "qa-moved.bean"\n`,
    );

    const withEarlierInclude = [
      'include "txns/2025.bean"',
      "",
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    expect(addIncludeLines(withEarlierInclude, ["txns/2026.bean"])).toBe(
      [
        'include "txns/2025.bean"',
        'include "txns/2026.bean"',
        "",
        '2026-08-30 * "Landlord" "Monthly rent',
        "include qa-sub.bean",
        'end of memo"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );

    const withLaterInclude = [
      '; comment with "unclosed quote',
      '* Heading with "unclosed quote',
      '2026-08-30 * "Landlord" "Monthly rent',
      'include qa-sub.bean"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      'include "txns/2025.bean"',
      "",
    ].join("\n");
    expect(addIncludeLines(withLaterInclude, ["txns/2026.bean"])).toBe(
      [
        '; comment with "unclosed quote',
        '* Heading with "unclosed quote',
        '2026-08-30 * "Landlord" "Monthly rent',
        'include qa-sub.bean"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        'include "txns/2025.bean"',
        'include "txns/2026.bean"',
        "",
      ].join("\n"),
    );
  });
});

// w31-routine/573: syntax-recovered `include` and `option` directives written
// past an earlier syntax error on the same line (matching `ledger`'s
// `file-map-loader.ts` and `collect-plugins.ts`).
describe("syntax-recovered include and option directives (w31-routine/573)", () => {
  it.each<[string, string, string]>([
    ['// include "sub.bean"', "sub.bean", '// include "sub2.bean"'],
    ['//include "sub.bean"', "sub.bean", '//include "sub2.bean"'],
    ['// include"sub.bean"', "sub.bean", '// include"sub2.bean"'],
    ['-- include "sub.bean"', "sub.bean", '-- include "sub2.bean"'],
    ['TODO: include "sub.bean"', "sub.bean", 'TODO: include "sub2.bean"'],
    ['x include "sub.bean"', "sub.bean", 'x include "sub2.bean"'],
    ['#TODO include "sub.bean"', "sub.bean", '#TODO include "sub2.bean"'],
    ['"note" include "sub.bean"', "sub.bean", '"note" include "sub2.bean"'],
    ['foo" include "sub.bean"', "sub.bean", 'foo" include "sub2.bean"'],
    [
      'option "title" "t" include "sub.bean"',
      "sub.bean",
      'option "title" "t" include "sub2.bean"',
    ],
    [
      'option"title""t"include"sub.bean"',
      "sub.bean",
      'option"title""t"include"sub2.bean"',
    ],
    [
      'plugin "beancount.plugins.auto_accounts" include "sub.bean"',
      "sub.bean",
      'plugin "beancount.plugins.auto_accounts" include "sub2.bean"',
    ],
    [
      'pushmeta k1: include "sub.bean"',
      "sub.bean",
      'pushmeta k1: include "sub2.bean"',
    ],
    [
      'include "a.bean" include "sub.bean"',
      "sub.bean",
      'include "a.bean" include "sub2.bean"',
    ],
    [
      '#TODO include "a.bean" include "sub.bean"',
      "sub.bean",
      '#TODO include "a.bean" include "sub2.bean"',
    ],
    ['includeinclude "sub.bean"', "sub.bean", 'includeinclude "sub2.bean"'],
    ['pushtaginclude "sub.bean"', "sub.bean", 'pushtaginclude "sub2.bean"'],
    [
      'pushmeta1 include "sub.bean"',
      "sub.bean",
      'pushmeta1 include "sub2.bean"',
    ],
    [
      '2026-01-31 include "sub.bean"',
      "sub.bean",
      '2026-01-31 include "sub2.bean"',
    ],
    [
      '2026-02-01 * "a" include "sub.bean"',
      "sub.bean",
      '2026-02-01 * "a" include "sub2.bean"',
    ],
    [
      '2026-02-01 balance Assets:Cash 0 USD include "sub.bean"',
      "sub.bean",
      '2026-02-01 balance Assets:Cash 0 USD include "sub2.bean"',
    ],
    [
      '2026-01-15 document Assets:Cash "r.txt" include "sub.bean"',
      "sub.bean",
      '2026-01-15 document Assets:Cash "r.txt" include "sub2.bean"',
    ],
    [
      '// include "sub/*.bean" ; keep\r',
      "sub/*.bean",
      '// include "sub2.bean" ; keep\r',
    ],
    ['// include "a\\"b\\tc.bean"', 'a"b\tc.bean', '// include "sub2.bean"'],
  ])(
    "recovers and rewrites column-0 include on %p",
    (line, target, rewritten) => {
      const parsed = parseIncludeLine(line);
      expect(parsed?.target).toBe(target);
      expect(formatIncludeLine(parsed!, "sub2.bean")).toBe(rewritten);

      const scanned = scanIncludeLines(line)[0]!;
      expect(scanned.include?.target).toBe(target);
      expect(scanned.option).toBeNull();
      expect(scanned.document).toBeNull();
      expect(formatIncludeLine(scanned.include!, "sub2.bean")).toBe(rewritten);
    },
  );

  it("preserves a line-1 UTF-8 BOM on recovered include and option lines", () => {
    const inc = scanIncludeLines('\uFEFF// include "sub.bean" ; note\r')[0]!;
    expect(inc.include?.target).toBe("sub.bean");
    expect(inc.include?.keywordAt).toBe(4);
    expect(formatIncludeLine(inc.include!, "sub2.bean")).toBe(
      '\uFEFF// include "sub2.bean" ; note\r',
    );

    const opt = scanIncludeLines(
      '\uFEFF// option "account_current_earnings" "Earnings:QA" ; note\r',
    )[0]!;
    expect(opt.option).toMatchObject({
      name: "account_current_earnings",
      value: "Earnings:QA",
    });
    expect(formatOptionLine(opt.option!, "Earnings:New")).toBe(
      '\uFEFF// option "account_current_earnings" "Earnings:New" ; note\r',
    );
  });

  it.each<[string, string, string, string]>([
    [
      '// option "documents" "docs"',
      "documents",
      "docs",
      '// option "documents" "next"',
    ],
    [
      '// option "name_equity" "Kapital"',
      "name_equity",
      "Kapital",
      '// option "name_equity" "next"',
    ],
    [
      '// option "account_current_earnings" "Earnings:QA" ; c\r',
      "account_current_earnings",
      "Earnings:QA",
      '// option "account_current_earnings" "next" ; c\r',
    ],
    [
      '#off option "documents" "docs"',
      "documents",
      "docs",
      '#off option "documents" "next"',
    ],
    [
      'optionoption "documents" "docs"',
      "documents",
      "docs",
      'optionoption "documents" "next"',
    ],
    [
      'include "a.bean" option "documents" "docs"',
      "documents",
      "docs",
      'include "a.bean" option "documents" "next"',
    ],
    [
      'option "documents" "a" option "documents" "b"',
      "documents",
      "b",
      'option "documents" "a" option "documents" "next"',
    ],
    [
      '2026-01-01 * "a" option "documents" "docs"',
      "documents",
      "docs",
      '2026-01-01 * "a" option "documents" "next"',
    ],
    [
      '2026-01-15 document Assets:Cash "r.txt" option "documents" "docs"',
      "documents",
      "docs",
      '2026-01-15 document Assets:Cash "r.txt" option "documents" "next"',
    ],
    [
      '// option"docu\\ments""docs\\/sub"',
      "documents",
      "docs/sub",
      '// option"docu\\ments""next"',
    ],
    [
      '"note" option "documents" "docs"',
      "documents",
      "docs",
      '"note" option "documents" "next"',
    ],
    [
      'foo" option "documents" "docs"',
      "documents",
      "docs",
      'foo" option "documents" "next"',
    ],
  ])(
    "recovers and rewrites column-0 option on %p",
    (line, name, value, rewritten) => {
      const scanned = scanIncludeLines(line)[0]!;
      expect(scanned.include).toBeNull();
      expect(scanned.document).toBeNull();
      expect(scanned.option).toMatchObject({ name, value });
      expect(formatOptionLine(scanned.option!, "next")).toBe(rewritten);
    },
  );

  it("recovers indented include and option directives inside dated blocks, and ignores them outside", () => {
    const inside = [
      '2026-02-01 * "a"',
      '  Assets:Cash -5.00 USD include "sub.bean"',
      '2026-02-02 * "b"',
      '  ref: "x" option "name_equity" "Kapital"',
      '// 2026-02-03 * "c"',
      '  Assets:Cash -1.00 USD include "after-recovered-header.bean"',
      'option "title" "t" 2026-02-04 * "d"',
      '  Assets:Cash -1.00 USD option "documents" "docs"',
      "",
    ].join("\n");
    const scanned = scanIncludeLines(inside);
    expect(scanned[1]!.include?.target).toBe("sub.bean");
    expect(formatIncludeLine(scanned[1]!.include!, "sub2.bean")).toBe(
      '  Assets:Cash -5.00 USD include "sub2.bean"',
    );
    expect(scanned[3]!.option).toMatchObject({
      name: "name_equity",
      value: "Kapital",
    });
    expect(scanned[5]!.include?.target).toBe("after-recovered-header.bean");
    expect(scanned[7]!.option).toMatchObject({
      name: "documents",
      value: "docs",
    });

    const outside = [
      'option "title" "T"',
      '  Assets:Cash -5.00 USD include "sub.bean"',
      '  // include "sub.bean"',
      '  Assets:Cash -5.00 USD option "documents" "docs"',
      '2026-02-01 * "a"',
      '  include "first.bean"',
      '  Assets:Cash -5.00 USD include "after-block-ended.bean"',
      '2026-02-02 * "b"',
      '  include: "sub.bean"',
      '  option: "documents"',
      '  memo: "include \\"sub.bean\\""',
      "",
    ].join("\n");
    const outsideScanned = scanIncludeLines(outside);
    expect(
      outsideScanned.flatMap((entry) =>
        entry.include ? [[entry.index, entry.include.target]] : [],
      ),
    ).toEqual([[5, "first.bean"]]);
    expect(
      outsideScanned.flatMap((entry) =>
        entry.option ? [[entry.index, entry.option.name]] : [],
      ),
    ).toEqual([[0, "title"]]);
  });

  it.each([
    '; include "sub.bean"',
    '* include "sub.bean"',
    '# include "sub.bean"',
    '## include "sub.bean"',
    ': include "sub.bean"',
    '! include "sub.bean"',
    '& include "sub.bean"',
    '? include "sub.bean"',
    '% include "sub.bean"',
    '// include "sub.bean" junk',
    '// include "a.bean" "b.bean"',
    '// include "sub.bean" 2026-02-01 * "a"',
    '"include "sub.bean"',
    'myinclude"sub.bean"',
    '// myinclude"sub.bean"',
    'Xinclude "sub.bean"',
    'pushmeta include: "sub.bean"',
    '; option "documents" "docs"',
    '* option "documents" "docs"',
    '# option "documents" "docs"',
    '// option "documents" "docs" extra',
    'option "documents" "docs" 2026-02-01 * "a"',
    // w31-routine/604: standalone indented includes with trailing non-comment
    // tokens (refused by stock Beancount 3.2.3 and ledger) must not match.
    '  include "sub.bean" extra',
    '  include "sub.bean" "sub2.bean"',
    '  include "sub.bean" #archived',
    '  include "sub.bean" # archived',
    '  include "sub*.bean" extra',
    '\tinclude "sub.bean" extra',
    '  include"sub.bean" extra',
    '  includes "sub.bean"',
    '  include1 "sub.bean"',
    '\uFEFF  include "sub.bean" extra',
  ])("ignores non-executed line %p", (line) => {
    const scanned = scanIncludeLines(line)[0]!;
    expect(scanned.include).toBeNull();
    expect(scanned.option).toBeNull();
  });

  it("distinguishes clean standalone indented includes from standalone indented includes with trailing text (w31-routine/604)", () => {
    const content = [
      "2026-01-01 open Assets:Cash USD",
      "",
      '  include "sub.bean" extra',
      '  include "sub2.bean"',
      '  include "sub3.bean" ; keep',
      '  include"sub4.bean"',
      "",
    ].join("\n");
    const scanned = scanIncludeLines(content);
    expect(
      scanned.flatMap((entry) =>
        entry.include ? [[entry.index, entry.include.target]] : [],
      ),
    ).toEqual([
      [3, "sub2.bean"],
      [4, "sub3.bean"],
      [5, "sub4.bean"],
    ]);
  });

  it("ignores recovered-looking include and option lines inside multiline strings", () => {
    const content = [
      '2026-08-30 custom "memo" "first',
      '// include " TRUE "',
      '// option "documents" "docs"',
      'second"',
      '// include "real.bean"',
      '// option "documents" "real-docs"',
      "",
    ].join("\n");
    const scanned = scanIncludeLines(content);
    expect(
      scanned.flatMap((e) => (e.include ? [e.include.target] : [])),
    ).toEqual(["real.bean"]);
    expect(
      scanned.flatMap((e) =>
        e.option ? [[e.option.name, e.option.value]] : [],
      ),
    ).toEqual([["documents", "real-docs"]]);
  });

  it("strips recovered includes without corrupting valid preceding directives or postings", () => {
    const drop = (target: string) => target === "sub.bean";
    const strip = (line: string, header?: string) => {
      const content = header ? `${header}\n${line}` : line;
      const entry = scanIncludeLines(content).at(-1)!;
      expect(entry.include).not.toBeNull();
      return stripIncludeFromLine(entry.line, entry.include!, drop);
    };

    expect(strip('// include "sub.bean"')).toBeNull();
    expect(strip('#TODO include "sub.bean"')).toBeNull();
    expect(strip('includeinclude "sub.bean"')).toBeNull();
    expect(strip('2026-01-31 include "sub.bean"')).toBeNull();
    expect(strip('include "sub.bean" include "sub.bean"')).toBeNull();
    expect(strip('option "title" "t" include "sub.bean"')).toBe(
      'option "title" "t"',
    );
    expect(strip('option "title" "t" include "sub.bean" ; keep\r')).toBe(
      'option "title" "t" ; keep\r',
    );
    expect(strip('option "title" "include" include "sub.bean"')).toBe(
      'option "title" "include"',
    );
    expect(strip('2026-02-01 * "a" include "sub.bean"')).toBe(
      '2026-02-01 * "a"',
    );
    expect(
      strip('2026-02-01 * "a" include "sub.bean" include "sub.bean"'),
    ).toBe('2026-02-01 * "a"');
    expect(strip('include "kept.bean" include "sub.bean"')).toBe(
      'include "kept.bean"',
    );
    expect(
      strip('  Assets:Cash -5.00 USD include "sub.bean"', '2026-02-01 * "a"'),
    ).toBe("  Assets:Cash -5.00 USD");
    expect(
      strip('  ref: "x" include "sub.bean" ; c\r', '2026-02-01 * "a"'),
    ).toBe('  ref: "x" ; c\r');
    expect(strip('  // include "sub.bean"', '2026-02-01 * "a"')).toBeNull();
  });
});
