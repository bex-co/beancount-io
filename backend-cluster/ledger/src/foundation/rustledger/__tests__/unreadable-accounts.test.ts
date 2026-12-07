import { parseableFiles } from "../parseable-files";
import {
  unreadableAccountErrors,
  withoutUnreadableAccounts,
} from "../unreadable-accounts";

/**
 * An account part that starts where the engine cannot start one (w31-routine/212
 * covered another script's digit; every other unreadable start reads the
 * same way). Stock Beancount 3.2.3 loads every ledger below clean;
 * rustledger 0.24.0 reads the account as its parent
 * (`open Assets:Bank:۱۲۳۴` opens `Assets:Bank`), or refuses the line with
 * errors that never name it. The live engine's reading is pinned in
 * `scripts/verify-rustledger.ts`.
 */
const check = (main: string, other?: Record<string, string>) =>
  unreadableAccountErrors({ "main.bean": main, ...other }, "main.bean").map(
    (e) => `${e.file}:${e.line}:${e.column} ${e.code} ${e.message}`,
  );

const unreadable = (account: string, start: string) =>
  `P0012 Account "${account}": a part starting with "${start}" cannot be read here; start it with a letter or a digit 0–9`;

const SCRIPTS = [
  ["Arabic-Indic", "١٢", "١"],
  ["Persian", "۱۲۳۴", "۱"],
  ["full-width", "１２", "１"],
  ["Devanagari", "२०२६", "२"],
] as const;

