import {
  invertDecimal,
  sumBalanceRecords,
} from "@/features/reports/export/model";
import { formatUnits } from "@/common/lib/beancount/decimal-number";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { CASH_FLOW_ACTIVITY_BY_ROOT, type CashFlowRoot } from "../config";
import { resolveCashFlowRole, type RoleResolution } from "./role-resolver";
import { accountAsRootType, type AccountRoots } from "./account-roots";
import {
  weighPricedPostings,
  type PricedTransaction,
} from "./priced-transactions";
import type { SerializableTreeNode } from "@/graphql/definitions";

export type CashFlowActivity = "operating" | "investing" | "financing";

export const CASH_FLOW_ACTIVITIES: readonly CashFlowActivity[] = [
  "operating",
  "investing",
  "financing",
];

/**
 * Account name -> the `open`-directive metadata map (null when the directive
 * carries none), from getLedgerAccountDirectives. Feeds resolveCashFlowRole;
 * ledgers without annotations pass an empty map (or nothing) and resolve
 * purely by heuristic.
 */
export type AccountMetaMap = ReadonlyMap<
  string,
  Record<string, unknown> | null
>;

/** Build the meta map from `getLedgerAccountDirectives` items. */
export function toAccountMetaMap(
  directives: ReadonlyArray<{
    account: string;
    meta?: Record<string, unknown> | null;
  }>,
): AccountMetaMap {
  return new Map(directives.map((item) => [item.account, item.meta ?? null]));
}

/**
 * Per-interval, per-account signed changes (fava interval-totals semantics:
 * the account's activity within the interval, per currency, as exact decimal
 * strings — never JS floats).
 */
export interface IntervalAccountChanges {
  date: string;
  /** account name -> (currency -> signed decimal change within the interval) */
  accountChanges: Record<string, Record<string, unknown>>;
}

/** Converted or filtered movements cannot support a reconciled cash statement. */
export class CashFlowReconciliationError extends Error {
  constructor(
    readonly date: string,
    readonly differences: Record<string, string>,
    /**
     * The interval's priced exchanges of cash (w5/1068), when it holds any:
     * the cash they moved by a price is what no activity explains, and the
     * refusal names them as `bea report cash-flow` does (w5/1521).
     */
    readonly exchanges: readonly PricedTransaction[] = [],
  ) {
    super(`Cash flow movements do not reconcile for ${date}`);
    this.name = "CashFlowReconciliationError";
  }
}

export interface CashAccountSnapshot {
  account: string;
  /**
   * The money the account itself holds at period end, per currency: `{}` for
   * a cash account that ended the period empty.
   */
  balance: Record<string, unknown>;
  /** Whether CCE membership came from ledger metadata or the name heuristics. */
  roleSource: RoleResolution["source"];
}

export interface CashFlowRow {
  accountPath: string;
  label: string;
  activity: CashFlowActivity;
  /** Whether the activity came from ledger metadata or the name heuristics. */
  roleSource: RoleResolution["source"];
  /**
   * Cash impact per currency as decimal strings: the inverse of the account's
   * change over the period (+ = cash inflow, - = cash outflow), at the
   * currency's minor units (`atMinorUnits`).
   */
  amounts: Record<string, string>;
}

/**
 * An account whose `open` directive carried a `cash-flow-role` value that is
 * not a valid role. Resolution fell back to the heuristic for it; the status
 * panel flags it ("unknown cash-flow-role value, using default").
 */
export interface InvalidCashFlowRoleValue {
  account: string;
  value: unknown;
}

export interface CashFlowIntervalPoint {
  date: string;
  /**
   * Per-activity cash impact per currency for this interval: the sum of its
   * accounts' impacts, each at the currency's minor units.
   */
  activities: Record<CashFlowActivity, Record<string, string>>;
  /** What the cash accounts moved in this interval, per nonzero currency. */
  net: Record<string, string>;
  /** `net` less the activities: the interval's rounding residual, nonzero only. */
  rounding: Record<string, string>;
}

