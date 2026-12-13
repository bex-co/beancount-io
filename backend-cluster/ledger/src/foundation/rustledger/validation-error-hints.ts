import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import type { DatedBalanceError } from "./balance-error-dates";
import { balanceFailureHint } from "./balance-residual";
import { indexBlocks, transactionPostings } from "./block-index";
import { postingCurrencies } from "./posting-syntax-errors";
import { unopenedAccountOf } from "./pre-open-uses";
import { closeInForceOn } from "./reopened-accounts";
import { sourceDateOf } from "./source-date";
import type { SourceBlock } from "./source-slice";

const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
// The WASM binding carries a code and a location. These patterns extract the
// account and the values printed by that code when it has no payload fields.
const PRE_OPEN = new RegExp(
  String.raw`^Account (\S+) used on (${DATE}) but not opened until ${DATE}(?=\n|$)`,
  "u",
);
const POSTING_AFTER_CLOSE = new RegExp(
  String.raw`^Posting to inactive account (\S+) on (${DATE}) \(closed on (${DATE})\)(?=\n|$)`,
  "u",
);
const INACTIVE_REFERENCE = /^Invalid reference to inactive account '([^']+)'$/u;
const RESIDUAL =
  /^Transaction does not balance: residual (-?(?:\d+(?:\.\d+)?|\.\d+)) (\S+)(?=\n|$)/u;

type Residual = { number: string; currency: string };

function residualOf(error: DatedBalanceError): Residual | undefined {
  if (error.code !== "E3001") return undefined;
  const match = RESIDUAL.exec(error.message);
  return match ? { number: match[1]!, currency: match[2]! } : undefined;
}

const sourceKey = (file: string, line: number) => `${line}:${file}`;

/**
 * The residuals of each transaction, by its source line. The engine lists a
 * transaction that does not balance once per currency, where stock lists it
 * once, as `(20.00 EUR, -20.00 USD)`.
 */
function residualsBySource(
  errors: readonly DatedBalanceError[],
): Map<string, Residual[]> {
  const bySource = new Map<string, Residual[]>();
  for (const error of errors) {
    const residual = residualOf(error);
    if (residual === undefined || error.file === null || error.line === null) {
      continue;
    }
    const key = sourceKey(error.file, error.line);
    bySource.set(key, [...(bySource.get(key) ?? []), residual]);
  }
  return bySource;
}

/** The units currencies of a transaction's postings, as they are written. */
function writtenCurrencies(block: SourceBlock | undefined): string[] {
  const postings = block && transactionPostings(block, postingCurrencies);
  return (postings ?? []).flatMap(({ read }) => read.units ?? []);
}

/**
 * Advice for a transaction left over in several currencies, some owed and some
 * paid: its amounts need a price between them (w23-routine/398). A posting of
 * the opposite amount in each currency would cancel the exchange instead.
 * The engine lists the currencies in an order of its own, so the advice takes
 * them in the order the postings are written.
 */
function conversionHint(
  residuals: readonly Residual[],
  written: () => readonly string[],
): string | undefined {
  const byCurrency = new Map<string, Residual>();
  for (const residual of residuals) {
    if (!byCurrency.has(residual.currency)) {
      byCurrency.set(residual.currency, residual);
    }
  }
  const signs = new Set(
    [...byCurrency.values()].map(({ number }) => number.startsWith("-")),
  );
  // Amounts all on one side cannot balance through a price.
  if (signs.size < 2) return undefined;
  const order = written();
  const place = (currency: string) => {
    const at = order.indexOf(currency);
    return at < 0 ? order.length : at;
  };
  const left = [...byCurrency.values()].sort(
    (a, b) => place(a.currency) - place(b.currency),
  );
  const currencies = left.map(({ currency }) => currency);
  const named = `${currencies.slice(0, -1).join(", ")} and ${currencies.at(-1)}`;
  const lead = `This transaction has amounts in ${named} with no price between them.`;
  if (left.length > 2) {
    return `${lead} Give postings a price or a cost so they convert to one currency, or correct an amount.`;
  }
  const [priced, other] = left as [Residual, Residual];
  const total = other.number.replace(/^-/u, "");
  return `${lead} Give one posting a total price, such as ${priced.number} ${priced.currency} @@ ${total} ${other.currency}, or a cost, or correct an amount.`;
}

