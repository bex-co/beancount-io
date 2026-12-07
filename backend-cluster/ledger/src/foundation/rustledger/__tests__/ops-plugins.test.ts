import type { BeancountError } from "@rustledger/wasm";
import {
  opsSteps,
  withoutSkippedSteps,
  withUnpaddedBalanceVerdicts,
} from "../ops-plugins";

const RAW = 'option "plugin_processing_mode" "raw"';
const steps = (...lines: string[]) =>
  opsSteps({ "main.bean": lines.join("\n"), "x.bean": "" }, "main.bean");

// w31-routine/371: raw mode runs only the plugins a ledger declares, Beancount's own
// `beancount.ops` steps among them.
describe("opsSteps", () => {
  it("runs every step in the default mode, whatever the ledger names", () => {
    const every = {
      documents: true,
      pad: true,
      balance: true,
      unpaddedBalances: false,
    };
    expect(steps()).toEqual(every);
    expect(
      steps('plugin "beancount.ops.balance"', 'plugin "beancount.ops.pad"'),
    ).toEqual(every);
  });

  it("runs no step in raw mode unless the ledger names it", () => {
    expect(steps(RAW)).toEqual({
      documents: false,
      pad: false,
      balance: false,
      unpaddedBalances: false,
    });
    expect(steps(RAW, 'plugin "beancount.ops.documents"')).toEqual({
      documents: true,
      pad: false,
      balance: false,
      unpaddedBalances: false,
    });
    expect(steps(RAW, 'plugin "beancount.ops.pad"')).toEqual({
      documents: false,
      pad: true,
      balance: false,
      unpaddedBalances: false,
    });
  });

  it("checks balances before padding unless the pad step is named above", () => {
    expect(
      steps(
        RAW,
        'plugin "beancount.ops.pad"',
        'plugin "beancount.ops.balance"',
      ),
    ).toMatchObject({ pad: true, balance: true, unpaddedBalances: false });
    expect(
      steps(
        RAW,
        'plugin "beancount.ops.balance"',
        'plugin "beancount.ops.pad"',
      ),
    ).toMatchObject({ pad: true, balance: true, unpaddedBalances: true });
    expect(steps(RAW, 'plugin "beancount.ops.balance"')).toMatchObject({
      pad: false,
      balance: true,
      unpaddedBalances: true,
    });
  });

  it("runs no step named with a config, nor one an included file names", () => {
    expect(steps(RAW, 'plugin "beancount.ops.pad" "x"')).toMatchObject({
      pad: false,
    });
    expect(
      opsSteps(
        { "main.bean": RAW, "x.bean": 'plugin "beancount.ops.pad"' },
        "main.bean",
      ),
    ).toMatchObject({ pad: false });
    expect(steps(RAW, '; plugin "beancount.ops.pad"')).toMatchObject({
      pad: false,
    });
  });
});

const coded = (code: string, line = 1): BeancountError => ({
  message: code,
  code,
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});
const codes = (errors: readonly BeancountError[]) =>
  errors.map((error) => `${error.code}:${error.line}`);

describe("withoutSkippedSteps", () => {
  const errors = ["E2001", "E2002", "E2003", "E2004", "E1001", "E7002"].map(
    (code) => coded(code),
  );
  const only = (pad: boolean, balance: boolean) =>
    codes(
      withoutSkippedSteps(errors, {
        documents: false,
        pad,
        balance,
        unpaddedBalances: false,
      }),
    );

  it("drops the errors of each step that does not run, and only those", () => {
    expect(only(false, false)).toEqual(["E1001:1", "E7002:1"]);
    expect(only(true, false)).toEqual([
      "E2003:1",
      "E2004:1",
      "E1001:1",
      "E7002:1",
    ]);
    expect(only(false, true)).toEqual([
      "E2001:1",
      "E2002:1",
      "E1001:1",
      "E7002:1",
    ]);
    expect(only(true, true)).toEqual(codes(errors));
  });
});

describe("withUnpaddedBalanceVerdicts", () => {
  it("takes the balance verdicts of the check without pads, and nothing else", () => {
    expect(
      codes(
        withUnpaddedBalanceVerdicts(
          [coded("E2001", 9), coded("E2003", 4), coded("E1001", 2)],
          [coded("E2001", 5), coded("E2002", 9), coded("E1001", 2)],
        ),
      ),
    ).toEqual(["E2003:4", "E1001:2", "E2001:5", "E2002:9"]);
  });
});
