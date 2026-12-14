import { planStockStrings } from "../bql-stock-strings";

describe("planStockStrings (w31-routine/617)", () => {
  it("resolves duplicate aliases positionally across description, joinstr, and literals", () => {
    expect(
      planStockStrings("SELECT ' | keep | ' AS d, description AS d LIMIT 1"),
    ).toEqual([undefined, "description"]);
    expect(
      planStockStrings("SELECT description AS d, ' | keep | ' AS d LIMIT 1"),
    ).toEqual(["description", undefined]);
    expect(
      planStockStrings("SELECT 'a, b' AS x, joinstr(tags) AS x LIMIT 1"),
    ).toEqual([undefined, "joinstr"]);
    expect(
      planStockStrings("SELECT joinstr(tags) AS x, 'a, b' AS x LIMIT 1"),
    ).toEqual(["joinstr", undefined]);
    expect(
      planStockStrings(
        "SELECT ' | keep | ' AS x, description AS x, 'a, b' AS x, joinstr(tags) AS x LIMIT 1",
      ),
    ).toEqual([undefined, "description", undefined, "joinstr"]);
  });

  it("handles bare vs aliased collisions, DISTINCT, comments, parens, and trailing semicolons", () => {
    expect(
      planStockStrings(
        "SELECT description, ' | keep | ' AS description LIMIT 1;",
      ),
    ).toEqual(["description", undefined]);
    expect(
      planStockStrings(
        "SELECT /* c */ ' | keep | ' AS description, (description);",
      ),
    ).toEqual([undefined, "description"]);
    expect(
      planStockStrings(
        "SELECT DISTINCT (joinstr((other_accounts))) AS x, 'a, b' AS x",
      ),
    ).toEqual(["joinstr", undefined]);
    expect(
      planStockStrings(
        'SELECT \' | keep | \' AS "from", description AS "from" FROM "postings"',
      ),
    ).toEqual([undefined, "description"]);
  });

  it("expands SELECT * for postings, entries, default, and events accurately", () => {
    const postings = planStockStrings("SELECT * FROM postings LIMIT 1");
    expect(Array.isArray(postings)).toBe(true);
    expect(postings).toHaveLength(31);
    expect((postings as (string | undefined)[])[12]).toBe("description");
    expect(
      (postings as (string | undefined)[]).filter((kind) => kind !== undefined),
    ).toEqual(["description"]);

    const entries = planStockStrings("SELECT * FROM #entries LIMIT 1");
    expect(entries).toHaveLength(16);
    expect((entries as (string | undefined)[])[11]).toBe("description");

    const defaultStar = planStockStrings("SELECT * LIMIT 1");
    expect(defaultStar).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);

    const eventsStar = planStockStrings("SELECT * FROM #events LIMIT 1");
    expect(eventsStar).toEqual([undefined, undefined, undefined]);
    expect(planStockStrings("SELECT description FROM #events")).toEqual([
      undefined,
    ]);
    expect(planStockStrings('SELECT description FROM "events"')).toEqual([
      undefined,
    ]);
  });

  it("propagates provenance through subqueries, renames, last-wins duplicates, and wildcards", () => {
    expect(
      planStockStrings(
        "SELECT d, description FROM (SELECT ' | keep | ' AS description, description AS d FROM postings)",
      ),
    ).toEqual(["description", undefined]);
    expect(
      planStockStrings(
        "SELECT d, * FROM (SELECT ' | keep | ' AS d, description AS d)",
      ),
    ).toEqual(["description", undefined, "description"]);
    expect(
      planStockStrings(
        "SELECT d, * FROM (SELECT description AS d, ' | keep | ' AS d)",
      ),
    ).toEqual([undefined, "description", undefined]);
    expect(
      planStockStrings(
        "SELECT description FROM (SELECT *, ' | keep | ' AS description FROM postings)",
      ),
    ).toEqual([undefined]);
    expect(
      planStockStrings(
        "SELECT description FROM (SELECT ' | keep | ' AS description, * FROM postings)",
      ),
    ).toEqual(["description"]);
    expect(
      planStockStrings(
        "SELECT * FROM (SELECT * FROM (SELECT description FROM #events))",
      ),
    ).toEqual([undefined]);
    expect(
      planStockStrings("SELECT joinstr(t) FROM (SELECT tags AS t)"),
    ).toEqual(["joinstr"]);
    expect(
      planStockStrings("SELECT joinstr(tags) FROM (SELECT 'a, b' AS tags)"),
    ).toEqual([undefined]);
    expect(
      planStockStrings(
        "SELECT TRUE, FALSE, NULL FROM (SELECT description AS true, description AS false, description AS null)",
      ),
    ).toEqual([undefined, undefined, undefined]);
  });

  it("returns 'none' for PIVOT BY and abstains on non-SELECT, unknown tables, or runaway wildcards", () => {
    expect(
      planStockStrings(
        "SELECT account, payee, first(narration) GROUP BY 1, 2 PIVOT BY 1, 2",
      ),
    ).toBe("none");
    expect(
      planStockStrings(
        "SELECT * FROM (SELECT account, payee, first(narration) GROUP BY 1, 2 PIVOT BY 1, 2)",
      ),
    ).toBe("none");
    expect(
      planStockStrings("SELECT account AS pivot, description LIMIT 1"),
    ).toEqual([undefined, "description"]);

    expect(planStockStrings("JOURNAL 'Assets:Cash'")).toBeUndefined();
    expect(planStockStrings("BALANCES")).toBeUndefined();
    expect(
      planStockStrings(
        "BALANCES WHERE account IN (SELECT description FROM postings)",
      ),
    ).toBeUndefined();
    expect(planStockStrings("SELECT * FROM nosuchtable")).toBeUndefined();
    expect(planStockStrings("SELECT 'unterminated")).toBeUndefined();

    // Exponential wildcard multiplication caps safely at MAX_SELECT_COLUMNS.
    let nested = "SELECT * FROM postings";
    for (let i = 0; i < 20; i += 1) {
      nested = `SELECT *, * FROM (${nested})`;
    }
    expect(planStockStrings(nested)).toBeUndefined();
  });
});
