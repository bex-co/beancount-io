import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";
import { buildEntryIdMap } from "../../entry-hash";
import { getDirectiveSourceId, seedDirectiveSourceIds } from "../index";
import { forecast, MAX_FORECAST_OCCURRENCES } from "../forecast";
import { isGeneratedDirective } from "../provenance";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

const OPTIONS = {} as LedgerOptions;
const CONTEXT = { today: "2024-06-15" };

function transaction(
  date: string,
  narration: string,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    type: "transaction",
    date,
    flag: "#",
    narration,
    tags: [],
    links: [],
    postings: [
      {
        account: "Expenses:Electricity",
        units: { number: "10.00", currency: "USD" },
      },
      {
        account: "Assets:Checking",
        units: { number: "-10.00", currency: "USD" },
      },
    ],
    ...overrides,
  };
}

function run(
  directives: DirectiveJson[],
  today = CONTEXT.today,
): DirectiveJson[] {
  return forecast(directives, OPTIONS, { today }).directives;
}

function transactions(directives: DirectiveJson[]): Transaction[] {
  return directives.filter(
    (directive): directive is Transaction => directive.type === "transaction",
  );
}

function dates(directives: DirectiveJson[]): string[] {
  return transactions(directives).map((directive) => directive.date);
}

describe("fava.plugins.forecast — recurrence expansion", () => {
  it.each([
    {
      marker: "DAILY REPEAT 3 TIMES",
      expected: ["2014-03-08", "2014-03-09", "2014-03-10"],
    },
    {
      marker: "WEEKLY REPEAT 3 TIMES",
      expected: ["2014-03-08", "2014-03-15", "2014-03-22"],
    },
    {
      marker: "MONTHLY REPEAT 3 TIMES",
      expected: ["2014-03-08", "2014-04-08", "2014-05-08"],
    },
    {
      marker: "YEARLY REPEAT 3 TIMES",
      expected: ["2014-03-08", "2015-03-08", "2016-03-08"],
    },
  ])("expands $marker", ({ marker, expected }) => {
    const result = run([transaction("2014-03-08", `Bill [${marker}]`)]);
    expect(dates(result)).toEqual(expected);
    expect(transactions(result).map((item) => item.narration)).toEqual(
      expected.map(() => "Bill"),
    );
  });

  it("treats UNTIL as inclusive", () => {
    expect(
      dates(run([transaction("2014-03-08", "Bill [WEEKLY UNTIL 2014-03-22]")])),
    ).toEqual(["2014-03-08", "2014-03-15", "2014-03-22"]);
  });

  it("widens the interval for SKIP", () => {
    expect(
      dates(
        run([
          transaction("2014-03-08", "Bill [WEEKLY SKIP 1 TIME REPEAT 4 TIMES]"),
        ]),
      ),
    ).toEqual(["2014-03-08", "2014-03-22", "2014-04-05", "2014-04-19"]);
  });

  it("lets REPEAT take precedence over UNTIL", () => {
    const result = run([
      transaction(
        "2014-03-08",
        "Bill [MONTHLY REPEAT 12 TIMES UNTIL 2014-04-30]",
      ),
    ]);
    expect(dates(result)).toHaveLength(12);
    expect(dates(result).at(-1)).toBe("2015-02-08");
  });

  it("skips invalid month-end occurrences instead of clamping them", () => {
    expect(
      dates(run([transaction("2014-01-31", "Bill [MONTHLY REPEAT 3 TIMES]")])),
    ).toEqual(["2014-01-31", "2014-03-31", "2014-05-31"]);
  });

  it("skips non-leap years for a yearly February 29 recurrence", () => {
    expect(
      dates(run([transaction("2020-02-29", "Leap [YEARLY REPEAT 3 TIMES]")])),
    ).toEqual(["2020-02-29", "2024-02-29", "2028-02-29"]);
  });

  it("uses the injected current calendar year's end as the default horizon", () => {
    expect(
      dates(run([transaction("2024-01-15", "Bill [MONTHLY]")], "2024-06-15")),
    ).toEqual(
      Array.from(
        { length: 12 },
        (_, index) => `2024-${String(index + 1).padStart(2, "0")}-15`,
      ),
    );
    expect(
      transactions(
        run([transaction("2025-01-15", "Bill [MONTHLY]")], "2024-06-15"),
      ),
    ).toEqual([]);
  });

  it("keeps a realistic multi-year DAILY template within the safety bound", () => {
    const result = forecast(
      [transaction("2022-01-01", "Rent [DAILY]")],
      OPTIONS,
      { today: "2026-08-10" },
    );
    expect(result.errors).toEqual([]);
    expect(transactions(result.directives)).toHaveLength(1826);
    expect(dates(result.directives).at(-1)).toBe("2026-12-31");
  });
});

