/**
 * w23-routine/490: Edit Transaction's Copy & Reload is the file editor's, and
 * lost what was typed until the entry was read again in the same way. Runs the
 * real screen and the real editor; see `editor-harness.ts`.
 */
import {
  bridge,
  mount,
  nodes,
  page,
  pass,
  reset,
  stub,
  type,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { loadScreen, type RaisedAlert } from "./fixtures/edit-transaction";

const SLICE = `2026-08-20 * "Whole Foods"
  Assets:Cash  -62.10 USD
  Expenses:Food
`;
const entry = {
  date: "2026-08-20",
  payee: "Whole Foods",
  narration: "",
  meta: { filename: "main.bean", lineno: 3 },
  postings: [],
};
const opened = {
  getLedgerEntryContext: { slice: SLICE, sha256sum: "a", entry },
};
const gone = Object.assign(new Error("NOT_FOUND"), {
  graphQLErrors: [{ message: "", extensions: { code: "NOT_FOUND" } }],
});

let answer: (outcome: typeof opened | Error) => void;
let alerts: RaisedAlert[];
let copies: string[];
let label: string;
let save: () => void;
let dirty: boolean;
/** Whether "changed or removed" took the editor's place. */
let removed: boolean;
let screen: ReturnType<typeof mount>;

const client = { query: async () => ({ data: {} }) };
const confirmWrite = async () => ({ ok: false });
const refetch = async () => {
  const outcome = await new Promise<typeof opened | Error>((resolve) => {
    answer = resolve;
  });
  if (outcome instanceof Error) throw outcome;
  return { data: outcome };
};

const { EditTransactionScreen } = loadScreen(
  "edit-transaction-screen",
  (alert) => alerts.push(alert),
  {
    "expo-clipboard": {
      setStringAsync: async (copy: string) => copies.push(copy),
    },
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: () => "alice/books",
    },
    "@/common/apollo/invalidate-ledger": {
      invalidateLedgerData: stub,
      ledgerRevisionVar: () => 0,
    },
    "@/common/hooks/use-ledger-write": { useLedgerWrite: () => confirmWrite },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: (unsaved: boolean) => (dirty = unsaved),
    },
    "@/generated-graphql/graphql": {
      useGetLedgerEntryContextQuery: () => ({
        data: opened,
        loading: false,
        refetch,
      }),
      useUpdateLedgerEntrySourceSliceMutation: () => [stub],
    },
    "./save-failure": { selectOutcomeFailure: () => ({ kind: "conflict" }) },
  },
);

const text = (): string => page.view.state.doc.toString();
const withTyped = (typed: string) => SLICE.replace(" USD", ` USD${typed}`);
const cursorAfter = (typed: string) =>
  page.view.dispatch({
    selection: { anchor: SLICE.indexOf(" USD") + 4 + typed.length },
  });

/** An edit typed, a Save that met a change elsewhere, Copy & Reload tapped. */
async function reload() {
  reset();
  alerts = [];
  copies = [];
  removed = false;
  let webView: ReturnType<typeof bridge> | undefined;
  let props: any;
  screen = mount(() => {
    const body = EditTransactionScreen();
    const tree = body.type(body.props);
    removed = tree.type === "RouteLedgerUnavailable";
    const [editor] = nodes(tree, "CodeEditor");
    if (!editor) return;
    props = editor.props;
    props.ref.current = { requestSave: () => webView?.requestSave() };
    if (webView) webView.send(props);
    else webView = bridge(props, () => props);
    const button = nodes(tree, "Stack.Screen")[0].props.options.headerRight();
    [label] = nodes(button, "Text")[0].children as string[];
    save = button.props.disabled ? () => undefined : button.props.onPress;
  });
  await pass(50);
  cursorAfter("");
  type(" ;A");
  await pass(500);
  save();
  await pass(50);
  alerts[0].buttons
    .find((button) => button.text === "ledgerEditorCopyReload")
    .onPress();
  type("b");
  await pass(100);
  expect(label).toBe("ledgerEditorLoading");
  type("c");
  save();
  await pass(100);
  expect(text()).toBe(withTyped(" ;Ab"));
  expect(alerts.length).toBe(1);
}
async function takesTyping(before: string) {
  cursorAfter(before);
  type("z");
  await pass(50);
  expect(text()).toBe(withTyped(`${before}z`));
  expect(label).toBe("save");
  expect(dirty).toBe(true);
}

describe("text typed in Edit Transaction after Copy & Reload was tapped", () => {
  it("is in the copy or not taken, and the entry read again takes typing", async () => {
    await reload();
    answer(opened);
    await pass(100);
    expect(copies).toEqual([withTyped(" ;Ab")]);
    expect(text()).toBe(SLICE);
    expect(dirty).toBe(false);
    await takesTyping("");
  });

  it("is in the copy when the entry was changed or removed", async () => {
    const changed = {
      getLedgerEntryContext: { slice: "other", sha256sum: "b", entry },
    };
    for (const outcome of [gone, changed]) {
      await reload();
      answer(outcome);
      await pass(100);
      expect(copies).toEqual([withTyped(" ;Ab")]);
      expect(removed && !dirty).toBe(true);
      screen.unmount();
    }
  });

  it("stays, and typing goes on, when the read fails or is never answered", async () => {
    for (const failure of [new Error("offline"), null]) {
      await reload();
      if (failure) answer(failure);
      await pass(failure ? 100 : 60_000);
      expect(alerts[1].title).toBe("editTransactionLoadFailed");
      await takesTyping(" ;Ab");
    }
  });

  it("stays when the web view restarted during the read", async () => {
    await reload();
    page.restart(100);
    await pass(300);
    cursorAfter(" ;Ab");
    type("c");
    expect(text()).toBe(withTyped(" ;Ab"));
    answer(new Error("offline"));
    await pass(100);
    await takesTyping(" ;Ab");
  });
});