function earliestDates(
  directives: readonly DirectiveJson[],
  type: "open" | "close",
): Map<string, string> {
  const dates = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type !== type) continue;
    const prior = dates.get(directive.account);
    if (prior === undefined || directive.date < prior) {
      dates.set(directive.account, directive.date);
    }
  }
  return dates;
}

/** Attach repair advice after the engine has reconciled its validation results. */
export function withValidationErrorHints(
  errors: readonly DatedBalanceError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
): DatedBalanceError[] {
  let index: ReturnType<typeof indexBlocks> | undefined;
  let opens: Map<string, string> | undefined;
  let closes: Map<string, string> | undefined;
  let inForce: ReturnType<typeof closeInForceOn> | undefined;
  let residuals: Map<string, Residual[]> | undefined;
  function sourceDate(error: DatedBalanceError): string | undefined {
    if (error.file === null || error.line === null) return undefined;
    index ??= indexBlocks(files);
    return sourceDateOf(index.at(error.file, error.line)?.text ?? "");
  }

  return errors.map((error) => {
    if (error.hint != null) return error;
    const hint = hintFor(error);
    return hint === undefined ? error : { ...error, hint };
  });

  function hintFor(error: DatedBalanceError): string | undefined {
    switch (error.code) {
      case "E2001":
      case "E2002":
        return balanceFailureHint(error.message, error.code, error.date);
      case "E3001": {
        const residual = residualOf(error);
        if (residual === undefined) return undefined;
        const { file, line } = error;
        if (file !== null && line !== null) {
          residuals ??= residualsBySource(errors);
          const conversion = conversionHint(
            residuals.get(sourceKey(file, line)) ?? [],
            () =>
              writtenCurrencies((index ??= indexBlocks(files)).at(file, line)),
          );
          if (conversion !== undefined) return conversion;
        }
        const { number, currency } = residual;
        const opposite = number.startsWith("-")
          ? number.slice(1)
          : `-${number}`;
        return `Add a posting of ${opposite} ${currency}, or correct an amount so the postings sum to zero.`;
      }
      case "E1001": {
        const preOpen = PRE_OPEN.exec(error.message);
        const account = preOpen?.[1] ?? unopenedAccountOf(error.message);
        const used = preOpen?.[2] ?? sourceDate(error);
        if (account === undefined || used === undefined) return undefined;
        opens ??= earliestDates(directives, "open");
        const opened = opens.get(account);
        if (opened === undefined)
          return `Open it first: ${used} open ${account}.`;
        if (opened > used) {
          return `${account} opens on ${opened}. Use an open account or move the open to ${used} or earlier.`;
        }
        return undefined;
      }
      case "E1003": {
        // E1003 also reports duplicate closes. Only account uses supply these
        // operands, so a duplicate close cannot get advice to move a posting.
        const posting = POSTING_AFTER_CLOSE.exec(error.message);
        const account =
          posting?.[1] ?? INACTIVE_REFERENCE.exec(error.message)?.[1];
        if (account === undefined) return undefined;
        const used = posting?.[2] ?? sourceDate(error);
        if (used === undefined) return undefined;
        // An account closed, opened again and closed again is closed by its
        // later close there (w31-routine/454).
        const closed =
          posting?.[3] ??
          (inForce ??= closeInForceOn(directives))(account, used) ??
          (closes ??= earliestDates(directives, "close")).get(account);
        if (closed === undefined) return undefined;
        return `${account} closed on ${closed}. Use an open account or move the close after ${used}.`;
      }
      default:
        return undefined;
    }
  }
}
