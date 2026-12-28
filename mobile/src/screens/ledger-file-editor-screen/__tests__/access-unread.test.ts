import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/363: when the permission read (GetLedger) failed in transit, the
 * file editor told the owner "This ledger is read-only. Choose a ledger you
 * can edit…" and nothing on the screen read it again. Renders the editor
 * session on a loaded file with the real useLedgerAccess and selectors, the
 * permission read stubbed, React stubbed shallowly, and checks the notice,
 * the header's Save and the Try again for each answer.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

// State and refs keep their values across renders, in call order, so a tap's
// busy state shows on the next render.
let slots: unknown[] = [];
let slot = 0;
const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => {
    const i = slot++;
    if (!(i in slots)) slots[i] = typeof value === "function" ? value() : value;
    return [
      slots[i],
      (next: unknown) => {
        slots[i] = typeof next === "function" ? next(slots[i]) : next;
      },
    ];
  },
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => undefined,
  useRef: (current: unknown) => {
    const i = slot++;
    if (!(i in slots)) slots[i] = { current };
    return slots[i];
  },
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

const transpile = (file: string) =>
  ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

let guest: { ledgerId: string } | null = null;
let permissionRead: { data?: unknown; error?: unknown; loading?: boolean } = {};
let refetches = 0;
let refetchResult: () => Promise<unknown> = async () => undefined;
// The busy state's timer and the screen reader, under the test's control.
let timers: { ms: number; fire: () => void }[] = [];
let announced: string[] = [];
const fireTimers = () => {
  const due = timers;
  timers = [];
  due.forEach((timer) => timer.fire());
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

const retryBusy: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "../../../common/hooks/use-retry-busy.ts")),
  {
    exports: retryBusy,
    setTimeout: (fire: () => void, ms: number) => timers.push({ ms, fire }),
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "react-native": {
          AccessibilityInfo: {
            announceForAccessibility: (text: string) => announced.push(text),
          },
        },
      };
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);

const hook: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "../../../common/hooks/use-ledger-access.ts")),
  {
    exports: hook,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "@apollo/client": { useReactiveVar: (value: () => unknown) => value() },
        "@/common/vars": { ledgerVar: () => "alice/books" },
        "@/common/opening-ledger": { useAwaitsLedger: () => false },
        "@/generated-graphql/graphql": {
          useGetLedgerQuery: () => ({
            loading: false,
            ...permissionRead,
            refetch: () => {
              refetches += 1;
              return refetchResult();
            },
          }),
        },
        "@/common/ledger-access": require("../../../common/ledger-access"),
        "@/common/guest/guest-context": { useGuest: () => guest },
        "@/common/apollo/server-answers": {
          rereadOnServerAnswer: () => () => undefined,
        },
      };
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);

