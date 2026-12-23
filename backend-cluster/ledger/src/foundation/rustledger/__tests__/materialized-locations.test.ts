import type { QueryResult } from "@rustledger/wasm";
import {
  materializedLocationError,
  mayListEntryLocations,
  withoutMaterializedLocations,
} from "../materialized-locations";

const COPY = "__plugin_transformed__.bean";

describe("materializedLocationError (w6/m14)", () => {
  it.each([
    "SELECT date, filename, lineno",
    "SELECT date WHERE filename ~ 'ledger'",
    "SELECT date ORDER BY LINENO",
    'SELECT "lineno"',
    "SELECT entry_meta('filename')",
    "SELECT meta('lineno') FROM #postings",
    "SELECT getitem(meta, 'lineno')",
    "SELECT meta['lineno']",
    "SELECT location",
    // Double-quoted, a name: the column read as the key.
    'SELECT entry_meta("location")',
    "SELECT any_meta('filename')",
    // An alias names its item only where the engine reads one.
    "SELECT filename, 1 AS lineno",
    "SELECT date AS filename, lineno",
    "SELECT filename AS filename",
    'SELECT 1 AS filename WHERE filename ~ "plugin"',
    // Strings and comments hide nothing.
    "SELECT '/*', filename, '*/'",
    "SELECT '\\', filename, 'x'",
    // A value holding the keys, read whole other than as a cell.
    "SELECT str(meta)",
    "SELECT upper(str(meta)) AS m",
    "SELECT str(entry)",
    "SELECT str(entry.meta)",
    "SELECT date WHERE str(meta) ~ 'plugin'",
    "SELECT date ORDER BY meta",
    "SELECT count(str(meta))",
    "SELECT date WHERE str(meta) IS NOT NULL",
    "SELECT date WHERE meta IS NOT NULL AND lineno > 3",
  ])("refuses %p over the rewritten copy", (query) => {
    const refused = materializedLocationError(query);
    expect(refused?.columns).toEqual([]);
    expect(refused?.errors[0]?.message).toMatch(
      /`filename` and `lineno` are not available in BQL on this ledger/u,
    );
  });

  it.each([
    "SELECT date, narration",
    "SELECT narration WHERE narration ~ 'filename'",
    "/* lineno */ SELECT date",
    'SELECT "LINENO" AS s',
    "SELECT payee AS filename ORDER BY filename",
    "SELECT entry_meta('filename_hint')",
    "SELECT fileno",
    "SELECT filename FROM #documents",
    "SELECT date, filename FROM (SELECT * FROM #documents)",
    // A meta or entry cell, cleaned of the keys, and its other keys and fields.
    "SELECT meta WHERE narration = 'x'",
    "SELECT DISTINCT entry, date LIMIT 1",
    "SELECT entry.meta, entry.date",
    "SELECT getitem(meta, 'x'), meta['x'], meta('x')",
    // A meta key named `location` is the user's own; the copy writes none.
    "SELECT entry_meta('location'), meta('location'), any_meta('location')",
    "SELECT getitem(meta, 'location'), meta['location']",
    "SELECT date WHERE entry_meta('location') = 'Paris'",
    "SELECT date, meta FROM (SELECT date, meta)",
    "SELECT date AS meta ORDER BY meta",
    // Whether an entry has any, and how many do, name no key.
    "SELECT date, position WHERE meta IS NOT NULL",
    "SELECT date WHERE entry IS NULL OR entry.meta is not null",
    "SELECT count(meta), count( entry )",
    "SELECT count(meta) FROM #entries",
  ])("answers %p, which reads neither", (query) => {
    expect(materializedLocationError(query)).toBeUndefined();
  });
});

describe("withoutMaterializedLocations (w6/m14)", () => {
  const result = (rows: unknown[][]): QueryResult =>
    ({ columns: ["a", "b"], rows, errors: [] }) as unknown as QueryResult;

  it("takes the copy's file and line out of meta dicts, entry objects and posting meta text", () => {
    const out = withoutMaterializedLocations(
      result([
        [
          { filename: COPY, lineno: 4, mk: "v" },
          { narration: "x", meta: { lineno: 4, filename: COPY, mk: "v" } },
        ],
        [
          `filename: "${COPY}", lineno: 6, pm: 2`,
          `filename: "${COPY}", lineno: 8`,
        ],
      ]),
      COPY,
      new Map(),
    );
    expect(out.rows).toEqual([
      [{ mk: "v" }, { narration: "x", meta: { mk: "v" } }],
      ["pm: 2", ""],
    ]);
  });

  it("leaves every other cell as it is", () => {
    const cells = [
      { filename: "main.bean", lineno: 3 },
      'filename: "main.bean", lineno: 3',
      { units: { number: "1", currency: "USD" } },
      null,
      7,
      ["tag"],
    ];
    expect(
      withoutMaterializedLocations(result([cells]), COPY, new Map()).rows,
    ).toEqual([cells]);
  });

  // `SELECT * FROM #entries` names neither column and showed the copy's.
  it("gives a star's filename and lineno the entry's own place, or none", () => {
    const starred = {
      columns: ["type", "filename", "lineno", "narration"],
      rows: [
        ["open", COPY, 3, COPY],
        ["balance", COPY, 9, null],
        // `#documents` lists the document's path.
        ["document", "stmt.pdf", 3, null],
      ],
      errors: [],
    } as unknown as QueryResult;
    expect(
      withoutMaterializedLocations(
        starred,
        COPY,
        new Map([[3, { filename: "main.bean", lineno: 2 }]]),
      ).rows,
    ).toEqual([
      ["open", "main.bean", 2, COPY],
      ["balance", null, null, null],
      ["document", "stmt.pdf", 3, null],
    ]);
  });
});

describe("mayListEntryLocations (w6/m14)", () => {
  it.each([
    ["SELECT * FROM #entries", true],
    ["select id, * from Entries", true],
    ["SELECT * FROM #postings", false],
    ["SELECT date FROM #entries", false],
  ])("reads %p as %p", (query, listed) => {
    expect(mayListEntryLocations(query)).toBe(listed);
  });
});
