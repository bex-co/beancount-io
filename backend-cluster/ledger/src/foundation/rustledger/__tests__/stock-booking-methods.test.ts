import type { BeancountError } from "@rustledger/wasm";
import {
  withStockBookingMethodErrors,
  withStockBookingMethods,
} from "../stock-booking-methods";

/**
 * w31-routine/246: stock Beancount 3.2.3 reads a booking method only by its exact
 * `Booking` name. rustledger 0.24 applied `option "booking_method" "fifo"`
 * (any case), so an ambiguous `{}` sale booked FIFO and read clean, and
 * refused `open Assets:Broker "fifo"` (and `""`) with `P0025`, dropping the
 * account. Every expected value below is stock 3.2.3's on the same text.
 */
const lines = (...rows: string[]) => [...rows, ""].join("\n");

describe("withStockBookingMethods", () => {
  it.each([
    "fifo",
    "Fifo",
    "Lifo",
    "hifo",
    "average",
    "none",
    "strict_with_size",
    "BOGUS",
    "",
  ])(
    "hands the engine option %j as the method set above it, STRICT by default",
    (value) => {
      expect(
        withStockBookingMethods(`option "booking_method" "${value}"\n`),
      ).toBe('option "booking_method" "STRICT"\n');
      expect(
        withStockBookingMethods(
          lines(
            'option "booking_method" "LIFO"',
            `option "booking_method" "${value}"`,
          ),
        ),
      ).toBe(
        lines(
          'option "booking_method" "LIFO"',
          'option "booking_method" "LIFO"',
        ),
      );
    },
  );

  it("leaves each exact name as written, and the source with it", () => {
    const source = lines(
      'option "booking_method" "FIFO"',
      '2026-01-01 open Assets:Broker USD "HIFO"',
      '2026-01-01 open Assets:Avg "AVERAGE"',
    );
    expect(withStockBookingMethods(source)).toBe(source);
  });

  it.each(["fifo", "FIFIO", "Fifo", " FIFO", "average"])(
    "opens an account written with method %j with the options' method",
    (method) => {
      expect(
        withStockBookingMethods(
          `2026-01-01 open Assets:Broker USD,EUR "${method}" ; note\n`,
        ),
      ).toBe('2026-01-01 open Assets:Broker USD,EUR "STRICT" ; note\n');
      expect(
        withStockBookingMethods(
          lines(
            'option "booking_method" "FIFO"',
            `2026-01-01 open Assets:Broker "${method}"`,
          ),
        ),
      ).toBe(
        lines(
          'option "booking_method" "FIFO"',
          '2026-01-01 open Assets:Broker "FIFO"',
        ),
      );
    },
  );

  it("takes the method set above the open, as stock's parser has read it", () => {
    expect(
      withStockBookingMethods(
        lines(
          '2026-01-01 open Assets:Broker "fifo"',
          'option "booking_method" "FIFO"',
        ),
      ),
    ).toBe(
      lines(
        '2026-01-01 open Assets:Broker "STRICT"',
        'option "booking_method" "FIFO"',
      ),
    );
  });

  it('opens an account written with "" with no method, line and columns kept', () => {
    expect(
      withStockBookingMethods(
        lines('2026-01-01 open Assets:Broker ""', '  note: "kept"'),
      ),
    ).toBe(lines("2026-01-01 open Assets:Broker   ", '  note: "kept"'));
  });

  it("reads a method's escapes and spacing as stock's lexer does", () => {
    expect(
      withStockBookingMethods(
        lines(
          '2026-01-01 open Assets:A "\\FIFO"',
          '2026/1/1\topen\tAssets:B\tUSD\t"fifo"\r',
          'option"booking_method""\\LIFO"',
          '  option "booking_method" "lifo"',
        ),
      ),
    ).toBe(
      lines(
        '2026-01-01 open Assets:A "FIFO"',
        '2026/1/1\topen\tAssets:B\tUSD\t"STRICT"\r',
        'option"booking_method""LIFO"',
        '  option "booking_method" "LIFO"',
      ),
    );
  });

  it("leaves text stock reads no method from as it is", () => {
    const source = lines(
      '2026-01-01 note Assets:Cash "a',
      'option \\"booking_method\\" \\"fifo\\"',
      '2026-01-01 open Assets:B \\"fifo\\""',
      '* option "booking_method" "fifo" "',
      '; 2026-01-01 open Assets:C "fifo"',
      '2026-01-01 open Assets:D USD, "fifo"',
      '2026-01-01 open Assets:E "fifo" #tag',
      '2026-01-01 open Assets:F QAB- "fifo"',
      'option "booking_method" "fifo" "x"',
      '2026-01-01 open Assets:G "fi',
      'fo"',
    );
    expect(withStockBookingMethods(source)).toBe(source);
  });

  // w31-routine/556: stock decodes string escapes in option names.
  it("rewrites invalid methods and tracks valid methods when booking_method has escapes", () => {
    expect(withStockBookingMethods('option "booking_\\method" "fifo"\n')).toBe(
      'option "booking_\\method" "STRICT"\n',
    );
    expect(
      withStockBookingMethods(
        'option"b\\o\\o\\k\\in\\g\\_\\m\\et\\h\\o\\d""fifo"\n',
      ),
    ).toBe('option"b\\o\\o\\k\\in\\g\\_\\m\\et\\h\\o\\d""STRICT"\n');
    // Stock and the engine read `\b` as a backspace: no name they know.
    const backspace = 'option "\\booking_method" "fifo"\n';
    expect(withStockBookingMethods(backspace)).toBe(backspace);
    expect(
      withStockBookingMethods(
        lines(
          'option "booking_\\method" "LIFO"',
          'option "booking_\\method" "fifo"',
          '2026-01-01 open Assets:Broker "fifo"',
        ),
      ),
    ).toBe(
      lines(
        'option "booking_\\method" "LIFO"',
        'option "booking_\\method" "LIFO"',
        '2026-01-01 open Assets:Broker "LIFO"',
      ),
    );
    // Valid escaped booking_method with no invalid methods stays untouched.
    const validOnly = 'option "booking_\\method" "FIFO"\n';
    expect(withStockBookingMethods(validOnly)).toBe(validOnly);
  });

  it("aligns with stray quotes, tag-line runaway strings, and recovered declarations", () => {
    expect(
      withStockBookingMethods(
        lines(
          '2026-01-01 note Assets:Cash "Dell 27" Monitor"',
          'option "booking_\\method" "fifo"',
        ),
      ),
    ).toBe(
      lines(
        '2026-01-01 note Assets:Cash "Dell 27" Monitor"',
        'option "booking_\\method" "STRICT"',
      ),
    );
    const swallowed = lines(
      '#NOTE bought a 27" monitor',
      'option "booking_\\method" "fifo"',
    );
    expect(withStockBookingMethods(swallowed)).toBe(swallowed);
    expect(
      withStockBookingMethods('// option "booking_\\method" "fifo"\n'),
    ).toBe('// option "booking_\\method" "STRICT"\n');
  });
});

