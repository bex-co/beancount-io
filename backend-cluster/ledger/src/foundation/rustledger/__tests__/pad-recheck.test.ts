import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { errorsHiddenByUnusedPads, withoutPads } from "../pad-recheck";
import { grown, SCALE } from "./growth";

/** The unused pads reported. */
const added = (...args: Parameters<typeof errorsHiddenByUnusedPads>) =>
  errorsHiddenByUnusedPads(...args).added;

/**
 * w21/675, w31-routine/272: the pads Beancount reports unused. Since 0.25 the engine's
 * balance verdicts beside them are stock's (w6/m14), so only which pad is
 * unused is read here (WASM-free); the live checks are in `verify:rustledger`.
 */
const MAIN = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  100.00 USD
2026-02-04 balance Assets:Cash  100.00 USD
`;
const pad: DirectiveJson = {
  type: "pad",
  date: "2026-02-01",
  account: "Assets:Cash",
  source_account: "Equity:Open",
};
const padding: DirectiveJson = {
  type: "transaction",
  date: "2026-02-01",
  flag: "P",
  narration: "(Padding)",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Cash", units: { number: "10.00", currency: "USD" } },
    { account: "Equity:Open", units: { number: "-10.00", currency: "USD" } },
  ],
};
const failed: BeancountError = {
  message: "Balance failed for Assets:Cash: expected 100.00 USD, got 90.00 USD",
  code: "E2001",
  phase: "validate",
  hint: null,
  file: "main.bean",
  line: 4,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
};

describe("errorsHiddenByUnusedPads", () => {
  it("reports the unused pad", () => {
    const errors = added([pad], [], { "main.bean": MAIN }, []);
    expect(errors.map((e) => [e.code, e.line])).toEqual([["E2003", 2]]);
  });

  it("does not repeat an error the engine already had", () => {
    const errors = added([pad], [], { "main.bean": MAIN }, [
      { ...failed, message: "Unused Pad entry", code: "E2003", line: 2 },
      failed,
    ]);
    expect(errors).toEqual([]);
  });

  it("leaves a pad that padded alone", () => {
    expect(added([pad], [padding], { "main.bean": MAIN }, [])).toEqual([]);
  });

  // The engine reported the pad that filled the 02-02 balance unused; its
  // padding is served, so it was used.
  it("clears the engine's Unused Pad entry on a pad whose padding is served", () => {
    const engineUnused: BeancountError = {
      ...failed,
      code: "E2003",
      message: "Unused Pad entry",
      line: 2,
    };
    expect(
      errorsHiddenByUnusedPads([pad], [padding], { "main.bean": MAIN }, [
        engineUnused,
      ]),
    ).toEqual({ added: [], cleared: [engineUnused] });
  });

  describe("twin pads", () => {
    const twins = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  100.00 USD
2026-02-04 balance Assets:Cash  110.00 USD
`;
    const first: DirectiveJson = { ...pad };
    const second: DirectiveJson = { ...pad };

    it("reports the earlier twin unused", () => {
      const result = errorsHiddenByUnusedPads(
        [first, second],
        [padding],
        { "main.bean": twins },
        [],
      );
      expect(result.added.map((e) => [e.code, e.line])).toEqual([["E2003", 2]]);
    });

    it("reports every twin but the last", () => {
      const triplets = twins.replace(
        "2026-02-02 balance",
        "2026-02-01 pad Assets:Cash Equity:Open\n2026-02-02 balance",
      );
      const errors = added(
        [first, second, { ...pad }],
        [padding],
        { "main.bean": triplets },
        [],
      );
      expect(errors.map((e) => [e.code, e.line])).toEqual([
        ["E2003", 2],
        ["E2003", 3],
      ]);
    });

    // Stock meets pads by date, then line number whatever the file, so the
    // twin written first stays unused even in a file the engine reads later.
    // The engine's own "Unused Pad entry" on the last twin goes.
    it("keeps the twin on the later line, across files", () => {
      const files = {
        "main.bean": `include "other.bean"\n2026-01-01 open Assets:Cash\n2026-02-01 pad Assets:Cash Equity:Open\n2026-02-02 balance Assets:Cash  100.00 USD\n`,
        "other.bean": "2026-02-01 pad Assets:Cash Equity:Open\n",
      };
      const engineUnused: BeancountError = {
        ...failed,
        code: "E2003",
        message: "Unused Pad entry",
        line: 3,
      };
      const result = errorsHiddenByUnusedPads(
        [first, second],
        [padding],
        files,
        [engineUnused],
      );
      expect(result.added.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", "other.bean", 1],
      ]);
      expect(result.cleared).toEqual([engineUnused]);
    });

    // w31-routine/331: of twins on the same line of two files stock pads from the
    // one its loader reads later, so the entry point's is unused. The files
    // are read in the engine's load order, not as the file map lists them.
    it("leaves the entry point's twin unused when both sit on one line", () => {
      const files = {
        "other.bean": ";\n;\n2026-02-01 pad Assets:Cash Equity:Open\n",
        "main.bean": `include "other.bean"\n2026-01-01 open Assets:Cash\n2026-02-01 pad Assets:Cash Equity:Open\n2026-02-02 balance Assets:Cash  100.00 USD\n`,
      };
      const result = errorsHiddenByUnusedPads(
        [first, second],
        [padding],
        files,
        [],
        "main.bean",
      );
      expect(result.added.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", "main.bean", 3],
      ]);
    });

    it("reports both when neither padded", () => {
      const errors = added([first, second], [], { "main.bean": twins }, []);
      expect(errors.map((e) => [e.code, e.line])).toEqual([
        ["E2003", 2],
        ["E2003", 3],
      ]);
    });
  });

  // w21/706: every pad re-split every file, so 4000 unused pads took seconds
  // in this step alone, and time that grows with the square of their count.
  it("finds 4000 unused pads in one pass over the files", async () => {
    const day = (n: number) =>
      new Date(Date.UTC(2000, 0, 1) + n * 86_400_000)
        .toISOString()
        .slice(0, 10);
    /** `count` unused pads, each followed by a balance it was not needed for. */
    const unused = (count: number) => {
      const pads: DirectiveJson[] = [];
      let source = "2000-01-01 open Assets:Cash\n";
      for (let i = 1; i <= count; i += 1) {
        pads.push({ ...pad, date: day(2 * i) });
        source += `${day(2 * i)} pad Assets:Cash Equity:Open\n${day(2 * i + 1)} balance Assets:Cash  100.00 USD\n`;
      }
      return () => added(pads, [], { "main.bean": source }, []);
    };
    const {
      value: errors,
      ms,
      limit,
    } = await grown(unused(4000 / SCALE), unused(4000));
    expect(ms).toBeLessThan(limit);
    expect(errors).toHaveLength(4000);
    expect(errors[3999].line).toBe(8000);
  });

  // w31-routine/563: an unused indented, recovered or BOM-prefixed pad is
  // located at its own line, so its Unused Pad error names it.
  describe("non-column-0 unused pads (w31-routine/563)", () => {
    it.each([
      [
        "space-indented pad",
        [
          "2026-01-01 open Assets:Cash",
          "",
          "  2026-02-01 pad Assets:Cash Equity:Open",
          "2026-02-02 balance Assets:Cash  100.00 USD",
          "2026-02-04 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
        3,
      ],
      [
        "slash-recovered pad",
        [
          "2026-01-01 open Assets:Cash",
          "// 2026-02-01 pad Assets:Cash Equity:Open",
          "2026-02-02 balance Assets:Cash  100.00 USD",
          "2026-02-04 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
        2,
      ],
      [
        "BOM-prefixed pad",
        [
          "\uFEFF2026-02-01 pad Assets:Cash Equity:Open",
          "2026-01-01 open Assets:Cash",
          "2026-02-02 balance Assets:Cash  100.00 USD",
          "2026-02-04 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
        1,
      ],
    ])("locates an unused %s at its line", (_, source, line) => {
      const errors = added([pad], [], { "main.bean": source }, []);
      expect(errors.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", "main.bean", line],
      ]);
    });
  });
});

