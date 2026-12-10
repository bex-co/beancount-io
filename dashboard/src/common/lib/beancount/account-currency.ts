/**
 * Whether an account whose `open` allows `allowed` refuses `currency`. An
 * account that names no currency takes any (w0/m13); a blank currency is
 * the form's to settle.
 */
export const refusesCurrency = (allowed: readonly string[], currency: string) =>
  allowed.length > 0 &&
  currency.trim() !== "" &&
  !allowed.includes(currency.trim());
