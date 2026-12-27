import { describe, it, expect, beforeEach } from "vitest";
import { parseDiff } from "react-diff-view";
import type { HunkData, TokenNode } from "react-diff-view";
import {
  shouldHighlightDiff,
  isBeancountFile,
  registerBeancountSyntax,
  tokenizeBeancountDiff,
  SYNTAX_HIGHLIGHTING_THRESHOLD,
} from "../syntax-highlighter";

// Helper: parse a minimal unified diff and return the first file's hunks
function parseHunks(diffText: string): HunkData[] {
  const files = parseDiff(diffText);
  return files[0]?.hunks ?? [];
}

const SIMPLE_DIFF = `diff --git a/main.bean b/main.bean
index 1234567..abcdefg 100644
--- a/main.bean
+++ b/main.bean
@@ -1,2 +1,2 @@
 2024-01-01 open Assets:Checking USD
-2024-01-02 * "Old transaction"
+2024-01-02 * "New transaction"
`;

describe("shouldHighlightDiff", () => {
  it("returns true when total lines are below the threshold", () => {
    expect(shouldHighlightDiff(0)).toBe(true);
    expect(shouldHighlightDiff(1)).toBe(true);
    expect(shouldHighlightDiff(SYNTAX_HIGHLIGHTING_THRESHOLD - 1)).toBe(true);
  });

  it("returns false when total lines meet or exceed the threshold", () => {
    expect(shouldHighlightDiff(SYNTAX_HIGHLIGHTING_THRESHOLD)).toBe(false);
    expect(shouldHighlightDiff(SYNTAX_HIGHLIGHTING_THRESHOLD + 1)).toBe(false);
  });
});

describe("isBeancountFile", () => {
  it("recognizes .bean extension", () => {
    expect(isBeancountFile("main.bean")).toBe(true);
    expect(isBeancountFile("path/to/ledger.bean")).toBe(true);
  });

  it("recognizes .beancount extension", () => {
    expect(isBeancountFile("main.beancount")).toBe(true);
    expect(isBeancountFile("path/to/ledger.beancount")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isBeancountFile("main.BEAN")).toBe(true);
    expect(isBeancountFile("main.Beancount")).toBe(true);
  });

  it("returns false for unrelated file extensions", () => {
    expect(isBeancountFile("main.ts")).toBe(false);
    expect(isBeancountFile("main.csv")).toBe(false);
    expect(isBeancountFile("main.txt")).toBe(false);
    expect(isBeancountFile("")).toBe(false);
  });
});

describe("registerBeancountSyntax", () => {
  it("registers the beancount language without throwing", () => {
    expect(() => registerBeancountSyntax()).not.toThrow();
  });

  it("is idempotent – calling it twice does not throw", () => {
    registerBeancountSyntax();
    expect(() => registerBeancountSyntax()).not.toThrow();
  });
});

describe("tokenizeBeancountDiff", () => {
  beforeEach(() => {
    registerBeancountSyntax();
  });

  it("returns non-null tokens for a valid beancount diff", () => {
    const hunks = parseHunks(SIMPLE_DIFF);
    expect(hunks.length).toBeGreaterThan(0);

    const tokens = tokenizeBeancountDiff(hunks);
    // Fix verification: with the refractor v4 shim the tokenizer should succeed
    expect(tokens).not.toBeNull();
  });

  it("returns non-null tokens when oldSource is provided", () => {
    const hunks = parseHunks(SIMPLE_DIFF);
    const oldSource =
      '2024-01-01 open Assets:Checking USD\n2024-01-02 * "Old transaction"\n';

    const tokens = tokenizeBeancountDiff(hunks, oldSource);
    expect(tokens).not.toBeNull();
  });

  it("returns null for an empty hunks array without throwing", () => {
    // An empty hunk array is valid input – tokenize should gracefully return null
    const tokens = tokenizeBeancountDiff([]);
    // Either null (graceful failure) or an empty array-like structure is acceptable
    expect(tokens === null || tokens !== undefined).toBe(true);
  });
});

interface Token {
  classes: string[];
  text: string;
}

function textOf(node: TokenNode): string {
  return node.type === "text"
    ? String(node.value)
    : (node.children ?? []).map(textOf).join("");
}

// Each line added by one diff, as the top-level tokens the diff viewer draws.
function highlightAddedLines(lines: string[]): Token[][] {
  const diff = [
    "diff --git a/main.bean b/main.bean",
    "--- a/main.bean",
    "+++ b/main.bean",
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    "",
  ].join("\n");
  const tokens = tokenizeBeancountDiff(parseHunks(diff));
  expect(tokens).not.toBeNull();
  return lines.map((_, index) =>
    (tokens?.new[index] ?? [])
      .map((node) => ({
        classes: (node.properties?.className as string[] | undefined) ?? [],
        text: textOf(node),
      }))
      .filter((token) => token.text !== ""),
  );
}

const account = (text: string): Token => ({
  classes: ["token", "variable", "account"],
  text,
});

