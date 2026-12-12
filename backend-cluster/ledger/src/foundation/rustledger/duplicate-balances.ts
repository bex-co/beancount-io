import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { CURRENCY, numberValue, type ClosingPosting } from "./check-closing";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { probeBlocks, stockLoadOrder } from "./source-slice";
import { withStockLines } from "./stock-lines";

/** Stock's `validate_duplicate_balances` message. */
const MESSAGE = "Duplicate balance assertion with different amounts";

/** A written balance's header: account, amount, an optional tolerance, currency. */
export const BALANCE = withStockLines(
  new RegExp(
    String.raw`^${SOURCE_DATE}[ \t]+balance[ \t]+(\S+)[ \t]+([^;~]+?)(?:[ \t]*~[ \t]*[^;~]+?)?[ \t]+(${CURRENCY})[ \t]*(?:;.*)?$`,
    "u",
  ),
);
const CLOSE = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t]+close[ \t]+(\S+)`,
  "u",
);

const ZERO = new BigNumber(0);

const key = (...parts: string[]) => parts.join("\u0000");

/** The day before a `YYYY-MM-DD` date. */
function previousDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! - 1))
    .toISOString()
    .slice(0, 10);
}

/** One balance in stock's entries, where `entry_sortkey` places it. */
interface Assertion {
  value: BigNumber | undefined;
  file: string | null;
  /** Its line; `check_closing`'s balances carry line 0. */
  line: number;
  /** Its file's place in stock's load order. */
  rank: number;
  /** A plugin's zero balance, which sorts before a written one on its line. */
  made: boolean;
}

function push<T>(map: Map<string, T[]>, at: string, item: T): void {
  const list = map.get(at);
  if (list === undefined) map.set(at, [item]);
  else list.push(item);
}

/**
 * Beancount allows one figure per account, currency and day: a balance whose
 * amount differs from the first one for its account, currency and date is
 * "Duplicate balance assertion with different amounts", on its own line,
 * even when each passes on its own tolerance (`validate_duplicate_balances`;
 * the same amount twice is fine, `100.0` equals `100.00`, tolerances are not
 * compared). rustledger 0.24.0 has no such rule, so a ledger bean-check
 * refuses read clean and a write that made the conflict passed the gates
 * (w31-routine/193).
 *
 * Stock validates after the plugins, so `check_drained`'s zero balance the
 * day after a close (with the close's line) and `check_closing`'s the day
 * after a marked posting (line 0) count, raw mode included, and a key's
 * balances sort by line alone, then by stock's load order. The stream gives
 * the figures; only a key whose figures differ is read in the source, where
 * each written balance has its line. A balance the source cannot account for
 * (an amount it cannot evaluate, a plugin's balance with no close or marked
 * posting behind it) leaves its key unreported.
 */
export function duplicateBalanceErrors(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  closingPostings: readonly ClosingPosting[],
): BeancountError[] {
  const figures = new Map<string, string[]>();
  for (const directive of directives) {
    if (directive.type !== "balance") continue;
    const { number, currency } = directive.amount;
    push(figures, key(directive.account, currency, directive.date), number);
  }
  const differ = (numbers: string[]) =>
    numbers.some(
      (number) =>
        number !== numbers[0] && !new BigNumber(number).isEqualTo(numbers[0]!),
    );
  const suspect = new Set(
    [...figures].filter(([, numbers]) => differ(numbers)).map(([at]) => at),
  );
  if (suspect.size === 0) return [];

  const written = new Map<string, Assertion[]>();
  const closes = new Map<string, Assertion[]>();
  // probeBlocks, not splitIntoBlocks: stock and the engine read an indented
  // dated line no dated directive holds as a declaration of its own, so an
  // indented figure is still written on its line. A line that continues the
  // dated directive straight above it starts no probe block, as it starts no
  // declaration, and stays uncounted.
  stockLoadOrder(files, entryPoint).forEach((file, rank) => {
    for (const block of probeBlocks(files[file] ?? "")) {
      if (!block.isDated) continue;
      const header = block.text.split("\n", 1)[0]!.replace(/\r$/u, "");
      const date = sourceDateOf(header)!;
      const line = block.startLine + 1;
      const balance = BALANCE.exec(header);
      if (balance !== null) {
        const at = key(balance[1]!, balance[3]!, date);
        if (suspect.has(at)) {
          const value = numberValue(balance[2]!);
          push(written, at, { value, file, line, rank, made: false });
        }
        continue;
      }
      const account = CLOSE.exec(header)?.[1];
      if (account !== undefined) {
        push(closes, key(account, date), {
          value: ZERO,
          file,
          line,
          rank,
          made: true,
        });
      }
    }
  });
  const drains =
    beancountPluginRuns(files[entryPoint], "check_drained").length > 0;
  const marked = new Map<string, number>();
  for (const { date, account, currency } of closingPostings) {
    const at = key(account, currency, date);
    marked.set(at, (marked.get(at) ?? 0) + 1);
  }

  const errors: BeancountError[] = [];
  for (const at of suspect) {
    const [account = "", currency = "", date = ""] = at.split("\u0000");
    const own = written.get(at) ?? [];
    if (own.some((assertion) => assertion.value === undefined)) continue;
    const before = previousDay(date);
    const closing = marked.get(key(account, currency, before)) ?? 0;
    // The rest are check_drained's, one per close the day before.
    const made = figures.get(at)!.length - own.length - closing;
    const closed = drains ? (closes.get(key(account, before)) ?? []) : [];
    if (made !== 0 && made !== closed.length) continue;
    // None where the close date has a balance in that currency (w31-routine/158).
    const drained =
      made > 0 && !figures.has(key(account, currency, before)) ? closed : [];
    const [first, ...later] = [
      ...Array.from({ length: closing }, () => ({
        value: ZERO,
        file: null,
        line: 0,
        rank: 0,
        made: true,
      })),
      ...drained,
      ...own,
    ].sort(
      (a, b) =>
        a.line - b.line || Number(b.made) - Number(a.made) || a.rank - b.rank,
    );
    for (const assertion of later) {
      if (assertion.value!.isEqualTo(first!.value!)) continue;
      errors.push({
        message: MESSAGE,
        code: "DUPLICATE_BALANCE",
        phase: "validate",
        hint: null,
        file: assertion.file,
        line: assertion.line,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return errors;
}
