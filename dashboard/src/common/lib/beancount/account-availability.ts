export type AccountDateAvailability =
  | { kind: "open" }
  | { kind: "closed"; closedAt: string }
  | { kind: "notYetOpen"; openedAt: string };

/**
 * The `open` each account goes by on `day`: its latest up to then, else its
 * first. An account opened again after its close has a row for each `open`,
 * so a list by name needs one of them (w23-routine/542).
 */
export function opensOn<T extends { account: string; openedAt: string | null }>(
  rows: readonly T[],
  day: string,
): Map<string, T> {
  const opens = new Map<string, T>();
  for (const row of rows) {
    const known = opens.get(row.account);
    const [at, knownAt] = [row.openedAt ?? "", known?.openedAt ?? ""];
    if (!known || (at <= day ? knownAt > day || at > knownAt : at < knownAt)) {
      opens.set(row.account, row);
    }
  }
  return opens;
}

/** An account may be used on both its opening day and its closing day. */
export function accountAvailabilityOnDate(
  { openedAt, closedAt }: { openedAt: string; closedAt: string | null },
  day: string,
): AccountDateAvailability {
  if (openedAt > day) return { kind: "notYetOpen", openedAt };
  if (closedAt && closedAt < day) return { kind: "closed", closedAt };
  return { kind: "open" };
}
