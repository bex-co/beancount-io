/**
 * w23-routine/492: a save refused because the entry was changed or removed
 * elsewhere told only the editor, so leaving it showed the old entry again.
 * Runs the real Edit Transaction over the real transaction detail, both
 * following the real ledger revision; see `editor-harness.ts`.
 */
import {
  mount,
  nodes,
  pass,
  react,
  reset,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import * as invalidateLedger from "../../../common/apollo/invalidate-ledger";
import { loadScreen, type RaisedAlert } from "./fixtures/edit-transaction";

const read = (sha256sum: string) => ({
  getLedgerEntryContext: {
    slice: `2026-08-20 * "Whole Foods" ; ${sha256sum}`,
    sha256sum,
    entry: {
      entry_hash: "e1",
      date: "2026-08-20",
      flag: "*",
      payee: "Whole Foods",
      narration: "",
      meta: { filename: "main.bean", lineno: 3 },
      postings: [],
    },
  },
});
const refusal = (code: string) =>
  Object.assign(new Error(code), {
    graphQLErrors: [{ message: code, extensions: { code } }],
  });
const GONE = refusal("NOT_FOUND");
const OPENED = read("a");

/** What the server answers a save, and then a read of the entry. */
let refused: Error;
let current: ReturnType<typeof read> | Error;
let entryReads: number;
let listRefreshes: number;
let alerts: RaisedAlert[];
let dirty: boolean;

const client = { refetchQueries: async () => void (listRefreshes += 1) };
const confirmWrite = async () => ({ ok: false, message: "", error: refused });
const raise = (alert: RaisedAlert) => alerts.push(alert);
/** The ledger revision, followed as Apollo does it, on the test's React. */
const following = {
  "@apollo/client": {
    useApolloClient: () => client,
    useReactiveVar: (follow: any) => {
      const [, moved] = react.useState(0);
      react.useEffect(() => {
        if (follow === stub) return;
        let stop: () => void;
        const next = (value: number) => {
          stop = follow.onNextChange(next);
          moved(value);
        };
        stop = follow.onNextChange(next);
        return () => stop();
      }, [follow]);
      return follow === stub ? null : follow();
    },
  },
  "@/common/apollo/invalidate-ledger": invalidateLedger,
};

const { EditTransactionScreen } = loadScreen("edit-transaction-screen", raise, {
  ...following,
  "@/common/hooks/use-ledger-write": { useLedgerWrite: () => confirmWrite },
  "@/common/hooks/use-unsaved-changes-guard": {
    useUnsavedChangesGuard: (unsaved: boolean) => (dirty = unsaved),
  },
  "@/generated-graphql/graphql": {
    useGetLedgerEntryContextQuery: () => ({ data: OPENED, loading: false }),
    useUpdateLedgerEntrySourceSliceMutation: () => [stub],
  },
  "@/translations": { i18n: { t: (key: string) => key } },
});
const { TransactionDetailScreen } = loadScreen(
  "transaction-detail-screen",
  raise,
  {
    ...following,
    "@/generated-graphql/graphql": {
      useDeleteLedgerEntrySourceSliceMutation: () => [stub],
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ errors: [] }),
    },
    "@/common/hooks/use-operating-currency": {
      useOperatingCurrency: () => "USD",
    },
    "@/common/hooks/use-today": { useToday: () => "2026-08-21" },
    "@/screens/transactions-screen/types": { isJournalTransaction: () => true },
    "./open-transaction-detail": {
      selectStashedTransaction: () => null,
      selectedTransactionVar: stub,
    },
    "./use-removed-state": { useRemovedState: (removed: boolean) => removed },
    "./use-transaction-context": {
      useTransactionContext: () => {
        const [answer, setAnswer] = react.useState({ data: OPENED }) as any;
        const refetch = react.useCallback(async () => {
          entryReads += 1;
          const failed = current instanceof Error;
          setAnswer(
            failed ? { data: OPENED, error: current } : { data: current },
          );
          if (failed) throw current;
        }, []) as () => Promise<void>;
        return { ...answer, loading: false, refetch };
      },
    },
  },
);

const isRemoved = (tree: any) => tree.type === "RouteLedgerUnavailable";

/** Edit over the detail it was opened from, a draft typed, and Save refused. */
async function saveRefused(answers: {
  save: Error;
  read: ReturnType<typeof read> | Error;
}) {
  reset();
  ({ save: refused, read: current } = answers);
  entryReads = listRefreshes = 0;
  alerts = [];
  let behind: any;
  let editor: any;
  const screens = [
    mount(() => {
      const [route] = TransactionDetailScreen().children;
      const body = route.type(route.props);
      behind = body.type(body.props);
    }),
    mount(() => {
      const body = EditTransactionScreen();
      [editor] = nodes(body.type(body.props), "CodeEditor");
    }),
  ];
  await pass(50);
  const opened = editor.props;
  const { epoch } = opened.documentSpec;
  await opened.onEdit(epoch, 1, true);
  await pass(50);
  expect(isRemoved(behind)).toBe(false);
  expect(await editor.props.onSave("draft", epoch, 1)).toBe(false);
  await pass(100);
  // The draft, its undo history and Save are the editor's until it is told
  // otherwise.
  for (const told of ["documentSpec", "insertSpec", "locked", "readOnly"]) {
    expect(editor.props[told]).toBe(opened[told]);
  }
  expect(dirty).toBe(true);
  screens.forEach((screen) => screen.unmount());
  return { removed: isRemoved(behind) };
}

describe("the transaction behind Edit Transaction after a refused save", () => {
  it("reads as changed or removed, and the lists are read again once", async () => {
    for (const answers of [
      // Changed or removed: its ID answers nothing.
      { save: GONE, read: GONE },
      // Changed in a way that keeps its ID, or a twin moved onto it.
      { save: refusal("CONFLICT"), read: read("b") },
    ]) {
      const { removed } = await saveRefused(answers);
      expect(alerts[0].buttons.map(({ text }) => text)).toEqual([
        "ledgerEditorKeepEditing",
        "ledgerEditorCopyReload",
      ]);
      expect(removed).toBe(true);
      expect(listRefreshes).toBe(1);
    }
  });

  it("stays, with nothing else read, when the entry is still as it was", async () => {
    const save = refusal("CONFLICT");
    for (const answer of [OPENED, new Error("offline")]) {
      const { removed } = await saveRefused({ save, read: answer });
      expect(alerts.length).toBe(1);
      expect(removed).toBe(false);
      expect([entryReads, listRefreshes]).toEqual([1, 0]);
    }
  });

  it("is not read again when the text was refused", async () => {
    const save = refusal("VALIDATION_FAILED");
    const { removed } = await saveRefused({ save, read: GONE });
    expect(alerts).toEqual([]);
    expect(removed).toBe(false);
    expect([entryReads, listRefreshes]).toEqual([0, 0]);
  });
});