describe("fava.plugins.forecast — marker and field semantics", () => {
  it("uses the final marker and discards trailing narration text", () => {
    const [result] = transactions(
      run([
        transaction(
          "2014-03-08",
          "Rent [important] pay [MONTHLY REPEAT 1 TIME] trailing note",
        ),
      ]),
    );
    expect(result.narration).toBe("Rent [important] pay");
  });

  it("expands a marker on a multiline narration", () => {
    const result = run([
      transaction("2014-03-08", "Bill\nsecond line [WEEKLY REPEAT 3 TIMES]"),
    ]);
    expect(dates(result)).toEqual(["2014-03-08", "2014-03-15", "2014-03-22"]);
    expect(transactions(result).map((item) => item.narration)).toEqual(
      Array.from({ length: 3 }, () => "Bill\nsecond line"),
    );
  });

  it.each([
    "Bill",
    "Bill [monthly]",
    "Bill [QUARTERLY]",
    "Bill [MONTHLY REPEAT TIMES]",
    "Bill [MONTHLY SKIP 0 TIMES]",
    "Bill [MONTHLY REPEAT 0 TIMES]",
  ])("passes an unparseable marker through unchanged: %s", (narration) => {
    const template = transaction("2014-03-08", narration);
    expect(run([template])).toEqual([template]);
  });

  // `bea`'s marker reads what this one reads (w31-routine/320): ASCII digits only, and
  // Python's whitespace, which counts U+001C-U+001F and U+0085 but not U+FEFF.
  it.each([
    "Bill [MONTHLY REPEAT 1\u0660 TIMES]",
    "Bill [MONTHLY SKIP 1\u0660 TIMES REPEAT 2 TIMES]",
    "Bill [MONTHLY UNTIL 2014-0\u0665-01]",
    "Bill [MONTHLY\ufeffREPEAT 2 TIMES]",
  ])("passes a marker bea does not read through unchanged: %j", (narration) => {
    const template = transaction("2014-03-08", narration);
    expect(run([template])).toEqual([template]);
  });

  it.each(["\x1c", "\x1f", "\x85", "\u3000"])(
    "reads %j between the marker's words as Python's \\s does",
    (space) => {
      const result = run([
        transaction(
          "2014-03-08",
          `${space}Bill${space}[MONTHLY${space}REPEAT${space}2${space}TIMES]`,
        ),
      ]);
      expect(dates(result)).toEqual(["2014-03-08", "2014-04-08"]);
      expect(transactions(result).map((item) => item.narration)).toEqual([
        "Bill",
        "Bill",
      ]);
    },
  );

  it("keeps a U+FEFF around the narration, as Python's strip does", () => {
    const result = run([
      transaction("2014-03-08", "\ufeffBill \ufeff[MONTHLY REPEAT 1 TIME]"),
    ]);
    expect(transactions(result).map((item) => item.narration)).toEqual([
      "\ufeffBill \ufeff",
    ]);
  });

  it("rejects an invalid UNTIL date", () => {
    const template = transaction(
      "2014-03-08",
      "Bill [MONTHLY UNTIL 2014-99-99]",
    );
    const result = forecast([template], OPTIONS, { today: "2014-12-01" });
    expect(result.directives).toEqual([template]);
    expect(result.errors).toEqual([
      expect.objectContaining({
        code: "TS_FORECAST_TEMPLATE_FAILED",
        message: expect.stringContaining(
          "Invalid forecast UNTIL date: 2014-99-99",
        ),
      }),
    ]);
  });

  it("does not parse an invalid UNTIL when REPEAT takes precedence", () => {
    expect(
      dates(
        run([
          transaction(
            "2014-03-08",
            "Bill [MONTHLY REPEAT 2 TIMES UNTIL 2014-99-99]",
          ),
        ]),
      ),
    ).toEqual(["2014-03-08", "2014-04-08"]);
  });

  it("preserves flag, payee, postings, tags, links, metadata, and provenance", () => {
    const template = transaction(
      "2014-03-08",
      "Bill [MONTHLY REPEAT 2 TIMES]",
      {
        payee: "Acme Power",
        tags: ["utilities"],
        links: ["rent-2014"],
        meta: { category: "utilities" },
      },
    );
    seedDirectiveSourceIds([template]);
    const sourceId = getDirectiveSourceId(template);
    const result = transactions(run([template]));

    expect(result).toHaveLength(2);
    result.forEach((item) => {
      expect(item).toMatchObject({
        flag: "#",
        payee: "Acme Power",
        narration: "Bill",
        tags: ["utilities"],
        links: ["rent-2014"],
        meta: { category: "utilities" },
        postings: template.postings,
      });
      expect(getDirectiveSourceId(item)).toBe(sourceId);
    });
  });

  it("leaves regular transactions with marker text untouched", () => {
    const regular = transaction("2014-03-08", "Bill [MONTHLY REPEAT 3 TIMES]", {
      flag: "*",
    });
    expect(run([regular])).toEqual([regular]);
  });
});

