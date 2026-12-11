/** Bytes in a KB; the plans count 1 MB as 1024 KB (`maxRepoSizeKb`). */
export const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;

/**
 * Which way a size rounds to the digits it is shown with. A size next to a
 * limit rounds away from it, so a ledger just under 100 MB never reads
 * "100 MB of 100 MB", nor one just over it "100 MB", over a 100 MB limit.
 */
export type SizeRounding = "nearest" | "down" | "up";

function round(value: number, digits: number, rounding: SizeRounding) {
  const scale = 10 ** digits;
  // The nudge keeps a value that is already exact (1.1 → 11.000000000000002)
  // from moving to the next step.
  if (rounding === "up") return Math.ceil(value * scale - 1e-9) / scale;
  if (rounding === "down") return Math.floor(value * scale + 1e-9) / scale;
  return Math.round(value * scale) / scale;
}

/**
 * A ledger's size in the units the plans state their limits in, written in
 * the app language: `12.3 MB`, `1 GB`, `12,3 Mo` in French. Below 1 MB it is
 * in KB, so a new ledger does not read as `0 MB`.
 */
export function formatLedgerSize(
  bytes: number,
  locale: string,
  rounding: SizeRounding = "nearest",
): string {
  const [unit, per, digits] =
    bytes >= GB
      ? (["gigabyte", GB, 1] as const)
      : bytes >= MB
        ? (["megabyte", MB, 1] as const)
        : (["kilobyte", KB, 0] as const);
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    maximumFractionDigits: digits,
  }).format(round(bytes / per, digits, rounding));
}
