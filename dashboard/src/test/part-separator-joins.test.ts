import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/**
 * w23-routine/390, 391: Persian's zero `۰` is a dot at mid height, so a middle
 * dot `·` (U+00B7) beside a Persian digit reads as one more zero: "۱ ·" as
 * "۱۰". A line whose parts can hold a number, a date or text from the ledger
 * joins them with `partSeparator(language)` or `usePartSeparator()`, "، " in
 * Persian. These files keep a literal middle dot in code, each for the reason
 * given. A new one moves to the separator, or is added here with its reason.
 * Comments may quote the English line; translations are checked in
 * `translations.test.ts`.
 */
const LITERAL_DOTS: Record<string, { count: number; reason: string }> = {
  "common/lib/format/part-separator.ts": {
    count: 1,
    reason: "The separator itself, in every language but Persian.",
  },
  "features/journal/components/journal-lines.tsx": {
    count: 3,
    reason:
      "Between two account names, the undirected twin of the arrow, which hold no localized digits; and between the Amount heading and the ledger's currency code.",
  },
  "features/journal/components/journal-days.tsx": {
    count: 2,
    reason:
      "Between two account names, the undirected twin of the arrow, which hold no localized digits.",
  },
  "features/reports/overview/components/cash-flow-sankey.tsx": {
    count: 1,
    reason: "Between a node's root and leaf account names.",
  },
  "features/collaboration/components/invite-collaborators-dialog.tsx": {
    count: 2,
    reason:
      "After a username (Latin letters, digits, - and _), before a translated sentence that opens with a word.",
  },
  "features/user-settings/pages/general/plan-change-format.ts": {
    count: 1,
    reason: "A plan's name and its billing cycle: two words.",
  },
  "features/user-settings/pages/general/subscription-section.tsx": {
    count: 1,
    reason: "A plan's name and its billing cycle: two words.",
  },
  "features/user-settings/pages/general/plan-billing-source.tsx": {
    count: 2,
    reason:
      "A plan, its cycle and a store status, which opens with a word in Persian (پایان در, تمدید در, در); its date ends the line. And the plan a store change moves to and its cycle: two words.",
  },
  "features/user-settings/pages/general/billing-summary-link.tsx": {
    count: 1,
    reason: "A plan's name and a translated phrase.",
  },
  "features/user-settings/pages/general/subscription-plan-banner.tsx": {
    count: 2,
    reason:
      "After the price's per-month or per-year word (Persian /ماه, /سال), before the legacy-price phrase and the card's brand.",
  },
  "features/ledger-list/components/whats-new.tsx": {
    count: 1,
    reason: "Between the What's new heading and a blog post's title.",
  },
  "features/plaid/components/transaction-review-table.tsx": {
    count: 1,
    reason: "A bank's name and an account's, as Plaid gives them.",
  },
  "common/lib/seo/ledger-file-title.ts": {
    count: 1,
    reason: "A ledger file's path and the page title, in document metadata.",
  },
};

const sourceRoot = join(__dirname, "..");

function literalDots(path: string): number {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(sourceRoot, path), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  let count = 0;
  const visit = (node: ts.Node) => {
    if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) ||
        ts.isJsxText(node)) &&
      node.text.includes("·")
    ) {
      count += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return count;
}

it("keeps a literal middle dot only where no Persian digit can sit beside it", () => {
  const found = Object.fromEntries(
    readdirSync(sourceRoot, { recursive: true, encoding: "utf8" })
      .filter((path) => {
        const dirs = path.split(sep).slice(0, -1);
        return (
          /\.tsx?$/.test(path) &&
          !/\.test\.tsx?$/.test(path) &&
          !path.endsWith(".d.ts") &&
          !dirs.includes("__tests__") &&
          !dirs.includes("locales") &&
          dirs[0] !== "test"
        );
      })
      .map((path) => [path.split(sep).join("/"), literalDots(path)] as const)
      .filter(([, count]) => count > 0),
  );
  expect(found).toEqual(
    Object.fromEntries(
      Object.entries(LITERAL_DOTS).map(([path, { count }]) => [path, count]),
    ),
  );
});
