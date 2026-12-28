import type { BeancountError } from "@rustledger/wasm";
import type { ManagedPriceSource } from "@/foundation/managed-prices";
import {
  reportUrlIncludes,
  withManagedPriceCauses,
} from "../url-include-errors";

const ORIGINS = ["https://beancount.io"];

/** The engine's error (0.25.0) for an include it cannot find. */
const missing = (path: string, file = "main.bean", line = 1): BeancountError =>
  ({
    message: `failed to read included file ${path}: file not found in virtual filesystem: ${path}`,
    file,
    line,
    severity: "error",
  }) as BeancountError;

const messages = (errors: BeancountError[], files: Record<string, string>) =>
  reportUrlIncludes(errors, files, ORIGINS).map(({ message, file, line }) => [
    message,
    file,
    line,
  ]);

describe("reportUrlIncludes", () => {
  it("says a price source with no feed yet is unavailable", () => {
    expect(
      messages([missing("https:/beancount.io/prices/BTC-USD")], {
        "main.bean": 'include "https://beancount.io/prices/BTC-USD"\n',
      }),
    ).toEqual([
      [
        'include "https://beancount.io/prices/BTC-USD": managed price source is unavailable; no validated price feed could be fetched yet (see the ledger\'s managed price status)',
        "main.bean",
        1,
      ],
    ]);
  });

  it("resolves the URL from the folder of the file that includes it", () => {
    const [[message]] = messages(
      [missing("books/https:/beancount.io/prices/BTC-USD", "books/a.bean", 2)],
      {
        "books/a.bean": '\ninclude "https://beancount.io/prices/BTC-USD"\n',
      },
    );
    expect(message).toContain("managed price source is unavailable");
  });

  it("tells apart two sources of one file, and says why a URL is refused", () => {
    const found = messages(
      [
        missing("https:/beancount.io/prices/BTC-USD-X", "main.bean", 2),
        missing("https:/example.com/prices/BTC-USD", "main.bean", 3),
      ],
      {
        "main.bean": [
          'include "https://beancount.io/prices/BTC-USD"',
          'include "https://beancount.io/prices/BTC-USD-X"',
          'include "https://example.com/prices/BTC-USD"',
        ].join("\n"),
      },
    );
    expect(found[0]![0]).toMatch(/BTC-USD-X": managed price source is unav/u);
    expect(found[1]![0]).toContain(
      "not an allowed managed price source (origin https://example.com",
    );
  });

  it("leaves a missing repository file and other errors alone", () => {
    const errors = [
      missing("a.bean"),
      { ...missing("x"), message: "Account not open" },
    ];
    expect(
      reportUrlIncludes(errors, { "main.bean": 'include "a.bean"' }, ORIGINS),
    ).toEqual(errors);
  });
});

describe("withManagedPriceCauses", () => {
  const URL_VTI = "https://beancount.io/prices/VTI";
  const files = { "books/a.bean": `include "${URL_VTI}"\n` };
  const errors = reportUrlIncludes(
    [
      missing("books/https:/beancount.io/prices/VTI", "books/a.bean"),
      { ...missing("x"), message: "Account not open" },
    ],
    files,
    ORIGINS,
  );
  const named = (source: Partial<ManagedPriceSource>) =>
    withManagedPriceCauses(errors, [
      {
        includedFrom: [{ file: "books/a.bean", line: 1, target: URL_VTI }],
        error: null,
        noSuchPair: false,
        ...source,
      } as ManagedPriceSource,
    ]).map(({ message }) => message);

  it("ends an outage with its cause", () => {
    expect(named({ error: "fetch failed (http): HTTP 503" })).toEqual([
      `include "${URL_VTI}": managed price source is unavailable; no validated price feed could be fetched yet: fetch failed (http): HTTP 503`,
      "Account not open",
    ]);
  });

  it("does not call a name that is no pair an outage", () => {
    expect(
      named({ error: "no such price pair; choose one", noSuchPair: true }),
    ).toEqual([
      `include "${URL_VTI}": no such price pair; choose one`,
      "Account not open",
    ]);
  });

  it("keeps the parse's words for a source nobody has asked for", () => {
    expect(named({})).toEqual(errors.map(({ message }) => message));
  });

  it("leaves the same include in another file alone", () => {
    const elsewhere = [{ file: "main.bean", line: 1, target: URL_VTI }];
    expect(named({ includedFrom: elsewhere, error: "HTTP 503" })).toEqual(
      errors.map(({ message }) => message),
    );
  });
});
