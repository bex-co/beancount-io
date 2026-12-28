/**
 * w23-routine/496: a list with its search field or chips above it kept its
 * scroll offset when they changed what it shows, so a search opened on its worst
 * matches, with the best ones above the screen. These tests run the five real
 * screens over a list that keeps its offset as iOS does.
 */
import path from "path";
import {
  SRC,
  load,
  mount,
  nodes,
  pass,
  react as hooks,
  reset,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { DiscoveryStore } from "../../../screens/ledger-selection/discovery-store";

const ROW = 50;
const HEIGHT = 200;

/** The list on screen: a new set of rows only cuts its offset to their end. */
class FakeList {
  offset = 0;
  /** Scrolls the app asked for. */
  scrolls = 0;
  private sections: unknown[][] = [];
  private place(y: number) {
    const end = this.sections.flat().length * ROW - HEIGHT;
    this.offset = Math.max(0, Math.min(y, end));
  }
  show(sections: unknown[][]) {
    this.sections = sections;
    this.place(this.offset);
  }
  drag = (y: number) => this.place(y);
  scrollTo = ({ y }: { y: number }) => {
    this.scrolls += 1;
    this.place(y);
  };
  scrollToOffset = ({ offset }: { offset: number }) =>
    this.scrollTo({ y: offset });
  getScrollResponder = () => this;
  scrollToLocation = (to: { sectionIndex: number; itemIndex: number }) => {
    const above = this.sections.slice(0, to.sectionIndex).flat().length;
    this.scrollTo({ y: (above + to.itemIndex) * ROW });
  };
}

const react = {
  ...hooks,
  memo: (component: unknown) => component,
  useLayoutEffect: hooks.useEffect,
};
/** A module of which a screen needs only these; the rest is `stub`. */
const only = (known: object) =>
  new Proxy(known, {
    get: (module, key) => Reflect.get(module, key) ?? stub,
  });
const same = { t: (key: string) => key, locale: "en" };
const native = only({
  FlatList: "FlatList",
  Platform: { OS: "ios" },
  ScrollView: "ScrollView",
  SectionList: "SectionList",
  StyleSheet: { create: (styles: unknown) => styles, flatten: () => ({}) },
  TextInput: "TextInput",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
});
const { useTopOnNewSearch } = load(
  path.join(SRC, "common/hooks/use-top-on-new-search.ts"),
  { react },
  () => stub,
);
const shared = {
  react: { ...react, __esModule: true, default: react },
  "react-native": native,
  "react-native-safe-area-context": {
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
  },
  "@/common/hooks/use-top-on-new-search": { useTopOnNewSearch },
  "@/common/hooks/use-translations": { useTranslations: () => same },
  "@/common/theme": only({
    gutter: 16,
    prefersStackedLayout: () => false,
    relaxLineHeights: (styles: unknown) => styles,
    useTheme: () => ({ colorTheme: {} }),
  }),
  "@/common/rtl": only({
    isRtlLayout: () => false,
    layoutDirectionFactor: () => 1,
  }),
  "@/components/search-bar": { SearchBar: "SearchBar" },
  "@/components/time-range-pills": { TimeRangePills: "TimeRangePills" },
};

/** Opens a screen; what it returns reads the screen's last render. */
async function open(
  file: string,
  modules: Record<string, unknown>,
  render: (screen: any) => unknown,
  listType: string,
  sectionsOf: (list: any) => unknown[][],
) {
  reset();
  const screen = load(
    path.join(SRC, file),
    { ...shared, ...modules },
    () => stub,
  );
  let tree: any;
  let list: FakeList | null = null;
  const root = mount(() => {
    tree = render(screen);
    const [node] = nodes(tree, listType);
    list = node ? (list ?? new FakeList()) : null;
    if (!node) return;
    if (node.props.ref) node.props.ref.current = list;
    list!.show(sectionsOf(node));
  });
  await pass(1000);
  return {
    root,
    list: () => list!,
    rows: () => sectionsOf(nodes(tree, listType)[0]).flat(),
    /** Types in a field of the kind given, or picks a chip. */
    async change(type: string, value: unknown) {
      const field = nodes(tree, type)[0].props;
      (field.onChangeText ?? field.onChange)(value);
      await pass(0);
    },
  };
}

const sectionsOf = ({ props }: any) =>
  props.sections.map((section: any) => section.data);

// ─── Account picker ──────────────────────────────────────────────────────────

const ACCOUNTS = [
  ...Array.from({ length: 8 }, (_, i) => `Assets:Bank:Saving${i}`),
  ...Array.from({ length: 10 }, (_, i) => `Expenses:Food:Shop${i}`),
  "Expenses:Taxes:Federal",
];
const openPicker = async (selectedItem?: string, list = ACCOUNTS) => {
  const accounts = { list };
  const picker = await open(
    "screens/account-picker-screen/account-picker-screen.tsx",
    {
      "./picker-sections": require("../../../screens/account-picker-screen/picker-sections"),
      "./scroll-to-selected": require("../../../screens/account-picker-screen/scroll-to-selected"),
      "./create-account-prefill": { createdAccountName: () => "" },
      "@/common/account-close-dates": require("../../account-close-dates"),
      "@/common/clean-free-text": require("../../clean-free-text"),
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => new Map(),
      },
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite: true }),
      },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({
          expenses: accounts.list,
          data: {},
          loading: false,
        }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({ type: "to", selectedItem }),
      },
      "@/common/ledger-meta-utils": require("../../ledger-meta-utils"),
      "@/common/format-util": { getFormatDate: () => "2026-12-24" },
    },
    // Inside its ledger guard.
    (screen) => screen.AccountPickerScreen().children[0].type(),
    "SectionList",
    sectionsOf,
  );
  return { ...picker, accounts };
};

