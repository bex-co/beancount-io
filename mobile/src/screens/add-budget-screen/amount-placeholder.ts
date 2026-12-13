import {
  readTypedAmount,
  writtenAmount,
} from "../multi-postings-transaction/postings-utils";

/** Add Budget's example amount. */
const EXAMPLE_AMOUNT = "500";

/**
 * The Amount field's placeholder. Updating a budget, it is the budget's
 * current amount: a stock "500" beside the prefilled account, interval and
 * currency read as the budget's value (w21/034). The field itself stays
 * empty, so a new amount is still typed. Adding a budget keeps the example.
 *
 * The amount is the ledger's spelling unless the app language
 * (`commaDecimal`) would read that spelling as either of two amounts: a budget
 * of 1.25 is stored `1.250`, which German reads as 1250 while the card above
 * says "1,250 $", so there it is written `1,250`. That is how the dashboard
 * writes its Update Budget amount (`readableAmount`, w5/1473); `1250.75` and
 * `500` read one way only and stay as they are (w23-routine/386).
 */
export function budgetAmountPlaceholder(
  isUpdate: boolean,
  currentAmount: string | undefined,
  commaDecimal: boolean,
): string {
  const number = currentAmount?.trim().split(/\s+/)[0] ?? "";
  if (!isUpdate || !/^-?\d+(\.\d+)?$/.test(number)) return EXAMPLE_AMOUNT;
  // An income target is stored negative, but the form asks for the positive
  // amount: the placeholder is the magnitude, plain (a grouped one would invite
  // text the amount field refuses) (w21/399).
  const magnitude = number.replace(/^-/, "");
  return readTypedAmount(magnitude, 2, commaDecimal).kind === "ambiguous"
    ? writtenAmount(magnitude, true)
    : magnitude;
}
