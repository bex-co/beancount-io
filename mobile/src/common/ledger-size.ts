/**
 * A ledger's size as the plans state it (w7/m10): `maxRepoSizeKb` and the
 * size refusal count kilobytes, with 1 MB = 1024 KB and 1 GB = 1024 MB, and
 * the app writes them as MB or GB in its language.
 *
 * Free of `@/` imports so the unit-test runner can require it.
 */
import { type SizeUnit, sizeUnit } from "./number-locale";
import { groupThousands } from "./number-utils";

const KB_PER_MB = 1024;
const KB_PER_GB = 1024 * KB_PER_MB;

/** GB from 1 GB up, MB below it, as the server words its refusal. */
const unitOf = (kb: number): { unit: SizeUnit; per: number } =>
  kb >= KB_PER_GB
    ? { unit: "GB", per: KB_PER_GB }
    : { unit: "MB", per: KB_PER_MB };

const roundTo = (value: number, digits: number) =>
  Math.round(value * 10 ** digits) / 10 ** digits;

/** `value` with no more decimals than it has, at most `digits`, and its unit. */
function written(value: number, digits: number, unit: SizeUnit): string {
  let shown = 0;
  while (shown < digits && roundTo(value, shown) !== value) shown += 1;
  // A no-break space, so a sentence never wraps between "100" and "MB".
  return `${groupThousands(value, shown)} ${sizeUnit(unit)}`;
}

/** A size in KB as a plan states it: "100 MB", "1 GB", "1.5 GB". */
export function formatLedgerSize(kb: number): string {
  const { unit, per } = unitOf(kb);
  return written(roundTo(kb / per, 1), 1, unit);
}

/**
 * The size a refused write would bring a ledger to, written so it reads above
 * `limitKb`. A write that only just crosses a 100 MB limit would read "100 MB,
 * over its 100 MB size limit" at one decimal, so it takes a second, and then
 * a third rounded up: "100.04 MB", "100.001 MB".
 */
export function formatLedgerSizeOver(kb: number, limitKb: number): string {
  const { unit, per } = unitOf(kb);
  const exact = kb / per;
  const limit = limitKb / per;
  for (const digits of [1, 2]) {
    const value = roundTo(exact, digits);
    if (value > limit) return written(value, digits, unit);
  }
  return written(Math.ceil(exact * 1000) / 1000, 3, unit);
}