export interface CashFlowStatement {
  /** Period rows for non-cash accounts with nonzero movement, by activity. */
  rows: CashFlowRow[];
  /** Per-activity totals per currency: the sum of the activity's rows. */
  totals: Record<CashFlowActivity, Record<string, string>>;
  /**
   * What the activity totals leave of the net change, per nonzero currency:
   * the cost rounding Beancount accepts in each transaction (a fund bought at
   * `{139.94 USD}` costs 479.9942 for 479.99 of cash), and the activity rows'
   * own rounding to minor units. Not cash: no cash account moved by it, and
   * it belongs to no activity (w5/1258).
   */
  rounding: Record<string, string>;
  /**
   * Net change in cash & equivalents per currency: what the cash accounts
   * themselves moved over the period, so it never carries a fraction of a
   * cent they did not hold. Equals the activity totals plus `rounding`.
   */
  netChange: Record<string, string>;
  /** CCE balance at period start (closing - netChange), per currency. */
  opening: Record<string, string>;
  /** CCE balance at period end, per currency. */
  closing: Record<string, string>;
  /** Per-interval activity/net series for charts. */
  intervals: CashFlowIntervalPoint[];
  /**
   * Accounts whose declared `cash-flow-role` was not a valid role (sorted by
   * account name). Empty for unannotated ledgers and for clean annotations.
   */
  invalidRoleValues: InvalidCashFlowRoleValue[];
  /**
   * True when at least one CCE member account was classified by the name
   * heuristics rather than a declared `cash-flow-role`. Gates the export's
   * inferred-cash-set disclosure (per-row sources live on `rows`).
   */
  hasHeuristicCashAccounts: boolean;
}

const ZERO_DECIMAL = /^[+-]?0+(?:\.0+)?$/;

function isZeroDecimal(value: string): boolean {
  return ZERO_DECIMAL.test(value.trim());
}

function isZeroAmounts(amounts: Record<string, string>): boolean {
  return Object.values(amounts).every((amount) => isZeroDecimal(amount));
}

function nonZeroAmounts(
  amounts: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(amounts).filter(([, amount]) => !isZeroDecimal(amount)),
  );
}

/**
 * `value` at `digits` fraction digits, half away from zero as
 * `Intl.NumberFormat` shows it; a value already that short is unchanged.
 */
function roundDecimal(value: string, digits: number): string {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[3] ?? "").length <= digits) return value;
  const [, sign, whole, fraction = ""] = match;
  let units = BigInt(whole + fraction.slice(0, digits));
  if (fraction.charCodeAt(digits) >= "5".charCodeAt(0)) units += 1n;
  return formatUnits(sign === "-" ? -units : units, digits);
}

/**
 * Cash impacts at the currency's minor units (cents for USD), as cash moves
 * and as the statement shows them, so every subtotal is the sum of the rows
 * it is shown under. What the rounding leaves goes to the statement's
 * `rounding` line, not into a row. Units without ISO minor units (shares,
 * `IRAUSD`, crypto) keep every digit.
 */
function atMinorUnits(amounts: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(amounts).map(([currency, amount]) => {
      const digits = currencyMinorDigits(currency);
      return [
        currency,
        digits === undefined ? amount : roundDecimal(amount, digits),
      ];
    }),
  );
}

/** The cash impact of `changes`, the inverse of their sum, at minor units. */
function cashImpact(
  changes: ReadonlyArray<Record<string, unknown>>,
): Record<string, string> {
  return atMinorUnits(
    Object.fromEntries(
      Object.entries(sumBalanceRecords(changes)).map(([currency, value]) => [
        currency,
        invertDecimal(value),
      ]),
    ),
  );
}

/**
 * Beancount accepts each transaction within a tolerance (half a cent for
 * two-decimal amounts), so at-cost movements over an interval carry small
 * residuals that the ledger itself books to its conversions account only at
 * the end of a clamped period (w0/022). An interval's residual is tolerated up
 * to that half-cent per contributing account change; a valuation difference —
 * the 60 USD w4/198 guards against — stays far outside it. The statement
 * shows the tolerated residual on its rounding line (w5/1258), and nothing
 * else: an interval's own movements must conserve, without the clamp's
 * conversions entry (w5/1521).
 */
