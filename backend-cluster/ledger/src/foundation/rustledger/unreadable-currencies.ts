import type { BeancountError, FileMap } from "@rustledger/wasm";
import { loadedFiles, splitIntoBlocks } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * A futures currency whose slash the engine cannot start one with (w31-routine/250).
 *
 * Beancount 3 lets a currency start with `/` for futures and options symbols:
 * its lexer reads `/`, then any of `A-Z0-9'._-` up to a capital, then
 * optionally more ending in a capital or a digit. So `/6E` (Euro FX), `/6J`
 * (Japanese yen) and `/6JZ26` are currencies, as thinkorswim writes them and
 * as `lexer.l` gives `/6J` for its example, and stock `bean-check`, `bea check`
 * and Fava read them as written. rustledger 0.24.0 reads a currency only as
 * `/[A-Z][A-Z0-9'._-]*`, a capital right after the slash, and reads `/6E` as
 * `/`, `6` and `E`: `2 /6E {1.0850 USD}` booked two sixths of `E` and an
 * elided cash leg of -0.36 USD, `price /6E 1.09 USD` read as `price E 6 USD`,
 * `commodity /6E` declared `E`, and `1/6JZ26` booked a sixth of `JZ26`, all
 * with no error. A correct entry with every leg written was refused as
 * unbalanced. Fixed upstream in rustledger 8013f043b9, not yet released.
 *
 * So the engine never reads such a directive: {@link withoutUnreadableCurrencies}
 * blanks its lines, and {@link unreadableCurrencyErrors} reports one error per
 * line that writes such a currency, naming it. A refusal is honest where a
 * misread is not. A futures currency with a capital after its slash
 * (`/ESZ26`, `/NQH21_QNEG21C13100`) reads as written, and a `/` stock reads
 * as a division (`10/6 USD`, `10 / 6 USD`) is left to `stock-quotients.ts`.
 *
 * Syntactic, like the stock-syntax scan: a currency is read as stock's lexer
 * reads one, outside strings, `;` comments, dates, tags and links, in a dated
 * directive's own lines. `yarn verify:rustledger`
 * (`scripts/futures-currencies.ts`) fails once the raw engine reads `/6E` as
 * written, which is the cue to delete this file.
 */

/** A futures currency stock reads whose slash the engine cannot start one with. */
const UNREADABLE_FUTURES = /\/[0-9'._-][A-Z0-9'._-]*[A-Z]/u;
/**
 * A string, a comment, a date, a tag or a link, matched whole and skipped, or
 * a futures currency as stock's lexer reads one, captured.
 */
const TOKEN_RE = withStockLines(
  /"(?:[^"\\]|\\.)*"|;[^\n]*|\d{4,}[-/]\d+[-/]\d+|[#^][A-Za-z0-9_/.-]+|(\/[A-Z0-9'._-]*[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?)/gu,
);

interface UnreadableCurrency {
  /** 0-based line of the file. */
  line: number;
  /** 0-based column of the currency on its line. */
  column: number;
  currency: string;
}

/** A dated block's 0-based lines, its end exclusive, and what it writes. */
interface UnreadableBlock {
  startLine: number;
  endLine: number;
  currencies: UnreadableCurrency[];
}

/**
 * Each dated block of `source` that writes a currency the engine cannot read,
 * with the first such currency on each of its lines.
 */
function unreadableBlocks(source: string): UnreadableBlock[] {
  // Most ledgers write no such currency: one scan of the text says so.
  if (!UNREADABLE_FUTURES.test(source)) return [];
  const found: UnreadableBlock[] = [];
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated || !UNREADABLE_FUTURES.test(block.text)) continue;
    const currencies: UnreadableCurrency[] = [];
    for (const match of block.text.matchAll(TOKEN_RE)) {
      const currency = match[1];
      if (currency === undefined || /^\/[A-Z]/u.test(currency)) continue;
      const before = block.text.slice(0, match.index);
      const line = block.startLine + before.split("\n").length - 1;
      if (currencies.at(-1)?.line === line) continue;
      const column = match.index - (before.lastIndexOf("\n") + 1);
      currencies.push({ line, column, currency });
    }
    if (currencies.length > 0) {
      found.push({
        startLine: block.startLine,
        endLine: block.endLine,
        currencies,
      });
    }
  }
  return found;
}

/**
 * `source` with each dated directive that writes a currency the engine
 * cannot read blanked, its line breaks kept, so no line moves.
 */
export function withoutUnreadableCurrencies(source: string): string {
  const blocks = unreadableBlocks(source);
  if (blocks.length === 0) return source;
  const lines = source.split("\n");
  for (const { startLine, endLine } of blocks) {
    lines.fill("", startLine, endLine);
  }
  return lines.join("\n");
}

/** One error per line of a loaded file that writes a currency the engine cannot read. */
export function unreadableCurrencyErrors(
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  return loadedFiles(files, entryPoint).flatMap((file) =>
    unreadableBlocks(files[file]!).flatMap(({ currencies }) =>
      currencies.map(({ line, column, currency }) => ({
        message: `Currency "${currency}" cannot be read here yet: the hosted engine needs a capital letter right after "/", not "${currency[1]}"`,
        code: "P0012",
        phase: "parse" as const,
        hint: null,
        file,
        line: line + 1,
        column: column + 1,
        end_line: null,
        end_column: null,
        severity: "error" as const,
      })),
    ),
  );
}