describe("the account picker", () => {
  it("opens at the current account", async () => {
    const picker = await openPicker("Expenses:Food:Shop3");
    expect(picker.list().offset).toBe(11 * ROW);
    expect((await openPicker()).list().offset).toBe(0);
  });

  it("starts a new search at its best match", async () => {
    const picker = await openPicker("Expenses:Food:Shop3");
    await picker.change("SearchBar", "sh");
    expect(picker.rows().length).toBe(10);
    expect(picker.list().offset).toBe(0);
    picker.list().drag(150);
    // The same accounts in the same order: the reader keeps their place.
    await picker.change("SearchBar", "shop");
    expect(picker.rows().length).toBe(10);
    expect(picker.list().offset).toBe(150);
    await picker.change("SearchBar", "e");
    expect(picker.list().offset).toBe(0);
  });

  it("starts at the best match when a search only ranks the same accounts anew", async () => {
    const picker = await openPicker(
      undefined,
      ["Food:Eshop", "Shop:Efood"].flatMap((name) =>
        [1, 2, 3, 4].map((i) => `Expenses:${name}${i}`),
      ),
    );
    await picker.change("SearchBar", "food");
    const byFood = picker.rows();
    picker.list().drag(150);
    await picker.change("SearchBar", "shop");
    expect([...picker.rows()].sort()).toEqual([...byFood].sort());
    expect(picker.rows()[0] === byFood[0]).toBe(false);
    expect(picker.list().offset).toBe(0);
  });

  it("starts a chip at its first account, and All after it", async () => {
    const picker = await openPicker("Expenses:Food:Shop3");
    await picker.change("TimeRangePills", "Expenses");
    expect(picker.rows()[0]).toBe("Expenses:Food:Shop0");
    expect(picker.list().offset).toBe(0);
    picker.list().drag(200);
    await picker.change("TimeRangePills", null);
    expect(picker.rows().length).toBe(ACCOUNTS.length);
    expect(picker.list().offset).toBe(0);
  });

  it("starts at the top once a search is cleared", async () => {
    const picker = await openPicker("Expenses:Food:Shop3");
    await picker.change("SearchBar", "shop");
    picker.list().drag(150);
    await picker.change("SearchBar", "");
    await pass(1000);
    expect(picker.list().offset).toBe(0);
  });

  it("drops a scroll to the current account that a search overtook", async () => {
    // Not in the ledger yet when the picker opens, so nothing scrolled to it.
    const picker = await openPicker("Expenses:Food:Shop99");
    await picker.change("SearchBar", "tax");
    picker.accounts.list = [...ACCOUNTS, "Expenses:Food:Shop99"];
    picker.root.render();
    await picker.change("SearchBar", "");
    await pass(1000);
    expect(picker.rows().includes("Expenses:Food:Shop99")).toBe(true);
    expect(picker.list().offset).toBe(0);
  });

  it("stays where it is when the ledger is read again", async () => {
    const picker = await openPicker();
    await picker.change("SearchBar", "shop");
    picker.list().drag(150);
    const { scrolls } = picker.list();
    picker.accounts.list = [...ACCOUNTS, "Expenses:Food:Shop99"];
    picker.root.render();
    await pass(1000);
    expect(picker.rows().length).toBe(11);
    expect(picker.list().offset).toBe(150);
    expect(picker.list().scrolls).toBe(scrolls);
  });
});

// ─── Browse ledgers ──────────────────────────────────────────────────────────