describe("fava.plugins.forecast — ordering and resource bounds", () => {
  it("places regular directives first and sorts generated transactions together", () => {
    const regular = transaction("2014-06-01", "June groceries", {
      flag: "*",
    });
    const result = transactions(
      run([
        regular,
        transaction("2014-03-20", "B [MONTHLY REPEAT 2 TIMES]"),
        transaction("2014-03-08", "A [MONTHLY REPEAT 2 TIMES]"),
      ]),
    );
    expect(result.map((item) => [item.date, item.narration])).toEqual([
      ["2014-06-01", "June groceries"],
      ["2014-03-08", "A"],
      ["2014-03-20", "B"],
      ["2014-04-08", "A"],
      ["2014-04-20", "B"],
    ]);
  });

  it("sorts markerless forecast transactions in the generated section", () => {
    const regular = transaction("2014-06-01", "June groceries", {
      flag: "*",
    });
    const markerless = transaction("2014-01-02", "No marker here");
    expect(run([regular, markerless])).toEqual([regular, markerless]);
  });

  it("isolates an explicit repeat that exceeds the expansion cap", () => {
    const failed = transaction(
      "2014-03-08",
      `Bill [DAILY REPEAT ${MAX_FORECAST_OCCURRENCES + 1} TIMES]`,
    );
    const valid = transaction("2014-03-08", "Rent [MONTHLY REPEAT 2 TIMES]");
    const result = forecast([failed, valid], OPTIONS, { today: "2014-12-01" });
    expect(result.directives).toEqual([
      failed,
      expect.objectContaining({ narration: "Rent", date: "2014-03-08" }),
      expect.objectContaining({ narration: "Rent", date: "2014-04-08" }),
    ]);
    expect(result.errors[0]).toEqual(
      expect.objectContaining({
        code: "TS_FORECAST_TEMPLATE_FAILED",
        message: expect.stringContaining(
          `exceeding the DAILY maximum of ${MAX_FORECAST_OCCURRENCES}`,
        ),
      }),
    );
  });

  it("keeps an UNTIL template when its recurrence exceeds the cap", () => {
    const template = transaction("2014-03-08", "Bill [DAILY UNTIL 2200-12-31]");
    const result = forecast([template], OPTIONS, { today: "2014-12-01" });
    expect(result.directives).toEqual([template]);
    expect(result.errors[0]?.message).toContain(
      `exceeds the DAILY maximum of ${MAX_FORECAST_OCCURRENCES}`,
    );
  });

  it("rejects Date overflow instead of emitting a NaN-dated directive", () => {
    const template = transaction(
      "2014-03-08",
      "Bill [DAILY SKIP 100000000000000 TIMES REPEAT 2 TIMES]",
    );
    const result = forecast([template], OPTIONS, { today: "2014-12-01" });
    expect(result.directives).toEqual([template]);
    expect(result.errors).toEqual([
      expect.objectContaining({
        code: "TS_FORECAST_TEMPLATE_FAILED",
        message: expect.stringContaining("supported date range"),
      }),
    ]);
    expect(
      result.directives.some((directive) => directive.date.includes("NaN")),
    ).toBe(false);
  });
});