const editor: Record<string, any> = {};
vm.runInNewContext(
  `${transpile(path.join(__dirname, "..", "index.tsx"))}\nexports.LedgerFileEditorSession = LedgerFileEditorSession;`,
  {
    exports: editor,
    React: react,
    setTimeout,
    clearTimeout,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "react-native": {
          StyleSheet: {
            create: (styles: unknown) => styles,
            absoluteFill: "absoluteFill",
          },
          ActivityIndicator: "ActivityIndicator",
          useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
          Platform: { OS: "ios" },
          Alert: stub,
          ScrollView: "ScrollView",
          Text: "Text",
          TouchableOpacity: "TouchableOpacity",
          View: "View",
        },
        "expo-router": {
          Redirect: "Redirect",
          Stack: { Screen: "Stack.Screen" },
          useFocusEffect: () => undefined,
          useNavigation: () => stub,
          useRouter: () => stub,
        },
        "@expo/vector-icons": { Ionicons: "Ionicons" },
        "@/common/hooks/use-translations": {
          useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
        },
        "@/common/guest/guest-context": { useGuest: () => guest },
        "@/common/hooks/use-ledger-access": hook,
        "@/common/hooks/use-retry-busy": retryBusy,
        "@/common/hooks/use-ledger-errors": {
          useLedgerErrors: () => ({ errors: [], loaded: true }),
        },
        "@/components/keyboard-accessory-bar/use-keyboard-height": {
          useKeyboardHeight: () => 0,
        },
        "@/generated-graphql/graphql": {
          useGetLedgerFileQuery: () => ({
            data: { getLedgerFile: { content: "", sha: "a1", size: 0 } },
            loading: false,
            error: undefined,
            refetch: async () => undefined,
          }),
          useUpdateLedgerFileMutation: () => [stub, { loading: false }],
          useCreateLedgerFileMutation: () => [stub, { loading: false }],
        },
        // The file has loaded and drawn; no error of its own.
        "./select-editor-state": {
          selectLedgerFileEditorState: () => "content",
          coversEditorWithSkeleton: () => false,
        },
        "./utils": {
          editorPathLine: () => null,
          fileBannerErrors: () => [],
          readOnlyNoticeColors: () => ({}),
        },
      };
      return id in modules ? modules[id] : stub;
    },
  },
);

function renderEditor(): Node {
  slot = 0;
  return editor.LedgerFileEditorSession({
    ledgerId: "alice/books",
    path: "main.bean",
  });
}

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (match(el) ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, match)),
  );
}
const texts = (tree: Node): string[] =>
  findAll(tree, (node) => node.type === "Text").flatMap((node) =>
    node.children.filter((child) => typeof child === "string"),
  ) as string[];
const byTestID = (tree: Node, testID: string) =>
  findAll(tree, (node) => node.props.testID === testID);
const save = (tree: Node) =>
  findAll(tree, (node) => node.type === "Stack.Screen")[0].props.options
    .headerRight;

const offline = { networkError: new TypeError("Network request failed") };
const refusal = (code: string) => ({
  graphQLErrors: [{ message: "x", extensions: { code } }],
  networkError: null,
});
const ledger = (push: boolean) => ({
  getLedger: { id: "alice/books", permissions: { push, admin: false } },
});

beforeEach(() => {
  guest = null;
  permissionRead = {};
  refetches = 0;
  refetchResult = async () => undefined;
  slots = [];
  timers = [];
  announced = [];
});

