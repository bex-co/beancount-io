/**
 * w23-routine/511: in a file with Windows line endings, the server hands over
 * an entry whose last line still ends in `\r`. Text typed there went after it,
 * and was refused or saved as "Food\rs". Runs the real screen and the real
 * editor; see `editor-harness.ts`.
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

const context = (slice: string) => ({
  getLedgerEntryContext: {
    slice,
    sha256sum: "a",
    entry: {
      date: "2026-12-02",
      meta: { filename: "main.bean", lineno: 3 },
      postings: [],
    },
  },
});
const HEAD = '2026-12-02 * "Order 12\r34"\r\n  Assets:Cash  -5.00 USD\r\n';
/** An entry with more of the file after it. */
const SERVED = `${HEAD}  Expenses:Food\r`;
/** The same as the editor shows it: the narration's `\r` is its own. */
const SHOWN =
  '2026-12-02 * "Order 12\r34"\n  Assets:Cash  -5.00 USD\n  Expenses:Food';

let served: ReturnType<typeof context>;
let alerts: RaisedAlert[];
let copies: string[];
/** The text of each save, as sent. */
let sent: string[];
let editor: any;
let saveIsOn: boolean;
let unsaved: boolean;
let save: () => void;

const client = { query: async () => ({ data: {} }) };
const refetch = async () => ({ data: served });
// Each save meets a change made elsewhere.
const confirmWrite = async ({ perform }: any) => {
  await perform().catch(() => undefined);
  return { ok: false };
};
const update = async ({ variables }: any) => {
  sent.push(variables.input.newContent);
  return {};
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
      useUnsavedChangesGuard: (dirty: boolean) => (unsaved = dirty),
    },
    "@/generated-graphql/graphql": {
      useGetLedgerEntryContextQuery: () => ({
        data: served,
        loading: false,
        refetch,
      }),
      useUpdateLedgerEntrySourceSliceMutation: () => [update],
    },
    "./save-failure": { selectOutcomeFailure: () => ({ kind: "conflict" }) },
  },
);

const text = (): string => page.view.state.doc.toString();
const toEnd = () =>
  page.view.dispatch({ selection: { anchor: page.view.state.doc.length } });
const backspace = () => {
  const { head } = page.view.state.selection.main;
  page.view.dispatch({
    changes: { from: head - 1, to: head },
    userEvent: "delete.backward",
  });
};

async function open(slice: string) {
  reset();
  served = context(slice);
  alerts = [];
  copies = [];
  sent = [];
  let webView: ReturnType<typeof bridge> | undefined;
  mount(() => {
    const body = EditTransactionScreen();
    const tree = body.type(body.props);
    [editor] = nodes(tree, "CodeEditor");
    if (!editor) return;
    const { props } = editor;
    props.ref.current = { requestSave: () => webView?.requestSave() };
    if (webView) webView.send(props);
    else webView = bridge(props, () => editor.props);
    const button = nodes(tree, "Stack.Screen")[0].props.options.headerRight();
    saveIsOn = !button.props.disabled;
    save = button.props.onPress;
  });
  await pass(50);
}
/** iOS ends the editor's page, which then opens on the text the screen kept. */
async function restart() {
  page.restart(100);
  await pass(300);
}
async function edit(change: () => void) {
  change();
  await pass(500);
}

const isAsServed = () =>
  expect([text(), saveIsOn, unsaved]).toEqual([SHOWN, false, false]);

async function takesAnEditAtItsEnd() {
  isAsServed();
  toEnd();
  await edit(() => type("s"));
  expect([saveIsOn, unsaved]).toEqual([true, true]);
  // One Backspace takes the last character, and the edit is undone.
  await edit(backspace);
  isAsServed();
  await edit(backspace);
  expect(text()).toBe(SHOWN.slice(0, -1));
  await edit(() => type("d:Coffee"));
  expect(saveIsOn).toBe(true);
}

describe("Edit Transaction on an entry of a file with Windows line endings", () => {
  it("puts text typed at the end right after the last character", async () => {
    await open(SERVED);
    await takesAnEditAtItsEnd();
    save();
    await pass(100);
    expect(sent).toEqual([`${SHOWN}:Coffee`]);
  });

  it("does so on the text read again by Copy & Reload", async () => {
    await open(SERVED);
    toEnd();
    await edit(() => type(":Tea"));
    save();
    await pass(100);
    alerts[0].buttons
      .find(({ text: label }) => label === "ledgerEditorCopyReload")
      .onPress();
    await pass(100);
    expect(copies).toEqual([`${SHOWN}:Tea`]);
    isAsServed();
    await restart();
    await takesAnEditAtItsEnd();
  });

  it("does so after iOS restarted the editor's page", async () => {
    await open(SERVED);
    await restart();
    await takesAnEditAtItsEnd();
  });

  it("opens an entry that ends its file, with no `\\r` there, the same way", async () => {
    await open(SERVED.slice(0, -1));
    await takesAnEditAtItsEnd();
  });
});
