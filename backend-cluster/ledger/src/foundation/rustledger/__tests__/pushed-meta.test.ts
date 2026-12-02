import type { DirectiveJson } from "@rustledger/wasm";
import { parseableFiles } from "../parseable-files";
import {
  keepOwnMetaOverPushed,
  sourceMayShadowPushedMeta,
  withoutMetaStacks,
  withoutRefusedStackStatements,
} from "../pushed-meta";

/**
 * w31/028: inside `pushmeta qa-c: "pushed"`, an entry that writes `qa-c: "own"`
 * keeps `"own"` in Beancount; rustledger 0.24 let the push win. The engine's
 * two parses are scripted here (WASM-free); `yarn verify:rustledger` runs the
 * same fixture through the live engine.
 */
const coffee = (
  payee: string,
  meta?: Record<string, string>,
  date = "2026-09-26",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  payee,
  narration: "coffee",
  tags: [],
  links: [],
  ...(meta === undefined ? {} : { meta }),
  postings: [
    {
      account: "Expenses:Food:Coffee",
      units: { number: "1.00", currency: "USD" },
    },
    { account: "Assets:Cash" },
  ],
});

const FIXTURE = [
  'pushmeta qa-c: "pushed"',
  '2026-09-26 * "PAYEE-C1" "own key"',
  '  qa-c: "own"',
  "  Expenses:Food:Coffee   1.00 USD",
  "  Assets:Cash",
  "popmeta qa-c:",
  "",
].join("\n");

describe("sourceMayShadowPushedMeta", () => {
  it("sees an entry writing a key its file pushes", () => {
    expect(sourceMayShadowPushedMeta({ "main.bean": FIXTURE })).toBe(true);
  });

  it("ignores a push no line of its file writes", () => {
    const pushedOnly = FIXTURE.replace('  qa-c: "own"\n', "");
    expect(sourceMayShadowPushedMeta({ "main.bean": pushedOnly })).toBe(false);
    expect(
      sourceMayShadowPushedMeta({
        "main.bean": pushedOnly,
        "other.bean": '2026-09-26 * "x"\n  qa-c: "own"\n',
      }),
    ).toBe(false);
  });

  it("ignores a file without pushmeta", () => {
    expect(
      sourceMayShadowPushedMeta({
        "main.bean": '2026-09-26 * "x"\n  qa-c: "own"\n',
      }),
    ).toBe(false);
  });
});

describe("withoutMetaStacks", () => {
  it("blanks pushmeta and popmeta line for line and keeps everything else", () => {
    const source = [
      "pushtag #trip",
      'pushmeta qa-c: "pushed" ; why',
      '2026-09-26 * "PAYEE-C1"',
      '  qa-c: "own"',
      "  Assets:Cash",
      "popmeta qa-c:",
      "poptag #trip",
      "",
    ].join("\r\n");
    const blanked = withoutMetaStacks({ "main.bean": source })["main.bean"];
    expect(blanked.split("\n")).toEqual([
      "pushtag #trip\r",
      "",
      '2026-09-26 * "PAYEE-C1"\r',
      '  qa-c: "own"\r',
      "  Assets:Cash\r",
      "",
      "poptag #trip\r",
      "",
    ]);
  });

  it("leaves a pushmeta line inside a string, and a file without stacks, as they are", () => {
    const narration = '2026-09-26 * "PAYEE" "first\npushmeta qa-c: 1\nlast"\n';
    const files = {
      "main.bean": narration,
      "plain.bean": '2026-09-26 * "PAYEE"\n  qa-c: "own"\n  Assets:Cash\n',
    };
    const blanked = withoutMetaStacks(files);
    expect(blanked["main.bean"]).toBe(narration);
    expect(blanked["plain.bean"]).toBe(files["plain.bean"]);
  });
});

