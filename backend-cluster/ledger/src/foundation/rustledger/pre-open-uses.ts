import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks } from "./block-index";
import { sourceDateOf } from "./source-date";
import { withStockLines } from "./stock-lines";

/** The engine's ways of saying a directive names an account never opened. */
const UNOPENED = [
  /^Account (\S+) was never opened$/u,
  withStockLines(/^Invalid reference to unknown account '(.+)'$/u),
  /^Pad (?:target|source) account (\S+) was never opened$/u,
];

export function unopenedAccountOf(message: string): string | undefined {
  return UNOPENED.map((pattern) => pattern.exec(message)?.[1]).find(
    (match) => match !== undefined,
  );
}

/**
 * The engine says a posting dated before its account's `open` used an account
 * "used on D but not opened until O", but only for a posting with an amount.
 * An interpolated posting, a balance, a pad, a note, a document and a close
 * before the open each read "never opened" or "unknown account" instead, which
 * sends a reader to add a second `open` (w23-routine/067). Beancount calls all of them
 * a reference to an inactive account. Each such error, on a directive dated
 * before the account's first open, gets the engine's precise wording; a truly
 * unopened account keeps its own.
 */
export function reportPreOpenUses(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
): BeancountError[] {
  const openedOn = new Map<string, string>();
  for (const directive of directives) {
    if (directive.type !== "open") continue;
    const earliest = openedOn.get(directive.account);
    if (earliest === undefined || directive.date < earliest) {
      openedOn.set(directive.account, directive.date);
    }
  }
  if (openedOn.size === 0) return [...errors];
  const index = indexBlocks(files);
  return errors.map((error) => {
    if (error.code !== "E1001" || error.file === null || error.line === null) {
      return error;
    }
    const account = unopenedAccountOf(error.message);
    const opened = account === undefined ? undefined : openedOn.get(account);
    // The engine's `YYYY-MM-DD`, however the line spells it (w31-routine/107).
    const used = sourceDateOf(index.at(error.file, error.line)?.text ?? "");
    if (opened === undefined || used === undefined || used >= opened) {
      return error;
    }
    return {
      ...error,
      message: `Account ${account} used on ${used} but not opened until ${opened}`,
    };
  });
}
