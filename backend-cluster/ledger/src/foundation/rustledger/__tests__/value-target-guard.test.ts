import { valueCurrencyTargets, valueTargetError } from "../value-target-guard";

describe("valueCurrencyTargets (w23-routine/184)", () => {
  it.each([
    ["SELECT value(position, 'EUR')", ["EUR"]],
    ['select VALUE ( position , "usd" ) from postings', ["usd"]],
    [
      "SELECT value(sum(position), 'GBP'), value(position, 'JPY')",
      ["GBP", "JPY"],
    ],
    ["SELECT value(convert(position, 'USD'), 'EUR')", ["EUR"]],
    ["SELECT value(position, ('BOGUS'))", ["BOGUS"]],
    ["SELECT value(position, (('BOGUS')))", ["BOGUS"]],
    ["SELECT value(position, ( 'usd' ))", ["usd"]],
    ['SELECT value(sum(position), ("BOGUS"))', ["BOGUS"]],
    ["SELECT value(position, ('USD'))", ["USD"]],
    ["SELECT value(position, ('('))", ["("]],
    ["SELECT value(position, (')'))", [")"]],
    ["SELECT value(position, (''))", [""]],
  ])("extracts the literal targets of %p", (query, expected) => {
    expect(valueCurrencyTargets(query)).toEqual(expected);
  });

  it.each([
    "SELECT value(position)",
    "SELECT value(position, date('2025-01-01'))",
    "SELECT value(position, (date('2025-01-01')))",
    "SELECT value(position, currency)",
    "SELECT value(position, (currency))",
    "SELECT value(position, ('A') + ('B'))",
    "SELECT value(position, (('A') + ('B')))",
    "SELECT value(position, ('A') + (\"B\"))",
    "SELECT value(position, ())",
    "SELECT value(position, 'USD', 'x')",
    "SELECT narration WHERE narration ~ \"value(position, 'ZZZ')\"",
    "SELECT my.value(position, 'ZZZ')",
    "SELECT revalue(position, 'ZZZ')",
  ])("abstains on %p", (query) => {
    expect(valueCurrencyTargets(query)).toEqual([]);
  });
});

describe("valueTargetError (w23-routine/184, w31-routine/531)", () => {
  const known = () => new Set(["USD", "EUR"]);

  it("refuses an unknown or miscased target, listing what the ledger names", () => {
    for (const [query, target] of [
      ["SELECT value(position, 'BOGUS')", "BOGUS"],
      ["SELECT value(position, 'usd')", "usd"],
      ["SELECT value(position, 'GBP')", "GBP"],
      ["SELECT value(position, ('BOGUS'))", "BOGUS"],
      ["SELECT value(position, (('BOGUS')))", "BOGUS"],
      ["SELECT value(position, ( 'usd' ))", "usd"],
      ['SELECT value(sum(position), ("BOGUS"))', "BOGUS"],
    ]) {
      const refused = valueTargetError(query, known);
      expect(refused?.rows).toEqual([]);
      expect(refused?.errors[0]).toMatchObject({
        severity: "error",
        message: expect.stringContaining(
          `"${target}" is not a currency in this ledger (EUR, USD)`,
        ),
      });
    }
  });

  it("lets a known target and non-literal forms through without scanning the ledger", () => {
    expect(
      valueTargetError("SELECT value(position, 'EUR')", known),
    ).toBeUndefined();
    expect(
      valueTargetError("SELECT value(position, ('USD'))", known),
    ).toBeUndefined();
    const scan = jest.fn(() => new Set<string>());
    expect(valueTargetError("SELECT value(position)", scan)).toBeUndefined();
    expect(
      valueTargetError("SELECT value(position, currency)", scan),
    ).toBeUndefined();
    expect(
      valueTargetError("SELECT value(position, ('A') + ('B'))", scan),
    ).toBeUndefined();
    expect(
      valueTargetError("SELECT value(position, (date('2025-01-01')))", scan),
    ).toBeUndefined();
    expect(scan).not.toHaveBeenCalled();
  });
});
