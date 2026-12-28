/**
 * w23-routine/549: a second Save after a lost answer also changed the identical
 * entry beside the one on screen. Runs the real screen and the real editor; see
 * `editor-harness.ts`.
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
import { loadScreen } from "./fixtures/edit-transaction";

const served = {
  getLedgerEntryContext: {
    slice:
      '2026-12-02 * "Corner Cafe"\n  Assets:Cash  -4.00 USD\n  Expenses:Food',
    sha256sum: "a",
    entry: {
      date: "2026-12-02",
      meta: { filename: "main.bean", lineno: 3 },
      postings: [],
    },
  },
};
const client = { query: async () => ({ data: {} }) };
const refetch = async () => ({ data: served });
const confirmWrite = ({ perform }: any) =>
  perform().then(
    () => ({ ok: true }),
    (error: Error) => ({ ok: false, error, message: "" }),
  );
/** Each save as sent; its answer is lost on the way back. */
let sent: { newContent: string; requestId: string }[];
const update = async ({ variables }: any) => {
  sent.push(variables.input);
  throw new Error("Network request failed");
};

const { EditTransactionScreen } = loadScreen(
  "edit-transaction-screen",
  () => undefined,
  {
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
      useUnsavedChangesGuard: stub,
    },
    "@/generated-graphql/graphql": {
      useGetLedgerEntryContextQuery: () => ({
        data: served,
        loading: false,
        refetch,
      }),
      useUpdateLedgerEntrySourceSliceMutation: () => [update],
    },
    "./save-failure": {
      selectOutcomeFailure: () => ({ kind: "other", message: "" }),
    },
  },
);

describe("Save on Edit Transaction after a lost answer", () => {
  it("sends the same edit again, and a new one once the text differs", async () => {
    reset();
    sent = [];
    let save = () => undefined;
    let editor: any;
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
      save = button.props.onPress;
    });
    await pass(50);
    const append = async (text: string) => {
      const { state } = page.view;
      page.view.dispatch({ selection: { anchor: state.doc.length } });
      type(text);
      await pass(500);
    };

    await append(":Coffee");
    save();
    await pass(100);
    save();
    await pass(100);
    await append("s");
    save();
    await pass(100);

    expect(sent.length).toBe(3);
    expect(typeof sent[0].requestId).toBe("string");
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2].newContent).toBe(`${sent[0].newContent}s`);
    expect(sent[2].requestId === sent[0].requestId).toBe(false);
  });
});
