import { describe, expect, it } from "vitest";
import { isCurrencyToken } from "../currency-token";

/** The ledger's commodity rule (w23-routine/033), checked before a write (w2/114). */
describe("isCurrencyToken", () => {
  it.each([
    "USD",
    "EUR",
    "A",
    "VBTLX",
    "BRK.B",
    "MY_FUND",
    "RS'1",
    "X-1",
    "/ESZ24",
    "/6E",
    "/6JZ26",
    "A".repeat(24),
    // w31-routine/378: Beancount 3 and the ledger read a currency of any length.
    "A".repeat(25),
    "QA20261205RLONGCURRENCYTOKEN",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD",
    "/QAESZ26",
  ])("accepts %s", (value) => {
    expect(isCurrencyToken(value)).toBe(true);
  });

  it.each([
    "usd",
    "Usd",
    "U$D",
    "",
    " USD",
    "USD ",
    "1USD",
    "-USD",
    "USD-",
    "US D",
    "/6",
    "/6E-",
    "/6e",
    "/",
    `${"A".repeat(39)}-`,
  ])("refuses %j", (value) => {
    expect(isCurrencyToken(value)).toBe(false);
  });
});
