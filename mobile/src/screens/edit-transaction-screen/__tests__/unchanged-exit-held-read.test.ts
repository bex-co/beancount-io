/**
 * w23-routine/556: a saved edit that keeps the entry's identity (a metadata
 * line) reads the entry again before it goes back. That read got no answer, and
 * the editor stayed open with Save off. Runs the real screen and the real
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
/** Every read of the entry after the save: never answered. */
let reads: number;
let backs: number;
let here: boolean;
const client = {
  query: () => {
    reads += 1;
    return new Promise(() => undefined);
  },
};
const router = { canGoBack: () => true, back: () => (backs += 1) };
const isHere = () => here;
const confirmWrite = async ({ perform }: any) => {
  await perform();
  return { ok: true };
};
const update = async () => ({
  data: {
    updateLedgerEntrySourceSlice: { newSha256sum: "b", entryHash: "e1" },
  },
});

const { EditTransactionScreen } = loadScreen(
  "edit-transaction-screen",
  () => undefined,
  {
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: () => "alice/books",
    },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useRouter: () => router,
    },
    "@/common/hooks/use-is-here": { useIsHere: () => isHere },
    "@/common/apollo/invalidate-ledger": {
      invalidateLedgerData: stub,
      ledgerRevisionVar: () => 0,
    },
    "@/common/hooks/use-ledger-write": { useLedgerWrite: () => confirmWrite },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: stub,
    },
    "@/generated-graphql/graphql": {
      useGetLedgerEntryContextQuery: () => ({ data: served, loading: false }),
      useUpdateLedgerEntrySourceSliceMutation: () => [update],
    },
  },
);

/** Edits the entry and taps Save. */
async function save() {
  reset();
  reads = 0;
  backs = 0;
  here = true;
  let press = () => undefined;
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
    press = button.props.onPress;
  });
  await pass(50);
  const { state } = page.view;
  page.view.dispatch({ selection: { anchor: state.doc.length } });
  type(" ; note");
  await pass(500);
  press();
  await pass(100);
}

describe("an edit that keeps the entry's identity, when the read after it gets no answer", () => {
  it("goes back at the limit", async () => {
    await save();
    expect([reads, backs]).toEqual([1, 0]);
    await pass(9_700);
    expect(backs).toBe(0);
    await pass(300);
    expect([reads, backs]).toEqual([1, 1]);
  });

  it("moves no other screen when the user has left", async () => {
    await save();
    here = false;
    await pass(20_000);
    expect([reads, backs]).toEqual([1, 0]);
  });
});
