import fs from "fs";
import path from "path";
import { ledgerPrimaryCurrency } from "../../../common/currency-util";

// w21/520: New Transaction wrote USD into a ledger without an operating
// currency, where Home, Accounts and Reports already read its own commodity.
describe("New Transaction's default currency", () => {
  it("is the ledger's own currency when no operating currency is set", () => {
    expect(ledgerPrimaryCurrency([], ["EUR"])).toBe("EUR");
    expect(ledgerPrimaryCurrency(["GBP"], ["EUR"])).toBe("GBP");
    expect(ledgerPrimaryCurrency([], [])).toBe("USD");
  });

  it("is what the form uses, from the ledger's commodities", () => {
    const source = fs
      .readFileSync(
        path.join(__dirname, "..", "multi-postings-transaction-screen.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "constledgerCurrency=ledgerPrimaryCurrency(currencies,ledgerMeta?.currencies??[],);",
      ),
    ).toBe(true);
    // A scanned receipt's own currency comes first (w3-routine/697).
    expect(
      source.includes(
        "const{currency,unread:receiptCurrencyUnread}=prefilledCurrency({amount:prefillAmount,currency:prefillCurrency},ledgerCurrency,);",
      ),
    ).toBe(true);
    expect(source.includes('currencies[0]:"USD"')).toBe(false);
  });
});

// w3-routine/697: a receipt whose currency was not read opens in the ledger's,
// and the form says which one, since it has no currency field.
describe("New Transaction from a scanned receipt", () => {
  const read = (...parts: string[]) =>
    fs
      .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
      .replace(/\s+/g, "");

  it("names the ledger's currency when the receipt's was not read", () => {
    expect(
      read(
        "multi-postings-transaction",
        "multi-postings-transaction-screen.tsx",
      ).includes(
        '{receiptCurrencyUnread?(<Textkey={`receipt-currency-${fontScale}`}style={styles.currencyNote}testID="new-transaction-receipt-currency">{t("receiptCurrencyFromLedger",{currency})}</Text>):null}',
      ),
    ).toBe(true);
  });

  it("is handed the receipt's currency, which the reveal shows too", () => {
    const screen = read("receipt-capture-screen", "receipt-capture-screen.tsx");
    expect(
      screen.includes(
        "...(phase.currency?{prefillCurrency:phase.currency}:{}),",
      ),
    ).toBe(true);
    expect(
      screen.includes(
        "receiptRevealFields(phase,phase.currency??primaryCurrency,locale,)",
      ),
    ).toBe(true);
  });
});