const BALANCING_TOLERANCE_PER_CHANGE = 0.005;

function postingsInUnit(
  changes: Record<string, unknown>[],
  unit: string,
): number {
  return changes.filter((change) => {
    const value = change[unit];
    return typeof value === "string" && !isZeroDecimal(value);
  }).length;
}

/** `|residual| <= 0.005 * count`, compared exactly on decimal strings. */
function withinBalancingTolerance(residual: string, count: number): boolean {
  if (isZeroDecimal(residual)) return true;
  const match = /^[+-]?(\d+)(?:\.(\d+))?$/.exec(residual.trim());
  if (!match) return false;
  const [, whole, fraction = ""] = match;
  const scale = Math.max(fraction.length, 3);
  const magnitude = BigInt(whole + fraction.padEnd(scale, "0"));
  const bound =
    BigInt(Math.round(BALANCING_TOLERANCE_PER_CHANGE * 1000) * count) *
    10n ** BigInt(scale - 3);
  return magnitude <= bound;
}

function invertBalanceRecord(
  balance: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(balance).map(([currency, value]) => [
      currency,
      typeof value === "string" ? invertDecimal(value) : value,
    ]),
  );
}

/** Balance-record subtraction with exact decimal arithmetic. */
export function subtractBalanceRecords(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): Record<string, string> {
  return sumBalanceRecords([left, invertBalanceRecord(right)]);
}

type CashSource = "declared" | "heuristic" | null;

/**
 * How an account is cash, or `null` when it is not, given its parent's
 * membership. A declared role decides for the account itself; otherwise the
 * account is cash when a cash ancestor's membership carries down or its own
 * name heuristic matches.
 */
function cashSourceOf(
  account: string,
  inherited: CashSource,
  accountMeta?: AccountMetaMap,
  roots?: AccountRoots,
): CashSource {
  const resolution = resolveCashFlowRole(
    accountAsRootType(account, roots),
    accountMeta?.get(account),
  );
  const isCash =
    resolution.source === "declared"
      ? resolution.role === "cash"
      : inherited !== null || resolution.role === "cash";
  if (!isCash) return null;
  return resolution.source === "declared"
    ? "declared"
    : (inherited ?? "heuristic");
}

/**
 * Every cash & cash-equivalent account the ledger defines — the keys of its
 * `toAccountMetaMap`, one per `open` directive — by the same rule as
 * `collectCashAccounts`, but without a report's closing hierarchy: a filter
 * can leave that hierarchy without any cash account at all (w4/m56). Closed
 * accounts count, and an ancestor without an `open` directive resolves by its
 * name, as its hierarchy node does.
 */
export function cashAccountMembership(
  accountMeta: AccountMetaMap,
  roots?: AccountRoots,
): string[] {
  return [...accountMeta.keys()]
    .filter(cashMembership(accountMeta, roots))
    .sort();
}

/**
 * Whether an account counts as cash, by the same declared, ancestor and name
 * rules `collectCashAccounts` snapshots with. The row loop gates on this —
 * not on the account's direct role — so a cash-matching ancestor's inherited
 * membership keeps a nested leaf out of the rows, exactly as it keeps it in
 * the closing balance. A leaf that explicitly declares a non-cash role
 * resolves non-cash here too, so the declaration still pulls it out of the
 * subtree and into its activity. Overview's cash-flow diagram decides cash by
 * this rule too (w5/1289).
 *
 * A declared `cash-flow-role: "cash"` counts under any of the five roots
 * (w5/1057) — an overdraft declared cash is cash — while the name patterns
 * only ever match Assets. Accounts outside the five roots stay out.
 *
 * Each account's answer is kept, so an account reuses its parent's instead of
 * walking every ancestor again: build one per tree walk or account list.
 */
