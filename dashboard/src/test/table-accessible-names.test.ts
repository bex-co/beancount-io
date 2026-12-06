import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Ledger-data and report pages stack several tables with identical column
 * headers (budget histories per currency, Statistics, Settings options,
 * statements), so a table without an accessible name is indistinguishable to
 * anyone navigating by table.
 */

const SRC = join(__dirname, "..");
const SCANNED = ["features/ledger-data", "features/reports"];

// Unnamed tables that predate this check: file → count. It may only shrink.
const UNNAMED_ALLOWED: Record<string, number> = {
  // Print-only statement tables; each sits under its section's <h2>.
  "features/reports/export/printable-statement.tsx": 6,
};

const RULE =
  "Give every <Table>/<table> an accessible name. Name it from the visible " +
  "heading that identifies it: the owning card or section mints an id with " +
  "useId, puts it on the heading rendered beside the table (not a loading or " +
  "empty-state copy), and passes it down as aria-labelledby. Use aria-label " +
  "only when the identifying text lives inside the table's own component, " +
  "and include whatever tells two otherwise identical tables apart (the " +
  "currency of a budget history, the base/quote of a price history). A " +
  "<caption>/<TableCaption> as the first child also names it.";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)
      ? [path]
      : [];
  });
}

/** The opening tag starting at `start`, skipping `>` inside braces and strings. */
function openingTag(source: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start + 1; i < source.length; i += 1) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    else if (c === ">" && depth === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
}

/** Line numbers of tables in `source` that carry no accessible name. */
function unnamedTables(source: string): number[] {
  const lines: number[] = [];
  for (const match of source.matchAll(/<(Table|table)(?=[\s/>])/g)) {
    const tag = openingTag(source, match.index);
    const afterTag = source.slice(match.index + tag.length);
    const named =
      /\baria-label(?:ledby)?\s*=/.test(tag) ||
      /\{\s*\.\.\./.test(tag) ||
      /^\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)*<(?:caption|TableCaption)\b/.test(
        afterTag,
      );
    if (!named) lines.push(source.slice(0, match.index).split("\n").length);
  }
  return lines;
}

describe("tables carry accessible names", () => {
  const unnamed = new Map<string, number[]>();
  for (const dir of SCANNED) {
    for (const file of sourceFiles(join(SRC, dir))) {
      const lines = unnamedTables(readFileSync(file, "utf8"));
      if (lines.length > 0) {
        unnamed.set(relative(SRC, file).split(sep).join("/"), lines);
      }
    }
  }

  it("every table in ledger-data and reports is named", () => {
    const violations = [...unnamed]
      .filter(([file, lines]) => lines.length > (UNNAMED_ALLOWED[file] ?? 0))
      .map(([file, lines]) => `src/${file}:${lines.join(",")}`);
    expect(violations, RULE).toEqual([]);
  });

  it("the unnamed-table allowlist only shrinks", () => {
    const stale = Object.entries(UNNAMED_ALLOWED)
      .filter(([file, count]) => (unnamed.get(file)?.length ?? 0) < count)
      .map(([file]) => file);
    expect(
      stale,
      "Fewer unnamed tables remain than UNNAMED_ALLOWED in " +
        "src/test/table-accessible-names.test.ts allows; lower or delete the entry.",
    ).toEqual([]);
  });

  it("recognises the naming forms", () => {
    expect(unnamedTables("<Table aria-labelledby={id}>")).toEqual([]);
    expect(unnamedTables('<table aria-label="x">')).toEqual([]);
    expect(unnamedTables("<table>\n  <caption>x</caption>")).toEqual([]);
    expect(unnamedTables("<Table className={cn(a > b)}>")).toEqual([1]);
    expect(unnamedTables("<TableBody>")).toEqual([]);
  });
});
