import { addIncludes, assertLiteralIncludePath } from "../routed-includes";
import { BadUserInputError } from "@/shared/errors";

// w23-routine/062: a routed write's new file is included from the entry point.
describe("addIncludes", () => {
  it("adds the lines after the last include, keeping a per-year list together", () => {
    const main = [
      'option "title" "Books"',
      'include "txns/2025.bean"',
      'include "txns/2026.bean"',
      "",
      "2020-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    expect(addIncludes(main, ["txns/2027.bean"])).toBe(
      [
        'option "title" "Books"',
        'include "txns/2025.bean"',
        'include "txns/2026.bean"',
        'include "txns/2027.bean"',
        "",
        "2020-01-01 open Assets:Cash USD",
        "",
      ].join("\n"),
    );
  });

  it("appends them when the file has no include", () => {
    expect(
      addIncludes("2020-01-01 open Assets:Cash USD\n\n", ["a.bean", "b.bean"]),
    ).toBe(
      '2020-01-01 open Assets:Cash USD\ninclude "a.bean"\ninclude "b.bean"\n',
    );
    expect(addIncludes("", ["a.bean"])).toBe('include "a.bean"\n');
  });

  // w31-routine/553: `include"..."` without whitespace is a real include anchor.
  it('anchors after a tight-spaced `include"..."` directive', () => {
    const main = [
      'option "title" "Books"',
      'include"txns/2025.bean"',
      'include"txns/2026.bean"',
      "",
      "2020-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    expect(addIncludes(main, ["txns/2027.bean"])).toBe(
      [
        'option "title" "Books"',
        'include"txns/2025.bean"',
        'include"txns/2026.bean"',
        'include "txns/2027.bean"',
        "",
        "2020-01-01 open Assets:Cash USD",
        "",
      ].join("\n"),
    );
  });

  // w31-routine/116: where the lines went maps an error below them back to its line.
  it("says where it put the lines, in a CRLF file too", () => {
    const seen: [number, number][] = [];
    const record = (start: number, lines: number) => seen.push([start, lines]);
    const main =
      'option "t" "B"\r\ninclude "a.bean"\r\n\r\n2020-01-01 open A\r\n';
    const written = addIncludes(main, ["b.bean", "c.bean"], "path", record);
    expect(written.split("\r\n").slice(2, 4)).toEqual([
      'include "b.bean"',
      'include "c.bean"',
    ]);
    addIncludes("2020-01-01 open A\n\n", ["b.bean"], "path", record);
    addIncludes("", ["b.bean"], "path", record);
    addIncludes("x\n", [], "path", record);
    expect(seen).toEqual([
      [2, 2],
      [1, 1],
      [0, 1],
    ]);
  });

  it("quotes a path so it reads back intact, and changes nothing for none", () => {
    expect(addIncludes("", ['odd "name".bean'])).toBe(
      'include "odd \\"name\\".bean"\n',
    );
    expect(addIncludes("x\n", [])).toBe("x\n");
  });

  // w31-routine/093: glob metacharacters in an include target cannot be loaded literally.
  it.each([
    "books/q[1].bean",
    "books/q[1.bean",
    "books/*.bean",
    "books/?.bean",
  ])("refuses glob metacharacter path %p", (badPath) => {
    expect(() => assertLiteralIncludePath(badPath, "toPath")).toThrow(
      BadUserInputError,
    );
    expect(() => addIncludes("", [badPath], "toPath")).toThrow(
      /toPath.*glob metacharacter/,
    );
  });
});

// w21/695: a CRLF entry point gained a bare-LF include line.
// w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`, and a
// `"` on it opens no string, so the include after it is still the anchor.
describe("addIncludes over lines Beancount skips (w31-routine/099)", () => {
  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )("anchors after the include below a %s line %s", (start, _case, quote) => {
    const main = `${start} see the note${quote}\ninclude "a.bean"\n\n2020-01-01 open Assets:Cash USD\n`;
    expect(addIncludes(main, ["b.bean"])).toBe(
      `${start} see the note${quote}\ninclude "a.bean"\ninclude "b.bean"\n\n2020-01-01 open Assets:Cash USD\n`,
    );
  });
});

