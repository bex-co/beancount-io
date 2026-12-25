import path from "path";
import { makeVar } from "@apollo/client";
import {
  load,
  mount,
  nodes,
  pass,
  react,
  reset,
  SRC,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { DiscoveryStore } from "../discovery-store";

/**
 * w23-routine/528: a ledger is selected once the server says it can be read. A
 * link followed meanwhile opened its page over the list, and the answer then
 * selected the tapped ledger and closed that page. Runs the real screen, its
 * store and its hooks, with the checks held open.
 */
type Session = { userId: string; serverUrl: string; accessToken: string };
type Answer = "readable" | "failed";
const ANSWERS: Answer[] = ["readable", "failed"];
const alice: Session = {
  userId: "alice",
  serverUrl: "https://books.example/",
  accessToken: "first",
};
const LEDGERS = ["alice/books", "alice/trip", "alice/shop"];
const [BOOKS, TRIP, SHOP] = LEDGERS;

/** A module of which the screen needs only these; the rest is `stub`. */
const only = (known: object) =>
  new Proxy(known, {
    get: (module, key) => Reflect.get(module, key) ?? stub,
  });

/** Browse ledgers over Home, with the first ledger selected. */
async function openBrowse() {
  reset();
  const state = {
    session: alice as Session | null,
    focused: true,
    /** Where the screen sent the user. */
    went: [] as string[],
    toasts: [] as string[],
  };
  const ledgerVar = makeVar(BOOKS);
  const blurs = new Set<() => void>();
  const appStates = new Set<(next: string) => void>();
  const checks: { ledger: string; answer: (how: Answer) => Promise<void> }[] =
    [];
  const stars: { fail: () => Promise<void> }[] = [];
  const store = new DiscoveryStore({
    page: async () => ({
      hasMore: false,
      items: LEDGERS.map((id) => ({
        id,
        fullName: id,
        private: true,
        isStarred: false,
      })),
    }),
    star: () =>
      new Promise((_, reject) => {
        stars.push({
          fail: async () => {
            reject(new Error("lost"));
            await pass(0);
          },
        });
      }),
  });
  const client = {
    query: ({ variables }: { variables: { ledgerId: string } }) =>
      new Promise((resolve, reject) => {
        checks.push({
          ledger: variables.ledgerId,
          answer: async (how) => {
            if (how === "readable") resolve({ data: {} });
            else reject(new Error("refused, or lost on the way"));
            await pass(0);
          },
        });
      }),
  };
  const navigation = {
    isFocused: () => state.focused,
    addListener: (event: string, listener: () => void) => {
      expect(event).toBe("blur");
      blurs.add(listener);
      return () => void blurs.delete(listener);
    },
  };

  const modules: Record<string, unknown> = {
    react,
    "react-native": only({
      AppState: {
        addEventListener: (_: string, listener: (next: string) => void) => {
          appStates.add(listener);
          return { remove: () => void appStates.delete(listener) };
        },
      },
      FlatList: "FlatList",
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
      TextInput: "TextInput",
      useWindowDimensions: () => ({ fontScale: 1 }),
    }),
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: (read: () => unknown) => read(),
    },
    "expo-router": {
      useNavigation: () => navigation,
      useRouter: () => ({
        dismissTo: (href: string) => state.went.push(href),
      }),
    },
    "expo-web-browser": { dismissBrowser: () => undefined },
    "@/common/vars": { sessionVar: () => state.session, ledgerVar },
    "@/common/theme": only({ prefersStackedLayout: () => false }),
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks/use-toast": {
      useToast: () => ({
        showToast: ({ message }: { message: string }) =>
          state.toasts.push(message),
      }),
    },
    "./use-discovery": {
      useDiscovery: () => ({ store, state: store.getSnapshot() }),
    },
    "./discovery-store": require("../discovery-store"),
    "./discovery-tabs": { DiscoveryTabs: "DiscoveryTabs" },
  };
  const real = (file: string) =>
    load(path.join(SRC, file), modules, () => stub);
  for (const hook of ["use-close-on-link", "use-is-here", "use-pending-tap"]) {
    modules[`@/common/hooks/${hook}`] = real(`common/hooks/${hook}.ts`);
  }
  const screen = real("screens/ledger-selection/index.tsx");

  let tree: any;
  const root = mount(() => {
    tree = screen.LedgerSelectionScreen();
  });
  store.subscribe(() => root.render());
  await pass(1000);

  /** A ledger's row and its star, as the list last drew them. */
  const button = (kind: "open" | "star", id: string) => {
    const [{ props }] = nodes(tree, "FlatList");
    return props.data
      .flatMap((item: unknown) =>
        nodes(props.renderItem({ item }), "Pressable"),
      )
      .find(({ props }: any) => props.testID === `discovery-${kind}-${id}`)
      .props;
  };
  const press = async (kind: "open" | "star", id: string) => {
    const props = button(kind, id);
    if (!props.disabled) props.onPress();
    await pass(0);
  };
  const blur = () => {
    state.focused = false;
    for (const listener of [...blurs]) listener();
  };
  return {
    state,
    checks,
    stars,
    ledger: () => ledgerVar(),
    /** Selects a ledger as the app itself does, not by a tap. */
    replaceLedger: (id: string) => void ledgerVar(id),
    tap: (id: string) => press("open", id),
    /** Two taps before the list is drawn again. */
    doubleTap: async (id: string) => {
      const { onPress } = button("open", id);
      onPress();
      onPress();
      await pass(0);
    },
    star: (id: string) => press("star", id),
    async change(type: "DiscoveryTabs" | "TextInput", value: string) {
      const { props } = nodes(tree, type)[0];
      (props.onChange ?? props.onChangeText)(value);
      await pass(1000);
    },
    row: (id: string) => button("open", id).accessibilityState,
    /** Hears of the link first; its page then opens over the list. */
    async followLink() {
      (modules["@/common/hooks/use-close-on-link"] as any).closeOpenOverlays();
      blur();
      await pass(0);
    },
    blur,
    async returnToList() {
      state.focused = true;
      await pass(0);
    },
    back() {
      blur();
      root.unmount();
    },
    appState: (next: string) => {
      for (const listener of [...appStates]) listener(next);
    },
    listening: () => blurs.size + appStates.size,
  };
}
type Browse = Awaited<ReturnType<typeof openBrowse>>;

