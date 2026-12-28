import {
  heldWrite,
  loadScreen,
  type Node,
} from "../../../../common/__tests__/fixtures/render-screen";
import type { RootNames } from "../../../../common/account-root";
import { getFormatDate } from "../../../../common/format-util";
import type { AmountReadings } from "../../../multi-postings-transaction/postings-utils";
import type { BudgetGroup } from "../../../budget-screen/selectors/budget-selectors";
import type { AddEntryInput } from "../../../../generated-graphql/types";

/** A budget in effect since `date`. */
export const budgetSince = (account: string, date: string, currency = "USD") =>
  ({
    account,
    currency,
    amount: "500.00",
    entry_hash: date,
    budgetHistory: [{ date, entry_hash: date }],
  }) as unknown as BudgetGroup;

/** The Add Budget form's own screen, its account picked through the picker. */
export function openForm({
  roots = {},
  metaWaiting = false,
  budgets = [],
  onlyCurrency = () => undefined,
  currency,
  locale = "en",
}: {
  roots?: RootNames;
  /** Whether the ledger's currencies are still being read. */
  metaWaiting?: boolean;
  /** What the ledger's budgets read holds; push to it for a later answer. */
  budgets?: BudgetGroup[];
  /** The one currency the account holds, once the balances are read. */
  onlyCurrency?: () => string | undefined;
  /** The currency the form opens on, as an Update of a budget gives it. */
  currency?: string;
  /** The app language. */
  locale?: string;
} = {}) {
  const write = heldWrite<{ ok: boolean; message?: string }>();
  /** The date of each budget sent. */
  const sent: string[] = [];
  /** The amount of each budget sent, as the request carries it. */
  const sentAmounts: (string | undefined)[] = [];
  const guard: { writing?: boolean } = {};
  let pick: ((account: string) => void) | undefined;
  const screen = loadScreen({
    file: "screens/add-budget-screen/add-budget-screen.tsx",
    component: "AddBudgetScreenImpl",
    expand: ["FormRow"],
    effects: true,
    real: [
      "./currency-options",
      "./interval-choice",
      "./update-date",
      "./amount-placeholder",
      "@/common/account-root",
      "@/common/currency-util",
      "@/common/draft-dirty",
      "@/common/format-util",
      "@/common/number-locale",
      "@/screens/open-account-screen/account-name",
      "@/screens/budget-screen/build-budget-entry",
      "@/screens/budget-screen/selectors/budget-labels",
      "@/screens/budget-screen/selectors/budget-selectors",
      "@/screens/multi-postings-transaction/postings-utils",
    ],
    modules: {
      "react-native": {
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        TextInput: "TextInput",
        TouchableOpacity: "TouchableOpacity",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({
          back: () => undefined,
          canGoBack: () => true,
          replace: () => undefined,
        }),
      },
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: (
          _dirty: boolean,
          _leavingSaved: unknown,
          writing: boolean,
        ) => {
          guard.writing = writing;
        },
      },
      "@/common/hooks/use-single-entry-write": {
        useSingleEntryWrite: (
          _ledgerId: string,
          buildEntry: (input: { date: Date }) => AddEntryInput,
        ) => ({
          writeEntry: (input: { date: Date }) => {
            sent.push(getFormatDate(input.date));
            sentAmounts.push(buildEntry(input).budget?.amount.number);
            return write.run();
          },
          loading: write.writing,
        }),
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () =>
          metaWaiting
            ? { data: undefined, currencies: [], loading: true }
            : {
                data: {
                  currencies: ["USD"],
                  options: { name_income: "Income" },
                },
                currencies: ["USD"],
                loading: false,
                error: undefined,
              },
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => roots,
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "ledger-1",
      },
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({ currency }),
      },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
        trailingInputTextAlign: () => "right",
      },
      "@/common/bidi": { isolateAccountPath: (name: string) => name },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/screens/multi-postings-transaction/amount-reading-note": {
        AmountReadingNote: "AmountReadingNote",
      },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/components/date-picker-modal": { DatePickerModal: "DatePickerModal" },
      "@/screens/account-picker-screen/push-account-picker": {
        pushAccountPicker: (
          _router: unknown,
          options: { onSelect: (account: string) => void },
        ) => {
          pick = options.onSelect;
        },
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => ({ openedOn: new Map() }),
      },
      "@/common/account-close-dates": {
        closedBeforeDate: () => undefined,
        datesOn: () => ({}),
      },
      "@/common/hooks/use-account-open-currencies": {
        useAccountOpenCurrencies: () => new Map(),
      },
      "@/common/account-currencies": { refusesCurrency: () => false },
      "@/components/account-list/held-currencies": {
        accountOnlyCurrency: onlyCurrency,
        heldCurrenciesOf: () => new Map(),
      },
      "@/screens/accounts-screen/hooks/use-trial-balance": {
        useTrialBalance: () => ({ data: undefined }),
      },
      "@/screens/budget-screen/hooks/use-budget-groups": {
        useBudgetGroups: () => ({ groups: [...budgets] }),
      },
      "@/generated-graphql/graphql": {
        useLedgerFiscalYearEndQuery: () => ({ data: undefined }),
      },
    },
  });
  screen.render();

  const row = (label: string) =>
    screen.find(
      (el) =>
        el.type === "TouchableOpacity" && el.props.accessibilityLabel === label,
    );
  const amount = () =>
    screen.find((el) => el.props.testID === "add-budget-amount-input");
  const note = () => screen.find((el) => el.type === "AmountReadingNote");
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();

  return {
    write,
    sent,
    sentAmounts,
    guard,
    render: screen.render,
    /** The account the form shows, or its prompt. */
    account: () => row("account").props.accessibilityValue.text as string,
    /** The Currency row: what it speaks, whether it takes a tap, its tiles. */
    currency: () => ({
      spoken: row("currency").props.accessibilityValue.text as string,
      held: Boolean(row("currency").props.disabled),
      tiles: screen.findAll((el) => el.type === "LoadingTile", row("currency"))
        .length,
    }),
    /** What the form says is wrong. */
    errors: () =>
      screen
        .findAll((el) => el.type === "InlineError")
        .map((el) => el.props.message as string),
    pickAccount: (account: string) => {
      row("account").props.onPress();
      pick?.(account);
      screen.render();
    },
    pickDate: (date: Date) => {
      screen.find((el) => el.type === "DatePickerModal").props.onConfirm(date);
      screen.render();
    },
    date: () => row("date").props.accessibilityValue.text as string,
    /** Whether the form says that it replaces the account's current budget. */
    saysReplaces: () =>
      screen.findAll((el) => el.children.includes("budgetReplacesCurrent"))
        .length > 0,
    typeAmount: (text: string) => {
      amount().props.onChangeText(text);
      screen.render();
    },
    /** The two amounts the form asks the reader to pick from, if it asks. */
    readings: () => note().props.readings as AmountReadings | undefined,
    pickReading: (decimal: string) => {
      note().props.onChoose(decimal);
      screen.render();
    },
    pressDone: () => done().props.onPress() as Promise<void>,
    doneLabel: () => (done().children[0] as Node).children,
    /** Whether each field refuses edits: date, account, interval, amount, currency. */
    held: () => [
      row("date").props.disabled,
      row("account").props.disabled,
      row("budgetInterval").props.disabled,
      amount().props.editable === false,
      row("currency").props.disabled,
    ],
  };
}