describe("the file editor when the permission read got no answer", () => {
  it("says it couldn't check, not that the ledger is read-only, and hides Save", () => {
    permissionRead = { error: offline };
    const tree = renderEditor();
    expect(texts(tree).includes("ledgerEditorAccessUnread")).toBe(true);
    expect(texts(tree).includes("ledgerReadOnly")).toBe(false);
    expect(save(tree)).toBe(undefined);
  });

  it("checks again with Try again", async () => {
    permissionRead = { error: offline };
    const [retry] = byTestID(renderEditor(), "ledger-editor-access-retry");
    expect(texts(retry)).toEqual(["discoveryRetry"]);
    retry.props.onPress();
    await Promise.resolve();
    expect(refetches).toBe(1);
  });

  // w23-routine/366: the tap showed nothing while the read was on its way,
  // and one that failed again the same way rendered nothing at all.
  const retryOf = (tree: Node) =>
    byTestID(tree, "ledger-editor-access-retry")[0];
  const spinners = (tree: Node) =>
    findAll(tree, (node) => node.type === "ActivityIndicator");

  it("is busy while the read is on its way, and ignores a second tap", async () => {
    permissionRead = { error: offline };
    refetchResult = () => new Promise(() => undefined);
    const idle = retryOf(renderEditor());
    expect(idle.props.disabled).toBe(false);
    expect(spinners(idle)).toEqual([]);
    idle.props.onPress();
    idle.props.onPress();
    await settle();
    expect(refetches).toBe(1);
    const busy = retryOf(renderEditor());
    expect(busy.props.disabled).toBe(true);
    // Built in the vm's realm: compare its fields.
    expect({ ...busy.props.accessibilityState }).toEqual({
      busy: true,
      disabled: true,
    });
    // The spinner takes the label's place; the label keeps its room.
    expect(spinners(busy).length).toBe(1);
    expect(texts(busy)).toEqual(["discoveryRetry"]);
    busy.props.onPress();
    await settle();
    expect(refetches).toBe(1);
  });

  it("stays busy for a moment when the read fails again at once, then says so again", async () => {
    permissionRead = { error: offline };
    refetchResult = async () => {
      throw offline.networkError;
    };
    retryOf(renderEditor()).props.onPress();
    await settle();
    // Apollo renders nothing for an equal error; the tap still shows.
    expect(retryOf(renderEditor()).props.disabled).toBe(true);
    expect(announced).toEqual([]);
    // At least 600 ms (MIN_BUSY_MS), the shared tile's least busy time.
    expect(timers.map((timer) => timer.ms)).toEqual([600]);
    fireTimers();
    await settle();
    const after = retryOf(renderEditor());
    expect(after.props.disabled).toBe(false);
    expect(spinners(after)).toEqual([]);
    expect(announced).toEqual(["ledgerEditorAccessUnread"]);
    // And it can be tried again.
    after.props.onPress();
    await settle();
    expect(refetches).toBe(2);
  });

  it("announces nothing once the read answers", async () => {
    permissionRead = { error: offline };
    refetchResult = async () => {
      permissionRead = { data: ledger(true) };
    };
    retryOf(renderEditor()).props.onPress();
    await settle();
    const tree = renderEditor();
    expect(byTestID(tree, "ledger-editor-read-only")).toEqual([]);
    expect(typeof save(tree)).toBe("function");
    fireTimers();
    await settle();
    expect(announced).toEqual([]);
  });

  it("does the same for a server error, which is no answer about access", () => {
    permissionRead = { error: refusal("INTERNAL_SERVER_ERROR") };
    const tree = renderEditor();
    expect(texts(tree).includes("ledgerEditorAccessUnread")).toBe(true);
    expect(texts(tree).includes("ledgerReadOnly")).toBe(false);
  });

  it("says nothing while the first read is on its way, and hides Save", () => {
    permissionRead = { loading: true };
    const tree = renderEditor();
    expect(byTestID(tree, "ledger-editor-read-only")).toEqual([]);
    expect(save(tree)).toBe(undefined);
  });
});

describe("the file editor once the permission read answered", () => {
  for (const [name, read] of [
    ["a refusal", { error: refusal("FORBIDDEN") }],
    ["a ledger gone", { error: refusal("NOT_FOUND") }],
    ["a grant without push or admin", { data: ledger(false) }],
  ] as const) {
    it(`calls the ledger read-only on ${name}, with no Try again`, () => {
      permissionRead = read;
      const tree = renderEditor();
      expect(texts(tree).includes("ledgerReadOnly")).toBe(true);
      expect(texts(tree).includes("ledgerEditorAccessUnread")).toBe(false);
      expect(byTestID(tree, "ledger-editor-access-retry")).toEqual([]);
      expect(save(tree)).toBe(undefined);
    });
  }

  it("keeps cached permissions through a failed refetch (w21/151)", () => {
    permissionRead = { data: ledger(true), error: offline };
    const tree = renderEditor();
    expect(byTestID(tree, "ledger-editor-read-only")).toEqual([]);
    expect(typeof save(tree)).toBe("function");
  });

  it("gives a guest the guest copy", () => {
    guest = { ledgerId: "open_ledger/example" };
    permissionRead = { error: offline };
    const tree = renderEditor();
    expect(texts(tree).includes("guestReadOnlyEditor")).toBe(true);
    expect(texts(tree).includes("ledgerEditorAccessUnread")).toBe(false);
  });
});