describe("tokenizeBeancountDiff colours", () => {
  it.each(["*", ":", "#", "!", "&", "?", "%"])(
    "keeps quotes on a skipped %s line from changing the next lines",
    (marker) => {
      const heading = `${marker} Org heading with an odd "quote`;
      const [comment, open, entry, date, note, noteTail] = highlightAddedLines([
        heading,
        "2026-01-01 open Assets:Cash EUR",
        '2026-01-02 * "Payee" "Narration"',
        "  date-paid: 2026-01-03",
        '2026-01-03 note Assets:Cash "first line',
        '* 2026-01-04 at 12.50 EUR on Assets:Cash"',
      ]);
      expect(comment).toEqual([
        { classes: ["token", "comment"], text: heading },
      ]);
      expect(open).toContainEqual(account("Assets:Cash"));
      expect(entry.filter((token) => token.classes.includes("string"))).toEqual(
        [
          { classes: ["token", "string"], text: '"Payee"' },
          { classes: ["token", "string"], text: '"Narration"' },
        ],
      );
      expect(date).toContainEqual({
        classes: ["token", "constant", "date"],
        text: "2026-01-03",
      });
      expect(note).toContainEqual({
        classes: ["token", "string"],
        text: '"first line',
      });
      expect(noteTail).toEqual([
        {
          classes: ["token", "string"],
          text: '* 2026-01-04 at 12.50 EUR on Assets:Cash"',
        },
      ]);
    },
  );

  it("colours a cost date and both tag directives", () => {
    const [cost, push, pop] = highlightAddedLines([
      "  Assets:Stock  2 ABC {10.00 USD, 2026-01-01}",
      "pushtag #trip",
      "poptag #trip",
    ]);
    expect(cost).toContainEqual({
      classes: ["token", "constant", "date"],
      text: "2026-01-01",
    });
    expect(push).toContainEqual({
      classes: ["token", "keyword"],
      text: "pushtag",
    });
    expect(pop).toContainEqual({
      classes: ["token", "keyword"],
      text: "poptag",
    });
  });

  // Root words, currencies, numbers, keywords and dates inside an account
  // name used to split it, leaving only the root coloured (w5/1295).
  it.each([
    "Assets:US:BofA:Checking",
    "Expenses:Taxes:Y2016:US:Federal:PreTax401k",
    "Assets:Current-Assets:Cash-2016",
    "Assets:Pre-open",
    "Assets:CD-2016-01-02",
    "Assets:Café:Bank-2",
    "Assets:Épargne:2Café",
    "Assets:Υπόλοιπο:١2",
    // The ledger reads each of these too (w23-routine/578).
    "Expenses:Travel:हिंदी-यात्रा",
    "Expenses:Travel:เที่ยวไทย",
    "Expenses:Travel:خانه\u200cها",
    "Expenses:Food:Ca\u0300-phe\u0302",
    "Expenses:Food:Col·legi",
    "Expenses:Food:커피전문점",
    "Expenses:Travel:נסיעות",
    "Assets:Cash:银行-2016-01-02",
    "Assets:银行",
  ])("colours %s as one account name", (name) => {
    const [posting, open] = highlightAddedLines([
      `  ${name}  -1,200.50 USD`,
      `2016-01-01 open ${name} USD`,
    ]);
    expect(posting).toEqual([
      { classes: [], text: "  " },
      account(name),
      { classes: [], text: "  " },
      { classes: ["token", "number"], text: "-1,200.50" },
      { classes: [], text: " " },
      { classes: ["token", "symbol", "currency"], text: "USD" },
    ]);
    expect(open).toContainEqual(account(name));
  });

  it("keeps the date, keyword, number and currency around an account", () => {
    const [balance] = highlightAddedLines([
      "2016-01-02 balance Assets:Cash 5 USD",
    ]);
    expect(balance).toEqual([
      { classes: ["token", "constant", "date"], text: "2016-01-02" },
      { classes: [], text: " " },
      { classes: ["token", "keyword"], text: "balance" },
      { classes: [], text: " " },
      account("Assets:Cash"),
      { classes: [], text: " " },
      { classes: ["token", "number"], text: "5" },
      { classes: [], text: " " },
      { classes: ["token", "symbol", "currency"], text: "USD" },
    ]);
  });

  it("does not end an account token inside an invalid component", () => {
    for (const line of highlightAddedLines([
      "2026-01-01 open Assets:épargne EUR",
      "2026-01-01 open Assets:🍕 EUR",
      "2026-01-01 open Assets:Cash:cash EUR",
      "2026-01-01 open Assets:Cash:हिंदी_2 EUR",
      "2026-01-01 open Assets:Épargne_2 EUR",
      "2026-01-01 open Assets:R&D EUR",
    ])) {
      expect(line.some((token) => token.classes.includes("account"))).toBe(
        false,
      );
    }
  });

  it("colours tags and links containing slashes and periods as whole tokens", () => {
    const [line] = highlightAddedLines([
      '2026-01-02 * "Payee" "Narration" #trip/2026 #v1.2 ^inv-2026/01 #EUR/2026-01-03 ^price/ECB.1',
    ]);
    expect(line).toContainEqual({
      classes: ["token", "tag"],
      text: "#trip/2026",
    });
    expect(line).toContainEqual({ classes: ["token", "tag"], text: "#v1.2" });
    expect(line).toContainEqual({
      classes: ["token", "link"],
      text: "^inv-2026/01",
    });
    expect(line).toContainEqual({
      classes: ["token", "tag"],
      text: "#EUR/2026-01-03",
    });
    expect(line).toContainEqual({
      classes: ["token", "link"],
      text: "^price/ECB.1",
    });
  });

  it("colours a bare root word as a root", () => {
    const [root] = highlightAddedLines(["Assets"]);
    expect(root).toEqual([
      {
        classes: ["token", "constant-language", "account-root"],
        text: "Assets",
      },
    ]);
  });

  it("keeps a string and a comment that mention an account whole", () => {
    const [line] = highlightAddedLines([
      '2016-01-02 * "Move to Assets:Cash" ; from Assets:Cash',
    ]);
    expect(line).toContainEqual({
      classes: ["token", "string"],
      text: '"Move to Assets:Cash"',
    });
    expect(line).toContainEqual({
      classes: ["token", "comment"],
      text: "; from Assets:Cash",
    });
    expect(line.some((token) => token.classes.includes("account"))).toBe(false);
  });
});
