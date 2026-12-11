import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import type { DatedBalanceError } from "./balance-error-dates";
import { balanceFailureHint } from "./balance-residual";
import { indexBlocks } from "./block-index";
import { unopenedAccountOf } from "./pre-open-uses";
import { closeInForceOn } from "./reopened-accounts";
import { sourceDateOf } from "./source-date";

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
        const residual = RESIDUAL.exec(error.message);
        if (!residual) return undefined;
        const [, number, currency] = residual;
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