export function cashMembership(
  accountMeta?: AccountMetaMap,
  roots?: AccountRoots,
): (account: string) => boolean {
  const sources = new Map<string, CashSource>();
  const sourceOf = (account: string): CashSource => {
    if (sources.has(account)) return sources.get(account)!;
    const cut = account.lastIndexOf(":");
    // A root holds no membership of its own; accounts below it start fresh.
    const source =
      cut < 0
        ? null
        : cashSourceOf(
            account,
            sourceOf(account.slice(0, cut)),
            accountMeta,
            roots,
          );
    sources.set(account, source);
    return source;
  };
  return (account) => {
    const root = accountAsRootType(
      account.split(":")[0]!,
      roots,
    ) as CashFlowRoot;
    if ((CASH_FLOW_ACTIVITY_BY_ROOT[root] ?? null) === null) return false;
    return sourceOf(account) !== null;
  };
}

/**
 * Collect the cash & equivalents accounts from a closing hierarchy, each with
 * the money it holds itself, so a parent and its sub-accounts are listed side
 * by side and nothing is counted twice. Roles resolve per account: a declared
 * `cash-flow-role` (via `accountMeta`) always decides for that account;
 * without a declaration, a cash-matching ancestor's heuristic membership
 * carries down the whole subtree, and otherwise the account's own name
 * heuristic decides. This lets a declared activity role pull one account
 * (e.g. a CD) out of a cash-matching subtree, and keeps the snapshot source
 * honest when the account itself declared `"cash"`.
 */
export function collectCashAccounts(
  assetsHierarchy: SerializableTreeNode | null | undefined,
  accountMeta?: AccountMetaMap,
  roots?: AccountRoots,
): CashAccountSnapshot[] {
  const snapshots: CashAccountSnapshot[] = [];
  // A served hierarchy can be absent (nullable schema field, or a payload
  // that predates it): it simply contributes no closing cash accounts.
  if (!assetsHierarchy) return snapshots;

  const visit = (
    node: SerializableTreeNode,
    inheritedCash: CashSource,
  ): void => {
    const cashSource = cashSourceOf(
      node.account,
      inheritedCash,
      accountMeta,
      roots,
    );

    const children = (node.children ?? []) as unknown as SerializableTreeNode[];
    if (cashSource !== null) {
      // A parent's own money is its `balance`; its `balanceChildren` would
      // count each sub-account a second time, and count one that declares a
      // non-cash role as cash (w5/1288).
      const balance =
        (children.length > 0
          ? node.balance
          : (node.balanceChildren ?? node.balance)) ?? {};
      // A leaf that ends the period empty (`{}`) is still cash: its opening
      // balance and its payments are in the statement, so it is listed with
      // nothing in it (w5/1267). A parent without money of its own is not.
      if (children.length === 0 || Object.keys(balance).length > 0) {
        snapshots.push({
          account: node.account,
          balance,
          roleSource: cashSource,
        });
      }
    }
    children.forEach((child) => visit(child, cashSource));
  };

  const topChildren = (assetsHierarchy.children ??
    []) as unknown as SerializableTreeNode[];
  topChildren.forEach((child) => visit(child, null));
  return snapshots;
}

interface ActivityBucket {
  /** account -> accumulated signed changes + how the activity was resolved */
  accountDeltas: Map<
    string,
    {
      changes: Record<string, unknown>[];
      roleSource: RoleResolution["source"];
    }
  >;
}

/**
 * Build the direct-method cash flow statement from per-interval account
 * changes across all five roots plus the closing CCE balances.
 *
 * Roles (CCE membership + activity section) resolve through
 * resolveCashFlowRole: a declared `cash-flow-role` on the account's `open`
 * directive (passed in via `accountMeta`) wins; accounts without annotations
 * resolve by the config heuristics exactly as before.
 *
 * Transfers between cash accounts net to zero by construction: they touch
 * only CCE accounts, which never appear as rows, and they do not change the
 * CCE total — so they are never counted as inflow or outflow.
 *
 * The net is what the cash accounts moved, not the inverse of every other
 * account: cost rounding Beancount tolerates (w0/022) is in the latter but
 * moved no cash, so it read as fractions of a cent in every net figure and
 * in opening cash (w5/1258). It is the statement's rounding line instead.
 *
 * A priced non-cash posting is read at its weight and a priced exchange of
 * cash is refused, by `bea report cash-flow`'s rule (w1/357, w5/1068):
 * `pricedTransactions` lists them. The conversions entry a time filter's
 * clamp books on the period's last day offsets every such price as well as
 * the cost rounding, so it neither is a row nor makes an interval conserve:
 * counted, a 1,100.00 USD exchange read as rounding (w5/1521).
 */