describe("an account part that starts where the engine cannot start one", () => {
  it.each(SCRIPTS)(
    "is reported at a later part (%s), naming the whole account",
    (_script, digits, first) => {
      const account = `Assets:Bank:${digits}`;
      expect(check(`2026-01-01 open ${account} USD\n`)).toEqual([
        `main.bean:1:17 ${unreadable(account, first)}`,
      ]);
    },
  );

  it.each(SCRIPTS)(
    "is reported at the first part (%s)",
    (_script, digits, first) => {
      const account = `Assets:${digits}Bank:Sub`;
      expect(check(`2026-01-01 open ${account} USD\n`)).toEqual([
        `main.bean:1:17 ${unreadable(account, first)}`,
      ]);
    },
  );

  // Every other start the engine cannot read (w31-routine/212 stopped at other
  // scripts' digits): stock loads each of these clean, and the raw engine
  // files the parent, so each is reported the same way.
  const STARTS = [
    ["lowercase letter", "épargne", "é"],
    ["modifier letter", "ʰx", "ʰ"],
    ["letter number", "Ⅱx", "Ⅱ"],
    ["other number", "²x", "²"],
    ["spacing mark", "ाx", "ा"],
    ["nonspacing mark", "́x", "́"],
    ["currency symbol", "€x", "€"],
    ["modifier symbol", "¯x", "¯"],
    ["math symbol", "×x", "×"],
    ["other symbol", "😀x", "😀"],
    ["connector punctuation", "‿x", "‿"],
    ["dash punctuation", "—x", "—"],
    ["open punctuation", "「x", "「"],
    ["other punctuation", "¿x", "¿"],
    ["zero-width space", "\u200bx", "\u200b"],
    ["zero-width non-joiner", "\u200cx", "\u200c"],
    ["zero-width joiner", "\u200dx", "\u200d"],
  ] as const;

  it.each(STARTS)("is reported at a later part (%s)", (_label, part, first) => {
    const account = `Assets:Qa:Bank:${part}`;
    expect(check(`2026-01-01 open ${account} USD\n`)).toEqual([
      `main.bean:1:17 ${unreadable(account, first)}`,
    ]);
  });

  it("is reported on every line that writes one starting with a symbol", () => {
    const account = "Assets:Qa:Bank:€x";
    const lines = [
      `2026-08-30 open ${account} USD`,
      `2026-08-30 note ${account} "statement received"`,
      '2026-08-30 * "deposit"',
      `  ${account}  5.00 USD`,
      "  ! Assets:Cash  -5.00 USD",
      `2026-08-31 balance ${account}  5.00 USD`,
    ];
    expect(check(`${lines.join("\n")}\n`)).toEqual([
      `main.bean:1:17 ${unreadable(account, "€")}`,
      `main.bean:2:17 ${unreadable(account, "€")}`,
      `main.bean:4:3 ${unreadable(account, "€")}`,
      `main.bean:6:20 ${unreadable(account, "€")}`,
    ]);
  });

  it("is reported on every line that writes one, wherever it stands", () => {
    const account = "Assets:Qa:Bank:۱۲۳۴";
    const lines = [
      `2026-08-30 open ${account} USD`,
      '  qa: "qa-1"',
      `2026-08-30 note ${account} "statement received"`,
      '2026-08-30 * "deposit"',
      `  ${account}  5.00 USD`,
      "  ! Assets:Cash  -5.00 USD",
      `    ref: ${account}`,
      `2026-08-31 balance ${account}  5.00 USD`,
      `2026-08-31 pad Assets:Cash ${account}`,
      `2026-08-31 document ${account} "statement.pdf"`,
      `2026-08-31 custom "budget" ${account} "monthly" 10 USD`,
      `2026-08-31 close ${account}`,
    ];
    expect(check(`${lines.join("\n")}\n`)).toEqual([
      `main.bean:1:17 ${unreadable(account, "۱")}`,
      `main.bean:3:17 ${unreadable(account, "۱")}`,
      `main.bean:5:3 ${unreadable(account, "۱")}`,
      `main.bean:7:10 ${unreadable(account, "۱")}`,
      `main.bean:8:20 ${unreadable(account, "۱")}`,
      `main.bean:9:28 ${unreadable(account, "۱")}`,
      `main.bean:10:21 ${unreadable(account, "۱")}`,
      `main.bean:11:28 ${unreadable(account, "۱")}`,
      `main.bean:12:18 ${unreadable(account, "۱")}`,
    ]);
  });

  it("is reported once per line, at the first such account", () => {
    expect(check("2026-08-31 pad Assets:Bank:١ Assets:Bank:٢\n")).toEqual([
      `main.bean:1:16 ${unreadable("Assets:Bank:١", "١")}`,
    ]);
  });

  it("is reported in an included file, and not in a file nothing loads", () => {
    expect(
      check('include "bank.bean"\n', {
        "bank.bean": "\n2026-01-01 open Assets:Bank:١٢ USD\n",
        "draft.bean": "2026-01-01 open Assets:Bank:١٢ USD\n",
      }),
    ).toEqual([`bank.bean:2:17 ${unreadable("Assets:Bank:١٢", "١")}`]);
  });

  it("reads a CRLF file", () => {
    expect(
      check(
        '2026-01-01 open Assets:Cash\r\n2026-01-02 * "x"\r\n  Assets:Bank:１２  1 USD\r\n  Assets:Cash\r\n',
      ),
    ).toEqual([`main.bean:3:3 ${unreadable("Assets:Bank:１２", "１")}`]);
  });

  it.each([
    // The engine reads each of these as written.
    "2026-01-01 open Assets:Bank:X١ USD",
    "2026-01-01 open Assets:Bank:12 USD",
    "2026-01-01 open Assets:Bank:1١ USD",
    "2026-01-01 open Assets:Bank:日本 USD",
    "2026-01-01 open Assets:Bank:ǅx USD",
    "2026-01-01 open Expenses:Food:Café USD",
    // Not an account: a string or a comment.
    '2026-01-01 note Assets:Cash "moved to Assets:Bank:١٢"',
    "2026-01-01 open Assets:Cash USD ; was Assets:Bank:١٢",
    // A metadata value that is no account (no capital root).
    "2026-01-01 open Assets:Cash USD\n  time: ١٢:٣٠",
    // A line Beancount skips, and a dated line inside a multi-line string.
    "* Assets:Bank:١٢ heading",
    '2026-01-01 * "first\n2026-01-01 open Assets:Bank:١٢ USD\nlast"\n  Assets:Cash  1 USD\n  Assets:Other',
  ])("leaves alone: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });
});

describe("withoutUnreadableAccounts", () => {
  it("blanks each directive that writes such an account, keeping every line", () => {
    const source = [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Bank:۱۲۳۴ USD",
      '  qa: "x"',
      "",
      '2026-08-30 * "deposit"',
      "  Assets:Bank:۱۲۳۴  5.00 USD",
      "  Assets:Cash  -5.00 USD",
      "2026-08-31 close Assets:Bank:12",
      "",
    ].join("\n");
    expect(withoutUnreadableAccounts(source).split("\n")).toEqual([
      "2026-01-01 open Assets:Cash USD",
      "",
      "",
      "",
      "",
      "",
      "",
      "2026-08-31 close Assets:Bank:12",
      "",
    ]);
  });

  it("returns a source with no such account as it is", () => {
    const source = "2026-01-01 open Assets:Bank:X١ USD\n";
    expect(withoutUnreadableAccounts(source)).toBe(source);
  });

  it("is what the engine is handed, in every file", () => {
    const parseable = parseableFiles(
      {
        "main.bean":
          'include "bank.bean"\n2026-01-01 open Assets:Bank:١٢ USD\n',
        "bank.bean": "2026-01-01 open Assets:Bank:२ USD\n",
      },
      "main.bean",
    );
    expect(parseable).toEqual({
      "main.bean": 'include "bank.bean"\n\n',
      "bank.bean": "\n",
    });
  });
});
