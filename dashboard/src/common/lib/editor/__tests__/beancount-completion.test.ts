import { describe, expect, it } from "vitest";
import {
  completionTarget,
  escapeBeancountString,
  fileVocabulary,
  matchNames,
  rankNames,
  transactionSnippet,
} from "../beancount-completion";

/** The target at `|`, as "kind:typed", with "+rest" when text follows. */
function at(marked: string): string | null {
  const column = marked.indexOf("|");
  const target = completionTarget(marked.replace("|", ""), column);
  if (!target) return null;
  return `${target.kind}:${target.typed}${target.rest && `+${target.rest}`}`;
}

describe("completionTarget", () => {
  it.each([
    // Entries and directives
    ["t|", "entry:t"],
    ["2026-11|", "entry:2026-11"],
    ["2026-11-30 o|", "directive:o"],
    ["2026-11-30 |", "directive:"],
    // Strings of a transaction
    ['2026-11-30 * "|"', "payee:"],
    ['2026-11-30 * "Whole F|oods" "Food"', "payee:Whole F+oods"],
    ['2026-11-30 ! "Shop" "We|"', "narration:We"],
    ['2026-11-30 txn "Say \\"hi|"', 'payee:Say \\"hi'],
    // Accounts
    ["  |", "account:"],
    ["  groc|", "account:groc"],
    ["  ex:fo:gr|", "account:ex:fo:gr"],
    ["  liab:sla|", "account:liab:sla"],
    ["  ! us:boa|", "account:us:boa"],
    ["  Expenses:Fo|od  1 USD", "account:Expenses:Fo+od"],
    ["  ! Assets:C|", "account:Assets:C"],
    ["  P Assets:C|", "account:Assets:C"],
    ["2026-11-30 open Assets:|", "account:Assets:"],
    ["2026-11-30 balance Ass|", "account:Ass"],
    ["2026-11-30 pad Assets:Cash Equi|", "account:Equi"],
    // Currencies
    ["  Assets:Cash  10.00 U|", "currency:U"],
    ["  Assets:Cash  10.00 |", "currency:"],
    ["  Assets:Stock  2 VTI {100.00 U|", "currency:U"],
    ["  Assets:Stock  2 VTI @ 100 U|", "currency:U"],
    ["  Assets:Cash  (10 / 2) U|", "currency:U"],
    ["2026-11-30 balance Assets:Cash  10 U|", "currency:U"],
    ["2026-11-30 price V|", "currency:V"],
    ["2026-11-30 commodity U|", "currency:U"],
    ["2026-11-30 open Assets:Cash USD,E|", "currency:E"],
    // Tags and links
    ['2026-11-30 * "Trip" #tr|', "tag:tr"],
    ['2026-11-30 * "Trip" ^inv|', "link:inv"],
  ])("offers at %s", (marked, expected) => {
    expect(at(marked)).toBe(expected);
  });

  it.each([
    ["; groc|"],
    ["  Assets:Cash  10 USD ; U|"],
    ["  Assets:Cash  10|"],
    ["  Assets:Cash  10 USD |"],
    ["  category: foo|"],
    ["  receipt:|"],
    ["  memo: |"],
    ['  memo: "x|'],
    ['option "ti|"'],
    ['include "20|"'],
    ['2026-11-30 note Assets:Cash "he|"'],
    ['2026-11-30 * "a" "b" "c|"'],
    ['2026-11-30 * "Shop" "Food" |'],
    ["* Heading|"],
  ])("offers nothing at %s", (marked) => {
    expect(at(marked)).toBeNull();
  });
});