const openBrowse = async () => {
  /** Answers the oldest read still waiting, with ledgers of this name. */
  const waiting: ((name: string) => void)[] = [];
  const store = new DiscoveryStore({
    page: (_tab, _query, page) =>
      new Promise((resolve) => {
        waiting.push((name) =>
          resolve({
            hasMore: true,
            items: Array.from({ length: 20 }, (_, i) => {
              const id = `${name}/${i % 2 ? "shop" : "home"}-${page}-${i}`;
              return { id, fullName: id, private: false };
            }),
          }),
        );
      }),
    star: async () => true,
  });
  const browse = await open(
    "screens/ledger-selection/index.tsx",
    {
      "./discovery-store": require("../../../screens/ledger-selection/discovery-store"),
      "./discovery-tabs": { DiscoveryTabs: "DiscoveryTabs" },
      "./use-discovery": {
        useDiscovery: () => ({ store, state: store.getSnapshot() }),
      },
    },
    (screen) => screen.LedgerSelectionScreen(),
    "FlatList",
    // Until the answer, a skeleton as tall as it is at a large text size.
    ({ props }) => [props.data.length > 0 ? props.data : Array(8).fill("")],
  );
  store.subscribe(() => browse.root.render());
  const answer = async (name: string) => {
    waiting.splice(0).forEach((reply) => reply(name));
    await pass(0);
  };
  await answer("mine");
  return { ...browse, store, answer };
};

describe("Browse ledgers", () => {
  it("starts a tab and a search in Explore at their first ledger", async () => {
    const browse = await openBrowse();
    browse.list().drag(200);
    await browse.change("DiscoveryTabs", "explore");
    await browse.answer("all");
    expect(browse.rows().length).toBe(20);
    expect(browse.list().offset).toBe(0);
    browse.list().drag(200);
    await browse.change("TextInput", "co");
    await pass(300);
    await browse.answer("co");
    expect(browse.list().offset).toBe(0);
  });

  it("scrolls when the search is typed, not when it is answered", async () => {
    const browse = await openBrowse();
    await browse.change("DiscoveryTabs", "explore");
    await browse.answer("all");
    browse.list().drag(200);
    await browse.change("TextInput", "co");
    const { scrolls } = browse.list();
    await pass(300);
    await browse.answer("co");
    expect(browse.rows().length).toBe(20);
    expect(browse.list().scrolls).toBe(scrolls);
  });

  it("starts at the top although one unanswered search follows another", async () => {
    const browse = await openBrowse();
    await browse.change("DiscoveryTabs", "explore");
    await browse.answer("all");
    await browse.change("TextInput", "c");
    const { scrolls } = browse.list();
    await browse.change("TextInput", "co");
    expect(browse.list().scrolls).toBe(scrolls + 1);
  });

  it("keeps its place through Load more, a refresh and a typed space", async () => {
    const browse = await openBrowse();
    await browse.change("DiscoveryTabs", "explore");
    await browse.answer("all");
    browse.list().drag(200);
    void browse.store.loadMore();
    await browse.answer("all");
    expect(browse.rows().length).toBe(40);
    void browse.store.load("explore", "", true);
    await browse.answer("new");
    expect(browse.list().offset).toBe(200);
    await browse.change("TextInput", " ");
    expect(browse.list().offset).toBe(200);
  });

  it("starts a search of your own ledgers at its first match", async () => {
    const browse = await openBrowse();
    browse.list().drag(200);
    await browse.change("TextInput", "mine");
    expect(browse.rows().length).toBe(20);
    expect(browse.list().offset).toBe(200);
    await browse.change("TextInput", "shop");
    expect(browse.rows().length).toBe(10);
    expect(browse.list().offset).toBe(0);
    browse.list().drag(200);
    await browse.change("TextInput", "");
    expect(browse.rows().length).toBe(20);
    expect(browse.list().offset).toBe(0);
  });
});

// ─── Payee and Narration ─────────────────────────────────────────────────────

const suggestions = Array.from({ length: 20 }, (_, i) =>
  i % 2 ? `Cafe ${i}` : `Market ${i}`,
);
const openText = (multiline: boolean) =>
  open(
    "components/text-input-screen/index.tsx",
    {
      "./match-suggestions": require("../../../components/text-input-screen/match-suggestions"),
      "@/common/clean-free-text": require("../../clean-free-text"),
      "@/common/draft-dirty": require("../../draft-dirty"),
      "@/translations": { i18n: same },
      "@/components/crossfade": { FadeInView: "FadeInView" },
    },
    (screen) =>
      screen.TextInputScreen({ headerTitle: "Payee", multiline, suggestions }),
    "ScrollView",
    (list) => [nodes(list, "FadeInView")[0].children],
  );

