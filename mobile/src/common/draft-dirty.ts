/**
 * Whether Back drops a change on a short write form: any field of the draft
 * that differs from what the form started with. Each form passes every field a
 * person can change, not only the one they type in: Open Account compared only
 * the name, so a type switched to Liabilities went without asking (w21/810),
 * and Add Budget only the amount, so a picked account, interval, date or
 * currency did (w23-routine/368). `start` holds what the form opened with,
 * defaults it settles on included, so an untouched form closes without asking.
 */
export function isDraftDirty<Draft extends Record<string, string>>(
  current: Draft,
  start: Draft,
): boolean {
  return Object.keys(start).some((field) => current[field] !== start[field]);
}
