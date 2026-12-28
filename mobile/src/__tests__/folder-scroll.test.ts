import {
  loadScreen,
  type Node,
} from "../common/__tests__/fixtures/render-screen";

// w23-routine/523: one list served every folder of Files, so a folder opened
// again showed its tenth file first, and going up showed the parent partway
// down. The screen and its list are real here; the scroll view is a model of
// what iOS did on the simulator.

const WINDOW = 844;
/** The list's height, and how much of it the tab bar covers. */
const LIST = 747;
const BAR = 83;
const ROW = 45;

let ledger: string;
let fontScale: number;
/** What each folder lists, by ledger and path; a trailing slash is a folder. */
let listings: Record<string, string[]>;
let tapFilesTab: () => void;
let screen: ReturnType<typeof loadScreen>;
/** The native list on screen. */
let view: {
  key: string;
  y: number;
  /** Where its first frame stood, and how many rows that frame had. */
  first: { y: number; rows: number };
  /** The `contentOffset` it last took: iOS moves for another one only. */
  offset: number;
  list: Node;
};

const numbered = (count: number, name: (n: string) => string) =>
  Array.from({ length: count }, (_, i) => name(String(i + 1).padStart(2, "0")));
const years = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${from + i}/`);

const loadFiles = () =>
  loadScreen({
    file: "screens/ledger-file-browser-screen/index.tsx",
    component: "LedgerFileBrowserScreen",
    effects: true,
    real: ["./utils"],
    modules: {
      "react-native": {
        FlatList: "FlatList",
        StyleSheet: { create: (styles: unknown) => styles },
        Text: "Text",
        TouchableOpacity: "TouchableOpacity",
        View: "View",
        useWindowDimensions: () => ({ fontScale, height: WINDOW }),
      },
      "expo-router": {
        useFocusEffect: () => undefined,
        useNavigation: () => ({
          addListener: (_event: string, tapped: () => void) =>
            (tapFilesTab = tapped),
          isFocused: () => true,
        }),
        useScrollToTop: () => undefined,
      },
      "@/common/theme": {
        prefersStackedLayout: () => false,
        relaxLineHeights: (styles: unknown) => styles,
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "@/components/ledger-guard": { useLedgerGuard: () => ledger },
      "@/generated-graphql/graphql": {
        useGetLedgerDirContentQuery: ({
          variables: { ledgerId, dirPath },
        }: {
          variables: { ledgerId: string; dirPath?: string };
        }) => {
          const names = listings[`${ledgerId}/${dirPath ?? ""}`];
          if (!names) {
            return {
              loading: false,
              error: { graphQLErrors: [{ extensions: { code: "NOT_FOUND" } }] },
            };
          }
          return {
            loading: false,
            data: {
              getLedgerDirContent: names.map((listed) => {
                const name = listed.replace("/", "");
                return {
                  name,
                  path: dirPath ? `${dirPath}/${name}` : name,
                  type: listed.endsWith("/") ? "dir" : "file",
                };
              }),
            },
          };
        },
        useCreateLedgerFileMutation: () => [],
        useDeleteLedgerFileMutation: () => [],
      },
      "./folder-list": { FolderList: "FolderList" },
    },
  });

/** A freshly mounted list: its state goes with it. */
const loadList = () =>
  loadScreen({
    file: "screens/ledger-file-browser-screen/folder-list.tsx",
    component: "FolderList",
    modules: {
      "react-native": {
        FlatList: "FlatList",
        useWindowDimensions: () => ({ fontScale, height: WINDOW }),
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ bottom: BAR }),
      },
      "@/common/theme": { rowMinHeight: 44 },
    },
  });
let mounted: ReturnType<typeof loadList> | undefined;

/** iOS keeps an offset between the top and the end, the insets it has included. */
function within(y: number, { props }: Node, barInset: number): number {
  const margin = [props.contentContainerStyle]
    .flat()
    .reduce((sum, style) => sum + (style?.marginBottom ?? 0), 0);
  // The content container grows to the list's height less its margin.
  const content = Math.max(props.data.length * ROW, LIST - margin);
  const inset = barInset + (props.contentInset?.bottom ?? 0);
  return Math.max(0, Math.min(y, content + inset - LIST));
}

/** Renders until settled, and lets the native list follow. */
function show(): void {
  screen.render();
  screen.render();
  const element = screen.find(
    (node) => node.type === "FolderList" || node.type === "FlatList",
  );
  const draw = () =>
    mounted ? (mounted.render(element.props) as Node) : element;
  if (view?.key !== element.props.key) {
    mounted = element.type === "FolderList" ? loadList() : undefined;
    const list = draw();
    const offset = list.props.contentOffset?.y ?? 0;
    // Laid out before it is on screen, where the tab bar's inset reaches it.
    const y = within(offset, list, 0);
    const rows = list.props.initialNumToRender ?? 10;
    view = { key: element.props.key, y, first: { y, rows }, offset, list };
    list.props.onLayout?.();
  }
  view.list = draw();
  const offset = view.list.props.contentOffset?.y ?? 0;
  view.y = within(offset === view.offset ? view.y : offset, view.list, BAR);
  view.offset = offset;
}

function scrollTo(y: number): void {
  view.y = within(y, view.list, BAR);
  view.list.props.onScroll?.({
    nativeEvent: { contentOffset: { x: 0, y: view.y } },
  });
  show();
}

const names = () =>
  view.list.props.data.map((entry: { name: string }) => entry.name) as string[];
/** The first and last names in sight, above the tab bar. */
const inSight = () => {
  const shown = names().filter(
    (_, i) => i * ROW >= view.y && (i + 1) * ROW <= view.y + LIST - BAR,
  );
  return [shown[0], shown[shown.length - 1]];
};

function open(name: string): void {
  const index = names().indexOf(name);
  const row = view.list.props.renderItem({
    item: view.list.props.data[index],
    index,
  });
  screen
    .find((node) => (node.type as { name?: string }).name === "FileRow", row)
    .props.onPress();
  show();
}

function goUp(): void {
  screen
    .find((node) => /^ledgerNavigateUp/.test(node.props.accessibilityLabel))
    .props.onPress();
  show();
}

beforeEach(() => {
  ledger = "qa/books";
  fontScale = 1;
  listings = {
    "qa/books/": [...years(1995, 2026), "main.bean"],
    "qa/books/2025": [...numbered(30, (n) => `day-${n}/`), "all.bean"],
    "qa/books/2025/day-20": ["a.bean"],
    "qa/books/2026": numbered(30, (n) => `statement-${n}.bean`),
    "qa/taxes/": [...years(1990, 2026), "main.bean"],
  };
  mounted = undefined;
  view = undefined as unknown as typeof view;
  screen = loadFiles();
  show();
});

describe("Files, from folder to folder", () => {
  it("opens a folder at its top, the first time and again", () => {
    scrollTo(500);
    open("2025");
    expect(view.y).toBe(0);
    scrollTo(400);
    goUp();
    open("2025");
    expect(view.y).toBe(0);
    expect(inSight()[0]).toBe("day-01");
  });

  it("goes up to where the parent was left, one level at a time", () => {
    scrollTo(700);
    open("2025");
    scrollTo(600);
    open("day-20");
    goUp();
    expect(view.y).toBe(600);
    expect(names().indexOf("day-20") * ROW >= view.y).toBe(true);
    goUp();
    expect(view.y).toBe(700);
    expect(names().indexOf("2025") * ROW >= view.y).toBe(true);
  });

  it("goes up to the top of a parent left while it was pulled down", () => {
    view.list.props.onScroll?.({ nativeEvent: { contentOffset: { y: -60 } } });
    open("2025");
    goUp();
    expect(view.offset).toBe(0);
  });

  it("brings a parent left at its end back whole, not behind the tab bar", () => {
    scrollTo(10_000);
    expect(inSight()[1]).toBe("main.bean");
    const end = view.y;
    open("2026");
    goUp();
    expect(view.y).toBe(end);
    expect(inSight()[1]).toBe("main.bean");
  });

  it("stands there from the first frame, with rows down to the end of the screen", () => {
    scrollTo(10_000);
    const end = view.y;
    open("2026");
    expect(view.first.y).toBe(0);
    expect(view.first.rows * 44 >= WINDOW).toBe(true);
    goUp();
    expect(view.first.y).toBe(end);
    // Rows of one line, the lowest there are.
    expect(view.first.rows * 44 >= end + WINDOW).toBe(true);
  });

  it("starts at the root's top when the Files tab is tapped in a folder", () => {
    scrollTo(700);
    open("2025");
    tapFilesTab();
    show();
    expect(names()[0]).toBe("1995");
    expect(view.y).toBe(0);
  });
});

describe("Files, from ledger to ledger", () => {
  it("opens the other ledger's root at its top, and this one's when back", () => {
    scrollTo(700);
    ledger = "qa/taxes";
    show();
    expect(names()[0]).toBe("1990");
    expect(view.y).toBe(0);
    scrollTo(300);
    ledger = "qa/books";
    show();
    expect(names()[0]).toBe("1995");
    expect(view.y).toBe(0);
  });
});

describe("Files, within a folder", () => {
  it("keeps the place while its rows change", () => {
    open("2025");
    scrollTo(400);
    const { key } = view;
    // A delete, a new file, a refresh that finds nothing new.
    listings["qa/books/2025"].splice(3, 1);
    show();
    listings["qa/books/2025"].push("notes.bean");
    show();
    show();
    expect(view.key).toBe(key);
    expect(view.y).toBe(400);
  });

  it("leaves a parent gone back to where it is scrolled next", () => {
    scrollTo(700);
    open("2025");
    goUp();
    scrollTo(90);
    expect(view.y).toBe(90);
    fontScale = 2;
    show();
    expect(view.y).toBe(90);
  });

  it("cannot be scrolled when its rows fit above the tab bar", () => {
    listings["qa/books/2024"] = ["a.bean", "b.bean"];
    open("2024");
    scrollTo(50);
    expect(view.y).toBe(0);
  });
});

describe("Files, when the parent is not as it was left", () => {
  beforeEach(() => {
    scrollTo(700);
    open("2025");
  });

  it("steps up to the parent's place from a folder that is gone", () => {
    delete listings["qa/books/2025"];
    listings["qa/books/"] = listings["qa/books/"].filter((y) => y !== "2025/");
    show();
    expect(names().includes("2026")).toBe(true);
    expect(view.y).toBe(700);
  });

  it("shows the first rows of a parent that now fits the screen", () => {
    listings["qa/books/"] = ["2025/", "2026/", "main.bean"];
    goUp();
    expect(view.y).toBe(0);
    expect(inSight()).toEqual(["2025", "main.bean"]);
  });

  it("opens at the top after the text size changed: the rows moved", () => {
    fontScale = 2;
    show();
    goUp();
    expect(view.y).toBe(0);
  });

  it("starts each list at the top after a ledger switch, there and back", () => {
    ledger = "qa/taxes";
    show();
    expect(names()[0]).toBe("1990");
    expect(view.y).toBe(0);
    scrollTo(300);
    ledger = "qa/books";
    show();
    expect(view.y).toBe(0);
    goUp();
    expect(names()[0]).toBe("1995");
    expect(view.y).toBe(0);
  });
});
