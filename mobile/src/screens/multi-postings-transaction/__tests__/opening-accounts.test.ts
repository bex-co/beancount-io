/**
 * w23-routine/519: with no open expense account New Transaction opened with one
 * account in both rows, and an amount and Done saved an entry that moved
 * nothing. Runs the real screen, the real rule and the real root names over a
 * ledger the test holds, and brings picks back from the account picker in the
 * order the app does.
 */
import path from "path";
import { closeDatesOf } from "../../../common/account-close-dates";
import { openCurrenciesOf } from "../../../common/account-currencies";
import { getFormatDate } from "../../../common/format-util";
import { getAccountsAndCurrency } from "../../../common/ledger-meta-utils";
import {
  SRC,
  load,
  mount,
  pass,
  react,
  reset,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";

type Account = {
  account: string;
  openedAt?: string;
  closedAt?: string;
  currencies?: string[];
};
type Params = Partial<
  Record<
    | "prefillDate"
    | "prefillPayee"
    | "prefillNarration"
    | "prefillAmount"
    | "prefillCurrency"
    | "prefillSourceAccount"
    | "prefillTargetAccount",
    string
  >
>;

const source = (file: string, modules: Record<string, unknown>) =>
  load(
    path.join(SRC, file),
    {
      react: { ...react, memo: (component: unknown) => component },
      ...modules,
    },
    () => stub,
  );

const ENGLISH = {
  assets: "Assets",
  liabilities: "Liabilities",
  equity: "Equity",
  income: "Income",
  expenses: "Expenses",
};

/** Opens the form on a ledger whose accounts are listed by recent use. */
async function openForm(
  ledger: Account[],
  {
    params = {},
    roots = ENGLISH,
    currencies = "read" as "read" | "waiting" | "failed",
    /** The reads a save dropped, still on their way back. */
    waiting = [] as ("accounts" | "closeDates")[],
  } = {},
) {
  reset();
  const world = { focused: true, currencies, waiting };
  let asked: (string | undefined)[] = [];
  const read = (accounts: Account[]) => ({
    meta: {
      data: { currencies: ["USD"] },
      error: undefined,
      ...getAccountsAndCurrency({
        accounts: accounts.map(({ account }) => account),
        options: {
          name_assets: roots.assets,
          name_liabilities: roots.liabilities,
          name_equity: roots.equity,
          name_income: roots.income,
          name_expenses: roots.expenses,
          operating_currency: ["USD"],
        },
      } as unknown as Parameters<typeof getAccountsAndCurrency>[0]),
    },
    closeDates: closeDatesOf(accounts),
    openCurrencies: openCurrenciesOf(accounts),
  });
  let reads = read(ledger);
  const none = openCurrenciesOf([]);
  const sent: {
    date: string;
    payee: string;
    narration: string;
    postings: { account: string; amount: string }[];
  }[] = [];
  const toasts: string[] = [];
  let pick: ((account: string) => void) | undefined;

  const { useOpeningAccounts } = source(
    "screens/multi-postings-transaction/hooks/use-opening-accounts.ts",
    {
      "@/common/account-close-dates": require("../../../common/account-close-dates"),
      "@/common/account-currencies": require("../../../common/account-currencies"),
      "@/common/account-root": require("../../../common/account-root"),
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => roots,
      },
      "@/common/hooks/use-account-open-currencies": {
        useAccountOpenCurrenciesState: (ledgerId: string | undefined) => {
          asked.push(ledgerId);
          const has = ledgerId !== undefined && world.currencies === "read";
          return {
            openCurrencies: has ? reads.openCurrencies : none,
            settled:
              has || (Boolean(ledgerId) && world.currencies === "failed"),
          };
        },
      },
      "@/screens/multi-postings-transaction/postings-utils": require("../postings-utils"),
    },
  );
  const { MultiPostingsTransactionScreen } = source(
    "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    {
      "react-native": {
        AccessibilityInfo: { announceForAccessibility: () => undefined },
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Header" },
        useIsFocused: () => world.focused,
        useRouter: () => stub,
      },
      "./postings-utils": require("../postings-utils"),
      "./draft-dirty": require("../draft-dirty"),
      "./inline-save-error": require("../inline-save-error"),
      "./payee-seed": require("../payee-seed"),
      "@/common/single-flight": require("../../../common/single-flight"),
      "@/common/theme/spacing": require("../../../common/theme/spacing"),
      "@/common/format-util": require("../../../common/format-util"),
      "@/common/account-close-dates": require("../../../common/account-close-dates"),
      "@/common/clean-free-text": require("../../../common/clean-free-text"),
      "@/common/number-locale": { writesDecimalComma: () => false },
      "@/common/currency-util": require("../../../common/currency-util"),
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "qa/ledger",
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () =>
          world.waiting.includes("accounts")
            ? { accounts: [], currencies: [], loading: true }
            : { ...reads.meta, loading: false },
      },
      // The ledger's own read, which a save keeps.
      "@/common/hooks/use-operating-currency": {
        useOperatingCurrency: () => "EUR",
      },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDatesState: () =>
          world.waiting.includes("closeDates")
            ? { closeDates: closeDatesOf([]), settled: false }
            : { closeDates: reads.closeDates, settled: true },
      },
      "@/common/hooks/use-ledger-write": {
        useLedgerWrite:
          () =>
          async ({ perform }: { perform: () => unknown }) => {
            await perform();
            return { ok: false, message: "Refused" };
          },
      },
      "@/screens/multi-postings-transaction/hooks/use-add-entries-to-remote": {
        useAddEntriesToRemote: () => ({
          mutate: async ({ variables }: any) =>
            sent.push(...variables.entriesInput),
        }),
      },
      "@/screens/multi-postings-transaction/hooks/use-opening-accounts": {
        useOpeningAccounts,
      },
      "@/screens/account-picker-screen/push-account-picker": {
        pushAccountPicker: (
          _router: unknown,
          options: { onSelect: (account: string) => void },
        ) => {
          pick = options.onSelect;
          world.focused = false;
        },
      },
      "@/screens/receipt-capture-screen/receipt-utils": require("../../receipt-capture-screen/receipt-utils"),
      "@/screens/add-transaction-screen/hooks/use-two-posting-suggestions": {
        useTwoPostingSuggestions: () => ({ loading: false }),
      },
      "@/common/hooks/use-route-params": { useRouteParams: () => params },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks": {
        useThemeStyle: () => ({}),
        useToast: () => ({
          showToast: ({ message }: { message: string }) => toasts.push(message),
        }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
    },
  );

  // The form, out of the guard that waits for a ledger.
  const Form = MultiPostingsTransactionScreen().children[0].type;
  let tree: any;
  const root = mount(() => {
    tree = Form();
  });
  await pass(0);

  /** Every element with `prop`, in order. */
  const withProp = (prop: string, node: any = tree): any[] =>
    !node || typeof node !== "object"
      ? []
      : [
          ...(node.props?.[prop] === undefined ? [] : [node]),
          ...(node.children ?? []).flatMap((child: any) =>
            withProp(prop, child),
          ),
        ];
  const count = (type: string, node: any = tree): number =>
    !node || typeof node !== "object"
      ? 0
      : (node.children ?? []).reduce(
          (sum: number, child: any) => sum + count(type, child),
          node.type === type ? 1 : 0,
        );
  const rerender = async () => {
    root.render();
    await pass(0);
  };
  const done = () =>
    withProp("options")
      .find(({ type }) => type === "Header")
      .props.options.headerRight();

  return {
    sent,
    toasts,
    /** The ledgers whose `open` currencies were read. */
    get asked() {
      return asked.filter((ledgerId) => ledgerId !== undefined);
    },
    rows: () =>
      withProp("onPickAccount").map(({ props }) => props.posting.account),
    amounts: () =>
      withProp("onPickAccount").map(({ props }) => props.posting.amountInput),
    type: async (index: number, text: string) => {
      withProp("onPickAccount")[index].props.onChangeAmount(text);
      await pass(0);
    },
    openPicker: async (index: number) => {
      withProp("onPickAccount")[index].props.onPickAccount();
      await rerender();
    },
    /** The picker hands over the pick, then closes. */
    pickAndReturn: async (account: string) => {
      pick!(account);
      await pass(0);
      world.focused = true;
      await rerender();
    },
    leavePicker: async () => {
      world.focused = true;
      await rerender();
    },
    /** The ledger's reads after a write, on whatever page is shown. */
    ledgerIs: async (accounts: Account[]) => {
      reads = read(accounts);
      await rerender();
    },
    /** Placeholders where the rows will be. */
    tiles: () => count("LoadingTile"),
    /** What the date, payee and narration rows show. */
    fields: () =>
      withProp("content")
        .filter(({ props }) => "title" in props)
        .map(({ props }) => props.content),
    /** What the balanced remainder reads. */
    remainder: () => /✓\s+([^"]*)"/.exec(JSON.stringify(tree))?.[1],
    arrives: async (read: "accounts" | "closeDates") => {
      world.waiting = world.waiting.filter((other) => other !== read);
      await rerender();
    },
    currenciesArrive: async () => {
      world.currencies = "read";
      await rerender();
    },
    changeDate: async (iso: string) => {
      const [year, month, day] = iso.split("-").map(Number);
      withProp("onConfirm")[0].props.onConfirm(
        new Date(year!, month! - 1, day!),
      );
      await pass(0);
    },
    doneIsOff: (): boolean => done().props.accessibilityState.disabled,
    pressDone: async () => {
      await done().props.onPress();
      await pass(0);
    },
  };
}

const on = (account: string, more: Partial<Account> = {}): Account => ({
  account,
  openedAt: "2020-01-01",
  ...more,
});
const CASH = on("Assets:Cash");
const CHECKING = on("Assets:Checking");
const SAVINGS = on("Assets:Savings");
const SALARY = on("Income:Salary");
const FOOD = on("Expenses:Food");

describe("New Transaction in a ledger with no open expense account", () => {
  it("opens on two assets and saves an entry that moves money", async () => {
    const form = await openForm([CHECKING, SAVINGS, SALARY]);
    expect(form.rows()).toEqual(["Assets:Checking", "Assets:Savings"]);
    await form.type(0, "-25");
    await form.pressDone();
    expect(form.sent[0]!.postings).toEqual([
      { account: "Assets:Checking", amount: "-25.00 USD" },
      { account: "Assets:Savings", amount: "25.00 USD" },
    ]);
  });

  it("counts a closed expense account as none", async () => {
    const rent = on("Expenses:Rent", { closedAt: "2020-06-30" });
    const form = await openForm([rent, CHECKING, SAVINGS]);
    expect(form.rows()).toEqual(["Assets:Checking", "Assets:Savings"]);
  });

  it("asks for the second account when there is only one", async () => {
    const form = await openForm([CASH]);
    expect(form.rows()).toEqual(["Assets:Cash", ""]);
    await form.type(0, "-25");
    expect(form.doneIsOff()).toBe(true);
    await form.pressDone();
    expect(form.toasts).toEqual(["multiPostingsMissingAccount"]);
    expect(form.sent).toEqual([]);
  });

  it("asks for the source when there is only an expense", async () => {
    const form = await openForm([FOOD]);
    expect(form.rows()).toEqual(["", "Expenses:Food"]);
  });

  it("goes by the ledger's own root names", async () => {
    const roots = {
      assets: "Activos",
      liabilities: "Pasivos",
      equity: "Patrimonio",
      income: "Ingresos",
      expenses: "Gastos",
    };
    const ledger = [
      on("Ingresos:Nomina"),
      on("Activos:Banco"),
      on("Activos:Caja"),
    ];
    const form = await openForm(ledger, { roots });
    expect(form.rows()).toEqual(["Activos:Banco", "Activos:Caja"]);
    const spends = await openForm([...ledger, on("Gastos:Comida")], { roots });
    expect(spends.rows()).toEqual(["Activos:Banco", "Gastos:Comida"]);
    expect(spends.asked).toEqual([]);
  });
});

// w23-routine/532: the form opens while a save is still being read back.
describe("New Transaction opened right after a save", () => {
  for (const [first, last] of [
    ["accounts", "closeDates"],
    ["closeDates", "accounts"],
  ] as const) {
    it(`shows placeholders, not empty rows, until both reads land (${first} first)`, async () => {
      const form = await openForm([CHECKING, FOOD], {
        waiting: ["accounts", "closeDates"],
      });
      expect(form.rows()).toEqual([]);
      expect(form.tiles() > 0).toBe(true);
      await form.arrives(first);
      expect(form.rows()).toEqual([]);
      expect(form.tiles() > 0).toBe(true);
      await form.arrives(last);
      expect(form.rows()).toEqual(["Assets:Checking", "Expenses:Food"]);
      expect(form.tiles()).toBe(0);
    });
  }

  it("refuses a quick Done, then saves what was typed after", async () => {
    const form = await openForm([CHECKING, FOOD], {
      waiting: ["accounts", "closeDates"],
    });
    await form.pressDone();
    expect(form.toasts).toEqual(["multiPostingsMissingAccount"]);
    expect(form.sent).toEqual([]);
    await form.arrives("accounts");
    await form.arrives("closeDates");
    await form.type(0, "-25");
    await form.pressDone();
    expect(form.sent.map(({ postings }) => postings.length)).toEqual([2]);
  });

  it("reads its remainder in the ledger's currency from the start", async () => {
    const form = await openForm([CHECKING, FOOD], { waiting: ["accounts"] });
    expect(form.remainder()).toBe("€0.00");
    // The accounts' own read then decides, as it did before.
    await form.arrives("accounts");
    expect(form.remainder()).toBe("$0.00");
  });
});

describe("New Transaction in a ledger with an open expense account", () => {
  it("opens on the first source and expense, and reads no currencies", async () => {
    const form = await openForm([SAVINGS, FOOD, CHECKING, SALARY]);
    expect(form.rows()).toEqual(["Assets:Savings", "Expenses:Food"]);
    expect(form.asked).toEqual([]);
  });

  it("follows a newer ranking until the user picks an account", async () => {
    const form = await openForm([CHECKING, FOOD]);
    await form.ledgerIs([SAVINGS, FOOD, CHECKING]);
    expect(form.rows()).toEqual(["Assets:Savings", "Expenses:Food"]);
    // Picked by hand, though it is what the form had opened on.
    await form.openPicker(0);
    await form.pickAndReturn("Assets:Savings");
    await form.ledgerIs([CHECKING, FOOD, SAVINGS]);
    expect(form.rows()).toEqual(["Assets:Savings", "Expenses:Food"]);
  });
});

describe("the other asset's currency", () => {
  const usd = on("Assets:Checking", { currencies: ["USD"] });
  const euro = on("Assets:Euro", { currencies: ["EUR"] });

  it("is checked: a euro account takes no dollar entry", async () => {
    const form = await openForm([usd, euro]);
    expect(form.rows()).toEqual(["Assets:Checking", ""]);
    const rent = on("Expenses:Rent", { closedAt: "2020-06-30" });
    expect((await openForm([rent, usd, euro])).rows()).toEqual([
      "Assets:Checking",
      "",
    ]);
    const three = await openForm([euro, usd, SAVINGS]);
    expect(three.rows()).toEqual(["Assets:Checking", "Assets:Savings"]);
  });

  it("is the receipt's, when one was read", async () => {
    const both = on("Assets:Travel", { currencies: ["USD", "EUR"] });
    const form = await openForm([usd, euro, both], {
      params: { prefillAmount: "12.50", prefillCurrency: "EUR" },
    });
    expect(form.rows()).toEqual(["Assets:Euro", "Assets:Travel"]);
  });

  it("is waited for, and a failed read holds nothing up", async () => {
    const form = await openForm([usd, euro, SAVINGS], {
      currencies: "waiting",
    });
    expect(form.rows()).toEqual(["", ""]);
    await form.type(0, "-25");
    await form.currenciesArrive();
    expect(form.rows()).toEqual(["Assets:Checking", "Assets:Savings"]);
    expect(form.amounts()).toEqual(["-25", "25.00"]);
    const older = await openForm([usd, SAVINGS], { currencies: "failed" });
    expect(older.rows()).toEqual(["Assets:Checking", "Assets:Savings"]);
  });
});

// The picker's Open Account saves, re-reads the ledger and hands the account
// over, and the new list can arrive before the pick or after it.
describe("New Transaction after Open Account from its picker", () => {
  for (const listFirst of [true, false]) {
    const when = listFirst ? "before" : "after";
    const openAccount = async (
      form: Awaited<ReturnType<typeof openForm>>,
      row: number,
      account: string,
      ledger: Account[],
    ) => {
      await form.openPicker(row);
      if (listFirst) await form.ledgerIs(ledger);
      await form.pickAndReturn(account);
      if (!listFirst) await form.ledgerIs(ledger);
    };

    it(`puts a first account in the row it was opened for (list ${when} the pick)`, async () => {
      const first = await openForm([]);
      expect(first.rows()).toEqual(["", ""]);
      await first.type(0, "-25");
      await openAccount(first, 0, "Assets:Cash", [CASH]);
      expect(first.rows()).toEqual(["Assets:Cash", ""]);
      expect(first.amounts()).toEqual(["-25", "25.00"]);
      expect(first.doneIsOff()).toBe(true);
      const second = await openForm([]);
      await openAccount(second, 1, "Assets:Cash", [CASH]);
      expect(second.rows()).toEqual(["", "Assets:Cash"]);
    });

    it(`keeps the other row when a second account is opened (list ${when} the pick)`, async () => {
      const form = await openForm([CASH]);
      await openAccount(form, 1, "Assets:Bank", [on("Assets:Bank"), CASH]);
      expect(form.rows()).toEqual(["Assets:Cash", "Assets:Bank"]);
    });
  }

  it("fills the other row around an account picked before the list came", async () => {
    for (const [row, account, rows] of [
      [0, "Assets:Savings", ["Assets:Savings", "Assets:Checking"]],
      [1, "Assets:Checking", ["Assets:Savings", "Assets:Checking"]],
    ] as const) {
      const form = await openForm([]);
      await form.openPicker(row);
      await form.pickAndReturn(account);
      await form.ledgerIs([CHECKING, SAVINGS]);
      expect(form.rows()).toEqual(rows);
    }
  });

  it("fills the form once the picker is left without a pick", async () => {
    const form = await openForm([]);
    await form.openPicker(0);
    await form.ledgerIs([CHECKING, FOOD]);
    expect(form.rows()).toEqual(["", ""]);
    await form.leavePicker();
    expect(form.rows()).toEqual(["Assets:Checking", "Expenses:Food"]);
  });

  it("lets the user put one account in both rows by hand", async () => {
    const form = await openForm([CHECKING, SAVINGS]);
    await form.openPicker(1);
    await form.pickAndReturn("Assets:Checking");
    expect(form.rows()).toEqual(["Assets:Checking", "Assets:Checking"]);
    await form.type(0, "-25");
    expect(form.doneIsOff()).toBe(false);
  });
});

describe("New Transaction from a scanned receipt", () => {
  const receipt = (params: Params) => ({
    params: { prefillAmount: "12.50", ...params },
  });

  it("fills what the reading left out, never with the account it named", async () => {
    const cases: [Params, string[]][] = [
      [{}, ["Assets:Checking", "Assets:Savings"]],
      [
        { prefillSourceAccount: "Assets:Savings" },
        ["Assets:Savings", "Assets:Checking"],
      ],
      [
        { prefillTargetAccount: "Assets:Checking" },
        ["Assets:Savings", "Assets:Checking"],
      ],
      // Not an account of this ledger.
      [
        { prefillSourceAccount: "Assets:Wallet" },
        ["Assets:Checking", "Assets:Savings"],
      ],
      [
        {
          prefillSourceAccount: "Assets:Savings",
          prefillTargetAccount: "Assets:Savings",
        },
        ["Assets:Savings", "Assets:Checking"],
      ],
    ];
    for (const [params, rows] of cases) {
      const form = await openForm([CHECKING, SAVINGS, SALARY], receipt(params));
      expect(form.rows()).toEqual(rows);
      expect(form.amounts()).toEqual(["-12.50", "12.50"]);
    }
    const one = await openForm([CASH], receipt({}));
    expect(one.rows()).toEqual(["Assets:Cash", ""]);
    expect(one.amounts()).toEqual(["-12.50", "12.50"]);
    expect(one.doneIsOff()).toBe(true);
  });

  it("keeps the reading's own accounts", async () => {
    const form = await openForm(
      [CHECKING, FOOD, on("Expenses:Rent"), SAVINGS],
      receipt({
        prefillSourceAccount: "Assets:Savings",
        prefillTargetAccount: "Expenses:Rent",
      }),
    );
    expect(form.rows()).toEqual(["Assets:Savings", "Expenses:Rent"]);
  });
});

it("a date before the accounts opened keeps them, never one twice", async () => {
  const form = await openForm([CHECKING, FOOD]);
  await form.changeDate("2019-06-01");
  expect(form.rows()).toEqual(["Assets:Checking", "Expenses:Food"]);
  const one = await openForm([CASH]);
  await one.changeDate("2019-06-01");
  expect(one.rows()).toEqual(["Assets:Cash", ""]);
});

describe("New Transaction opened with values already in it", () => {
  const today = () => getFormatDate(new Date());

  it("shows today, the text without unseen characters, and a foreign currency's code", async () => {
    const form = await openForm([CHECKING, FOOD], {
      params: {
        prefillDate: "someday",
        prefillPayee: "Corner \u202eShop\u202c",
        prefillNarration: "\u200bLunch ",
        prefillAmount: "12.50",
        prefillCurrency: "CAD",
      },
    });
    expect(form.fields()).toEqual([today(), "Corner Shop", "Lunch"]);
    expect(form.amounts()).toEqual(["-12.50", "12.50"]);
    expect(form.remainder()).toBe("0.00 CAD");
    // What is saved is what was shown.
    await form.pressDone();
    expect(form.sent.length).toBe(1);
    const { date, payee, narration, postings } = form.sent[0]!;
    expect([date, payee, narration]).toEqual(form.fields());
    expect(postings.map(({ amount }) => amount)).toEqual([
      "-12.50 CAD",
      "12.50 CAD",
    ]);
  });

  it("keeps a receipt in the ledger's own currency as it was read", async () => {
    const form = await openForm([CHECKING, FOOD], {
      params: {
        prefillDate: "2026-03-01",
        prefillPayee: "Café “Zoë” & Co.",
        prefillNarration: "Lunch",
        prefillAmount: "12.50",
        prefillCurrency: "USD",
      },
    });
    expect(form.fields()).toEqual(["2026-03-01", "Café “Zoë” & Co.", "Lunch"]);
    expect(form.remainder()).toBe("$0.00");
  });

  it("opens a plain new transaction on today with nothing filled in", async () => {
    const form = await openForm([CHECKING, FOOD]);
    expect(form.fields()).toEqual([today(), "", ""]);
    expect(form.remainder()).toBe("$0.00");
  });
});