// w31-routine/269: a quote on a column-0 tag line opens a string that runs to the
// next `"`, so stock reads no include where that string closes, and reads the
// lines after it.
describe("addIncludes after a tag line's quote (w31-routine/269)", () => {
  const TAG = '#NOTE bought a 27" monitor';
  const COFFEE = '2026-08-30 * "Coffee qa"\n  Assets:Cash  -4.50 USD\n';

  it("takes no include the string closes in for an anchor", () => {
    const main = `${TAG}\ninclude "a.bean"\n\n2020-01-01 open Assets:Cash USD\n`;
    expect(addIncludes(main, ["b.bean"])).toBe(`${main}include "b.bean"\n`);
  });

  it("anchors after an include below the string", () => {
    const main = `${TAG}\n${COFFEE}include "a.bean"\n\n2020-01-01 open Assets:Cash USD\n`;
    expect(addIncludes(main, ["b.bean"])).toBe(
      `${TAG}\n${COFFEE}include "a.bean"\ninclude "b.bean"\n\n2020-01-01 open Assets:Cash USD\n`,
    );
  });
});

describe("addIncludes in a CRLF file", () => {
  const crlf = (lines: string[]) => lines.join("\r\n");

  it("keeps every line CRLF when it adds after the last include", () => {
    const main = crlf([
      'include "txns/2025.bean"',
      "",
      "2020-01-01 open Assets:Cash USD",
      "",
    ]);
    const out = addIncludes(main, ["txns/2026.bean"]);
    expect(out).toBe(
      crlf([
        'include "txns/2025.bean"',
        'include "txns/2026.bean"',
        "",
        "2020-01-01 open Assets:Cash USD",
        "",
      ]),
    );
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("appends in CRLF when the file has no include", () => {
    const out = addIncludes(crlf(["2020-01-01 open Assets:Cash USD", "", ""]), [
      "a.bean",
      "b.bean",
    ]);
    expect(out).toBe(
      crlf([
        "2020-01-01 open Assets:Cash USD",
        'include "a.bean"',
        'include "b.bean"',
        "",
      ]),
    );
  });

  it("does not leave a dangling carriage return when the include is the last line", () => {
    const out = addIncludes('include "a.bean"', ["b.bean"]);
    expect(out).toBe('include "a.bean"\ninclude "b.bean"');
    const crlfOut = addIncludes(
      crlf(['include "a.bean"', 'include "z.bean"']),
      ["b.bean"],
    );
    expect(crlfOut.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  // w31-routine/097: multiline strings and prose lines must never act as include anchors.
  it("never splices inside a multiline string in LF or CRLF files", () => {
    const lines = [
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      'include utilities and trash"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      "",
    ];
    expect(addIncludes(lines.join("\n"), ["qa-moved.bean"])).toBe(
      `${lines.join("\n")}include "qa-moved.bean"\n`,
    );
    expect(addIncludes(crlf(lines), ["qa-moved.bean"])).toBe(
      `${crlf(lines)}include "qa-moved.bean"\r\n`,
    );
  });

  it("anchors after the last real double-quoted include, ignoring multiline strings, prose, comments, and org headings", () => {
    const main = [
      '; comment with "unclosed quote',
      '* Heading with "unclosed quote',
      'include "odd \\"name\\".bean" ; keep',
      "",
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      'include \\"qa-sub.bean\\"',
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    expect(addIncludes(main, ["qa-moved.bean"])).toBe(
      [
        '; comment with "unclosed quote',
        '* Heading with "unclosed quote',
        'include "odd \\"name\\".bean" ; keep',
        'include "qa-moved.bean"',
        "",
        '2026-08-30 * "Landlord" "Monthly rent',
        "include qa-sub.bean",
        'include \\"qa-sub.bean\\"',
        'end of memo"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );

    const afterClosed = [
      '2026-08-30 * "Landlord" "Monthly rent',
      '* bullet closing quote"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      'include "txns/2025.bean"',
      "",
    ].join("\n");
    expect(addIncludes(afterClosed, ["txns/2026.bean"])).toBe(
      [
        '2026-08-30 * "Landlord" "Monthly rent',
        '* bullet closing quote"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        'include "txns/2025.bean"',
        'include "txns/2026.bean"',
        "",
      ].join("\n"),
    );

    const proseLineOutsideString = [
      "include utilities and trash",
      "2020-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    expect(addIncludes(proseLineOutsideString, ["txns/2026.bean"])).toBe(
      `${proseLineOutsideString}include "txns/2026.bean"\n`,
    );
  });
});