describe("withoutPads", () => {
  it("blanks every pad in every file, keeping each other line", () => {
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash",
        "2026-02-01 pad Assets:Cash Equity:Open",
        '  note: "filled"',
        "2026/02/03\tpad Assets:Cash Equity:Open",
        '2026-02-04 note Assets:Cash "pad Assets:Cash"',
        'include "other.bean"',
      ].join("\n"),
      "other.bean": "2026-03-01 pad Assets:Cash Equity:Open\n",
    };
    expect(withoutPads(files)).toEqual({
      "main.bean": [
        "2026-01-01 open Assets:Cash",
        "",
        "",
        "",
        '2026-02-04 note Assets:Cash "pad Assets:Cash"',
        'include "other.bean"',
      ].join("\n"),
      "other.bean": "\n",
    });
  });

  it("is undefined when no file writes a pad", () => {
    expect(
      withoutPads({ "main.bean": "2026-01-01 open Assets:Cash\n" }),
    ).toBeUndefined();
  });

  // w31-routine/563: indented, recovered, BOM-prefixed, and date-glued pads
  // are blanked just like column-0 pads.
  it("blanks indented, recovered, BOM-prefixed, and date-glued pads (w31-routine/563)", () => {
    const files = {
      "main.bean": [
        "\uFEFF2026-02-01 pad Assets:Cash Equity:Open",
        "2026-01-01 open Assets:Cash",
        "",
        "  2026-02-02 pad Assets:Cash Equity:Open",
        "// 2026-02-03 pad Assets:Cash Equity:Open",
        "2026-02-04pad Assets:Cash Equity:Open",
        "2026-02-05 balance Assets:Cash  100.00 USD",
        "",
      ].join("\n"),
    };
    expect(withoutPads(files)).toEqual({
      "main.bean": [
        "",
        "2026-01-01 open Assets:Cash",
        "",
        "",
        "",
        "",
        "2026-02-05 balance Assets:Cash  100.00 USD",
        "",
      ].join("\n"),
    });
  });
});