describe("fileVocabulary", () => {
  const text = [
    'option "title" "Assets:NotAnAccount"',
    "2026-01-01 open Assets:Cash USD",
    '2026-01-02 * "Café \\"Blue\\"" "Coffee" #trip ^r-1',
    "  Expenses:Food:Coffee   4.50 USD ; Expenses:Commented 1 EUR",
    "  Assets:Cash",
    '2026-01-03 * "Only a narration"',
    "  Ausgaben:Essen-Trinken  1,200.00 EUR",
    "  Assets:Cash",
    "  Expenses:Fo",
  ].join("\n");

  it("counts the names entries use, in any script, outside comments", () => {
    const { account, payee, narration, currency, tag, link } = fileVocabulary(
      text,
      9,
    );
    expect(Object.fromEntries(account)).toEqual({
      "Assets:Cash": 3,
      "Expenses:Food:Coffee": 1,
      "Ausgaben:Essen-Trinken": 1,
    });
    expect([...payee.keys()]).toEqual(['Café "Blue"']);
    expect([...narration.keys()]).toEqual(["Coffee", "Only a narration"]);
    expect([...currency.keys()]).toEqual(["USD", "EUR"]);
    expect([...tag.keys()]).toEqual(["trip"]);
    expect([...link.keys()]).toEqual(["r-1"]);
  });

  // Each was cut at its first mark, joiner or other sign, and the part offered
  // above the name itself (w23-routine/578).
  it("counts a name with marks, a joiner or another sign whole", () => {
    const names = [
      "Expenses:Travel:हिंदी-यात्रा",
      "Expenses:Travel:เที่ยวไทย",
      "Expenses:Travel:خانه\u200cها",
      "Expenses:Food:Ca\u0300-phe\u0302",
      "Expenses:Food:Col·legi",
      "Expenses:Food:餐饮",
      "Expenses:Food:커피전문점",
      "Expenses:Travel:נסיעות",
      "Expenses:食物",
    ];
    const { account } = fileVocabulary(
      names
        .flatMap((name) => [
          `2026-01-01 open ${name} USD`,
          '2026-01-02 * "Shop"',
          `  ${name}  4.50 USD`,
          `  !${name}`,
        ])
        .join("\n"),
    );
    expect([...account]).toEqual(names.map((name) => [name, 3]));
  });

  it("takes no part of a name the ledger refuses", () => {
    const { account } = fileVocabulary(
      [
        "Expenses:Food:हिंदी_2",
        "Expenses:Food:coffee",
        "Expenses:Food:Coffee:",
        "Expenses:R&D:Tools",
        "Expenses:Food:L'eau",
        "Expenses:Food:-Coffee",
        "Expenses:épargne",
        "Expenses:\u0301Epargne",
        "expenses·Food:Coffee",
      ]
        .map((name) => `  ${name}  4.50 USD`)
        .join("\n"),
    );
    expect([...account.keys()]).toEqual([]);
  });

  it("leaves out the half-written name on the line being typed", () => {
    expect(fileVocabulary(text).account.has("Expenses:Fo")).toBe(true);
    expect(fileVocabulary(text, 9).account.has("Expenses:Fo")).toBe(false);
  });
});

describe("the names offered", () => {
  it("are the file's most used first, then the ledger's, each once", () => {
    expect(
      rankNames(
        ["Assets:Cash", "Assets:Bank", "Income:Pay"],
        new Map([
          ["Income:Pay", 1],
          ["Expenses:New", 4],
        ]),
      ),
    ).toEqual(["Expenses:New", "Income:Pay", "Assets:Bank", "Assets:Cash"]);
  });

  it("match a part's start, then anywhere, then letters in order", () => {
    const names = [
      "Expenses:Seafood",
      "Income:Pay",
      "Expenses:Family:Food",
      "Expenses:Fun:Outdoors",
    ];
    expect(matchNames(names, "foo")).toEqual([
      "Expenses:Family:Food",
      "Expenses:Seafood",
      "Expenses:Fun:Outdoors",
    ]);
    expect(matchNames(names, "expenses:f")).toEqual([
      "Expenses:Family:Food",
      "Expenses:Fun:Outdoors",
      "Expenses:Seafood",
    ]);
    expect(matchNames(names, "")).toEqual(names);
    expect(matchNames(names, "zzz")).toEqual([]);
  });

  it.each([
    ["द", "Expenses:Food:दाल", "Expenses:Travel:हिंदी"],
    ["ย", "Expenses:Health:ยา", "Expenses:Travel:เที่ยว"],
    ["nam", "Expenses:Food:Nam", "Expenses:Food:Pho\u031b\u0309nam"],
    ["ها", "Expenses:Food:هات", "Expenses:Travel:خانه\u200cها"],
  ])(
    "put a part starting with %s before one with it after a mark or joiner",
    (typed, starting, inside) => {
      expect(matchNames([inside, starting], typed)).toEqual([starting, inside]);
    },
  );

  it("are escaped as Beancount strings", () => {
    expect(escapeBeancountString('A "B" \\ C')).toBe('A \\"B\\" \\\\ C');
  });
});

describe("transactionSnippet", () => {
  it("has only empty stops, so nothing unfilled stays as sample text", () => {
    expect(transactionSnippet("2026-11-30", "USD")).toBe(
      '2026-11-30 * "$1" "$2"\n  $3  $4 USD\n  $5\n$0',
    );
    expect(transactionSnippet("2026-11-30")).toBe(
      '2026-11-30 * "$1" "$2"\n  $3  $4\n  $5\n$0',
    );
  });
});
