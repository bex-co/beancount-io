import { appendBlocks, lineEndingOf, withLineEnding } from "../line-ending";
import {
  atLinesBeforeEdits,
  lineBeforeEdits,
  refuseProjectedErrors,
} from "../new-ledger-errors";

const BOM = String.fromCharCode(0xfeff);

// w21/673: the add path wrote LF lines onto a CRLF file.
describe("lineEndingOf", () => {
  it("reads the first line's ending", () => {
    expect(lineEndingOf("a\r\nb\r\n")).toBe("\r\n");
    expect(lineEndingOf("a\nb\n")).toBe("\n");
    expect(lineEndingOf("")).toBe("\n");
    expect(lineEndingOf("no newline")).toBe("\n");
  });
});

it("does not double a block that already has CRLF", () => {
  expect(withLineEnding("a\r\nb\n", "\r\n")).toBe("a\r\nb\r\n");
});

// w5/1260: each block ends with format_entries' blank line, and the append put
// a separator after the one the last add left, so every add after the first
// sat below two blank lines. Fava appends "\n" + the entry.
describe("appendBlocks", () => {
  const OPEN = "2026-11-27 open Assets:Qa\n\n";
  const TX = '2026-11-28 * "Lunch"\n  Assets:Cash  -1 USD\n  Expenses:Food\n\n';

  it("writes one blank line before the block and one newline after it", () => {
    expect(appendBlocks("a\n", [OPEN])).toMatchObject({
      text: "a\n\n2026-11-27 open Assets:Qa\n",
      from: 3,
      preview: "2026-11-27 open Assets:Qa\n",
      blocks: [{ startLine: 2, lineCount: 1 }],
    });
  });

  it("adds after a previous add as it added the first time", () => {
    const first = appendBlocks("a\n", [OPEN]).text;
    expect(appendBlocks(first, [TX]).text).toBe(
      `a\n\n2026-11-27 open Assets:Qa\n\n${TX.trimEnd()}\n`,
    );
  });

  it.each([
    ["already ends with a blank line", "a\n\n"],
    ["ends with several", "a\n\n\n\n"],
    ["has no newline at the end", "a"],
  ])("adds one blank line to a file that %s", (_case, current) => {
    expect(appendBlocks(current, [OPEN])).toMatchObject({
      text: "a\n\n2026-11-27 open Assets:Qa\n",
      from: 3,
      preview: "2026-11-27 open Assets:Qa\n",
      blocks: [{ startLine: 2, lineCount: 1 }],
    });
  });

  it.each([
    ["empty", ""],
    ["only blank lines", "\n\n"],
  ])("starts a file that is %s with the block", (_case, current) => {
    expect(appendBlocks(current, [OPEN])).toMatchObject({
      text: "2026-11-27 open Assets:Qa\n",
      from: 0,
      preview: "2026-11-27 open Assets:Qa\n",
      blocks: [{ startLine: 0, lineCount: 1 }],
    });
  });

  it("keeps one blank line between the blocks of one batch", () => {
    expect(appendBlocks("a\n", [TX, OPEN])).toMatchObject({
      text: `a\n\n${TX}2026-11-27 open Assets:Qa\n`,
      from: 3,
      preview: `${TX}2026-11-27 open Assets:Qa\n`,
      blocks: [
        { startLine: 2, lineCount: 3 },
        { startLine: 6, lineCount: 1 },
      ],
    });
  });

  it("keeps a CRLF file CRLF", () => {
    const first = appendBlocks("a\r\n", [OPEN]).text;
    expect(appendBlocks(first, [TX])).toMatchObject({
      text: `a\r\n\r\n2026-11-27 open Assets:Qa\r\n\r\n${withLineEnding(TX.trimEnd(), "\r\n")}\r\n`,
      from: 34,
      preview: `${withLineEnding(TX.trimEnd(), "\r\n")}\r\n`,
      blocks: [{ startLine: 4, lineCount: 3 }],
    });
  });
});

