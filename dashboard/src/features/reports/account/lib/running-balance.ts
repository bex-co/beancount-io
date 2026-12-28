import { isZeroStatementAmount } from "@/features/reports/export/presentation";
import { serverDay } from "@/features/reports/lib/reader-day";

type Balance = Record<string, unknown>;

/**
 * An account's balance on `day`, from the report's line of running balances,
 * which is dated by entry and not cut at the server's today. Undefined when no
 * entry is dated on the later of the two days: the chart's own point then
 * holds the same entries.
 *
 * A read of the one day cannot answer for every account. Its window closes
 * income and expenses into equity first, so an expense account would hold that
 * day's entries only.
 */
export function runningBalanceOn(
  line: ReadonlyArray<{ date: string; balance: Balance }> | null | undefined,
  day: string,
): Balance | undefined {
  const server = serverDay();
  const later = day > server ? day : server;
  if (!line?.some(({ date }) => date === later)) return undefined;
  const last = line.filter(({ date }) => date <= day).at(-1);
  // The line writes a currency that fell to zero as "0"; the chart omits it.
  return Object.fromEntries(
    Object.entries(last?.balance ?? {}).filter(
      ([, amount]) => !isZeroStatementAmount(String(amount)),
    ),
  );
}
