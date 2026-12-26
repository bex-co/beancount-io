import type { BeancountError } from "@rustledger/wasm";
import { reportUrlIncludes } from "../url-include-errors";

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