const outcome = ({ state: { went, toasts }, ledger }: Browse) => ({
  went,
  toasts,
  ledger: ledger(),
});
const nothing = { went: [], toasts: [], ledger: BOOKS };
const opened = (ledger: string) => ({
  went: ["/(app)/(tabs)"],
  toasts: [],
  ledger,
});
const failed = { ...nothing, toasts: ["discoveryActionError"] };

describe("tapping a ledger in Browse ledgers", () => {
  it("selects it and goes back to the tabs once it is known to be readable", async () => {
    const browse = await openBrowse();
    await browse.tap(TRIP);
    expect(outcome(browse)).toEqual(nothing);
    expect(browse.row(TRIP).busy).toBe(true);
    expect(browse.row(SHOP).busy).toBe(false);
    await browse.checks[0].answer("readable");
    expect(outcome(browse)).toEqual(opened(TRIP));
    expect(browse.listening()).toBe(0);
  });

  it("checks one ledger at a time, the first one tapped", async () => {
    const browse = await openBrowse();
    await browse.doubleTap(TRIP);
    await browse.tap(TRIP);
    await browse.tap(SHOP);
    expect(browse.row(SHOP).disabled).toBe(true);
    expect(browse.checks.map(({ ledger }) => ledger)).toEqual([TRIP]);
    await browse.checks[0].answer("readable");
    expect(outcome(browse)).toEqual(opened(TRIP));
  });

  it("says so when the check fails, keeps the ledger, and can be tapped again", async () => {
    const browse = await openBrowse();
    await browse.tap(TRIP);
    await browse.checks[0].answer("failed");
    expect(outcome(browse)).toEqual(failed);
    expect(browse.row(TRIP)).toEqual({
      selected: false,
      disabled: false,
      busy: false,
    });
    await browse.tap(TRIP);
    await browse.checks[1].answer("readable");
    expect(outcome(browse)).toEqual({
      ...opened(TRIP),
      toasts: failed.toasts,
    });
  });
});

