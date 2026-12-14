import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { errorsHiddenByUnusedPads, withoutPads } from "../pad-recheck";
import { grown, SCALE } from "./growth";

/** The errors a re-check adds. */
const added = async (...args: Parameters<typeof errorsHiddenByUnusedPads>) =>
  (await errorsHiddenByUnusedPads(...args)).added;

/**
 * w21/675, w21/676: a pad that was not needed (or was dropped as within
 * tolerance) still hid a later failing balance from rustledger's checks. The
 * engine is scripted here (WASM-free); the live run is in the commit notes.
 */
const MAIN = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  100.00 USD
2026-02-04 balance Assets:Cash  100.00 USD
`;
const pad: DirectiveJson = {
  type: "pad",
  date: "2026-02-01",
  account: "Assets:Cash",
  source_account: "Equity:Open",
};
const padding: DirectiveJson = {
  type: "transaction",
  date: "2026-02-01",
  flag: "P",
  narration: "(Padding)",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Cash", units: { number: "10.00", currency: "USD" } },
    { account: "Equity:Open", units: { number: "-10.00", currency: "USD" } },
  ],
};
const failed: BeancountError = {
  message: "Balance failed for Assets:Cash: expected 100.00 USD, got 90.00 USD",
  code: "E2001",
  phase: "validate",
  hint: null,
  file: "main.bean",
  line: 4,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
};

describe("errorsHiddenByUnusedPads", () => {
  it("reports the unused pad and the later failure it hid", async () => {
    const seen: string[] = [];
    const errors = await added(
      [pad],
      [],
      { "main.bean": MAIN },
      [],
      async (files) => {
        seen.push(files["main.bean"]);
        return [failed];
      },
    );
    expect(errors.map((e) => [e.code, e.line])).toEqual([
      ["E2003", 2],
      ["E2001", 4],
    ]);
    // Checked again with the pad blanked and every line number kept.
    expect(seen[0].split("\n")).toHaveLength(MAIN.split("\n").length);
    expect(seen[0].split("\n")[1]).toBe("");
    expect(seen[0].split("\n")[3]).toContain("2026-02-04 balance");
  });

  it("does not repeat an error the first run already had", async () => {
    const errors = await added(
      [pad],
      [],
      { "main.bean": MAIN },
      [
        {
          ...failed,
          message: "Unused Pad entry",
          code: "E2003",
          line: 2,
        },
        failed,
      ],
      async () => [failed],
    );
    expect(errors).toEqual([]);
  });

  it("leaves a pad that padded alone, and never re-parses for it", async () => {
    const reparse = jest.fn(async () => []);
    const errors = await added(
      [pad],
      [padding],
      { "main.bean": MAIN },
      [],
      reparse,
    );
    expect(errors).toEqual([]);
    expect(reparse).not.toHaveBeenCalled();
  });

  it("takes only balance failures from the second run", async () => {
    const errors = await added(
      [pad],
      [],
      { "main.bean": MAIN },
      [],
      async () => [{ ...failed, code: "E1001", message: "Account not open" }],
    );
    expect(errors.map((e) => e.code)).toEqual(["E2003"]);
  });

  // w21/676: padding within the balance's `~` tolerance is dropped (w21/135), so
  // the pad is unused, and the next balance reads the unpadded 98.00.
  it("reports the failure after a padding dropped as within tolerance", async () => {
    const source = `2026-01-01 open Assets:Cash