// w21/443: an occurrence shares its template's identity, so clients must be told
// it is a copy; the template itself and a markerless `#` entry are not.
describe("forecast provenance", () => {
  it("marks each occurrence as generated, not the entries it passes through", () => {
    const regular = transaction("2024-01-01", "Rent", { flag: "*" });
    const markerless = transaction("2024-02-01", "Planned");
    const template = transaction(
      "2024-06-01",
      "Power [MONTHLY REPEAT 3 TIMES]",
    );
    const out = run([regular, markerless, template]);
    const occurrences = out.filter(
      (directive) =>
        directive.type === "transaction" && directive.narration === "Power",
    );
    expect(occurrences.length).toBeGreaterThan(0);
    expect(occurrences.every((entry) => isGeneratedDirective(entry))).toBe(
      true,
    );
    expect(isGeneratedDirective(regular)).toBe(false);
    expect(
      out.some((entry) => entry === markerless && isGeneratedDirective(entry)),
    ).toBe(false);
  });
});

// w31-routine/319: `bea check` names a refused template at its own line; hosted read
// it with no file or line, so a client could not say which entry to fix.
describe("forecast refusals name the template's own line", () => {
  function placeAt(
    placed: Array<[DirectiveJson, { filename: string; lineno: number }]>,
  ): void {
    const directives = placed.map(([directive]) => directive);
    const ids = buildEntryIdMap(directives);
    seedDirectiveSourceIds(
      directives,
      new Map(placed.map(([directive, at]) => [ids.get(directive)!, at])),
    );
  }

  it.each([
    {
      marker: "MONTHLY UNTIL 2026-06-31",
      message:
        "Forecast template was not expanded: Invalid forecast UNTIL date: 2026-06-31",
    },
    {
      marker: "YEARLY REPEAT 1201 TIMES",
      message:
        "Forecast template was not expanded: Forecast recurrence requests 1201 occurrences, exceeding the YEARLY maximum of 1200.",
    },
    {
      marker: "MONTHLY UNTIL 2200-01-01",
      message:
        "Forecast template was not expanded: Forecast recurrence exceeds the MONTHLY maximum of 1200 occurrences.",
    },
    {
      marker: "YEARLY REPEAT 3 TIMES",
      date: "9998-03-08",
      message:
        "Forecast template was not expanded: Forecast recurrence exceeds the supported date range.",
    },
  ])(
    "[$marker] is an error at its file and line",
    ({ marker, date, message }) => {
      const template = transaction(date ?? "2026-01-15", `Phone [${marker}]`);
      placeAt([[template, { filename: "f1.bean", lineno: 20 }]]);
      const result = forecast([template], OPTIONS, { today: "2026-12-04" });
      expect(result.directives).toEqual([template]);
      expect(result.errors).toEqual([
        expect.objectContaining({
          message,
          code: "TS_FORECAST_TEMPLATE_FAILED",
          severity: "error",
          phase: "plugin",
          file: "f1.bean",
          line: 20,
        }),
      ]);
    },
  );

  it("tells two refused templates apart and leaves the good one expanding", () => {
    const phone = transaction("2026-01-15", "Phone [MONTHLY UNTIL 2026-06-31]");
    const rent = transaction("2026-01-01", "Rent [MONTHLY REPEAT 3 TIMES]");
    const water = transaction("2026-01-20", "Water [MONTHLY UNTIL 2026-13-01]");
    placeAt([
      [rent, { filename: "main.bean", lineno: 16 }],
      [phone, { filename: "main.bean", lineno: 20 }],
      [water, { filename: "bills.bean", lineno: 3 }],
    ]);
    const result = forecast([rent, phone, water], OPTIONS, {
      today: "2026-12-04",
    });
    expect(
      result.errors.map((error) => [error.file, error.line, error.message]),
    ).toEqual([
      [
        "main.bean",
        20,
        "Forecast template was not expanded: Invalid forecast UNTIL date: 2026-06-31",
      ],
      [
        "bills.bean",
        3,
        "Forecast template was not expanded: Invalid forecast UNTIL date: 2026-13-01",
      ],
    ]);
    expect(
      transactions(result.directives).filter(
        (item) => item.narration === "Rent",
      ),
    ).toHaveLength(3);
  });

  it("still refuses, unplaced, a template with no source", () => {
    const template = transaction(
      "2026-01-15",
      "Phone [MONTHLY UNTIL 2026-06-31]",
    );
    const result = forecast([template], OPTIONS, { today: "2026-12-04" });
    expect(result.errors).toMatchObject([
      { code: "TS_FORECAST_TEMPLATE_FAILED", file: null, line: null },
    ]);
  });
});