const MOVES: [string, (browse: Browse) => unknown][] = [
  ["a link that is followed", (browse) => browse.followLink()],
  [
    "a link's page that has only just opened",
    (browse) => (browse.state.focused = false),
  ],
  [
    "a link that is followed, and Back to the list",
    async (browse) => {
      await browse.followLink();
      await browse.returnToList();
    },
  ],
  ["Back", (browse) => browse.back()],
  ["signing out", (browse) => (browse.state.session = null)],
  [
    "another user",
    (browse) => (browse.state.session = { ...alice, userId: "bob" }),
  ],
  [
    "another server",
    (browse) =>
      (browse.state.session = {
        ...alice,
        serverUrl: "https://other.example/",
      }),
  ],
];

describe("moving on during the check", () => {
  for (const [move, act] of MOVES) {
    for (const how of ANSWERS) {
      it(`leaves the user alone: ${move} (${how})`, async () => {
        const browse = await openBrowse();
        await browse.tap(TRIP);
        await act(browse);
        await browse.checks[0].answer(how);
        expect(outcome(browse)).toEqual(nothing);
        expect(browse.listening()).toBe(0);
      });
    }
  }

  for (const how of ANSWERS) {
    it(`opens the ledger tapped after coming back, and only that (${how})`, async () => {
      const browse = await openBrowse();
      await browse.tap(TRIP);
      await browse.followLink();
      await browse.returnToList();
      expect(browse.row(TRIP).busy).toBe(false);
      await browse.tap(SHOP);
      await browse.checks[0].answer(how);
      expect(outcome(browse)).toEqual(nothing);
      expect(browse.row(SHOP).busy).toBe(true);
      await browse.checks[1].answer("readable");
      expect(outcome(browse)).toEqual(opened(SHOP));
    });
  }
});

const STAYS: [string, (browse: Browse) => unknown][] = [
  ["another row's star", (browse) => browse.star(SHOP)],
  [
    "another tab of the list",
    (browse) => browse.change("DiscoveryTabs", "explore"),
  ],
  ["a search", (browse) => browse.change("TextInput", "shop")],
  [
    "the app sent to the background and brought back",
    (browse) => {
      for (const next of ["inactive", "background", "active"]) {
        browse.appState(next);
      }
    },
  ],
  [
    "a token refresh",
    (browse) => (browse.state.session = { ...alice, accessToken: "second" }),
  ],
  // The ledger guard does this under the list when the old one is gone.
  ["the app replacing the old ledger", (browse) => browse.replaceLedger(SHOP)],
];

describe("waiting for the check on the list", () => {
  for (const [what, act] of STAYS) {
    it(`still opens the ledger after ${what}`, async () => {
      const browse = await openBrowse();
      await browse.tap(TRIP);
      await act(browse);
      await browse.checks[0].answer("readable");
      expect(outcome(browse)).toEqual(opened(TRIP));
    });
  }
});

// w21/300, and w23-routine/528 for a link: the message came up over the screen
// the user had gone to.
describe("a star that fails", () => {
  it("says so on the list", async () => {
    const browse = await openBrowse();
    await browse.star(SHOP);
    await browse.stars[0].fail();
    expect(outcome(browse)).toEqual(failed);
  });

  for (const [move, act] of MOVES.filter(([move]) =>
    ["a link that is followed", "Back"].includes(move),
  )) {
    it(`says nothing after ${move}`, async () => {
      const browse = await openBrowse();
      await browse.star(SHOP);
      await act(browse);
      await browse.stars[0].fail();
      expect(outcome(browse)).toEqual(nothing);
    });
  }
});