export function buildCashFlowStatement(input: {
  intervals: IntervalAccountChanges[];
  closingCashAccounts: CashAccountSnapshot[];
  primaryCurrency: string;
  accountMeta?: AccountMetaMap;
  /** The ledger's root names; English when omitted (w4/1022). */
  roots?: AccountRoots;
  /**
   * Where a time filter's clamp books the period's conversion residue
   * (`ledgerConversionsAccount`): neither a row nor part of an interval's
   * conservation.
   */
  conversionsAccount?: string;
  /**
   * The period's transactions with a priced posting, in the activity read's
   * scope (`pricedTransactionsOf`); absent, every amount reads as the
   * intervals give it.
   */
  pricedTransactions?: readonly PricedTransaction[];
}): CashFlowStatement {
  const isCash = cashMembership(input.accountMeta, input.roots);
  const weighed = weighPricedPostings(
    input.intervals,
    input.pricedTransactions ?? [],
    isCash,
  );
  const { exchanges } = weighed;
  // The clamp's conversions entry, on the period's last day, offsets the
  // whole period's residue, every price as well as the cost rounding. It
  // moved no cash: as a financing row it put that residue into the last
  // interval (w5/1258), and counted towards conservation it read a priced
  // exchange as rounding (w5/1521). The rounding line already holds the
  // tolerated part.
  const intervals = weighed.intervals.map((interval) => {
    const conversions = input.conversionsAccount;
    if (!conversions || !(conversions in interval.accountChanges)) {
      return interval;
    }
    const accountChanges = Object.fromEntries(
      Object.entries(interval.accountChanges).filter(
        ([account]) => account !== conversions,
      ),
    );
    return { ...interval, accountChanges };
  });
  // Valuation can change security movements without changing actual cash.
  // Check every interval and unit independently before deriving cash from
  // non-cash activity; discrepancies in different chart points cannot cancel.
  intervals.forEach((interval) => {
    const changes = Object.values(interval.accountChanges);
    const differences = sumBalanceRecords(changes);
    // Cash exchanged at a price is explained by no activity, however small
    // the amount, as `bea report cash-flow` refuses it (w5/1068).
    const priced = exchanges.get(interval.date) ?? [];
    const unexplained = Object.fromEntries(
      Object.entries(differences).filter(([unit, residual]) =>
        priced.length > 0
          ? !isZeroDecimal(residual)
          : !withinBalancingTolerance(residual, postingsInUnit(changes, unit)),
      ),
    );
    if (!isZeroAmounts(unexplained)) {
      throw new CashFlowReconciliationError(interval.date, unexplained, priced);
    }
  });

  const buckets: Record<CashFlowActivity, ActivityBucket> = {
    operating: { accountDeltas: new Map() },
    investing: { accountDeltas: new Map() },
    financing: { accountDeltas: new Map() },
  };
  const intervalPoints: CashFlowIntervalPoint[] = [];

  intervals.forEach((interval) => {
    const perActivity: Record<CashFlowActivity, Record<string, string>[]> = {
      operating: [],
      investing: [],
      financing: [],
    };
    const cashChanges: Record<string, unknown>[] = [];

    // Interval totals are direct postings per exact account — parent and child
    // rows are independent, so count every key once (do not drop parents).
    Object.keys(interval.accountChanges).forEach((account) => {
      const meta = input.accountMeta?.get(account);
      // A root outside the five beancount roots is heuristic-only excluded
      // and "cash" is never a row; resolve the role once since the row also
      // records its source.
      const typed = accountAsRootType(account, input.roots);
      const prefix = typed.split(":")[0] as CashFlowRoot;
      if ((CASH_FLOW_ACTIVITY_BY_ROOT[prefix] ?? null) === null) return;
      const change = interval.accountChanges[account];
      // Membership gates rows: an inherited-cash leaf counts in closing, so
      // it must not also read as an investing row. Declared non-cash leaves
      // resolve non-cash above too, so their rows survive.
      if (isCash(account)) {
        cashChanges.push(change);
        return;
      }
      const { role, source } = resolveCashFlowRole(typed, meta);
      if (role === "cash") return;
      const activity = role;
      const entry = buckets[activity].accountDeltas.get(account) ?? {
        changes: [],
        roleSource: source,
      };
      if (entry.changes.length === 0) {
        buckets[activity].accountDeltas.set(account, entry);
      }
      entry.changes.push(change);
      perActivity[activity].push(cashImpact([change]));
    });

    const activities = Object.fromEntries(
      CASH_FLOW_ACTIVITIES.map((activity) => [
        activity,
        sumBalanceRecords(perActivity[activity]),
      ]),
    ) as Record<CashFlowActivity, Record<string, string>>;
    const net = nonZeroAmounts(sumBalanceRecords(cashChanges));
    intervalPoints.push({
      date: interval.date,
      activities,
      net,
      rounding: nonZeroAmounts(
        subtractBalanceRecords(
          net,
          sumBalanceRecords(Object.values(activities)),
        ),
      ),
    });
  });

  const rows: CashFlowRow[] = [];
  const totals = Object.fromEntries(
    CASH_FLOW_ACTIVITIES.map((activity) => {
      const bucket = buckets[activity];
      const activityRows: CashFlowRow[] = [];
      bucket.accountDeltas.forEach((entry, account) => {
        // Rounded once, over the period: a row does not depend on the
        // chart's interval.
        const amounts = cashImpact(entry.changes);
        if (isZeroAmounts(amounts)) return;
        activityRows.push({
          accountPath: account,
          label: account.split(":").pop() || account,
          activity,
          roleSource: entry.roleSource,
          amounts,
        });
      });
      // Deterministic order: largest primary-currency magnitude first.
      // Floats are used for ordering only; amounts stay exact strings.
      activityRows.sort(
        (a, b) =>
          Math.abs(Number(b.amounts[input.primaryCurrency] ?? 0)) -
          Math.abs(Number(a.amounts[input.primaryCurrency] ?? 0)),
      );
      rows.push(...activityRows);
      return [
        activity,
        sumBalanceRecords(activityRows.map((row) => row.amounts)),
      ];
    }),
  ) as Record<CashFlowActivity, Record<string, string>>;

  const netChange = sumBalanceRecords(intervalPoints.map((point) => point.net));
  const rounding = nonZeroAmounts(
    subtractBalanceRecords(netChange, sumBalanceRecords(Object.values(totals))),
  );
  const closing = sumBalanceRecords(
    input.closingCashAccounts.map((snapshot) => snapshot.balance),
  );
  const opening = subtractBalanceRecords(closing, netChange);

  // Every annotated account whose declared value is not a valid role, so the
  // status panel can flag them even when the account had no period movement.
  const invalidRoleValues: InvalidCashFlowRoleValue[] = [];
  input.accountMeta?.forEach((meta, account) => {
    const { invalidValue } = resolveCashFlowRole(account, meta);
    if (invalidValue !== undefined) {
      invalidRoleValues.push({ account, value: invalidValue });
    }
  });
  invalidRoleValues.sort((a, b) => a.account.localeCompare(b.account));

  return {
    rows,
    totals,
    rounding,
    netChange,
    opening,
    closing,
    intervals: intervalPoints,
    invalidRoleValues,
    hasHeuristicCashAccounts: input.closingCashAccounts.some(
      (snapshot) => snapshot.roleSource === "heuristic",
    ),
  };
}
