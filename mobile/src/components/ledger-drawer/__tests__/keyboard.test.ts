/**
 * w23-routine/506: the drawer left the on-screen keyboard up as it opened and
 * as it closed. Runs the real drawer and its real swipe, over a keyboard that
 * confirms the word being typed as it goes, as iOS's does.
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
} from "../../code-editor/__tests__/fixtures/editor-harness";

const WIDTH = 340;
const react = { ...hooks, useLayoutEffect: hooks.useEffect };
/** A module of which the drawer needs only these; the rest is `stub`. */
const only = (known: object) =>
  new Proxy(known, {
    get: (module, key) => Reflect.get(module, key) ?? stub,
  });
const ledgers = Array.from({ length: 20 }, (_, i) => ({
  id: `me/book-${i}`,
  name: `book-${i}`,
  fullName: `me/book-${i}`,
}));

/** The drawer, closed, in a layout that runs in the direction given. */
async function mountDrawer(direction: 1 | -1 = 1) {
  reset();
  let open = false;
  let dismissed = 0;
  let tree: any;
  /** The filter's text, while a word of it is still being typed. */
  let typing: string | null = null;
  const swipe: Record<string, (...args: any[]) => void> = {};
  const pan: any = new Proxy(
    {},
    {
      get: (_, name: string) => (handler: any) => {
        swipe[name] = handler;
        return pan;
      },
    },
  );
  const filter = () => nodes(tree, "SearchBar")[0].props;
  const { LedgerDrawer } = load(
    path.join(SRC, "components/ledger-drawer/ledger-drawer.tsx"),
    {
      react: { ...react, __esModule: true, default: react },
      "react-native": only({
        Keyboard: {
          dismiss() {
            dismissed += 1;
            const word = typing;
            typing = null;
            if (word === null) return;
            // From the native field, so it arrives after this update.
            setImmediate(() => filter().onChangeText(word));
          },
        },
        SectionList: "SectionList",
        StyleSheet: { create: (styles: unknown) => styles },
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1, width: WIDTH / 0.85 }),
      }),
      "react-native-gesture-handler": only({ Gesture: { Pan: () => pan } }),
      "react-native-reanimated": only({
        runOnJS: (fn: unknown) => fn,
        runOnUI: (fn: unknown) => fn,
        useSharedValue: (value: unknown) => react.useMemo(() => ({ value })),
        withSpring: (target: number) => target,
      }),
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
      },
      "./drawer-ledgers": require("../drawer-ledgers"),
      "./drawer-motion": require("../drawer-motion"),
      "@/common/rtl": only({ layoutDirectionFactor: () => direction }),
      "@/common/theme": only({
        prefersStackedLayout: () => false,
        relaxLineHeights: (styles: unknown) => styles,
      }),
      "@/components/search-bar": { SearchBar: "SearchBar" },
    },
    () => stub,
  );
  const set = async (next: boolean) => {
    open = next;
    root.render();
    await pass(0);
    await pass(0);
  };
  const root = mount(() => {
    tree = LedgerDrawer({
      open,
      onOpen: () => void set(true),
      onClose: () => void set(false),
      data: { ledgerId: "me/book-0", ledgers },
    });
  });
  await pass(0);
  return {
    set,
    isOpen: () => open,
    dismissed: () => dismissed,
    filter: () => filter().value,
    rows: () =>
      nodes(tree, "SectionList")[0].props.sections.flatMap(
        (section: any) => section.data,
      ).length,
    async type(text: string) {
      filter().onChangeText(text);
      typing = text;
      await pass(0);
    },
    /** Drags by a part of the drawer's width, inward if positive, and lets go. */
    async drag(part: number) {
      const translationX = part * WIDTH * direction;
      swipe.onStart({ translationX: 0 });
      swipe.onUpdate({ translationX });
      swipe.onEnd({ translationX, velocityX: 0 }, true);
      await pass(0);
      await pass(0);
    },
  };
}

describe("the keyboard and the ledger drawer", () => {
  it("goes as the drawer opens, and as it closes", async () => {
    const drawer = await mountDrawer();
    // A field of the page the app starts on keeps the focus.
    expect(drawer.dismissed()).toBe(0);
    await drawer.set(true);
    expect(drawer.dismissed()).toBe(1);
    await drawer.set(false);
    expect(drawer.dismissed()).toBe(2);
  });

  it("goes with a swipe only once the drawer opens or closes", async () => {
    for (const direction of [1, -1] as const) {
      const drawer = await mountDrawer(direction);
      await drawer.drag(0.3);
      expect(drawer.isOpen()).toBe(false);
      expect(drawer.dismissed()).toBe(0);
      await drawer.drag(0.8);
      expect(drawer.isOpen()).toBe(true);
      expect(drawer.dismissed()).toBe(1);
      await drawer.type("book-1");
      await drawer.drag(-0.3);
      expect(drawer.isOpen()).toBe(true);
      expect(drawer.dismissed()).toBe(1);
      expect(drawer.filter()).toBe("book-1");
      await drawer.drag(-0.8);
      expect(drawer.isOpen()).toBe(false);
      expect(drawer.dismissed()).toBe(2);
    }
  });

  it("does not bring the filter back with the word it confirms", async () => {
    const drawer = await mountDrawer();
    await drawer.set(true);
    await drawer.type("book-1");
    expect(drawer.rows()).toBe(11);
    await drawer.set(false);
    expect(drawer.filter()).toBe("");
    await drawer.set(true);
    expect(drawer.filter()).toBe("");
    expect(drawer.rows()).toBe(ledgers.length);
  });
});
