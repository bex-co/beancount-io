import type { BeancountError, FileMap } from "@rustledger/wasm";
import { withErrorPlaces } from "@/foundation/rustledger/error-places";

/**
 * Where an error the engine gives no place, or a wrong one, is put
 * (w23-routine/539). The errors here are the engine's own words and order;
 * `scripts/kept-behaviour.ts` checks both on the live engine.
 */
const error = (
  message: string,
  file: string | null = null,
  line: number | null = null,
) => ({ code: "E", message, file, line }) as unknown as BeancountError;
const repeated = (file: string) =>
  error(`Duplicate filename parsed: "${file}"`, file, 1);
const missing = (name: string) => error(`Plugin not found: "${name}"`);
const foreign = (name: string, kind = "Python") =>
  error(
    `${kind} plugin "${name}" requires the python-plugins feature, which is not built in; cargo install rustledger`,
  );
const notClosed = (
  held: string,
  account = "Assets:Broker",
  currency = "ACME",
) =>
  error(
    `Balance failed for ${account}: expected 0 ${currency}, got ${held} ${currency}`,
    "<check_closing>",
    0,
  );

const places = (files: FileMap, ...errors: BeancountError[]) =>
  withErrorPlaces(errors, files, "main.bean").map(({ file, line }) =>
    file == null ? null : `${file}:${line}`,
  );

describe("a file included again", () => {
  it.each([
    ["by name", 'include "a.bean"\n\ninclude "a.bean"\n', ["main.bean:3"]],
    [
      "by name and by a pattern",
      'include "a.bean"\ninclude "[a]*"\n',
      ["main.bean:2"],
    ],
    [
      "three times",
      'include "a.bean"\ninclude "a.bean"\ninclude "/a.bean"\n',
      ["main.bean:2", "main.bean:3"],
    ],
  ])("is on the later include: %s", (_, main, expected) => {
    expect(
      places(
        { "main.bean": main, "a.bean": "" },
        ...expected.map(() => repeated("a.bean")),
      ),
    ).toEqual(expected);
  });

  it("is on the include of the file loaded later, depth first", () => {
    const files = {
      "main.bean": 'include "x\\\\index.bean"\ninclude "z.bean"\n',
      "x/index.bean": '\ninclude "../z.bean"\n',
      "z.bean": "",
    };
    expect(places(files, repeated("z.bean"))).toEqual(["main.bean:2"]);
    expect(
      places(
        { ...files, "main.bean": 'include "z.bean"\ninclude "x/*.bean"\n' },
        repeated("z.bean"),
      ),
    ).toEqual(["x/index.bean:2"]);
  });

  // The engine reads a folder's own `[` as written where no pattern is.
  it("is found in a folder with a bracket in its name", () => {
    expect(
      places(
        {
          "main.bean": 'include "*/index.bean"\n',
          "e [1]/index.bean": 'include "x.bean"\ninclude "x.bean"\n',
          "e [1]/x.bean": "",
        },
        repeated("e [1]/x.bean"),
      ),
    ).toEqual(["e [1]/index.bean:2"]);
  });

  it("is not on an include that makes a cycle, an error of its own", () => {
    const cycle = error(
      'Duplicate filename parsed: "a.bean" (include cycle: main.bean -> a.bean -> a.bean)',
      "a.bean",
      1,
    );
    const files = {
      "main.bean": 'include "a.bean"\n\ninclude "a.bean"\n',
      "a.bean": 'include "a.bean"\n',
    };
    expect(places(files, cycle, repeated("a.bean"))).toEqual([
      "a.bean:1",
      "main.bean:3",
    ]);
  });
});

describe("a plugin that cannot run", () => {
  it("is on its line, in an included file too", () => {
    expect(
      places(
        {
          "main.bean":
            '; plugin "my.own"\nplugin "auto_accounts"\nplugin "zerosums"\ninclude "p.bean"\n',
          "p.bean": '\nplugin "my.own" "{}"\nplugin "b.wasm"\n',
          "unused.bean": 'plugin "my.own"\n',
        },
        missing("zerosums"),
        foreign("my.own"),
        foreign("b.wasm", "WASM"),
      ),
    ).toEqual(["main.bean:3", "p.bean:2", "p.bean:3"]);
  });

  it("is on each line of one file, and not on one an earlier file has alike", () => {
    expect(
      places(
        {
          "main.bean":
            'include "p.bean"\nplugin "my.own"\nplugin "my.own"\nplugin "my.own" "a"\n',
          "p.bean": 'plugin "my.own" "a"\nplugin "my.own" "b"\n',
        },
        ...Array.from({ length: 4 }, () => foreign("my.own")),
      ),
    ).toEqual(["main.bean:2", "main.bean:3", "main.bean:4", "p.bean:2"]);
  });

  it("does not tell the user of a hosted ledger to install one", () => {
    const [own, known] = withErrorPlaces(
      [foreign("my.own"), missing("zerosums")],
      { "main.bean": "" },
      "main.bean",
    );
    expect(own!.message).toBe(
      'Plugin "my.own" is not one Beancount.io can run, so it was skipped: check its name or remove the line.',
    );
    expect(known).toEqual(missing("zerosums"));
  });
});

