import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { deriveReportAccounts } from "./beancount-options";
import {
  datedCloseLocations,
  indexBlocks,
  type BlockIndex,
} from "./block-index";
import { numberValue } from "./check-closing";
import { BALANCE } from "./duplicate-balances";
import { closeTreeKeeps } from "./generated-closes";
import { beancountPluginSteps } from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import { sourceDateOf } from "./source-date";
import { loadedFiles } from "./source-slice";
import { shiftIsoDate } from "./utc-date";

type Balance = Extract<DirectiveJson, { type: "balance" }>;

/** Where a plugin's entry sorts in stock: its source's line, if it has one. */
type MadeAt = { file: string; line: number } | null;

/** One run of a checking plugin and the stream it reads at its place. */
export interface CheckRun {
  /** Its config, `null` without one or run by a bundle. */
  config: string | null;
  /** The stream as stock hands it to this run. */
  entries: readonly DirectiveJson[];
  /**
   * The zero balances `check_drained` made before this run, among
   * `entries`, each with the line of the close whose metadata it copies:
   * `null` for a close close_tree made, which has none.
   */
  drained: ReadonlyMap<Balance, MadeAt>;
}

/** Every dated `close` the source writes, by account. */
type WrittenCloses = ReturnType<typeof datedCloseLocations>;

const key = (...parts: string[]) => parts.join("\u0000");

/**
 * The zero balances the engine's `check_drained` put in the stream: on the
 * day after a close of the account, beyond the zero balances the source
 * writes there. It makes some stock does not (a currency only a balance
 * names), so they are set aside and stock's are made again.
 */
function engineDrained(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  index: BlockIndex,
): Set<DirectiveJson> {
  const closedOn = new Set(
    directives.flatMap((directive) =>
      directive.type === "close"
        ? [key(directive.account, shiftIsoDate(directive.date, 1))]
        : [],
    ),
  );
  const candidates = directives.filter(
    (directive): directive is Balance =>
      directive.type === "balance" &&
      closedOn.has(key(directive.account, directive.date)) &&
      numberValue(directive.amount.number)?.isZero() === true,
  );
  const made = new Set<DirectiveJson>();
  if (candidates.length === 0) return made;
  const written = new Map<string, number>();
  for (const file of loadedFiles(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      if (!block.isDated) continue;
      const header = block.text.split("\n", 1)[0]!.replace(/\r$/u, "");
      const balance = BALANCE.exec(header);
      if (balance === null || numberValue(balance[2]!)?.isZero() !== true) {
        continue;
      }
      const at = key(balance[1]!, sourceDateOf(header)!, balance[3]!);
      written.set(at, (written.get(at) ?? 0) + 1);
    }
  }
  for (const balance of candidates) {
    const at = key(balance.account, balance.date, balance.amount.currency);
    const left = written.get(at) ?? 0;
    if (left > 0) written.set(at, left - 1);
    else made.add(balance);
  }
  return made;
}

/**
 * Stock's `check_drained` over the entries it reads: for each close of a
 * balance sheet account, a zero balance the day after in each currency the
 * account's booked postings and its open named by then, but one a balance
 * on the close date already checks, with the close's metadata.
 */
function stockDrained(
  entries: readonly DirectiveJson[],
  closes: WrittenCloses,
  source: string | undefined,
): Map<Balance, MadeAt> {
  const { assets, liabilities, equity } = deriveReportAccounts({
    source,
    operatingCurrencies: [],
  }).roots;
  const roots = new Set([assets, liabilities, equity]);
  const closed = new Set(
    entries.flatMap((entry) =>
      entry.type === "close" && roots.has(entry.account.split(":", 1)[0]!)
        ? [entry.account]
        : [],
    ),
  );
  if (closed.size === 0) return new Map();
  /** Each closed account's currencies, with the date each was named. */
  const used = new Map<string, { date: string; currency: string }[]>();
  const use = (account: string, date: string, currency: string) => {
    if (!closed.has(account)) return;
    const list = used.get(account);
    if (list === undefined) used.set(account, [{ date, currency }]);
    else list.push({ date, currency });
  };
  const balanced = new Set<string>();
  for (const entry of entries) {
    if (entry.type === "transaction" && !isUnbookedDirective(entry)) {
      for (const { account, units } of entry.postings) {
        if (units) use(account, entry.date, units.currency);
      }
    } else if (entry.type === "open") {
      for (const currency of entry.currencies) {
        use(entry.account, entry.date, currency);
      }
    } else if (entry.type === "balance") {
      balanced.add(key(entry.account, entry.date, entry.amount.currency));
    }
  }
  const made = new Map<Balance, MadeAt>();
  for (const close of entries) {
    if (close.type !== "close" || !closed.has(close.account)) continue;
    // A close sorts after the day's other entries.
    const currencies = new Set(
      (used.get(close.account) ?? [])
        .filter(({ date }) => date <= close.date)
        .map(({ currency }) => currency),
    );
    for (const currency of currencies) {
      if (balanced.has(key(close.account, close.date, currency))) continue;
      const balance: Balance = {
        type: "balance",
        date: shiftIsoDate(close.date, 1),
        account: close.account,
        amount: { number: "0", currency },
      };
      const at = closes
        .get(close.account)
        ?.find(({ date }) => date === close.date);
      made.set(balance, at ? { file: at.file, line: at.line } : null);
    }
  }
  return made;
}

