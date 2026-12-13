import { functionGapError, withStockOpenMeta } from "../stock-function-gaps";

/**
 * `getitem(open_meta(account), key)` answered as `open_meta(account, key)`,
 * and the stock forms the engine has no equivalent of refused naming the
 * spelling that works (w31-routine/328). The oracle pins the answers against stock
 * (`getitem-open-meta*`) and allowlists the refusals.
 */
describe("withStockOpenMeta (w31-routine/328)", () => {
  it("runs getitem(open_meta(account), key) as open_meta(account, key)", () => {
    expect(
      withStockOpenMeta(
        "SELECT getitem(open_meta(account), 'institution') WHERE getitem( OPEN_META( account ) , \"bank\" ) = 'x'",
      ),
    ).toBe(
      "SELECT open_meta(account, 'institution') WHERE open_meta(account, \"bank\") = 'x'",
    );
  });

  it("rewrites a nested call first", () => {
    expect(
      withStockOpenMeta(
        "SELECT getitem(open_meta(getitem(open_meta(account), 'parent')), 'k')",
      ),
    ).toBe("SELECT open_meta(open_meta(account, 'parent'), 'k')");
  });

  it("unwraps balanced grouping parentheses around open_meta(account) (w31-routine/543)", () => {
    expect(withStockOpenMeta("SELECT getitem((open_meta(account)), 'k')")).toBe(
      "SELECT open_meta(account, 'k')",
    );
    expect(
      withStockOpenMeta("SELECT getitem(((open_meta(account))), 'k')"),
    ).toBe("SELECT open_meta(account, 'k')");
    expect(
      withStockOpenMeta('SELECT getitem(( ( OPEN_META( account ) ) ), "bank")'),
    ).toBe('SELECT open_meta(account, "bank")');
    expect(
      withStockOpenMeta("SELECT getitem((open_meta((account))), ('k'))"),
    ).toBe("SELECT open_meta((account), ('k'))");
    expect(
      withStockOpenMeta(
        "SELECT getitem((open_meta(getitem((open_meta(account)), 'parent'))), 'k')",
      ),
    ).toBe("SELECT open_meta(open_meta(account, 'parent'), 'k')");
    expect(
      withStockOpenMeta(
        "SELECT getitem((open_meta(account)), getitem((open_meta(account)), 'k'))",
      ),
    ).toBe("SELECT open_meta(account, open_meta(account, 'k'))");
  });

  it("leaves every other shape as written", () => {
    for (const query of [
      "SELECT open_meta(account, 'institution')",
      "SELECT open_meta(account)",
      "SELECT (open_meta(account))",
      "SELECT getitem(commodity_meta(currency), 'name')",
      "SELECT getitem(open_meta(account), 'k', 'default')",
      "SELECT getitem((open_meta(account)), 'k', 'default')",
      "SELECT getitem(open_meta(account, 'a'), 'k')",
      "SELECT getitem((open_meta(account, 'a')), 'k')",
      "SELECT getitem(upper(open_meta(account)), 'k')",
      "SELECT getitem((upper(open_meta(account))), 'k')",
      "SELECT getitem((open_meta(account)) + '', 'k')",
      "SELECT getitem((open_meta(account)) + (open_meta(account)), 'k')",
      "SELECT getitem(((open_meta(account)) + (x)), 'k')",
      "SELECT getitem((open_meta(account) + (x)), 'k')",
      "SELECT narration WHERE narration = 'getitem(open_meta(account), ''k'')'",
    ]) {
      expect(withStockOpenMeta(query)).toBe(query);
    }
  });
});

describe("functionGapError (w31-routine/328)", () => {
  const message = (query: string) =>
    functionGapError(query)?.errors[0]?.message;

  it("refuses repr() naming str()", () => {
    expect(message("SELECT repr(narration)")).toMatch(
      /^repr\(\) is not supported on this query engine: .* Use str\(x\) for text, or select the value itself\.$/,
    );
    expect(functionGapError("SELECT REPR(date)")?.errors[0]?.hint).toBe(
      "Use str(x), or select the value itself.",
    );
  });

  it("refuses a three-argument getitem() naming coalesce()", () => {
    expect(
      message("SELECT getitem(commodity_meta(currency), 'name', currency)"),
    ).toMatch(
      /^getitem\(\) takes two arguments on this query engine: .* Write coalesce\(getitem\(dict, key\), default\), .* also where the dict itself is NULL, where stock reads NULL\.$/,
    );
  });

  it("refuses open_meta() with no key outside getitem(), naming the two-argument form", () => {
    for (const query of [
      "SELECT open_meta(account)",
      "SELECT (open_meta(account))",
      "SELECT account WHERE open_meta(account) IS NOT NULL",
      "SELECT getitem(open_meta(account), 'a'), open_meta(account)",
      "SELECT getitem((open_meta(account)), 'a'), (open_meta(account))",
      "SELECT getitem((open_meta(account)) + '', 'k')",
      "SELECT getitem((open_meta(account)) + (open_meta(account)), 'k')",
    ]) {
      expect(message(query)).toMatch(
        /^open_meta\(account\) with no key is not supported on this query engine: .* Write open_meta\(account, 'key'\) for one value; getitem\(open_meta\(account\), 'key'\) runs as that\.$/,
      );
    }
  });

  it("lets the forms that answer, and those the engine words itself, through", () => {
    for (const query of [
      "SELECT getitem(open_meta(account), 'institution')",
      "SELECT getitem((open_meta(account)), 'institution')",
      "SELECT getitem(((open_meta(account))), 'institution')",
      "SELECT getitem((open_meta(getitem((open_meta(account)), 'parent'))), 'k')",
      "SELECT open_meta(account, 'institution')",
      "SELECT getitem(meta, 'x'), commodity_meta(currency)",
      "SELECT coalesce(getitem(open_meta(account), 'k'), 'none')",
      "SELECT narration WHERE narration = 'repr(x)'",
      "SELECT represent(x), t.repr(x)",
      "SELECT repr()",
      "SELECT open_meta()",
      "SELECT getitem(meta, 'a', 'b', 'c')",
    ]) {
      expect(functionGapError(query)).toBeUndefined();
    }
  });
});
