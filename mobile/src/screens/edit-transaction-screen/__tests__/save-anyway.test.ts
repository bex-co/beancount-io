/**
 * The ledger refuses an edit for an error it would add, and cannot always tell a
 * right entry from a wrong one. Edit Transaction names the error and asks, and
 * only then saves the entry as it is (w31-routine/808). Runs the real screen and
 * the real editor; see `editor-harness.ts`.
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
import * as ledgerRefusal from "../../../common/ledger-refusal";
import { runLedgerWrite } from "../../../common/ledger-write";
import { loadScreen, type RaisedAlert } from "./fixtures/edit-transaction";

const served = {
  getLedgerEntryContext: {
    slice:
      '2026-08-19 * "food"\n  Assets:Bank  -62.10 USD\n  Expenses:Food  62.10 USD',
    sha256sum: "a",
    entry: {
      date: "2026-08-19",
      meta: { filename: "main.bean", lineno: 11 },
      postings: [],
    },
  },
};
const client = { query: async () => ({ data: {} }) };
const refetch = async () => ({ data: served });
/** Words with what they name, so that a test sees both. */
const i18n = {
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key}: ${Object.values(params).join(", ")}` : key,
};

const refusal = (extensions: object) =>
  Object.assign(new Error("Validation failed for entry"), {
    graphQLErrors: [{ message: "Validation failed for entry", extensions }],
  });
const SPOILS =
  "The pad would count that day twice. Or send this write with allowInvalid and do that next (main.bean:16)";
const SAYS =
  "ledgerWouldBreak: The pad would count that day twice. Or save this anyway and do that next (ledgerRefusalNearEntry)";

type Input = { newContent: string; requestId: string; allowInvalid?: true };
/** Each save as sent, and the answers to come: an error, or null for a success. */
let sent: Input[];
let answers: (Error | null)[];
let alerts: RaisedAlert[];
let toasts: string[];
let left: unknown[];
const update = async ({ variables }: { variables: { input: Input } }) => {
  sent.push(variables.input);
  const error = answers.shift();
  if (error) throw error;
  return {
    data: {
      updateLedgerEntrySourceSlice: { entryHash: "e2", newSha256sum: "b" },
    },
  };
};
const confirmWrite = (spec: Parameters<typeof runLedgerWrite>[1]) =>
  runLedgerWrite(
    {
      showToast: (message) => {
        toasts.push(message);
        return () => undefined;
      },
      haptics: { success: () => undefined, error: () => undefined },
      goBack: () => undefined,
    },
    spec,
  );

const { EditTransactionScreen } = loadScreen(
  "edit-transaction-screen",
  (alert) => alerts.push(alert),
  {
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: () => "alice/books",
    },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useRouter: () => router,
    },
    "@/common/apollo/invalidate-ledger": {
      invalidateLedgerData: stub,
      ledgerRevisionVar: () => 0,
    },
    "@/common/hooks/use-ledger-write": { useLedgerWrite: () => confirmWrite },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: stub,
    },
    "@/common/ledger-refusal": ledgerRefusal,
    "@/components/inline-error": { InlineError: "InlineError" },
    "@/generated-graphql/graphql": {
      useGetLedgerEntryContextQuery: () => ({
        data: served,
        loading: false,
        refetch,
      }),
      useUpdateLedgerEntrySourceSliceMutation: () => [update],
    },
    "@/translations": { i18n },
  },
);
const router = { dismissTo: (to: unknown) => left.push(to) };

/** The screen with an edit typed into it. */
async function edited() {
  reset();
  [sent, answers, alerts, toasts, left] = [[], [], [], [], []];
  const shown = { banner: null as string | null };
  let press = () => undefined;
  let editor: any;
  let webView: ReturnType<typeof bridge> | undefined;
  mount(() => {
    const body = EditTransactionScreen();
    const tree = body.type(body.props);
    shown.banner = nodes(tree, "InlineError")[0]?.props.message ?? null;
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
  const append = async (text: string) => {
    const { state } = page.view;
    page.view.dispatch({ selection: { anchor: state.doc.length } });
    type(text);
    await pass(500);
  };
  await append("\n  note: 1");
  return {
    shown,
    append,
    /** Presses Save, which the server answers with `answer`. */
    save: async (answer: Error | null) => {
      answers.push(answer);
      press();
      await pass(100);
    },
    /** Presses a button of the question on screen. */
    answerWith: async (button: number, answer?: Error | null) => {
      if (answer !== undefined) answers.push(answer);
      alerts.pop()!.buttons[button].onPress?.();
      await pass(100);
    },
  };
}
const refused = () =>
  refusal({ code: "VALIDATION_FAILED", newLedgerErrors: SPOILS });
const flags = () => sent.map(({ allowInvalid = false }) => allowInvalid);

describe("an edit that would add an error to the ledger", () => {
  it("is saved as it is once the user has read the error and says so", async () => {
    const screen = await edited();
    await screen.save(refused());

    expect(alerts.length).toBe(1);
    expect(alerts[0].title).toBe("editFailed");
    expect(alerts[0].message).toBe(`${SAYS}\n\nsaveAnywayHint`);
    expect(alerts[0].buttons.map(({ text, style }) => [text, style])).toEqual([
      ["ledgerEditorKeepEditing", "cancel"],
      ["saveAnyway", undefined],
    ]);
    // It stays above the text, to correct the entry by.
    expect(screen.shown.banner).toBe(SAYS);
    expect(toasts).toEqual(["saving"]);
    expect(left).toEqual([]);

    await screen.answerWith(1, null);
    expect(flags()).toEqual([false, true]);
    expect(sent[1].newContent).toBe(sent[0].newContent);
    expect(alerts).toEqual([]);
    expect(toasts.includes("editSuccess")).toBe(true);
    expect(left.length).toBe(1);
  });

  it("is checked again when Save is pressed, or the text is changed", async () => {
    const screen = await edited();
    await screen.save(refused());
    await screen.answerWith(0);
    expect(sent.length).toBe(1);

    await screen.save(refused());
    const question = alerts[0];
    await screen.append("2");
    await screen.answerWith(1, refused());
    expect(question.message).toBe(`${SAYS}\n\nsaveAnywayHint`);
    expect(flags()).toEqual([false, false, false]);
    expect(sent[2].newContent).toBe(`${sent[1].newContent}2`);
    // It is asked about as it is now.
    expect(alerts.length).toBe(1);
    await screen.answerWith(1, null);
    expect(flags()).toEqual([false, false, false, true]);
    expect(sent[3].newContent).toBe(sent[2].newContent);
  });

  it("is sent again as it was when the answer is lost", async () => {
    const screen = await edited();
    await screen.save(refused());
    await screen.answerWith(1, new Error("Network request failed"));
    expect(alerts).toEqual([]);
    expect(screen.shown.banner).toBe("ledgerWriteUnconfirmed");

    await screen.save(null);
    expect(sent[2]).toEqual(sent[1]);
    expect(flags()).toEqual([false, true, true]);
    expect(left.length).toBe(1);
  });
});

describe("an edit that is refused for another reason", () => {
  for (const [name, extensions] of Object.entries({
    "text the ledger cannot read": {
      code: "VALIDATION_FAILED",
      newLedgerErrors: "parse error: unexpected input (main.bean:12)",
    },
    "an imbalance": { code: "UNBALANCED", residual: "0.45 USD" },
  })) {
    it(`is not offered to be saved anyway: ${name}`, async () => {
      const screen = await edited();
      await screen.save(refusal(extensions));
      expect(alerts).toEqual([]);
      expect(screen.shown.banner?.startsWith("ledgerWouldBreak: ")).toBe(true);
      expect(toasts).toEqual(["saving", "editFailed"]);
    });
  }
});