2026-01-31 pad Assets:Cash Equity:Open
2026-02-01 balance Assets:Cash  100.00 ~ 5.00 USD
2026-03-01 balance Assets:Cash  100.00 USD
`;
    const later = {
      ...failed,
      message:
        "Balance failed for Assets:Cash: expected 100.00 USD, got 98.00 USD",
      line: 4,
    };
    const errors = await added(
      [{ ...pad, date: "2026-01-31" }],
      [],
      { "main.bean": source },
      [],
      async () => [later],
    );
    expect(errors.map((e) => [e.code, e.line, e.message])).toEqual([
      ["E2003", 2, "Unused Pad entry"],
      ["E2001", 4, later.message],
    ]);
  });

  // w21/704: in a ledger with amortize_over the first run validated the
  // plugin's transformed stream; the blanked source has none of its copies, so
  // the engine re-checks that stream instead and needs to know which pads to
  // leave out of it.
  it("hands the second run the unused pads themselves", async () => {
    const used: DirectiveJson = { ...pad, date: "2026-01-15" };
    const usedPadding: DirectiveJson = { ...padding, date: "2026-01-15" };
    const seen: (readonly DirectiveJson[])[] = [];
    await added(
      [used, pad],
      [usedPadding],
      { "main.bean": MAIN },
      [],
      async (_files, unused) => {
        seen.push(unused);
        return [];
      },
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toHaveLength(1);
    expect(seen[0][0]).toBe(pad);
  });

  // w21/705: the pad filled USD, so it counted as used and its account's later
  // EUR balance was never checked on its own, as Beancount checks it.
  describe("a pad that filled another currency", () => {
    const source = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  100.00 USD
2026-02-02 balance Assets:Cash  50.00 EUR
2026-02-04 balance Assets:Cash  50.00 EUR ; after the spend
2026-02-05 balance Equity:Open  -100.00 USD
`;
    const balance = (
      date: string,
      account: string,
      number: string,
      currency: string,
    ): DirectiveJson => ({
      type: "balance",
      date,
      account,
      amount: { number, currency },
    });
    const usdPadding: DirectiveJson = {
      ...padding,
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "100.00", currency: "USD" },
        },
        {
          account: "Equity:Open",
          units: { number: "-100.00", currency: "USD" },
        },
      ],
    };
    const at = (line: number, message: string): BeancountError => ({
      ...failed,
      line,
      message,
    });
    const eur = at(5, "Balance failed for Assets:Cash: expected 50.00 EUR");
    const usd = at(3, "Balance failed for Assets:Cash: expected 100.00 USD");

    it("re-checks its account's other currency with its own padding in place", async () => {
      const seen: { lines: string[]; removed: unknown; standIns: unknown }[] =
        [];
      const errors = await added(
        [
          pad,
          balance("2026-02-02", "Assets:Cash", "100.00", "USD"),
          balance("2026-02-02", "Assets:Cash", "50.00", "EUR"),
          balance("2026-02-04", "Assets:Cash", "50.00", "EUR"),
        ],
        [usdPadding],
        { "main.bean": source },
        [],
        async (files, removed, standIns) => {
          seen.push({
            lines: files["main.bean"].split("\n"),
            removed,
            standIns,
          });
          return [eur];
        },
      );
      // Not reported unused: it was used, for USD.
      expect(errors).toEqual([eur]);
      expect(seen[0].removed).toEqual([pad]);
      expect(seen[0].standIns).toEqual([usdPadding]);
      // The pad's line is blank, every line keeps its number, and the padding
      // it added stands after them.
      const { lines } = seen[0];
      expect(lines[1]).toBe("");
      expect(lines[4]).toContain("2026-02-04 balance");
      expect(lines.slice(7).join("\n")).toMatch(
        /^2026-02-01 \* "\(Padding\)"\n\s+Assets:Cash\s+100\.00 USD\n\s+Equity:Open\s+-100\.00 USD/,
      );
    });

    // w21/720: the second pad was unused and hid the 04-02 failure; blanking
    // the first, used one dropped its USD padding, and the filter for what that
    // caused dropped the hidden failure too.
    it("reports a failure an unused pad hid in the currency another pad filled", async () => {
      const twoPads = `2024-01-01 open Assets:Cash
2024-01-02 pad Assets:Cash Equity:Open
2024-01-03 balance Assets:Cash  100 USD
2024-01-04 balance Assets:Cash  50 EUR
2024-03-01 pad Assets:Cash Equity:Open
2024-03-02 balance Assets:Cash  100 USD
2024-04-02 balance Assets:Cash  100 USD
`;
      const first: DirectiveJson = { ...pad, date: "2024-01-02" };
      const second: DirectiveJson = { ...pad, date: "2024-03-01" };
      const later = at(
        7,
        "Balance failed for Assets:Cash: expected 100 USD, got 70 USD",
      );
      const errors = await added(
        [
          first,
          balance("2024-01-03", "Assets:Cash", "100", "USD"),
          balance("2024-01-04", "Assets:Cash", "50", "EUR"),
          second,
          balance("2024-03-02", "Assets:Cash", "100", "USD"),
          balance("2024-04-02", "Assets:Cash", "100", "USD"),
        ],
        [{ ...usdPadding, date: "2024-01-02" }],
        { "main.bean": twoPads },
        [],
        async (_files, removed) => {
          expect(removed).toEqual([second, first]);
          return [later];
        },
      );
      expect(errors.map((e) => [e.code, e.line])).toEqual([
        ["E2003", 5],
        ["E2001", 7],
      ]);
    });

    it("is not re-checked when the account asserts only what it filled", async () => {
      const reparse = jest.fn(async () => [usd]);
      const errors = await added(
        [
          pad,
          balance("2026-02-02", "Assets:Cash", "100.00", "USD"),
          balance("2026-02-09", "Assets:Cash", "100.00", "USD"),
          // Another account's EUR does not count.
          balance("2026-02-04", "Assets:Other", "5.00", "EUR"),
        ],
        [usdPadding],
        { "main.bean": source },
        [],
        reparse,
      );
      expect(errors).toEqual([]);
      expect(reparse).not.toHaveBeenCalled();
    });
  });

  // w21/706: rustledger reports "Multiple pad directives" on the pad after an
  // unused one, which Beancount never does; it goes once the unused pad does.
  describe("Multiple pad directives", () => {
    const twoPads = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  100.00 USD
2026-03-01 pad Assets:Cash Equity:Open
2026-03-02 balance Assets:Cash  120.00 USD
`;
    const multiple: BeancountError = {
      ...failed,
      code: "E2004",
      message:
        "Multiple pad directives for Assets:Cash USD before balance assertion",
      line: 4,
    };
    const used: DirectiveJson = { ...pad, date: "2026-03-01" };
    const usedPadding: DirectiveJson = {
      ...padding,
      date: "2026-03-01",
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "20.00", currency: "USD" },
        },
        {
          account: "Equity:Open",
          units: { number: "-20.00", currency: "USD" },
        },
      ],
    };

    it("is cleared when it does not recur without the unused pad", async () => {
      const result = await errorsHiddenByUnusedPads(
        [pad, used],
        [usedPadding],
        { "main.bean": twoPads },
        [multiple],
        async () => [],
      );
      expect(result.cleared).toEqual([multiple]);
      expect(result.added.map((e) => [e.code, e.line])).toEqual([["E2003", 2]]);
    });

    it("stays when it recurs", async () => {
      const result = await errorsHiddenByUnusedPads(
        [pad, used],
        [usedPadding],
        { "main.bean": twoPads },
        [multiple],
        async () => [{ ...multiple }],
      );
      expect(result.cleared).toEqual([]);
    });

    it("stays when nothing was re-checked", async () => {
      const result = await errorsHiddenByUnusedPads(
        [used],
        [usedPadding],
        { "main.bean": twoPads },
        [multiple],
        async () => [],
      );
      expect(result).toEqual({ added: [], cleared: [] });
    });
  });

  // w31-routine/272: twin pads (one day, account and source) share their key and the
  // one padding the engine books for it, so neither read as unused: the E2004
  // stayed and the later failing balance was never checked. bean-check 3.2.3
  // reports every twin but the last unused, and checks every later balance.
  describe("twin pads", () => {
    const twins = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  100.00 USD
2026-02-04 balance Assets:Cash  110.00 USD
`;
    const first: DirectiveJson = { ...pad };
    const second: DirectiveJson = { ...pad };
    const multiple = (line: number, currency = "USD"): BeancountError => ({
      ...failed,
      code: "E2004",
      message: `Multiple pad directives for Assets:Cash ${currency} before balance assertion`,
      line,
    });
    const later: BeancountError = {
      ...failed,
      line: 5,
      message:
        "Balance failed for Assets:Cash: expected 110.00 USD, got 100.00 USD",
    };

    it("reports the earlier twin unused and the failure it hid", async () => {
      const seen: { lines: string[]; removed: readonly DirectiveJson[] }[] = [];
      const result = await errorsHiddenByUnusedPads(
        [first, second],
        [padding],
        { "main.bean": twins },
        [multiple(4)],
        async (files, removed) => {
          seen.push({ lines: files["main.bean"].split("\n"), removed });
          return [later];
        },
      );
      expect(result.added.map((e) => [e.code, e.line])).toEqual([
        ["E2003", 2],
        ["E2001", 5],
      ]);
      expect(result.cleared).toEqual([multiple(4)]);
      // Only the earlier twin goes; the last one stays to pad.
      expect(seen[0].removed).toEqual([first]);
      expect(seen[0].removed[0]).toBe(first);
      expect(seen[0].lines[1]).toBe("");
      expect(seen[0].lines[2]).toBe("2026-02-01 pad Assets:Cash Equity:Open");
    });

    it("reports only the unused twin when no later balance fails, in each currency", async () => {
      const known = [multiple(4), multiple(5, "EUR")];
      const result = await errorsHiddenByUnusedPads(
        [first, second],
        [
          padding,
          {
            ...padding,
            postings: [
              {
                account: "Assets:Cash",
                units: { number: "50", currency: "EUR" },
              },
              {
                account: "Equity:Open",
                units: { number: "-50", currency: "EUR" },
              },
            ],
          },
        ],
        { "main.bean": twins },
        known,
        async () => [],
      );
      expect(result.added.map((e) => [e.code, e.line])).toEqual([["E2003", 2]]);
      expect(result.cleared).toEqual(known);
    });

    it("reports every twin but the last", async () => {
      const third: DirectiveJson = { ...pad };
      const triplets = twins.replace(
        "2026-02-02 balance",
        "2026-02-01 pad Assets:Cash Equity:Open\n2026-02-02 balance",
      );
      const removed: DirectiveJson[] = [];
      const errors = await added(
        [first, second, third],
        [padding],
        { "main.bean": triplets },
        [],
        async (files, gone) => {
          removed.push(...gone);
          expect(files["main.bean"].split("\n").slice(1, 4)).toEqual([
            "",
            "",
            "2026-02-01 pad Assets:Cash Equity:Open",
          ]);
          return [];
        },
      );
      expect(errors.map((e) => [e.code, e.line])).toEqual([
        ["E2003", 2],
        ["E2003", 3],
      ]);
      expect(removed).toEqual([first, second]);
      expect(removed[1]).toBe(second);
    });

    // Stock meets pads by date, then line number whatever the file, so the
    // twin written first stays unused even in a file the engine reads later.
    // The engine's own "Unused Pad entry" on the last twin goes.
    it("keeps the twin on the later line, across files", async () => {
      const files = {
        "main.bean": `include "other.bean"\n2026-01-01 open Assets:Cash\n2026-02-01 pad Assets:Cash Equity:Open\n2026-02-02 balance Assets:Cash  100.00 USD\n`,
        "other.bean": "2026-02-01 pad Assets:Cash Equity:Open\n",
      };
      const engineUnused: BeancountError = {
        ...failed,
        code: "E2003",
        message: "Unused Pad entry",
        line: 3,
      };
      let blanked: Record<string, string> = {};
      const result = await errorsHiddenByUnusedPads(
        [first, second],
        [padding],
        files,
        [engineUnused],
        async (seen) => {
          blanked = seen;
          return [];
        },
      );
      expect(result.added.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", "other.bean", 1],
      ]);
      expect(result.cleared).toEqual([engineUnused]);
      expect(blanked["other.bean"].split("\n")[0]).toBe("");
      expect(blanked["main.bean"]).toBe(files["main.bean"]);
    });

    // w31-routine/331: of twins on the same line of two files stock pads from the
    // one its loader reads later, so the entry point's is unused. The files
    // are read in the engine's load order, not as the file map lists them.
    it("leaves the entry point's twin unused when both sit on one line", async () => {
      const files = {
        "other.bean": ";\n;\n2026-02-01 pad Assets:Cash Equity:Open\n",
        "main.bean": `include "other.bean"\n2026-01-01 open Assets:Cash\n2026-02-01 pad Assets:Cash Equity:Open\n2026-02-02 balance Assets:Cash  100.00 USD\n`,
      };
      const result = await errorsHiddenByUnusedPads(
        [first, second],
        [padding],
        files,
        [],
        async () => [],
        new Set(),
        "main.bean",
      );
      expect(result.added.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", "main.bean", 3],
      ]);
    });

    it("stands the padding in once, for the last twin", async () => {
      const source = `${twins}2026-02-06 balance Assets:Cash  5.00 EUR\n`;
      const standing: (readonly DirectiveJson[])[] = [];
      const removed: (readonly DirectiveJson[])[] = [];
      await added(
        [
          first,
          second,
          {
            type: "balance",
            date: "2026-02-06",
            account: "Assets:Cash",
            amount: { number: "5.00", currency: "EUR" },
          },
        ],
        [padding],
        { "main.bean": source },
        [],
        async (_files, gone, standIns) => {
          removed.push(gone);
          standing.push(standIns);
          return [];
        },
      );
      expect(removed[0]).toEqual([first, second]);
      expect(removed[0][1]).toBe(second);
      expect(standing[0]).toEqual([padding]);
    });

    it("reports both when neither padded", async () => {
      const errors = await added(
        [first, second],
        [],
        { "main.bean": twins },
        [],
        async () => [],
      );
      expect(errors.map((e) => [e.code, e.line])).toEqual([
        ["E2003", 2],
        ["E2003", 3],
      ]);
    });
  });

  // w21/706: every pad re-split every file, so 4000 unused pads took seconds
  // in this step alone, and time that grows with the square of their count.
  it("finds and blanks 4000 unused pads in one pass over the files", async () => {
    const day = (n: number) =>
      new Date(Date.UTC(2000, 0, 1) + n * 86_400_000)
        .toISOString()
        .slice(0, 10);
    /** `count` unused pads, each followed by a balance it was not needed for. */
    const unused = (count: number) => {
      const pads: DirectiveJson[] = [];
      let source = "2000-01-01 open Assets:Cash\n";
      for (let i = 1; i <= count; i += 1) {
        pads.push({ ...pad, date: day(2 * i) });
        source += `${day(2 * i)} pad Assets:Cash Equity:Open\n${day(2 * i + 1)} balance Assets:Cash  100.00 USD\n`;
      }
      const run = { source, blanked: "" };
      const recheck = () =>
        added(pads, [], { "main.bean": source }, [], async (files) => {
          run.blanked = files["main.bean"];
          return [];
        });
      return { run, recheck };
    };
    const [small, full] = [unused(4000 / SCALE), unused(4000)];
    const {
      value: errors,
      ms,
      limit,
    } = await grown(small.recheck, full.recheck);
    expect(ms).toBeLessThan(limit);
    expect(errors).toHaveLength(4000);
    expect(errors[3999].line).toBe(8000);
    const { source, blanked } = full.run;
    expect(blanked.includes(" pad ")).toBe(false);
    expect(blanked.split("\n")).toHaveLength(source.split("\n").length);
  });

  // w31-routine/014: rustledger fills a pad's balance in the pass that checks it, so a
  // balance its padding moves after that check passed. bean-check 3.2.3:
  // "Balance failed for 'Assets:A': expected 100 USD != accumulated 0 USD".
  describe("a padding that moves a balance rustledger checked without it", () => {
    const balance = (
      date: string,
      account: string,
      number: string,
    ): DirectiveJson => ({
      type: "balance",
      date,
      account,
      amount: { number, currency: "USD" },
    });
    const padOf = (
      account: string,
      source: string,
      date = "2026-09-03",
    ): DirectiveJson => ({
      type: "pad",
      date,
      account,
      source_account: source,
    });
    const paddingOf = (
      account: string,
      source: string,
      number: string,
      date = "2026-09-03",
    ): DirectiveJson => ({
      ...padding,
      date,
      postings: [
        { account, units: { number, currency: "USD" } },
        { account: source, units: { number: `-${number}`, currency: "USD" } },
      ],
    });
    const at = (line: number, account: string, got: string) => ({
      ...failed,
      line,
      message: `Balance failed for ${account}: expected 100 USD, got ${got} USD`,
    });

    it("re-checks a pad from its own account with its padding in place", async () => {
      const source = `2026-09-01 open Assets:A USD
2026-09-03 pad Assets:A Assets:A
2026-09-04 balance Assets:A 100 USD
`;
      const self = padOf("Assets:A", "Assets:A");
      const selfPadding = paddingOf("Assets:A", "Assets:A", "100");
      const seen: { lines: string[]; removed: unknown; standIns: unknown }[] =
        [];
      const errors = await added(
        [self, balance("2026-09-04", "Assets:A", "100")],
        [selfPadding],
        { "main.bean": source },
        [],
        async (files, removed, standIns) => {
          seen.push({
            lines: files["main.bean"].split("\n"),
            removed,
            standIns,
          });
          return [at(3, "Assets:A", "0")];
        },
      );
      // Used, so not reported unused: the balance it could not fill fails.
      expect(errors.map((e) => [e.code, e.line])).toEqual([["E2001", 3]]);
      expect(seen).toHaveLength(1);
      expect(seen[0].removed).toEqual([self]);
      expect(seen[0].standIns).toEqual([selfPadding]);
      expect(seen[0].lines[1]).toBe("");
      expect(seen[0].lines.slice(4).join("\n")).toMatch(
        /^2026-09-03 \* "\(Padding\)"\n\s+Assets:A\s+100 USD\n\s+Assets:A\s+-100 USD/,
      );
    });

    it("re-checks a pad from a child of its account", async () => {
      const reparse = jest.fn(async () => [at(4, "Assets:A", "0")]);
      const errors = await added(
        [
          padOf("Assets:A", "Assets:A:Sub"),
          balance("2026-09-04", "Assets:A", "100"),
        ],
        [paddingOf("Assets:A", "Assets:A:Sub", "100")],
        { "main.bean": "x\nx\n2026-09-03 pad Assets:A Assets:A:Sub\n" },
        [],
        reparse,
      );
      expect(reparse).toHaveBeenCalledTimes(1);
      expect(errors.map((e) => [e.code, e.line])).toEqual([["E2001", 4]]);
    });

    // The second pad is filled on B's balance, after A's was checked, and
    // posts into A on a day before it. Every used pad stands in for the
    // second run, or the engine would pad A again around the stand-in.
    it("re-checks every used pad when a later-filled pad posts into a checked account", async () => {
      const source = `2026-09-01 open Assets:A USD
2026-09-03 pad Assets:A Equity:Open
2026-09-03 pad Assets:B Assets:A
2026-09-04 balance Assets:A 100 USD
2026-09-04 balance Assets:B 50 USD
`;
      const first = padOf("Assets:A", "Equity:Open");
      const second = padOf("Assets:B", "Assets:A");
      let removed: readonly DirectiveJson[] = [];
      const errors = await added(
        [
          first,
          second,
          balance("2026-09-04", "Assets:A", "100"),
          balance("2026-09-04", "Assets:B", "50"),
        ],
        [
          paddingOf("Assets:A", "Equity:Open", "100"),
          paddingOf("Assets:B", "Assets:A", "50"),
        ],
        { "main.bean": source },
        [],
        async (_files, gone) => {
          removed = gone;
          return [at(4, "Assets:A", "50")];
        },
      );
      expect(removed).toEqual([first, second]);
      expect(errors.map((e) => [e.code, e.line])).toEqual([["E2001", 4]]);
    });

    it("re-checks a parent's balance dated between a padding and its own", async () => {
      const reparse = jest.fn(async () => []);
      await added(
        [
          padOf("Assets:A:Sub", "Equity:Open"),
          balance("2026-09-04", "Assets:A", "0"),
          balance("2026-09-05", "Assets:A:Sub", "100"),
        ],
        [paddingOf("Assets:A:Sub", "Equity:Open", "100")],
        { "main.bean": "x\nx\n2026-09-03 pad Assets:A:Sub Equity:Open\n" },
        [],
        reparse,
      );
      expect(reparse).toHaveBeenCalledTimes(1);
    });

    it("leaves padding whose balances all came after it", async () => {
      const reparse = jest.fn(async () => []);
      const errors = await added(
        [
          // A pad from the parent fills only the child's balance.
          padOf("Assets:A:Sub", "Assets:A"),
          // The same day's balance is checked before that day's padding.
          balance("2026-09-03", "Assets:A", "0"),
          balance("2026-09-04", "Assets:A:Sub", "100"),
          // After the balance that set the padding, the engine sums it.
          balance("2026-09-05", "Assets:A", "0"),
          padOf("Assets:Cash", "Equity:Open", "2026-09-05"),
          balance("2026-09-06", "Assets:Cash", "100"),
          balance("2026-09-07", "Equity:Open", "-100"),
          balance("2026-10-06", "Assets:Cash", "100"),
        ],
        [
          paddingOf("Assets:A:Sub", "Assets:A", "100"),
          paddingOf("Assets:Cash", "Equity:Open", "100", "2026-09-05"),
        ],
        {
          "main.bean":
            "2026-09-03 pad Assets:A:Sub Assets:A\n2026-09-05 pad Assets:Cash Equity:Open\n",
        },
        [],
        reparse,
      );
      expect(errors).toEqual([]);
      expect(reparse).not.toHaveBeenCalled();
    });
  });

  // w31-routine/273: rustledger checks balances in a pass of its own, which reads pads
  // otherwise than the padding it books. bean-check 3.2.3 checks every balance
  // against the padding it served, as the second run does.
  describe("the second run's balance verdicts", () => {
    const balance = (
      date: string,
      number: string,
      currency = "USD",
    ): DirectiveJson => ({
      type: "balance",
      date,
      account: "Assets:Cash",
      amount: { number, currency },
    });
    const at = (line: number, expected: string, got: string) => ({
      ...failed,
      line,
      message: `Balance failed for Assets:Cash: expected ${expected}, got ${got}`,
    });

    // The engine went on padding after the unused pad, so the 02-04 balance
    // read 50.00 USD; without the pad it reads 0, as in stock.
    it("replaces a failure the first run read with padding it never booked", async () => {
      const source = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  0.00 USD
2026-02-03 balance Assets:Cash  50.00 USD
2026-02-04 balance Assets:Cash  30.00 USD
`;
      const firstRun = at(5, "30.00 USD", "50.00 USD");
      const result = await errorsHiddenByUnusedPads(
        [
          pad,
          balance("2026-02-02", "0.00"),
          balance("2026-02-03", "50.00"),
          balance("2026-02-04", "30.00"),
        ],
        [],
        { "main.bean": source },
        [firstRun],
        async () => [at(4, "50.00 USD", "0 USD"), at(5, "30.00 USD", "0 USD")],
      );
      expect(result.added.map((e) => [e.code, e.line, e.message])).toEqual([
        ["E2003", 2, "Unused Pad entry"],
        ["E2001", 4, at(4, "50.00 USD", "0 USD").message],
        ["E2001", 5, at(5, "30.00 USD", "0 USD").message],
      ]);
      expect(result.cleared).toEqual([firstRun]);
    });

    // The engine's checks closed the pad at the second USD balance; its
    // padding, as stock's, fills the first EUR balance after it.
    it("re-checks a pad whose padding fills two currencies with that padding in place", async () => {
      const source = `2026-01-01 open Assets:Cash
2026-02-01 pad Assets:Cash Equity:Open
2026-02-02 balance Assets:Cash  10.00 USD
2026-02-03 balance Assets:Cash  10.00 USD
2026-02-04 balance Assets:Cash  50.00 EUR
`;
      const eurPadding: DirectiveJson = {
        ...padding,
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "50.00", currency: "EUR" },
          },
          {
            account: "Equity:Open",
            units: { number: "-50.00", currency: "EUR" },
          },
        ],
      };
      const firstRun = at(5, "50.00 EUR", "0 EUR");
      const seen: { removed: unknown; standIns: unknown }[] = [];
      const result = await errorsHiddenByUnusedPads(
        [
          pad,
          balance("2026-02-02", "10.00"),
          balance("2026-02-03", "10.00"),
          balance("2026-02-04", "50.00", "EUR"),
        ],
        [padding, eurPadding],
        { "main.bean": source },
        [firstRun],
        async (_files, removed, standIns) => {
          seen.push({ removed, standIns });
          return [];
        },
      );
      expect(seen).toEqual([
        { removed: [pad], standIns: [padding, eurPadding] },
      ]);
      expect(result).toEqual({ added: [], cleared: [firstRun] });
    });

    it("keeps a failure the second run repeats", async () => {
      const result = await errorsHiddenByUnusedPads(
        [pad],
        [],
        { "main.bean": MAIN },
        [failed],
        async () => [{ ...failed }],
      );
      expect(result.cleared).toEqual([]);
    });

    it("keeps the first run's verdicts when the second run cannot run", async () => {
      const multiple: BeancountError = {
        ...failed,
        code: "E2004",
        message:
          "Multiple pad directives for Assets:Cash USD before balance assertion",
        line: 3,
      };
      const result = await errorsHiddenByUnusedPads(
        [pad],
        [],
        { "main.bean": MAIN },
        [failed, multiple],
        async () => null,
      );
      expect(result.added.map((e) => [e.code, e.line])).toEqual([["E2003", 2]]);
      expect(result.cleared).toEqual([]);
    });

    // The engine reported the pad that filled the 02-02 balance unused; its
    // padding is served, so it was used.
    it("clears the engine's Unused Pad entry on a pad whose padding is served", async () => {
      const engineUnused: BeancountError = {
        ...failed,
        code: "E2003",
        message: "Unused Pad entry",
        line: 2,
      };
      const reparse = jest.fn(async () => []);
      const result = await errorsHiddenByUnusedPads(
        [pad, balance("2026-02-02", "100.00")],
        [padding],
        { "main.bean": MAIN },
        [engineUnused],
        reparse,
      );
      expect(result).toEqual({ added: [], cleared: [engineUnused] });
      expect(reparse).not.toHaveBeenCalled();
    });
  });

  // w31-routine/313: the engine skipped a pad into an account currency_accounts opens,
  // reading the account as never opened, so its balance failed without the
  // padding it served. bean-check 3.2.3 pads it and reads the balance clean.
  describe("a pad naming an account the engine read as never opened", () => {
    const USD = "Equity:CurrencyAccounts:USD";
    const source = `2026-01-01 open Expenses:Fx
2026-03-04 pad ${USD} Expenses:Fx
2026-03-05 balance ${USD} 120.00 USD
`;
    const fxPad: DirectiveJson = {
      type: "pad",
      date: "2026-03-04",
      account: USD,
      source_account: "Expenses:Fx",
    };
    const fxPadding: DirectiveJson = {
      ...padding,
      date: "2026-03-04",
      postings: [
        { account: USD, units: { number: "10.00", currency: "USD" } },
        {
          account: "Expenses:Fx",
          units: { number: "-10.00", currency: "USD" },
        },
      ],
    };
    const balance: DirectiveJson = {
      type: "balance",
      date: "2026-03-05",
      account: USD,
      amount: { number: "120.00", currency: "USD" },
    };
    const firstRun: BeancountError = {
      ...failed,
      line: 3,
      message: `Balance failed for ${USD}: expected 120.00 USD, got 110.00 USD`,
    };

    it("re-checks its balance with the padding in place", async () => {
      const seen: { text: string; standIns: unknown }[] = [];
      const result = await errorsHiddenByUnusedPads(
        [fxPad, balance],
        [fxPadding],
        { "main.bean": source },
        [firstRun],
        async (files, _removed, standIns) => {
          seen.push({ text: files["main.bean"], standIns });
          return [];
        },
        new Set([USD]),
      );
      expect(seen).toHaveLength(1);
      expect(seen[0]!.standIns).toEqual([fxPadding]);
      expect(seen[0]!.text.split("\n")[1]).toBe("");
      expect(result).toEqual({ added: [], cleared: [firstRun] });
    });

    it("names the source account too", async () => {
      const reparse = jest.fn(async () => []);
      await errorsHiddenByUnusedPads(
        [fxPad, balance],
        [fxPadding],
        { "main.bean": source },
        [firstRun],
        reparse,
        new Set(["Expenses:Fx"]),
      );
      expect(reparse).toHaveBeenCalledTimes(1);
    });

    it("is left alone when the engine read the account opened", async () => {
      const reparse = jest.fn(async () => []);
      const result = await errorsHiddenByUnusedPads(
        [fxPad, balance],
        [fxPadding],
        { "main.bean": source },
        [firstRun],
        reparse,
      );
      expect(reparse).not.toHaveBeenCalled();
      expect(result).toEqual({ added: [], cleared: [] });
    });
  });

  // w31-routine/563: unused indented, recovered, and BOM-prefixed pads must
  // be located and blanked before reparsing so hidden balance failures surface
  // at the unpadded total instead of keeping the pad's adjustment.
  describe("non-column-0 unused pads (w31-routine/563)", () => {
    it.each([
      [
        "space-indented pad",
        [
          "2026-01-01 open Assets:Cash",
          "",
          "  2026-02-01 pad Assets:Cash Equity:Open",
          "2026-02-02 balance Assets:Cash  100.00 USD",
          "2026-02-04 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
        3,
      ],
      [
        "slash-recovered pad",
        [
          "2026-01-01 open Assets:Cash",
          "// 2026-02-01 pad Assets:Cash Equity:Open",
          "2026-02-02 balance Assets:Cash  100.00 USD",
          "2026-02-04 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
        2,
      ],
      [
        "BOM-prefixed pad",
        [
          "\uFEFF2026-02-01 pad Assets:Cash Equity:Open",
          "2026-01-01 open Assets:Cash",
          "2026-02-02 balance Assets:Cash  100.00 USD",
          "2026-02-04 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
        1,
      ],
    ])(
      "locates and blanks an unused %s before reparsing",
      async (_, source, line) => {
        const seen: string[] = [];
        const errors = await added(
          [pad],
          [],
          { "main.bean": source },
          [],
          async (files) => {
            seen.push(files["main.bean"]!);
            return [failed];
          },
        );
        expect(seen).toHaveLength(1);
        expect(seen[0]!.split("\n")[line - 1]).toBe("");
        expect(errors.map((e) => [e.code, e.file, e.line])).toEqual([
          ["E2003", "main.bean", line],
          ["E2001", "main.bean", 4],
        ]);
      },
    );

    it("keeps a directive dropped by an indented pad blanked when reparsing", async () => {
      const source = [
        "2026-01-01 open Assets:Cash",
        '2026-01-31 * "dropped"',
        "  Assets:Cash  50.00 USD",
        "  Equity:Open",
        "  2026-02-01 pad Assets:Cash Equity:Open",
        "2026-02-04 balance Assets:Cash  100.00 USD",
        "",
      ].join("\n");
      const seen: string[] = [];
      const errors = await added(
        [pad],
        [],
        { "main.bean": source },
        [],
        async (files) => {
          seen.push(files["main.bean"]!);
          return [failed];
        },
      );
      expect(seen).toHaveLength(1);
      expect(
        seen[0]!
          .split("\n")
          .slice(1, 5)
          .map((line) => line.trim()),
      ).toEqual(["", "", "", ""]);
      expect(errors.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", "main.bean", 5],
        ["E2001", "main.bean", 4],
      ]);
    });
  });
});

// w31-routine/371: a raw-mode balance step with no pad step before it checks the
// ledger as it is written, with no padding.
describe("withoutPads", () => {
  it("blanks every pad in every file, keeping each other line", () => {
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash",
        "2026-02-01 pad Assets:Cash Equity:Open",
        '  note: "filled"',
        "2026/02/03\tpad Assets:Cash Equity:Open",
        '2026-02-04 note Assets:Cash "pad Assets:Cash"',
        'include "other.bean"',
      ].join("\n"),
      "other.bean": "2026-03-01 pad Assets:Cash Equity:Open\n",
    };
    expect(withoutPads(files)).toEqual({
      "main.bean": [
        "2026-01-01 open Assets:Cash",
        "",
        "",
        "",
        '2026-02-04 note Assets:Cash "pad Assets:Cash"',
        'include "other.bean"',
      ].join("\n"),
      "other.bean": "\n",
    });
  });

  it("is undefined when no file writes a pad", () => {
    expect(
      withoutPads({ "main.bean": "2026-01-01 open Assets:Cash\n" }),
    ).toBeUndefined();
  });

  // w31-routine/563: indented, recovered, BOM-prefixed, and date-glued pads
  // are blanked just like column-0 pads.
  it("blanks indented, recovered, BOM-prefixed, and date-glued pads (w31-routine/563)", () => {
    const files = {
      "main.bean": [
        "\uFEFF2026-02-01 pad Assets:Cash Equity:Open",
        "2026-01-01 open Assets:Cash",
        "",
        "  2026-02-02 pad Assets:Cash Equity:Open",
        "// 2026-02-03 pad Assets:Cash Equity:Open",
        "2026-02-04pad Assets:Cash Equity:Open",
        "2026-02-05 balance Assets:Cash  100.00 USD",
        "",
      ].join("\n"),
    };
    expect(withoutPads(files)).toEqual({
      "main.bean": [
        "",
        "2026-01-01 open Assets:Cash",
        "",
        "",
        "",
        "",
        "2026-02-05 balance Assets:Cash  100.00 USD",
        "",
      ].join("\n"),
    });
  });
});
