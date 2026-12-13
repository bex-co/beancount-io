import { withStockDateFields } from "../stock-date-fields";

/**
 * The `date_part` fields and `date_trunc` units stock beanquery 0.2.0 reads
 * and rustledger 0.24.0 refuses, built from the engine's parts (w31-routine/328). The
 * answers are pinned against stock by the BQL oracle (`date-part-*`,
 * `date-trunc-*`) in `verify:rustledger`; here the rewrite itself.
 */
describe("withStockDateFields (w31-routine/328)", () => {
  it.each([
    ["isodow", "int(date_part('dow', date) + 1)"],
    ["isoweekday", "int(date_part('dow', date) + 1)"],
    ["isoyear", "year(date_add(date, 3 - date_part('dow', date)))"],
    ["epoch", "int(date_diff(date, 1970-01-01) * 86400)"],
    ["decade", "int(year(date) / 10)"],
    ["century", "int((year(date) - 1) / 100 + 1)"],
    ["millennium", "int((year(date) - 1) / 1000 + 1)"],
  ])("runs date_part('%s', x) as %s", (field, built) => {
    expect(withStockDateFields(`SELECT date_part('${field}', date)`)).toBe(
      `SELECT ${built}`,
    );
  });

  it.each([
    ["decade", "date(year(date) - year(date) % 10, 1, 1)"],
    ["century", "date(year(date) - (year(date) - 1) % 100, 1, 1)"],
    ["millennium", "date(year(date) - (year(date) - 1) % 1000, 1, 1)"],
  ])("runs date_trunc('%s', x) as %s", (unit, built) => {
    expect(withStockDateFields(`SELECT date_trunc('${unit}', date)`)).toBe(
      `SELECT ${built}`,
    );
  });

  it("reads a double-quoted field, spacing and any case of the function name", () => {
    expect(
      withStockDateFields(`SELECT DATE_PART( "decade" ,  cost_date ) AS d`),
    ).toBe("SELECT int(year(cost_date) / 10) AS d");
  });

  it("rewrites every clause and keeps a call's date expression whole", () => {
    expect(
      withStockDateFields(
        "SELECT date_part('decade', date_add(date, 1)) AS d, count(*) WHERE date_part('isodow', date) != 7 GROUP BY d ORDER BY d",
      ),
    ).toBe(
      "SELECT int(year(date_add(date, 1)) / 10) AS d, count(*) WHERE int(date_part('dow', date) + 1) != 7 GROUP BY d ORDER BY d",
    );
  });

  it("rewrites a call inside another call's date first", () => {
    expect(
      withStockDateFields(
        "SELECT date_part('decade', date_trunc('century', date))",
      ),
    ).toBe(
      "SELECT int(year(date(year(date) - (year(date) - 1) % 100, 1, 1)) / 10)",
    );
    expect(
      withStockDateFields(
        "SELECT date_part('year', date_trunc('decade', date)), date_part('epoch', date)",
      ),
    ).toBe(
      "SELECT date_part('year', date(year(date) - year(date) % 10, 1, 1)), int(date_diff(date, 1970-01-01) * 86400)",
    );
  });

  it("unwraps balanced grouping parentheses around the field literal (w31-routine/543)", () => {
    expect(withStockDateFields("SELECT date_part(('isodow'), date)")).toBe(
      "SELECT int(date_part('dow', date) + 1)",
    );
    expect(withStockDateFields("SELECT date_part((('isodow')), date)")).toBe(
      "SELECT int(date_part('dow', date) + 1)",
    );
    expect(
      withStockDateFields('SELECT DATE_PART(( "decade" ), cost_date) AS d'),
    ).toBe("SELECT int(year(cost_date) / 10) AS d");
    expect(withStockDateFields("SELECT date_trunc(('decade'), date)")).toBe(
      "SELECT date(year(date) - year(date) % 10, 1, 1)",
    );
    expect(withStockDateFields("SELECT date_trunc((('century')), date)")).toBe(
      "SELECT date(year(date) - (year(date) - 1) % 100, 1, 1)",
    );
    expect(
      withStockDateFields(
        "SELECT date_part(('decade'), date_trunc(('century'), date))",
      ),
    ).toBe(
      "SELECT int(year(date(year(date) - (year(date) - 1) % 100, 1, 1)) / 10)",
    );
  });

  it("leaves the engine's own fields, other spellings and other shapes as written", () => {
    for (const query of [
      "SELECT date_part('year', date), date_trunc('month', date)",
      "SELECT date_part(('year'), date), date_trunc(('month'), date)",
      "SELECT date_part('dow', date), date_part('week', date)",
      // Stock matches the field in lower case and reads these as NULL.
      "SELECT date_part('DECADE', date), date_trunc('Century', date)",
      "SELECT date_part(('ISODOW'), date), date_trunc(('DECADE'), date)",
      "SELECT date_part(narration, date)",
      "SELECT date_part((narration), date)",
      "SELECT date_part(('iso') + ('dow'), date)",
      "SELECT date_part((('iso') + ('dow')), date)",
      "SELECT date_trunc(('dec') + ('ade'), date)",
      "SELECT date_part((), date)",
      "SELECT date_part('decade')",
      "SELECT date_part('decade', date, 1)",
      "SELECT date_trunc('isodow', date)",
      "SELECT narration WHERE narration = 'date_part(''decade'', date)'",
      "SELECT my_date_part('decade', date)",
    ]) {
      expect(withStockDateFields(query)).toBe(query);
    }
  });
});
