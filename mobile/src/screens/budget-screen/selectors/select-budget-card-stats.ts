/**
 * Derives the numbers a budget card shows from a group and its actuals series.
 * Pure so the jest-lite runner can exercise the favorability rules, which are
 * the easiest part of budget to get subtly wrong (income budgets invert them).
 */
import {
  budgetPeriodInProgress,
  groupDirection,
  statusScale,
  isFavorableVariance,
  varianceStatus,
  type BudgetGroup,
  type BudgetStatus,
} from "./budget-selectors";
import type { Holding } from "../../../common/balance-display";
import {
  absDecimal,
  decimalOf,
  negateDecimal,
  parseDecimal,
  sumDecimals,
} from "../../../common/decimal-number";

export type BudgetSeriesPoint = {
  date: string;
  /** Actual activity, sign-corrected so expenses and income both read positive. */
  actual: number;
  /** Prorated budget for the same period, same sign convention. */
  budget: number;
  /**
   * `actual` and `budget` as exact decimals, which the card judges and shows;
   * the numbers draw the chart. A double reads 9007199254740993 as …992
   * (w4/1039).
   */
  actualExact?: string;
  budgetExact?: string;
  /**
   * The account's activity in other currencies, which `actual` cannot include,
   * same sign convention (w21/709).
   */
  notInTotal?: Holding[];
};

export type BudgetCardStats = {
  /** Budget for the latest charted period, as a magnitude. */
  budget: number;
  /** Actual activity for that period, or null when the series is empty. */
  actual: number | null;
  /** actual − budget; positive means above target. */
  variance: number | null;
  /** The same three figures as exact decimals, for display (w4/1039). */
  budgetExact: string;
  actualExact: string | null;
  varianceExact: string | null;
  /**
   * The verdict, or "progress" while the period runs and is not yet above
   * target (w23-routine/315).
   */
  status: BudgetStatus | null;
  /** True when the variance falls on the good side for this budget's kind. */
  favorable: boolean;
  /** Spend as a percentage of budget, or null when there is nothing to divide by. */
  progressPercent: number | null;
  /**
   * The first directive's date when the latest period ended before it: no
   * target existed yet, so nothing is judged (w21/101).
   */
  startsOn: string | null;
  /** The latest period's activity in other currencies, left out of `actual`. */
  notInTotal: Holding[];
  /**
   * True when those amounts could turn the status around, so none is given:
   * neither green nor red (w21/709).
   */
  unjudged: boolean;
};

/**
 * The status that stands with activity in other currencies left out of the
 * actual. A budget spending €250 beside $0.00 read a green "Below target"
 * (w21/709). "Above" stands while every such amount only adds to the actual,
 * "below" and "progress" (not above yet) while every one only takes from it;
 * anything else is not judged.
 */
export function standingStatus(
  status: BudgetStatus,
  notInTotal: readonly Holding[] = [],
): BudgetStatus | null {
  if (notInTotal.length === 0) return status;
  if (status === "above" && notInTotal.every((h) => h.number >= 0)) {
    return status;
  }
  if (
    (status === "below" || status === "progress") &&
    notInTotal.every((h) => h.number <= 0)
  ) {
    return status;
  }
  return null;
}

/**
 * The status of a period, given its exact variance. A period still running
 * gets no verdict until one is certain: spending already past the whole
 * target is above it, and income already past it has met it; anything else
 * is in progress, through the period's last day, as the dashboard reads it
 * (w23-routine/315; the dashboard's 53bb67ac2).
 */
function periodStatus(
  variance: string,
  scale: number,
  inProgress: boolean,
): BudgetStatus {
  const judged = varianceStatus(variance, scale);
  return inProgress && judged !== "above" ? "progress" : judged;
}

/**
 * The colour a card's meter and variance take: none while a period is in
 * progress, as the dashboard mutes it, or while other currencies could turn
 * the status around (w21/709).
 */
export function statusTone(stats: {
  status: BudgetStatus | null;
  favorable: boolean;
  unjudged: boolean;
}): boolean | null {
  return stats.unjudged || stats.status === "progress" ? null : stats.favorable;
}

/** A point's actual and budget magnitude as exact decimals. */
function exactFigures(point: BudgetSeriesPoint) {
  return {
    actual: point.actualExact ?? decimalOf(point.actual),
    budget: absDecimal(point.budgetExact ?? decimalOf(point.budget)),
  };
}

/** `actual − budget`, exactly. */
function exactVariance(actual: string, budget: string): string {
  return sumDecimals([actual, negateDecimal(budget)]);
}

/** The earliest directive's date, or null with no history. */
function firstBudgetDate(
  budgetHistory: readonly { date: string }[],
): string | null {
  return budgetHistory.reduce<string | null>(
    (first, entry) =>
      first === null || entry.date < first ? entry.date : first,
    null,
  );
}

/**
 * A period with no target to miss: it ended before the first directive, or the
 * first directive has not started yet (dated after `today`, so the period holds
 * a zero budget that is no target at all). A period the first directive falls
 * in carries a back-filled target and is judged against it (w21/301).
 */