const engineError = (over: Partial<BeancountError>): BeancountError => ({
  message: "",
  code: null,
  phase: "parse",
  hint: null,
  file: "main.bean",
  line: null,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
  ...over,
});
const placed = (errors: BeancountError[]) =>
  errors.map((error) => [error.file, error.line, error.code, error.message]);

describe("withStockBookingMethodErrors", () => {
  it("reports each option stock refuses at its line, the value as Python's repr writes it", () => {
    const main = lines(
      'option "booking_method" "fifo"',
      'option "booking_method" "FIFO"',
      'option "booking_method" ""',
      'option "booking_method" "fi\'fo"',
      'option "booking_method" "fi\\"fo" ; c',
      '  option "booking_method" "a\\\\b"',
      'include "b.bean"',
    );
    const files = {
      "main.bean": main,
      "b.bean": 'option "booking_method" "Lifo"\n',
    };
    expect(
      placed(withStockBookingMethodErrors([], files, "main.bean")),
    ).toEqual([
      ["main.bean", 1, "E7002", "Error for option 'booking_method': 'fifo'"],
      ["main.bean", 3, "E7002", "Error for option 'booking_method': ''"],
      ["main.bean", 4, "E7002", `Error for option 'booking_method': "fi'fo"`],
      ["main.bean", 5, "E7002", `Error for option 'booking_method': 'fi"fo'`],
      ["main.bean", 6, "E7002", "Error for option 'booking_method': 'a\\\\b'"],
      ["b.bean", 1, "E7002", "Error for option 'booking_method': 'Lifo'"],
    ]);
  });

  it("reports each open's method stock refuses at the open's line, and none for \"\"", () => {
    const files = {
      "main.bean": lines(
        "2026-01-01 open Assets:Cash USD",
        "",
        "; a comment",
        '2026-01-01 open Assets:Broker "fifo"',
        '2026-01-01 open Assets:Empty ""',
        '2026-01-01 open Assets:Strict "STRICT"',
        '2026-01-01 open Assets:Space USD " FIFO"',
      ),
    };
    expect(
      placed(withStockBookingMethodErrors([], files, "main.bean")),
    ).toEqual([
      ["main.bean", 4, "P0025", "Invalid booking method: fifo"],
      ["main.bean", 7, "P0025", "Invalid booking method:  FIFO"],
    ]);
  });

  it("says nothing of a file the entry point does not load", () => {
    const files = {
      "main.bean": "2026-01-01 open Assets:Cash\n",
      "draft.bean": '2026-01-01 open Assets:Broker "fifo"\n',
    };
    expect(withStockBookingMethodErrors([], files, "main.bean")).toEqual([]);
  });

  // w31-routine/556: escaped booking_method option names emit the same E7002.
  it("reports invalid values on escaped booking_method options and aligns with lexer recovery", () => {
    const files = {
      "main.bean": lines(
        'option "booking_\\method" "fifo"',
        'option "booking_\\method" "FIFO"',
        '2026-01-01 note Assets:Cash "Dell 27" Monitor"',
        'option "booking_\\method" "average"',
        '#NOTE bought a 27" monitor',
        'option "booking_\\method" "hifo"',
        '// option "booking_\\method" "none"',
        'include "b.bean"',
      ),
      "b.bean": 'option "booking_\\method" "Lifo"\n',
    };
    expect(
      placed(withStockBookingMethodErrors([], files, "main.bean")),
    ).toEqual([
      ["main.bean", 1, "E7002", "Error for option 'booking_method': 'fifo'"],
      ["main.bean", 4, "E7002", "Error for option 'booking_method': 'average'"],
      ["main.bean", 7, "E7002", "Error for option 'booking_method': 'none'"],
      ["b.bean", 1, "E7002", "Error for option 'booking_method': 'Lifo'"],
    ]);
  });

  describe("an open stock's parser drops for a syntax error", () => {
    const files = {
      "main.bean": lines(
        '2026-01-01 open Assets:A "fifo"',
        '  key: "v" "w"',
        '2026-01-01 open Assets:B "fifo"',
        "  key: 1 +",
        '2026-01-01 open Assets:C USD, "fifo"',
        "2026-01-01 open Assets:D USD,",
        '2026-01-01 open Assets:E "fifo"',
      ),
    };
    const syntax = (line: number, message: string) =>
      engineError({ code: "P0012", line, message });
    const errors = [
      syntax(
        2,
        "syntax error, unexpected STRING, expecting end of file or EOL",
      ),
      // A line's end, reported on the next line: the open's, then the line
      // above the open's.
      syntax(5, "syntax error, unexpected EOL, expecting PLUS or MINUS"),
      syntax(
        5,
        "syntax error, unexpected STRING, expecting CAPITAL or CURRENCY",
      ),
      engineError({
        code: "P0025",
        line: 5,
        message: "invalid booking method 'fifo': must be one of FIFO, …",
      }),
      syntax(7, "syntax error, unexpected EOL, expecting CAPITAL or CURRENCY"),
    ];

    it("has no word of its method, the engine's refusal included", () => {
      expect(
        placed(withStockBookingMethodErrors(errors, files, "main.bean")),
      ).toEqual([
        ...placed(errors.filter((error) => error.code !== "P0025")),
        ["main.bean", 7, "P0025", "Invalid booking method: fifo"],
      ]);
    });

    it("keeps the engine's refusal of a method on an open stock reads", () => {
      const refusal = engineError({ code: "P0025", line: 7, message: "x" });
      expect(
        withStockBookingMethodErrors(
          [refusal],
          { "main.bean": '\n\n\n\n\n\n2026-01-01 open Assets:E "fi\nfo"\n' },
          "main.bean",
        ),
      ).toEqual([refusal]);
    });
  });
});
