/**
 * The ledger refuses a deletion for an error it would add, and the deletion may
 * be right all the same. The transaction's page names the error and asks, and
 * only then deletes it (w31-routine/808). Runs the real page; see
 * `editor-harness.ts`.
 */
import {
  mount,
  nodes,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import * as ledgerRefusal from "../../../common/ledger-refusal";
import { runLedgerWrite } from "../../../common/ledger-write";
import { createSingleFlight } from "../../../common/single-flight";
import {
  loadScreen,
  type RaisedAlert,
} from "../../edit-transaction-screen/__tests__/fixtures/edit-transaction";
import * as deletion from "../delete-transaction";

const entry = {
  entry_hash: "e1",
  date: "2026-08-06",
  flag: "*",
  payee: "",
  narration: "pay",
  meta: { filename: "main.bean", lineno: 12 },
  postings: [],
  tags: [],
  links: [],
};
const context = {
  data: {
    getLedgerEntryContext: {
      slice: '2026-08-06 * "pay"',
      sha256sum: "a",
      entry,
    },
  },
  loading: false,
  error: undefined,
  refetch: async () => undefined,
  generatedFrom: null,
};
const client = {};
const i18n = {
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key}: ${Object.values(params).join(", ")}` : key,
};

type Input = { sha256sum: string; requestId: string; allowInvalid?: true };
let sent: Input[];
let answers: (Error | null)[];
let alerts: RaisedAlert[];
let toasts: string[];
let backs: number;
const confirmWrite = (spec: Parameters<typeof runLedgerWrite>[1]) =>
  runLedgerWrite(
    {
      showToast: (message) => {
        toasts.push(message);
        return () => undefined;
      },
      haptics: { success: () => undefined, error: () => undefined },
      goBack: () => {
        backs += 1;
      },
    },
    spec,
  );

const { TransactionDetailScreen } = loadScreen(
  "transaction-detail-screen",
  (alert) => alerts.push(alert),
  {
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: () => null,
    },
    "@/generated-graphql/graphql": {
      useDeleteLedgerEntrySourceSliceMutation: () => [
        async ({ variables }: { variables: { input: Input } }) => {
          sent.push(variables.input);
          const error = answers.shift();
          if (error) throw error;
        },
      ],
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ errors: [] }),
    },
    "@/common/hooks/use-ledger-write": { useLedgerWrite: () => confirmWrite },
    "@/common/hooks/use-operating-currency": {
      useOperatingCurrency: () => "USD",
    },
    "@/common/hooks/use-today": { useToday: () => "2026-08-21" },
    "@/common/ledger-refusal": ledgerRefusal,
    "@/common/single-flight": { createSingleFlight },
    "@/components/ledger-guard": { useLedgerGuard: () => "alice/books" },
    "@/components/menu-button": { MenuButton: "MenuButton" },
    "@/screens/transactions-screen/types": { isJournalTransaction: () => true },
    "@/translations": { i18n },
    "./delete-transaction": deletion,
    "./open-transaction-detail": {
      selectStashedTransaction: () => entry,
      selectedTransactionVar: stub,
    },
    "./use-removed-state": { useRemovedState: (removed: boolean) => removed },
    "./use-transaction-context": { useTransactionContext: () => context },
  },
);

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
/** The page, with Delete chosen in its menu and confirmed. */
async function open() {
  [sent, answers, alerts, toasts, backs] = [[], [], [], [], 0];
  let tree: any;
  mount(() => {
    const [route] = TransactionDetailScreen().children;
    const body = route.type(route.props);
    tree = body.type(body.props);
  });
  await settle();
  const press = async (button: number, answer?: Error | null) => {
    if (answer !== undefined) answers.push(answer);
    alerts.pop()!.buttons[button].onPress?.();
    await settle();
  };
  const remove = async (answer: Error | null) => {
    const header = nodes(tree, "Stack.Screen")[0].props.options.headerRight();
    const [menu] = nodes(header, "MenuButton");
    menu.props.items
      .find(({ label }: { label: string }) => label === "deleteTransaction")
      .onPress();
    expect(alerts.length).toBe(1);
    expect(alerts[0].title).toBe("deleteTransactionTitle");
    await press(1, answer);
  };
  return { press, remove };
}
const refused = () =>
  Object.assign(new Error("Validation failed for entry"), {
    graphQLErrors: [
      {
        message: "Validation failed for entry",
        extensions: {
          code: "VALIDATION_FAILED",
          newLedgerErrors:
            "The pad would make the debt an asset. Or send this write with allowInvalid and do that next (main.bean:16)",
        },
      },
    ],
  });
const flags = () => sent.map(({ allowInvalid = false }) => allowInvalid);

describe("a deletion that would add an error to the ledger", () => {
  it("is made once the user has read the error and says so", async () => {
    const page = await open();
    await page.remove(refused());

    expect(alerts.length).toBe(1);
    expect(alerts[0].title).toBe("deleteFailed");
    expect(alerts[0].message).toBe(
      "ledgerWouldBreak: The pad would make the debt an asset. Or delete this anyway and do that next (main.bean:16)\n\ndeleteAnywayHint",
    );
    expect(alerts[0].buttons.map(({ text, style }) => [text, style])).toEqual([
      ["cancel", "cancel"],
      ["deleteAnyway", "destructive"],
    ]);
    expect(backs).toBe(0);

    await page.press(1, null);
    expect(flags()).toEqual([false, true]);
    expect(alerts).toEqual([]);
    expect(toasts).toEqual(["deleting", "deleting", "deleteSuccess"]);
    expect(backs).toBe(1);
  });

  it("is not made by Cancel, and is asked about at every Delete", async () => {
    const page = await open();
    await page.remove(refused());
    await page.press(0);
    expect(sent.length).toBe(1);
    await page.remove(refused());
    expect(alerts[0].title).toBe("deleteFailed");
    expect(flags()).toEqual([false, false]);
  });

  it("is sent again as it was when the answer is lost", async () => {
    const page = await open();
    await page.remove(refused());
    await page.press(1, new Error("Network request failed"));
    expect(alerts.pop()!.message).toBe("ledgerDeleteUnconfirmed");
    await page.remove(null);
    expect(sent[2]).toEqual(sent[1]);
    expect(flags()).toEqual([false, true, true]);
    expect(backs).toBe(1);
  });
});
