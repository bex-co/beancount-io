import { OPS_PLUGIN_FUNCTIONS } from "./ops-plugins";

const BUILTIN_PREFIX = "beancount.plugins.";
const FAVA_PREFIX = "fava.plugins.";

/** The plugin modules stock Beancount 3.2.3 ships under `beancount.plugins`. */
const SHIPPED_PLUGINS = [
  "auto",
  "auto_accounts",
  "check_average_cost",
  "check_closing",
  "check_commodity",
  "check_drained",
  "close_tree",
  "coherent_cost",
  "commodity_attr",
  "currency_accounts",
  "implicit_prices",
  "leafonly",
  "noduplicates",
  "nounused",
  "onecommodity",
  "pedantic",
  "sellgains",
  "unique_prices",
].map((module) => `${BUILTIN_PREFIX}${module}`);

/** What stock imports and runs: those modules and its own steps' (w31-routine/371). */
const KNOWN_PLUGINS = [...SHIPPED_PLUGINS, ...OPS_PLUGIN_FUNCTIONS.keys()];

/** Edit distance between two short names. */
function distance(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= right.length; j += 1) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[right.length]!;
}

/**
 * Why Beancount.io refuses `plugin "<name>"`, or `null` when it leaves the
 * line to run. Beancount imports the name as a Python module, so it can run
 * only `beancount.plugins.<m>` for a module it ships, or one of its own
 * steps' `beancount.ops` modules, which a ledger names to run them under raw
 * plugin processing (w31-routine/371); any other name is `Error importing`. The engine instead runs a native plugin of that name,
 * bare or under `beancount.plugins.` (`rename_accounts`, `effective_date`,
 * `noduplicates`), so a line stock refuses read clean and changed every
 * report (w31-routine/172). It also runs one chosen by the last segment of any other
 * dotted path, so `foo.rename_accounts` renamed accounts and a third-party
 * `beancount_reds_plugins.effective_date.effective_date` ran the engine's own
 * `effective_date` (w31-routine/173). Each such name is refused here, with the
 * shipped module nearest it when one is close (w21/902, w1/208). `unrealized`,
 * which Beancount 3 removed, keeps its own message (w5/1186). `fava.plugins.*`
 * is the TypeScript plugin layer's to run or refuse.
 */
export function refusedPlugin(
  name: string,
): { message: string; hint: string } | null {
  if (name.startsWith(FAVA_PREFIX)) return null;
  if (KNOWN_PLUGINS.includes(name)) return null;
  // A bare name is compared as the `beancount.plugins.` name it stands for.
  const qualified = name.includes(".") ? name : `${BUILTIN_PREFIX}${name}`;
  if (qualified === `${BUILTIN_PREFIX}unrealized`) {
    return {
      message: `Unavailable plugin "${name}" in Beancount 3`,
      hint: "The Balance Sheet's At Market Value view shows unrealized gains under Equity:Earnings:Unrealized by default.",
    };
  }
  const nearest = KNOWN_PLUGINS.map(
    (known) => [known, distance(qualified, known)] as const,
  ).sort((left, right) => left[1] - right[1])[0];
  return {
    message: `Unknown plugin "${name}": Beancount.io can't run this plugin`,
    hint:
      nearest !== undefined && nearest[1] <= 2
        ? `Did you mean "${nearest[0]}"?`
        : `Remove the plugin line for "${name}", or use a supported plugin such as "beancount.plugins.auto_accounts", "beancount.plugins.implicit_prices", or "beancount.plugins.leafonly".`,
  };
}
