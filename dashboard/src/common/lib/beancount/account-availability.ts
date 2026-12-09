export type AccountDateAvailability =
  | { kind: "open" }
  | { kind: "closed"; closedAt: string }
  | { kind: "notYetOpen"; openedAt: string };

/** An account may be used on both its opening day and its closing day. */
export function accountAvailabilityOnDate(
  { openedAt, closedAt }: { openedAt: string; closedAt: string | null },
  day: string,
): AccountDateAvailability {
  if (openedAt > day) return { kind: "notYetOpen", openedAt };
  if (closedAt && closedAt < day) return { kind: "closed", closedAt };
  return { kind: "open" };
}