describe("Payee and Narration suggestions", () => {
  it("start at their first match", async () => {
    for (const multiline of [false, true]) {
      const screen = await openText(multiline);
      screen.list().drag(600);
      await screen.change("TextInput", "ca");
      expect(screen.rows().length).toBe(10);
      expect(screen.list().offset).toBe(0);
      screen.list().drag(150);
      await screen.change("TextInput", "caf");
      expect(screen.list().offset).toBe(150);
      await screen.change("TextInput", "");
      expect(screen.rows().length).toBe(20);
      expect(screen.list().offset).toBe(0);
    }
  });
});

// ─── The drawer's ledger filter ──────────────────────────────────────────────

describe("the drawer's ledger filter", () => {
  it("starts at its first match, and at the top once cleared", async () => {
    const ledgers = Array.from({ length: 20 }, (_, i) => ({
      id: `me/${i % 2 ? "shop" : "home"}-${i}`,
      name: `${i % 2 ? "shop" : "home"}-${i}`,
      fullName: `me/${i % 2 ? "shop" : "home"}-${i}`,
    }));
    const drawer = await open(
      "components/ledger-drawer/ledger-drawer.tsx",
      {
        "./drawer-ledgers": require("../../../components/ledger-drawer/drawer-ledgers"),
      },
      (screen) =>
        screen.LedgerDrawer({
          open: true,
          data: { ledgerId: "me/home-0", ledgers },
        }),
      "SectionList",
      sectionsOf,
    );
    drawer.list().drag(600);
    await drawer.change("SearchBar", "shop");
    expect(drawer.rows().length).toBe(10);
    expect(drawer.list().offset).toBe(0);
    drawer.list().drag(150);
    await drawer.change("SearchBar", "");
    expect(drawer.rows().length).toBe(20);
    expect(drawer.list().offset).toBe(0);
  });
});

// ─── Transactions ────────────────────────────────────────────────────────────

describe("Transactions", () => {
  const openJournal = async () => {
    const vars = {
      filters: { ledgerId: "me/books", filters: { account: "" } },
      search: null as null | Record<string, unknown>,
      reset: 0,
    };
    const today = { is: "2026-12-24" };
    const journal = await open(
      "screens/transactions-screen/transactions-screen.tsx",
      {
        "./filters/scoped-search": require("../../../screens/transactions-screen/filters/scoped-search"),
        "./filters/select-filter-query": {
          selectFiltersForLedger: ({ filters }: any) => filters,
          countActiveFilters: () => 0,
          toFilterQuery: () => ({ time: today.is }),
        },
        "./filters/var": {
          transactionFiltersVar: () => vars.filters,
          transactionSearchVar: () => vars.search,
          transactionSearchResetVar: () => vars.reset,
        },
        "@apollo/client": {
          NetworkStatus: {},
          useApolloClient: () => stub,
          useReactiveVar: (read: () => unknown) => read(),
        },
        "@/common/guest/guest-context": { useGuest: () => null },
        "@/common/hooks": {
          useDebouncedValue: (value: unknown) => value,
          useThemeStyle: () => ({}),
        },
        "@/common/hooks/use-today": { useToday: () => today.is },
        "@/components/ledger-guard": {
          LedgerGuard: "LedgerGuard",
          useLedgerGuard: () => "me/books",
        },
        "@/generated-graphql/graphql": {
          useGetLedgerJournalQuery: () => ({ loading: false }),
        },
      },
      (screen) => screen.TransactionsScreen().children[0].type(),
      "SectionList",
      // The answer is the server's; only the offset matters here.
      () => [Array.from({ length: 20 })],
    );
    return { ...journal, vars, today };
  };

  it("starts a journal link and a tag chip at the first transaction", async () => {
    const journal = await openJournal();
    journal.list().drag(600);
    journal.vars.filters = {
      ledgerId: "me/books",
      filters: { account: "Expenses:Food" },
    };
    journal.vars.reset = 1;
    journal.root.render();
    await pass(0);
    expect(journal.list().offset).toBe(0);
    journal.list().drag(600);
    journal.vars.search = {
      ledgerId: "me/books",
      text: "#trip",
      reset: 2,
      exact: true,
    };
    journal.vars.reset = 2;
    journal.root.render();
    await pass(0);
    expect(journal.list().offset).toBe(0);
  });

  it("keeps its place at midnight and when the same link opens again", async () => {
    const journal = await openJournal();
    journal.list().drag(600);
    journal.today.is = "2026-12-25";
    journal.vars.filters = {
      ledgerId: "me/books",
      filters: { account: "" },
    };
    journal.vars.reset = 1;
    journal.root.render();
    await pass(0);
    expect(journal.list().offset).toBe(600);
  });
});