/**
 * `directives` with each written close close_tree drops put back, for the
 * runs before it: since 0.25 the engine leaves them out (w6/m14). close_tree
 * drops all of an account's closes or none, so an account with one in the
 * stream has them all. A close sorts after its day's other entries.
 */
function withDroppedCloses(
  directives: readonly DirectiveJson[],
  closes: WrittenCloses,
  keeps: (account: string) => boolean,
): readonly DirectiveJson[] {
  const inStream = new Set(
    directives.flatMap((directive) =>
      directive.type === "close" ? [directive.account] : [],
    ),
  );
  const dropped = [...closes].flatMap(([account, written]): DirectiveJson[] =>
    inStream.has(account) || keeps(account)
      ? []
      : written.map(({ date }) => ({ type: "close", date, account })),
  );
  if (dropped.length === 0) return directives;
  const stream = [...directives];
  for (const close of dropped) {
    const at = stream.findIndex(({ date }) => date > close.date);
    stream.splice(at === -1 ? stream.length : at, 0, close);
  }
  return stream;
}

/** The streams of a parse among its plugins. */
interface Views {
  /** The stream at plugin step `step`, as stock hands it on. */
  at: (step: number) => Omit<CheckRun, "config">;
  /** The zero balances the engine's `check_drained` put in the stream. */
  engineMade: ReadonlySet<DirectiveJson>;
}

/**
 * Every check of a parse reads the same stream and source: the views are
 * worked out once per stream, not once per check (a 20,000-transaction
 * ledger split its source a dozen times).
 */
const views = new WeakMap<
  readonly DirectiveJson[],
  { files: FileMap; entryPoint: string; view: Views | null }
>();

/** The stream at each plugin step, or `null` when no step changes it. */
function viewsOf(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  split?: BlockIndex,
): Views | null {
  const cached = views.get(directives);
  if (cached?.files === files && cached.entryPoint === entryPoint) {
    return cached.view;
  }
  const steps = beancountPluginSteps(files[entryPoint]);
  const at = (plugin: string) =>
    steps.flatMap((step, index) =>
      step.name === `beancount.plugins.${plugin}` ? [index] : [],
    );
  const treeAt = at("close_tree")[0] ?? -1;
  const drainSteps = at("check_drained");
  let view: Views | null = null;
  if (treeAt !== -1 || drainSteps.length > 0) {
    // One split of the source for all three.
    const index = split ?? indexBlocks(files);
    const closes = datedCloseLocations(files, entryPoint, index);
    const keeps = closeTreeKeeps(files, entryPoint, index);
    const engineMade =
      drainSteps.length === 0
        ? new Set<DirectiveJson>()
        : engineDrained(directives, files, entryPoint, index);
    const before =
      treeAt === -1 ? directives : withDroppedCloses(directives, closes, keeps);
    // Each check_drained run's balances; a second run makes them again.
    const made: { step: number; balances: Map<Balance, MadeAt> }[] = [];
    const seen = new Map<number, Omit<CheckRun, "config">>();
    const stepView: Views["at"] = (step) => {
      const known = seen.get(step);
      if (known !== undefined) return known;
      const treeRan = treeAt !== -1 && treeAt < step;
      const written = (treeRan ? directives : before).filter((directive) => {
        if (directive.type === "close" && treeAt !== -1) {
          // A close the source does not write is close_tree's; one it
          // writes of an account close_tree does not see opened, it drops,
          // and it makes none of a child it does not see opened (w31-routine/311).
          return closes.has(directive.account)
            ? !treeRan || keeps(directive.account)
            : treeRan && keeps(directive.account);
        }
        return !engineMade.has(directive);
      });
      const drained = new Map(
        made
          .filter((run) => run.step < step)
          .flatMap((run) => [...run.balances]),
      );
      const found = {
        entries: drained.size === 0 ? written : [...written, ...drained.keys()],
        drained,
      };
      seen.set(step, found);
      return found;
    };
    for (const step of drainSteps) {
      made.push({
        step,
        balances: stockDrained(
          stepView(step).entries,
          closes,
          files[entryPoint],
        ),
      });
    }
    view = { at: stepView, engineMade };
  }
  views.set(directives, { files, entryPoint, view });
  return view;
}

