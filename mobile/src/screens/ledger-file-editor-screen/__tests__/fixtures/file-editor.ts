/**
 * The real file editor screen and the real editor, over a server with one file
 * whose answers the test holds back. See `editor-harness.ts`.
 */
import path from "path";
import {
  decodeLedgerFileContent,
  encodeLedgerFileContent,
} from "../../../../common/ledger-file-content";
import {
  BRIDGE_MS,
  SRC,
  bridge,
  editorLockModules,
  load,
  mount,
  nodes,
  page,
  pass,
  react,
  reset,
  stub,
} from "../../../../components/code-editor/__tests__/fixtures/editor-harness";

export let server: {
  text: string;
  sha: string;
  writes: string[];
  gone: boolean;
  /** Whether a read waits for `answer()`. */
  holdReads: boolean;
};
/** Ends the write, or the read, on its way: with an answer or a failure. */
export let reply: (failure?: Error) => void;
export let answer: (failure?: Error) => void;
export let alerts: { title: string; buttons: any[] }[];
export let clipboard: { copies: string[]; broken: boolean };
/** The label in the header, and whether it is a Save that cannot be tapped. */
export let header: string;
export let saveOff: boolean;
export let save: () => void;
export let insert: (text: string) => void;
export let unsaved: boolean;
/** Whether Back waits for a write instead of asking. */
export let backHeld: boolean;
let screen: ReturnType<typeof mount>;

const file = () => ({
  getLedgerFile: server.gone
    ? null
    : {
        content: encodeLedgerFileContent(server.text),
        encoding: "base64",
        sha: server.sha,
        size: server.text.length,
      },
});
const refused = (code: string) =>
  Object.assign(new Error(code), {
    graphQLErrors: [{ message: code, extensions: { code } }],
  });
/** Writes at once; the answer, or a failure, waits for `reply()`. */
const write = async (content: string, field: string) => {
  server.text = decodeLedgerFileContent(content, "base64");
  server.sha += "+";
  server.gone = false;
  server.writes.push(server.text);
  const { sha } = server;
  const failure = await new Promise<Error | undefined>((resolve) => {
    reply = resolve;
  });
  if (failure) throw failure;
  return { data: { [field]: { sha } } };
};
let opened: ReturnType<typeof file>;
const refetch = async () => {
  if (server.holdReads) {
    const failure = await new Promise<Error | undefined>((resolve) => {
      answer = resolve;
    });
    if (failure) throw failure;
  }
  // As Apollo does, the query on screen follows the read.
  opened = file();
  screen.render();
  return { data: opened };
};
const same = { t: (key: string) => key };
const router = { setParams: () => undefined };
const client = {};
const real = (id: string) =>
  /^@\/(components\/code-editor\/|common\/ledger-(conflict|file-content)$|common\/graphql-error-codes$)/.test(
    id,
  )
    ? require(path.join(SRC, id.slice(2)))
    : id === "./remote-read"
      ? require("../../remote-read")
      : stub;

