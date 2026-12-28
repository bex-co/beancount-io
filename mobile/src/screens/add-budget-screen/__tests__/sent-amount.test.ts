import { openForm } from "./fixtures/budget-form";

/**
 * #410: the form read `1000e-3` yen as 1.000, and `buildBudgetEntry` read that
 * again as if it had been typed, so 1000 was sent. Each was tested alone; these
 * run both, from the text typed to the amount in the request.
 */
const typed = (
  text: string,
  currency: string,
  locale = "en",
  account = "Expenses:Food",
) => {
  const form = openForm({ currency, locale });
  form.pickAccount(account);
  form.typeAmount(text);
  return form;
};

/** The amounts sent once Done is pressed: none while Done is off. */
const sentBy = (form: ReturnType<typeof typed>) => {
  void form.pressDone();
  return form.sentAmounts;
};

describe("the amount Add Budget sends", () => {
  it("is read once where the currency has no decimals", () => {
    for (const locale of ["en", "de"]) {
      expect(sentBy(typed("1e0", "JPY", locale))).toEqual(["1"]);
      expect(sentBy(typed("1000e-3", "JPY", locale))).toEqual(["1"]);
      expect(sentBy(typed("1500e-3", "JPY", locale))).toEqual(["1.500"]);
      expect(sentBy(typed("0,500.500", "JPY", locale))).toEqual(["500.500"]);
    }
  });

  it("is thousands for a lone group of three typed in such a currency", () => {
    for (const locale of ["en", "de"]) {
      expect(sentBy(typed("30.000", "JPY", locale))).toEqual(["30000"]);
      expect(sentBy(typed("30,000", "KRW", locale))).toEqual(["30000"]);
      expect(sentBy(typed("1.500", "VND", locale))).toEqual(["1500"]);
    }
  });

  it("is read as English writes it where the currency has decimals", () => {
    for (const currency of ["USD", "KWD"]) {
      expect(sentBy(typed("1,250", currency))).toEqual(["1250"]);
      expect(sentBy(typed("1.250", currency))).toEqual(["1.250"]);
    }
  });

  it("is the reading picked in German, which is not asked about again", () => {
    for (const currency of ["EUR", "KWD"]) {
      for (const text of ["1,250", "1.250"]) {
        for (const pick of ["1250", "1.250"]) {
          const form = typed(text, currency, "de");
          expect(form.readings()?.grouped).toBe("1250");
          expect(form.readings()?.decimal).toBe("1.250");
          expect(sentBy(form)).toEqual([]);
          form.pickReading(pick);
          expect(form.readings()).toBe(undefined);
          expect(sentBy(form)).toEqual([pick]);
        }
      }
    }
  });

  it("waits for a new pick once the text picked for is edited", () => {
    const form = typed("1.250", "EUR", "de");
    form.pickReading("1250");
    form.typeAmount("2.250");
    expect(form.readings()?.grouped).toBe("2250");
    expect(sentBy(form)).toEqual([]);
  });

  it("keeps the sign rules of income targets and spending caps", () => {
    const salary = (text: string, currency: string, locale?: string) =>
      typed(text, currency, locale, "Income:Salary");
    expect(sentBy(salary("1000e-3", "JPY"))).toEqual(["-1"]);
    expect(sentBy(salary("-30.000", "JPY"))).toEqual(["-30000"]);
    const picked = salary("1.250", "EUR", "de");
    picked.pickReading("1.250");
    expect(sentBy(picked)).toEqual(["-1.250"]);
    expect(sentBy(typed("-1000e-3", "JPY"))).toEqual(["1"]);
  });
});