// w31/243: stock drops a stack statement at its syntax error, so it pushes or
// pops nothing; the engine pushed `"a"` for `pushmeta qa-r6: "a" "b"`.
describe("withoutRefusedStackStatements", () => {
  it("blanks each stack statement stock refuses, line for line", () => {
    const source = [
      'pushmeta qa-r6: "a" "b"',
      "pushmeta",
      "pushtag #a #b",
      'poptag #a "x"',
      "pushmeta qa-r7: 1 +",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      'popmeta qa-r6: "a" ; why',
      "popmeta qa-r6:",
      "",
    ].join("\r\n");
    expect(withoutRefusedStackStatements(source).split("\n")).toEqual([
      "",
      "",
      "",
      "",
      "",
      '2026-09-02 * "x"\r',
      "  Assets:Cash  1 USD\r",
      "  Equity:Opening\r",
      "",
      "popmeta qa-r6:\r",
      "",
    ]);
  });

  it("keeps the statements stock reads, the others, and a line inside a string", () => {
    const source = [
      "pushtag #trip ; why",
      'pushmeta qa-r6: "a"',
      "pushmeta qa-r7:",
      "pushmeta qa-r8: (1 + 2) USD",
      "popmeta qa-r8:",
      'option "title"',
      "plugin",
      '2026-09-02 * "first',
      'pushmeta qa-r9: "a" "b"',
      'last"',
      "",
    ].join("\n");
    expect(withoutRefusedStackStatements(source)).toBe(source);
  });

  // w31/248: stock's lexer refuses a bool spelled `true`, `True`, `false` or
  // `False`, and its parser drops the statement that holds one.
  it("blanks each stack statement with a lowercase bool, and keeps TRUE", () => {
    const source = [
      "pushmeta qa-r10: true",
      "pushmeta qa-r11: False ; why",
      "pushmeta qa-r12: trueX",
      "pushmeta qa-r13: TRUE",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "popmeta qa-r13: True",
      "popmeta qa-r13:",
      "pushtag #a false",
      "",
    ].join("\n");
    expect(withoutRefusedStackStatements(source).split("\n")).toEqual([
      "",
      "",
      "",
      "pushmeta qa-r13: TRUE",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "",
      "popmeta qa-r13:",
      "",
      "",
    ]);
  });

  // w31/259: stock's lexer refuses a date that is no calendar day, and its
  // parser drops the statement that holds one.
  it("blanks each stack statement with a date stock refuses, and keeps a calendar day", () => {
    const source = [
      "pushmeta due: 2026-02-30",
      "pushmeta posted: 0000-00-00 ; placeholder",
      "pushmeta leap: 2024-02-29",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "popmeta leap: 2026-13-01",
      "popmeta leap:",
      "",
    ].join("\n");
    expect(withoutRefusedStackStatements(source).split("\n")).toEqual([
      "",
      "",
      "pushmeta leap: 2024-02-29",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "",
      "popmeta leap:",
      "",
    ]);
  });

  it("is what the engine parses", () => {
    const source = 'pushmeta qa-r6: "a" "b"\n2026-09-02 open Assets:Cash\n';
    expect(parseableFiles({ "main.bean": source }, "main.bean")).toEqual({
      "main.bean": "\n2026-09-02 open Assets:Cash\n",
    });
  });
});

describe("keepOwnMetaOverPushed", () => {
  it("gives an entry back the key it writes and keeps a pushed key it does not", () => {
    const own = coffee("PAYEE-C1", { "qa-c": "pushed", "qa-x": "pushed" });
    const bare = coffee("PAYEE-C2", { "qa-c": "pushed" }, "2026-09-27");
    keepOwnMetaOverPushed(
      [own, bare],
      [
        coffee("PAYEE-C1", { "qa-c": "own" }),
        coffee("PAYEE-C2", undefined, "2026-09-27"),
      ],
    );
    expect(own.meta).toEqual({ "qa-c": "own", "qa-x": "pushed" });
    expect(Object.keys(own.meta ?? {})).toEqual(["qa-c", "qa-x"]);
    expect(bare.meta).toEqual({ "qa-c": "pushed" });
  });

  it("matches identical entries by their order, as their entry IDs do", () => {
    const first = coffee("SAME", { "qa-c": "pushed" });
    const second = coffee("SAME", { "qa-c": "pushed" });
    keepOwnMetaOverPushed(
      [first, second],
      [coffee("SAME"), coffee("SAME", { "qa-c": "second" })],
    );
    expect(first.meta).toEqual({ "qa-c": "pushed" });
    expect(second.meta).toEqual({ "qa-c": "second" });
  });

  it("changes nothing when the parses agree", () => {
    const entry = coffee("PAYEE-C1", { "qa-c": "own" });
    const meta = entry.meta;
    keepOwnMetaOverPushed([entry], [coffee("PAYEE-C1", { "qa-c": "own" })]);
    expect(entry.meta).toBe(meta);
    expect(entry.meta).toEqual({ "qa-c": "own" });
  });
});