const { LedgerFileEditorScreen } = load(
  path.join(__dirname, "..", "..", "index.tsx"),
  {
    react,
    "react-native": {
      Alert: {
        alert: (title: string, _message?: string, buttons: any[] = []) =>
          alerts.push({ title, buttons }),
      },
      Platform: { OS: "ios" },
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "expo-clipboard": {
      setStringAsync: async (copy: string) => {
        if (clipboard.broken) throw new Error("no clipboard");
        clipboard.copies.push(copy);
      },
    },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useFocusEffect: () => undefined,
      useNavigation: () => router,
      useRouter: () => router,
    },
    "@apollo/client": { useApolloClient: () => client },
    "@/common/graphql-error-codes": require("../../../../common/graphql-error-codes"),
    "@/common/hooks/use-translations": { useTranslations: () => same },
    "@/common/hooks/use-route-params": {
      useRouteParams: () => ({ path: "main.bean" }),
    },
    "@/common/route-ledger": { bindRouteLedger: () => ({ status: "bound" }) },
    "@/components/ledger-guard": { useLedgerGuard: () => "alice/books" },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true, unknownAccess: null }),
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ errors: [], loaded: true }),
    },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: (
        dirty: boolean,
        _: unknown,
        writing: boolean,
      ) => {
        unsaved = dirty;
        backHeld = writing;
      },
    },
    "@/common/new-ledger-error": { firstNewLedgerError: () => null },
    "@/common/ledger-refusal": {
      isAuthTeardownError: () => false,
      ledgerWriteFailureMessage: () => null,
    },
    "@/screens/plan-screen/use-plan-offer": {
      usePlanOffer: () => ({ offerLedgerLimit: async () => false }),
    },
    "@/components/keyboard-accessory-bar": {
      KEYBOARD_ACCESSORY_BAR_HEIGHT: 44,
      KeyboardAccessoryBar: "KeyboardAccessoryBar",
    },
    "@/components/keyboard-accessory-bar/use-keyboard-height": {
      useKeyboardHeight: () => 300,
    },
    "@/components/keyboard-accessory-bar/utils": {
      getKeyboardOverlap: () => 300,
    },
    "@/common/theme": {
      fonts: {},
      relaxLineHeights: (styles: unknown) => styles,
      useTheme: () => ({ colorTheme: { editor: { dark: false } } }),
    },
    "@/components/code-editor/code-editor": {
      __esModule: true,
      default: "CodeEditor",
    },
    ...editorLockModules,
    "@/common/ledger-file-types": { isBeancountFile: () => true },
    "@/generated-graphql/graphql": {
      useGetLedgerFileQuery: () => ({ data: opened, loading: false, refetch }),
      useUpdateLedgerFileMutation: () => [
        async ({ variables: { sha, content } }: any) => {
          if (server.gone) throw refused("NOT_FOUND");
          if (sha !== server.sha) throw refused("CONFLICT");
          return write(content, "updateLedgerFile");
        },
        { loading: false },
      ],
      useCreateLedgerFileMutation: () => [
        async ({ variables }: any) =>
          write(variables.content, "createLedgerFile"),
      ],
    },
    "./select-editor-state": require("../../select-editor-state"),
    "./utils": {
      editorPathLine: () => null,
      fileBannerErrors: () => [],
      readOnlyNoticeColors: () => ({}),
    },
  },
  real,
);

export const FIRST = `2026-08-20 * "Whole Foods"
  Assets:Cash  -62.10 USD
  Expenses:Food
`;

/** Opens the file, with the cursor after its first amount. */
export async function open() {
  reset();
  alerts = [];
  clipboard = { copies: [], broken: false };
  server = { text: FIRST, sha: "a", writes: [], gone: false, holdReads: false };
  opened = file();
  let webView: ReturnType<typeof bridge> | undefined;
  let props: any;
  screen = mount(() => {
    const session = LedgerFileEditorScreen();
    const tree = session.type(session.props);
    const [editor] = nodes(tree, "CodeEditor");
    // The first render is the load.
    if (!editor) return;
    props = editor.props;
    props.ref.current = { requestSave: () => webView?.requestSave() };
    if (webView) webView.send(props);
    else webView = bridge(props, () => props);
    const button = nodes(tree, "Stack.Screen")[0].props.options.headerRight();
    [header] = nodes(button, "Text")[0].children as string[];
    saveOff = button.type !== "TouchableOpacity" || button.props.disabled;
    save = button.props.onPress;
    insert = nodes(tree, "KeyboardAccessoryBar")[0].props.onInsert;
  });
  await pass(50);
  expect(text()).toBe(FIRST);
  cursorAfter("");
}
export const leave = () => screen.unmount();

export const text = (): string => page.view.state.doc.toString();
export const withTyped = (typed: string) =>
  FIRST.replace(" USD", ` USD${typed}`);
export const endOf = (typed: string) =>
  FIRST.indexOf(" USD") + 4 + typed.length;
export const cursorAfter = (typed: string) =>
  page.view.dispatch({ selection: { anchor: endOf(typed) } });

/** Taps a button of the last alert. */
export const press = (label: string) =>
  alerts[alerts.length - 1].buttons
    .find((button) => button.text === label)
    ?.onPress?.();

/** The file changes elsewhere, and Save meets "File Changed". */
export async function meetConflict() {
  server.text += "; agent\n";
  server.sha += "!";
  save();
  await pass(4 * BRIDGE_MS);
}
