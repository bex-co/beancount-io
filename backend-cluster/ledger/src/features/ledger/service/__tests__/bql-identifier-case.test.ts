import { foldBqlIdentifierCase as fold } from "../bql-identifier-case";
import { normalizeBqlQueryForEngine } from "../ledger-shell-service";

describe("foldBqlIdentifierCase (w23-routine/176, w31-routine/487, w31-routine/527)", () => {
  it.each([
    ["SELECT PAYEE LIMIT 1", "SELECT payee LIMIT 1"],
    ["SELECT Payee WHERE Account = 'x'", "SELECT payee WHERE account = 'x'"],
    ["SELECT upper(PAYEE)", "SELECT upper(payee)"],
  ])("lowercases unquoted column names: %s", (input, expected) => {
    expect(fold(input)).toBe(expected);
  });

  it.each([
    [
      "SELECT entry.DATE FROM postings LIMIT 2",
      "SELECT entry.date FROM postings LIMIT 2",
    ],
    [
      "SELECT ENTRY.DATE FROM postings LIMIT 2",
      "SELECT entry.date FROM postings LIMIT 2",
    ],
    [
      "SELECT ENTRY.PAYEE FROM postings WHERE ENTRY.PAYEE IS NOT NULL",
      "SELECT entry.payee FROM postings WHERE entry.payee IS NOT NULL",
    ],
    [
      "SELECT entry.NARRATION, entry.FLAG, entry.TAGS, entry.LINKS, entry.META FROM postings",
      "SELECT entry.narration, entry.flag, entry.tags, entry.links, entry.meta FROM postings",
    ],
    [
      "SELECT entry.DATE FROM postings WHERE entry.DATE >= 2026-01-01 LIMIT 2",
      "SELECT entry.date FROM postings WHERE entry.date >= 2026-01-01 LIMIT 2",
    ],
    [
      "SELECT entry.date AS DATE FROM postings ORDER BY entry.DATE",
      "SELECT entry.date AS DATE FROM postings ORDER BY entry.date",
    ],
    [
      "SELECT entry.DATE AS DATE FROM postings ORDER BY entry.DATE DESC",
      "SELECT entry.date AS DATE FROM postings ORDER BY entry.date DESC",
    ],
    [
      "SELECT entry.DATE AS EntryDate FROM postings ORDER BY entrydate DESC",
      "SELECT entry.date AS EntryDate FROM postings ORDER BY EntryDate DESC",
    ],
    [
      "SELECT entry.date AS Entry FROM postings ORDER BY entry.DATE DESC",
      "SELECT entry.date AS Entry FROM postings ORDER BY entry.date DESC",
    ],
    [
      "SELECT year(entry.DATE), upper(entry.PAYEE) FROM postings",
      "SELECT year(entry.date), upper(entry.payee) FROM postings",
    ],
    [
      "SELECT meta('MyKey'), entry.META FROM postings",
      "SELECT meta('MyKey'), entry.meta FROM postings",
    ],
  ])(
    "lowercases dotted attribute identifiers after `.`: %s",
    (input, expected) => {
      expect(fold(input)).toBe(expected);
    },
  );

  it("leaves keywords and function names in the user's spelling", () => {
    expect(fold("Select COUNT(*) From Postings Where Payee Is Not Null")).toBe(
      "Select COUNT(*) From postings Where payee Is Not Null",
    );
  });

  it("leaves string literals, including quoted lookalikes, untouched", () => {
    expect(
      fold("SELECT count(*) WHERE PAYEE = 'VISA Corp' AND x = \"Y\""),
    ).toBe("SELECT count(*) WHERE payee = 'VISA Corp' AND x = \"Y\"");
  });

  it("leaves block comments and numeric tokens untouched", () => {
    expect(fold("SELECT /* KEEP Me */ 1E5, 2026-01-01")).toBe(
      "SELECT /* KEEP Me */ 1E5, 2026-01-01",
    );
    expect(fold("SELECT .5E2, 1.5E2, .5 FROM postings")).toBe(
      "SELECT .5E2, 1.5E2, .5 FROM postings",
    );
  });

  it.each([
    ["SELECT Account AS Account LIMIT 2", "SELECT account AS Account LIMIT 2"],
    [
      "SELECT upper(Payee) AS Payee LIMIT 2",
      "SELECT upper(payee) AS Payee LIMIT 2",
    ],
    ["SELECT year(Date) AS Date LIMIT 2", "SELECT year(date) AS Date LIMIT 2"],
    [
      "SELECT sum(Number) AS Number LIMIT 2",
      "SELECT sum(number) AS Number LIMIT 2",
    ],
    [
      "SELECT account AS Account WHERE Account ~ 'Assets' LIMIT 2",
      "SELECT account AS Account WHERE account ~ 'Assets' LIMIT 2",
    ],
    [
      "SELECT account AS Account WHERE ACCOUNT = 'a'",
      "SELECT account AS Account WHERE account = 'a'",
    ],
  ])(
    "lowercases alias-shadowed column references in SELECT and WHERE: %s",
    (input, expected) => {
      expect(fold(input)).toBe(expected);
    },
  );

  it("lowercases the column before an unquoted double-quoted alias through the pipeline", () => {
    expect(
      normalizeBqlQueryForEngine('SELECT Account AS "Account" LIMIT 2'),
    ).toBe("SELECT account AS Account LIMIT 2");
  });

  it.each([
    [
      "SELECT PAYEE AS Total ORDER BY TOTAL",
      "SELECT payee AS Total ORDER BY Total",
    ],
    ["SELECT payee AS P ORDER BY P", "SELECT payee AS P ORDER BY P"],
    ["SELECT payee AS P ORDER BY p", "SELECT payee AS P ORDER BY P"],
    [
      "SELECT payee AS P FROM postings ORDER BY p LIMIT 2",
      "SELECT payee AS P FROM postings ORDER BY P LIMIT 2",
    ],
    [
      "SELECT payee AS MyPayee ORDER BY mypayee LIMIT 2",
      "SELECT payee AS MyPayee ORDER BY MyPayee LIMIT 2",
    ],
    [
      "select account as Account order by account",
      "select account as Account order by Account",
    ],
    [
      "SELECT payee AS Account ORDER BY account",
      "SELECT payee AS Account ORDER BY Account",
    ],
    [
      "SELECT payee AS Account, count(*) GROUP BY account ORDER BY account",
      "SELECT payee AS Account, count(*) GROUP BY account ORDER BY Account",
    ],
    [
      "SELECT payee AS P ORDER BY (p) DESC",
      "SELECT payee AS P ORDER BY (P) DESC",
    ],
    [
      "SELECT payee AS P ORDER BY ((p)) ASC",
      "SELECT payee AS P ORDER BY ((P)) ASC",
    ],
    [
      "SELECT year(date) AS Y, payee AS P, sum(number) AS T GROUP BY y, p ORDER BY p PIVOT BY y, p",
      "SELECT year(date) AS Y, payee AS P, sum(number) AS T GROUP BY y, p ORDER BY P PIVOT BY y, p",
    ],
  ])(
    "maps bare ORDER BY alias references to the declared alias spelling: %s",
    (input, expected) => {
      expect(fold(input)).toBe(expected);
    },
  );

  it.each([
    [
      "SELECT year(date) AS Date, count(*) GROUP BY year(Date)",
      "SELECT year(date) AS Date, count(*) GROUP BY year(date)",
    ],
    [
      "SELECT payee AS Number, sum(number) AS Total GROUP BY payee HAVING sum(Number) > 0 ORDER BY sum(Number)",
      "SELECT payee AS Number, sum(number) AS Total GROUP BY payee HAVING sum(number) > 0 ORDER BY sum(number)",
    ],
    [
      "SELECT payee AS P, number AS Number ORDER BY p DESC, -Number, Number + 1 ASC",
      "SELECT payee AS P, number AS Number ORDER BY P DESC, -number, number + 1 ASC",
    ],
    [
      "SELECT upper(payee) AS Payee ORDER BY upper(Payee)",
      "SELECT upper(payee) AS Payee ORDER BY upper(payee)",
    ],
  ])(
    "lowercases alias-shadowed column names inside compound GROUP/HAVING/ORDER expressions: %s",
    (input, expected) => {
      expect(fold(input)).toBe(expected);
    },
  );

  it.each([
    [
      "SELECT MyCol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
      "SELECT mycol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
    ],
    [
      "SELECT mycol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
      "SELECT mycol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
    ],
    [
      "SELECT MYCOL FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
      "SELECT mycol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
    ],
    [
      "SELECT * FROM (SELECT payee AS P FROM postings ORDER BY p) ORDER BY p",
      "SELECT * FROM (SELECT payee AS P FROM postings ORDER BY P) ORDER BY p",
    ],
    [
      "SELECT upper(p) AS P FROM (SELECT payee AS p FROM postings ORDER BY p) ORDER BY p",
      "SELECT upper(p) AS P FROM (SELECT payee AS p FROM postings ORDER BY p) ORDER BY P",
    ],
    [
      "SELECT payee AS Account, row_number() OVER (ORDER BY Account)",
      "SELECT payee AS Account, row_number() OVER (ORDER BY account)",
    ],
    [
      "SELECT row_number() OVER (ORDER BY date), Account AS Account",
      "SELECT row_number() OVER (ORDER BY date), account AS Account",
    ],
    [
      "SELECT payee AS P, row_number() OVER (PARTITION BY account ORDER BY date) AS Rn ORDER BY rn",
      "SELECT payee AS P, row_number() OVER (partition BY account ORDER BY date) AS Rn ORDER BY Rn",
    ],
  ])(
    "isolates subquery and window OVER scopes from outer aliases: %s",
    (input, expected) => {
      expect(fold(input)).toBe(expected);
    },
  );

  it("is the identity on an already-lowercase query", () => {
    const query =
      "select payee, sum(number) where account ~ 'Assets' group by payee";
    expect(fold(query)).toBe(query);
  });
});
