import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { LedgerProviderContextType } from "../context";
import { LedgerProvider } from "../ledger-provider";
import { useLedger } from "../use-ledger";

function ledgerData(
  operatingCurrency: string[],
  conversionCurrencies: string[],
): LedgerProviderContextType["ledgerData"] {
  return {
    name: "books",
    description: null,
    options: { operatingCurrency },
    favaOptions: { conversionCurrencies },
  } as unknown as LedgerProviderContextType["ledgerData"];
}

function offeredBy(data: LedgerProviderContextType["ledgerData"]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LedgerProvider ledgerName="books" ledgerOwner="alice" ledgerData={data}>
      {children}
    </LedgerProvider>
  );
  const { result } = renderHook(() => useLedger(), { wrapper });
  return result.current;
}

describe("LedgerProvider conversionCurrencies", () => {
  it('offers the `conversion-currencies` list, in declared order, when the ledger sets it (Fava: "the dropdown will show the list")', () => {
    const ledger = offeredBy(ledgerData(["USD"], ["USD", "EUR", "BTC"]));
    expect(ledger.conversionCurrencies).toEqual(["USD", "EUR", "BTC"]);
    // The statement's own currency column stays the operating currency.
    expect(ledger.primaryCurrency).toBe("USD");
  });

  it("replaces the operating currencies rather than adding to them", () => {
    const ledger = offeredBy(ledgerData(["USD", "CAD"], ["EUR", "BTC"]));
    expect(ledger.conversionCurrencies).toEqual(["EUR", "BTC"]);
    expect(ledger.primaryCurrency).toBe("USD");
  });

  it("drops repeats and the empty entries a doubled space leaves", () => {
    // Fava splits the value on single spaces: "USD  EUR USD" -> USD, "", EUR, USD.
    const ledger = offeredBy(ledgerData(["USD"], ["USD", "", "EUR", "USD"]));
    expect(ledger.conversionCurrencies).toEqual(["USD", "EUR"]);
  });

  it("offers the operating currencies when the option is not set", () => {
    expect(
      offeredBy(ledgerData(["USD", "EUR"], [])).conversionCurrencies,
    ).toEqual(["USD", "EUR"]);
    expect(offeredBy(ledgerData(["USD"], [""])).conversionCurrencies).toEqual([
      "USD",
    ]);
  });

  it("offers USD when the ledger declares neither", () => {
    expect(offeredBy(ledgerData([], [])).conversionCurrencies).toEqual(["USD"]);
  });
});