describe("a posting check_closing finds not closed", () => {
  const sale = (day: string, posting: string, mark = "closing: TRUE") =>
    `${day} * "Sell"\n  Assets:Bank  5 USD\n${posting}\n    note: "x"\n    ${mark}\n`;
  const ACME = "  Assets:Broker  -3 ACME {} @ 5 USD";

  it.each([
    ["with an amount", ACME],
    ["with a flag and an expression", "  ! Assets:Broker  (-1 - 2) ACME"],
    ["with its amount left out", "  Assets:Broker"],
  ])("is on that posting, %s", (_, posting) => {
    expect(
      places({ "main.bean": sale("2026-01-02", posting) }, notClosed("2")),
    ).toEqual(["main.bean:3"]);
  });

  it("takes one mark over two lots, and another account's, for what they are", () => {
    const files = {
      "main.bean":
        sale("2026-01-02", "  Assets:Broker:Sub  -3 ACME") +
        sale("2026-01-02", "  Assets:Broker  -3 OTHER") +
        sale("2026-01-02", ACME),
    };
    expect(places(files, notClosed("2"), notClosed("2"))).toEqual([
      "main.bean:13",
      "main.bean:13",
    ]);
  });

  // The entries a Fava plugin hands on are checked again, with no file left.
  it("is found beside a Fava plugin, where the error has no file", () => {
    expect(
      places(
        { "main.bean": sale("2026-01-02", ACME) },
        error("Balance failed for Assets:Broker: expected 0 ACME, got 2 ACME"),
      ),
    ).toEqual(["main.bean:3"]);
  });

  // The engine has them by day.
  it("pairs several by day, whatever their order in the files", () => {
    const files = {
      "main.bean": `include "a.bean"\n${sale("2026-03-02", ACME)}`,
      "a.bean": sale("2026-10-02", ACME) + sale("2026/2/2", ACME),
    };
    expect(
      places(files, notClosed("6"), notClosed("4"), notClosed("1")),
    ).toEqual(["a.bean:8", "main.bean:4", "a.bean:3"]);
  });

  it("has no file where the error may be of either of two", () => {
    const two = {
      "main.bean": sale("2026-01-02", ACME) + sale("2026-02-02", ACME),
    };
    expect(places(two, notClosed("2"))).toEqual([null]);
  });

  it.each(["FALSE", "NULL", "0", '""'])("reads no mark in %s", (value) => {
    const files = {
      "main.bean":
        sale("2026-01-02", ACME, `closing: ${value}`) +
        sale("2026-02-02", ACME) +
        sale("2026-03-02", ACME, "; closing: TRUE"),
    };
    expect(places(files, notClosed("2"))).toEqual(["main.bean:8"]);
  });
});

describe("every other error", () => {
  it("names a file of the ledger or none", () => {
    expect(
      places(
        { "main.bean": "" },
        error("a", "main.bean", 4),
        error("b", "<check_option_expiry>", 0),
        error("c", "__plugin_transformed__.bean", 2),
        error("d"),
        notClosed("2"),
        repeated("gone.bean"),
      ),
    ).toEqual(["main.bean:4", null, null, null, null, null]);
  });

  it("costs a ledger without one of these nothing", () => {
    const unread: FileMap = new Proxy(
      { "main.bean": "" },
      {
        get: () => {
          throw new Error("the sources were read");
        },
      },
    );
    const errors = [
      error("Account Assets:Bank is not opened", "main.bean", 4),
      error('Plugin "x" failed'),
    ];
    expect(withErrorPlaces(errors, unread, "main.bean")).toEqual(errors);
    expect(() =>
      withErrorPlaces([...errors, missing("x")], unread, "main.bean"),
    ).toThrow("the sources were read");
  });
});
