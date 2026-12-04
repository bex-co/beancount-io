import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  everyCloseLocation,
  indexBlocks,
  openLocations,
  type BlockIndex,
} from "./block-index";
import { postingsAfterCloses } from "./generated-closes";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import { currencyAccountsBase } from "./plugins/strip";
import { sourceDateOf } from "./source-date";

/** The engine's ways of saying a directive names an account it never saw opened. */
const UNOPENED = [
  /^Account (\S+) was never opened$/u,
  /^Invalid reference to unknown account '(.+)'$/u,
  /^Pad (?:target|source) account (\S+) was never opened$/u,
];

const unopenedAccount = (error: BeancountError): string | undefined =>
  error.code === "E1001"
    ? UNOPENED.map((pattern) => pattern.exec(error.message)?.[1]).find(
        (account) => account !== undefined,
      )
    : undefined;

/**
 * Each account `currency_accounts` opened, on its open's date: one part
 * below a base the entry point runs the plugin with, opened in the stream
 * and nowhere in the source.
 */
function pluginOpens(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  index: BlockIndex,
): Map<string, string> {
  const bases = beancountPluginRuns(files[entryPoint], "currency_accounts")
    .filter((config): config is string => config !== null)
    .map(currencyAccountsBase);
  const opened = new Map<string, string>();
  if (bases.length === 0) return opened;
  const written = openLocations(files, entryPoint, index);
  for (const directive of directives) {
    if (
      directive.type !== "open" ||
      written.has(directive.account) ||
      opened.has(directive.account)
    ) {
      continue;
    }
    const underBase = bases.some((base) => {
      const rest = directive.account.slice(base.length + 1);
      return (
        directive.account.startsWith(`${base}:`) &&
        rest !== "" &&
        !rest.includes(":")
      );
    });
    if (underBase) opened.set(directive.account, directive.date);
  }
  return opened;
}

/**
 * Stock's `currency_accounts` opens each `<base>:<CURRENCY>` account it books
 * a leg to, on the ledger's earliest date, and Beancount validates after its
 * plugins run, so a balance, note, close, pad or document naming one is read
 * as on any other account. The engine's own plugin opens them and books the
 * legs, but its checks read those directives against the opens the source
 * writes: each was "never opened", a close closed nothing, and a pad into or
 * out of one counted for no balance (w31/313).
 *
 * With the plugin declared, the engine's never-opened errors on a directive
 * dated on or after such an open are dropped. The closes of those accounts
 * are checked here as the engine checks any other: each posting after the
 * first gets the error a close raises, and each later close is "already
 * closed". `unchecked` names the accounts the engine read as never opened,
 * so the pad recheck can count a pad naming one (`errorsHiddenByUnusedPads`).
 */
export function checkCurrencyAccounts(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): { errors: BeancountError[]; unchecked: ReadonlySet<string> } {
  const unchecked = new Set<string>();
  if (!errors.some((error) => unopenedAccount(error) !== undefined)) {
    return { errors: [...errors], unchecked };
  }
  const index = indexBlocks(files);
  const openedOn = pluginOpens(directives, files, entryPoint, index);
  if (openedOn.size === 0) return { errors: [...errors], unchecked };
  const kept = errors.filter((error) => {
    const account = unopenedAccount(error);
    const opened = account === undefined ? undefined : openedOn.get(account);
    if (opened === undefined || error.file === null || error.line === null) {
      return true;
    }
    // The engine's `YYYY-MM-DD`, however the line spells it (w31/107).
    const used = sourceDateOf(index.at(error.file, error.line)?.text ?? "");
    if (used === undefined || used < opened) return true;
    unchecked.add(account!);
    return false;
  });
  const closes = everyCloseLocation(files, entryPoint, index);
  const closedOn = new Map<string, string>();
  const again: BeancountError[] = [];
  for (const account of unchecked) {
    const dated = (closes.get(account) ?? [])
      .map((at) => ({
        ...at,
        date: sourceDateOf(index.at(at.file, at.line)?.text ?? ""),
      }))
      .filter(
        (at): at is { file: string; line: number; date: string } =>
          at.date !== undefined,
      )
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const [first, ...later] = dated;
    if (first === undefined) continue;
    closedOn.set(account, first.date);
    for (const { file, line } of later) {
      again.push({
        message: `Account ${account} already closed`,
        code: "E1003",
        phase: "validate",
        hint: null,
        file,
        line,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return {
    errors: [
      ...kept,
      ...again,
      ...postingsAfterCloses(directives, closedOn, files, entryPoint),
    ],
    unchecked,
  };
}