function beforeFirstBudget(
  point: BudgetSeriesPoint,
  firstBudget: string | null,
  today?: string,
): boolean {
  if (point.budget !== 0 || firstBudget === null) return false;
  return (
    point.date < firstBudget || (today !== undefined && firstBudget > today)
  );
}

/**
 * Whether each charted period landed on the good side of its own budget. Same
 * rule as the card's status badge — money tolerance and income inversion
 * included — so a bar can't contradict the badge sitting above it.
 *
 * `null` for a period that ended before the first budget directive: there was
 * no target to miss, yet its zero budget made any spending read as over, so a
 * new budget always looked behind on first view (w21/033). An explicit zero
 * budget is a target and is still judged. A period still in progress is not,
 * until it is above its target (w23-routine/315).
 */
export function selectPointFavorability(
  series: BudgetSeriesPoint[],
  direction: 1 | -1,
  budgetHistory: readonly { date: string; amount?: string }[] = [],
  today?: string,
  currency?: string,
  endsOn?: string,
): (boolean | null)[] {
  const firstBudget = firstBudgetDate(budgetHistory);
  const scale = statusScale(budgetHistory, currency);
  return series.map((point) => {
    if (beforeFirstBudget(point, firstBudget, today)) return null;
    const { actual, budget } = exactFigures(point);
    const status = standingStatus(
      periodStatus(
        exactVariance(actual, budget),
        scale,
        today !== undefined &&
          budgetPeriodInProgress(point.date, today, endsOn),
      ),
      point.notInTotal,
    );
    return status === null || status === "progress"
      ? null
      : isFavorableVariance(status, direction);
  });
}

/**
 * Which charted periods had a budget: not those that ended before the first
 * directive, drawn greyed and unjudged. Their spending is no actual against a
 * target, yet the spoken summary counted it: "Actual $2.4K of $222.6
 * budgeted" (w21/807).
 */
export function selectBudgetedPeriods(
  series: BudgetSeriesPoint[],
  budgetHistory: readonly { date: string }[] = [],
  today?: string,
): boolean[] {
  const firstBudget = firstBudgetDate(budgetHistory);
  return series.map((point) => !beforeFirstBudget(point, firstBudget, today));
}

/**
 * @param today - The day the latest period is judged on: one still running
 *   then reads "progress" until it is above target. Without it every period
 *   is judged as finished.
 * @param endsOn - The close of the budget's account, which ends its period.
 */
export function selectBudgetCardStats(
  group: BudgetGroup,
  series: BudgetSeriesPoint[],
  today?: string,
  endsOn?: string,
): BudgetCardStats {
  const direction = groupDirection(group);
  const latest = series.length > 0 ? series[series.length - 1] : null;

  // The series already carries the budget that was in effect for each charted
  // period — not today's amount — so a mid-year raise doesn't retroactively
  // rewrite history. Falls back to the current amount when nothing is charted.
  const figures = latest ? exactFigures(latest) : null;
  const budgetExact = figures
    ? figures.budget
    : absDecimal(
        parseDecimal(group.amount?.trim().split(/\s+/)[0] ?? "") ??
          decimalOf(group.value),
      );
  const budget = Number(budgetExact);

  const actualExact =
    latest && Number.isFinite(latest.actual) ? figures!.actual : null;
  const actual = actualExact === null ? null : Number(actualExact);
  const notInTotal = latest?.notInTotal ?? [];

  // Before the budget existed there is no target, so no status and no
  // variance: its zero budget read every dollar as "Above target" in red over
  // an all-grey chart (w21/101).
  const firstBudget = firstBudgetDate(group.budgetHistory);
  if (latest && beforeFirstBudget(latest, firstBudget, today)) {
    return {
      budget,
      actual,
      variance: null,
      budgetExact,
      actualExact,
      varianceExact: null,
      status: null,
      favorable: true,
      progressPercent: null,
      startsOn: firstBudget,
      notInTotal,
      unjudged: false,
    };
  }

  const varianceExact =
    actualExact === null ? null : exactVariance(actualExact, budgetExact);
  const variance = varianceExact === null ? null : Number(varianceExact);
  const scale = statusScale(group.budgetHistory, group.currency);
  const judged =
    varianceExact === null || latest === null
      ? null
      : periodStatus(
          varianceExact,
          scale,
          today !== undefined &&
            budgetPeriodInProgress(latest.date, today, endsOn),
        );
  const status = judged === null ? null : standingStatus(judged, notInTotal);
  const favorable =
    status === null ? true : isFavorableVariance(status, direction);
  // A budget of nothing is full the moment anything is spent against it, as
  // Home draws it (w21/076); the card hid its meter instead (w21/763). One on
  // target at the precision it is judged at is exactly full: $10.004 of $10.00
  // reads "Variance +$0.00" and must not read "101%" (w23-routine/370).
  const progressPercent =
    actual === null
      ? null
      : budget <= 0
        ? actual > 0
          ? 100
          : 0
        : varianceExact !== null &&
            varianceStatus(varianceExact, scale) === "on"
          ? 100
          : Math.max(0, (actual / budget) * 100);

  return {
    budget,
    actual,
    variance,
    budgetExact,
    actualExact,
    varianceExact,
    status,
    favorable,
    progressPercent,
    startsOn: null,
    notInTotal,
    unjudged: judged !== null && status === null,
  };
}