/**
 * The engine's `check_drained` zero balances after a close `close_tree`
 * drops that stock's runs never make: a parent's written close, or a child's
 * close the engine's close_tree made where stock's makes none. Stock's
 * check_drained runs over the entries the plugins before it left, so
 * declared after close_tree it never sees such a close and drains nothing
 * there; the engine's drains it whatever the order, and once per run
 * (w31-routine/311). Each account, day and currency keeps as many of the engine's as
 * stock's runs make.
 */
export function drainsOfDroppedCloses(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): Set<DirectiveJson> {
  const steps = beancountPluginSteps(files[entryPoint]);
  const declares = (plugin: string) =>
    steps.some((step) => step.name === `beancount.plugins.${plugin}`);
  if (
    !declares("check_drained") ||
    !declares("close_tree") ||
    !directives.some((directive) => directive.type === "close")
  ) {
    return new Set();
  }
  const index = indexBlocks(files);
  const keeps = closeTreeKeeps(files, entryPoint, index);
  // Written or the engine's close_tree's, as withoutDroppedCloses drops them.
  const dropped = new Set(
    directives.flatMap((directive) =>
      directive.type === "close" && !keeps(directive.account)
        ? [directive.account]
        : [],
    ),
  );
  // Any balance the day after such a close, before the source is read.
  const after = new Set(
    directives.flatMap((directive) =>
      directive.type === "close" && dropped.has(directive.account)
        ? [key(directive.account, shiftIsoDate(directive.date, 1))]
        : [],
    ),
  );
  if (
    !directives.some(
      (directive) =>
        directive.type === "balance" &&
        after.has(key(directive.account, directive.date)),
    )
  ) {
    return new Set();
  }
  // close_tree and check_drained are declared: there are views.
  const view = viewsOf(directives, files, entryPoint, index)!;
  const engineMade = [...view.engineMade].filter(
    (balance): balance is Balance =>
      balance.type === "balance" && dropped.has(balance.account),
  );
  if (engineMade.length === 0) return new Set();
  const at = ({ account, date, amount }: Balance) =>
    key(account, date, amount.currency);
  const stockMade = new Map<string, number>();
  for (const balance of view.at(steps.length).drained.keys()) {
    stockMade.set(at(balance), (stockMade.get(at(balance)) ?? 0) + 1);
  }
  const extra = new Set<DirectiveJson>();
  for (const balance of engineMade) {
    const left = stockMade.get(at(balance)) ?? 0;
    if (left > 0) stockMade.set(at(balance), left - 1);
    else extra.add(balance);
  }
  return extra;
}

/**
 * Each run of Beancount's `beancount.plugins.<name>` and the stream it reads.
 * Stock runs its plugins in the order declared, a bundle's in its own, each
 * over the entries the ones before it left: a check declared before
 * `close_tree` reads the parent closes it drops and none of the closes it
 * adds, and one before `check_drained` none of its zero balances. The engine
 * runs them all before any check is reconciled, so a check declared on both
 * sides of one read the same stream twice (w31-routine/205).
 */
export function checkRuns(
  name: string,
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): CheckRun[] {
  const runs = beancountPluginSteps(files[entryPoint]).flatMap((step, index) =>
    step.name === `beancount.plugins.${name}`
      ? [{ config: step.config, step: index }]
      : [],
  );
  if (runs.length === 0) return [];
  const view = viewsOf(directives, files, entryPoint);
  return runs.map(({ config, step }) =>
    view === null
      ? { config, entries: directives, drained: new Map() }
      : { config, ...view.at(step) },
  );
}