// w31-routine/570: appending blocks into a file that ends inside unpopped
// pushtag/pushmeta scopes isolates the appended blocks from those scopes while
// keeping pre-existing unpopped scopes, BOM, CRLF, block ranges, preview, and
// line-edit mapping accurate.
describe("appendBlocks open push-scope isolation (w31-routine/570)", () => {
  const TX1 =
    '2026-12-13 * "qa-bulk" "first"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD\n\n';
  const TX2 =
    '2026-12-14 * "qa-bulk" "second"\n  Expenses:Food  7.00 USD\n  Assets:Cash  -7.00 USD\n\n';

  it("steps above trailing plain column-0 pushes and maps tail lines back", () => {
    const current = [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "",
      "pushtag #qa-work",
      'pushmeta qa_project: "alpha"',
      "",
    ].join("\n");
    const result = appendBlocks(current, [TX1], ["in the entry being added"]);
    expect(result.text).toBe(
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "",
        TX1.trimEnd(),
        "",
        "pushtag #qa-work",
        'pushmeta qa_project: "alpha"',
        "",
      ].join("\n"),
    );
    expect(result.preview).toBe(`${TX1.trimEnd()}\n`);
    expect(result.blocks).toEqual([{ startLine: 3, lineCount: 3 }]);
    // Lines before the insertion stay at 0..1; trailing pushes (now lines 7..8)
    // map back to their original 0-based lines 3..4.
    expect(lineBeforeEdits(0, result.edits)).toBe(0);
    expect(lineBeforeEdits(1, result.edits)).toBe(1);
    expect(lineBeforeEdits(3, result.edits)).toBeUndefined();
    expect(lineBeforeEdits(7, result.edits)).toBe(3);
    expect(lineBeforeEdits(8, result.edits)).toBe(4);

    // A second add shares the gap without stacking pop/push pairs.
    const second = appendBlocks(result.text, [TX2]);
    expect(second.text).toBe(
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "",
        TX1.trimEnd(),
        "",
        TX2.trimEnd(),
        "",
        "pushtag #qa-work",
        'pushmeta qa_project: "alpha"',
        "",
      ].join("\n"),
    );
    expect(second.blocks).toEqual([{ startLine: 7, lineCount: 3 }]);
    expect(second.preview).toBe(`${TX2.trimEnd()}\n`);
  });

  it("pops open scopes in reverse order before a batch and re-pushes in push order after", () => {
    const current = [
      "pushtag #qa-work",
      'pushmeta qa_project: "alpha"',
      "",
      '2026-12-12 * "scoped"',
      "  Expenses:Food  3.00 USD",
      "  Assets:Cash  -3.00 USD",
      "",
    ].join("\n");
    const result = appendBlocks(
      current,
      [TX1, TX2],
      [
        "in entry 0 being added to main.bean",
        "in entry 1 being added to main.bean",
      ],
    );
    const expectedInserted = [
      "popmeta qa_project:",
      "poptag #qa-work",
      TX1.trimEnd(),
      "",
      TX2.trimEnd(),
      "pushtag #qa-work",
      'pushmeta qa_project: "alpha"',
      "",
    ].join("\n");
    expect(result.text).toBe(`${current}\n${expectedInserted}`);
    expect(result.preview).toBe(expectedInserted);
    // Line 7: popmeta, line 8: poptag, line 9..11: TX1, line 12: blank, line 13..15: TX2.
    expect(result.blocks).toEqual([
      { startLine: 9, lineCount: 3 },
      { startLine: 13, lineCount: 3 },
    ]);
    const editsMap = new Map([["main.bean", result.edits]]);
    expect(() =>
      refuseProjectedErrors(
        {
          errorsBefore: 2,
          errorsAfter: 3,
          newErrors: [
            {
              message: "Account Expenses:Food was never opened",
              source: { filename: "main.bean", lineno: 14 },
            },
          ],
        },
        "add",
        editsMap,
      ),
    ).toThrow(/in entry 1 being added to main\.bean/);

    // A subsequent add steps above the trailing re-pushed lines and shares one gap.
    const next = appendBlocks(result.text, [
      "2026-12-15 open Assets:Savings\n",
    ]);
    expect((next.text.match(/^poptag #qa-work$/gmu) ?? []).length).toBe(1);
    expect((next.text.match(/^popmeta qa_project:$/gmu) ?? []).length).toBe(1);
    expect(next.blocks).toEqual([{ startLine: 17, lineCount: 1 }]);
  });

  it("handles outer open scope combined with a multiline trailing push and maps tail lines", () => {
    const current = [
      "pushtag #outer",
      'pushmeta memo: "line 1',
      'line 2"',
      '2026-12-12 * "scoped"',
      "  Expenses:Food  3.00 USD",
      "  Assets:Cash  -3.00 USD",
      "",
      "pushtag #trailing",
      "",
    ].join("\n");
    const result = appendBlocks(current, [TX1]);
    expect(result.text).toBe(
      [
        "pushtag #outer",
        'pushmeta memo: "line 1',
        'line 2"',
        '2026-12-12 * "scoped"',
        "  Expenses:Food  3.00 USD",
        "  Assets:Cash  -3.00 USD",
        "",
        "popmeta memo:",
        "poptag #outer",
        TX1.trimEnd(),
        "pushtag #outer",
        'pushmeta memo: "line 1',
        'line 2"',
        "",
        "pushtag #trailing",
        "",
      ].join("\n"),
    );
    expect(result.blocks).toEqual([{ startLine: 9, lineCount: 3 }]);
    // `pushtag #trailing` was at 0-based line 7; now at line 16 (1-based 17).
    expect(result.text.split("\n")[16]).toBe("pushtag #trailing");
    expect(lineBeforeEdits(16, result.edits)).toBe(7);
    const mapped = atLinesBeforeEdits(
      {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          {
            message: "tail error",
            source: { filename: "main.bean", lineno: 17 },
          },
        ],
      },
      new Map([["main.bean", result.edits]]),
    );
    expect(mapped.newErrors[0]!.source!.lineno).toBe(8);
  });

  it("isolates indented and syntax-recovered open pushes without stepping above them", () => {
    for (const [line, pop, push] of [
      ["  pushtag #indented", "poptag #indented", "pushtag #indented"],
      ["#TODO pushtag #recovered", "poptag #recovered", "pushtag #recovered"],
      ['  pushmeta qa_ind: "yes"', "popmeta qa_ind:", 'pushmeta qa_ind: "yes"'],
      [
        '#TODO pushmeta qa_rec: "val"',
        "popmeta qa_rec:",
        'pushmeta qa_rec: "val"',
      ],
    ] as const) {
      const result = appendBlocks(`${line}\n`, [TX1]);
      expect(result.text).toBe(
        [line, "", pop, TX1.trimEnd(), push, ""].join("\n"),
      );
      expect(result.blocks).toEqual([{ startLine: 3, lineCount: 3 }]);
      expect(result.preview).toBe([pop, TX1.trimEnd(), push, ""].join("\n"));
    }
  });

  it("keeps leading UTF-8 BOM at byte 0 and CRLF line endings when stepping above line 0 or isolating", () => {
    const pushOnly = `${BOM}pushtag #work\r\n`;
    const stepped = appendBlocks(pushOnly, [TX1]);
    expect(stepped.text).toBe(
      `${BOM}${withLineEnding(TX1.trimEnd(), "\r\n")}\r\n\r\npushtag #work\r\n`,
    );
    expect(stepped.from).toBe(1);
    expect(stepped.preview).toBe(
      `${withLineEnding(TX1.trimEnd(), "\r\n")}\r\n`,
    );
    expect(stepped.blocks).toEqual([{ startLine: 0, lineCount: 3 }]);
    expect(lineBeforeEdits(4, stepped.edits)).toBe(0);

    const bomEmpty = `${BOM}\r\n`;
    const intoBomEmpty = appendBlocks(bomEmpty, [TX1]);
    expect(intoBomEmpty.text).toBe(
      `${BOM}${withLineEnding(TX1.trimEnd(), "\r\n")}\r\n`,
    );
    expect(intoBomEmpty.from).toBe(1);
    expect(intoBomEmpty.preview).toBe(
      `${withLineEnding(TX1.trimEnd(), "\r\n")}\r\n`,
    );
  });

  it("leaves balanced pushtag/poptag scopes untouched and appends at EOF", () => {
    const balanced = [
      "pushtag #work",
      '2026-12-12 * "scoped"',
      "  Expenses:Food  3.00 USD",
      "  Assets:Cash  -3.00 USD",
      "poptag #work",
      "",
    ].join("\n");
    const result = appendBlocks(balanced, [TX1]);
    expect(result.text).toBe(`${balanced}\n${TX1.trimEnd()}\n`);
    expect(result.preview).toBe(`${TX1.trimEnd()}\n`);
    expect(result.blocks).toEqual([{ startLine: 6, lineCount: 3 }]);
  });
});
