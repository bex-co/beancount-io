/**
 * w23-routine/508: the text box of a long narration ended 10 pt under the
 * keyboard. The bar was taken for 44 pt and iOS 27 draws 54, and the stack
 * reports the 54 only after a screen that opens with its field focused has
 * heard from the keyboard. These tests run the real view in a stand-in stack
 * and give it the three facts it needs in every order.
 */
import path from "path";
import {
  SRC,
  load,
  mount,
  pass,
  react,
  reset,
  stub,
} from "../../code-editor/__tests__/fixtures/editor-harness";

const SCREEN = 844;
const STATUS_BAR = 47;
/** The safe area below the body, which the screen keeps clear itself. */
const HOME_INDICATOR = 34;
const KEYBOARD_TOP = 516;
/** What the stack answers until the bar is laid out. */
const FIRST_GUESS = STATUS_BAR + 44;

type KeyboardEvent = { endCoordinates: { screenY: number } };

async function openScreen(bar: number, os = "ios") {
  reset();
  const listeners = new Map<string, (event: KeyboardEvent) => void>();
  const header = STATUS_BAR + bar;
  const phone = { header: FIRST_GUESS, animations: 0 };
  const { AboveKeyboardView } = load(
    path.join(SRC, "components/above-keyboard-view/index.tsx"),
    {
      react: { ...react, useLayoutEffect: react.useEffect },
      "react-native": {
        Keyboard: {
          addListener: (type: string, run: (event: KeyboardEvent) => void) => {
            listeners.set(type, run);
            return { remove: () => listeners.delete(type) };
          },
          scheduleLayoutAnimation: () => (phone.animations += 1),
        },
        Platform: { OS: os },
        View: "View",
      },
      "expo-router/react-navigation": { useHeaderHeight: () => phone.header },
    },
    () => stub,
  );
  let view: any;
  const root = mount(() => {
    view = AboveKeyboardView({ style: { flex: 1 }, children: null });
  });
  await pass(0);
  const layOut = (height: number) =>
    view.props.onLayout({ nativeEvent: { layout: { y: 0, height } } });
  // The body fills the whole screen until the stack makes room for the bar.
  layOut(SCREEN);
  await pass(0);

  const body = SCREEN - header - HOME_INDICATOR;
  const padding = () => view.props.style[1].paddingBottom as number;
  const keyboardTo = (screenY: number) =>
    listeners.get("keyboardWillShow")?.({ endCoordinates: { screenY } });
  return {
    phone,
    listeners,
    root,
    padding,
    keyboardTo,
    keyboardAway: () =>
      listeners.get("keyboardWillHide")?.({
        endCoordinates: { screenY: SCREEN },
      }),
    facts: {
      header: () => {
        phone.header = header;
        root.render();
      },
      body: () => layOut(body),
      keyboard: () => keyboardTo(KEYBOARD_TOP),
    },
    /** Where the content ends on screen, under the bar as it is drawn. */
    end: () => header + body - padding(),
  };
}

const ORDERS = [
  ["header", "body", "keyboard"],
  ["header", "keyboard", "body"],
  ["body", "header", "keyboard"],
  ["body", "keyboard", "header"],
  ["keyboard", "header", "body"],
  ["keyboard", "body", "header"],
] as const;

describe("the body of a pushed screen with the keyboard up", () => {
  for (const bar of [44, 54]) {
    for (const order of ORDERS) {
      it(`ends at the keyboard under a ${bar} pt bar: ${order.join(", ")}`, async () => {
        const screen = await openScreen(bar);
        for (const fact of order) {
          screen.facts[fact]();
          await pass(0);
        }
        expect(screen.end()).toBe(KEYBOARD_TOP);
      });
    }
  }

  it("takes its full height back when the keyboard goes", async () => {
    const screen = await openScreen(54);
    for (const fact of ORDERS[0]) screen.facts[fact]();
    await pass(0);
    screen.keyboardAway();
    await pass(0);
    expect(screen.padding()).toBe(0);
  });

  it("gives up nothing to a keyboard that ends below it", async () => {
    const screen = await openScreen(54);
    screen.facts.header();
    screen.facts.body();
    // A hardware keyboard, and iOS's 0 for a keyboard that cross-fades.
    for (const top of [SCREEN, 0]) {
      screen.keyboardTo(top);
      await pass(0);
      expect(screen.padding()).toBe(0);
    }
  });

  it("animates with the keyboard, once each time it moves", async () => {
    const screen = await openScreen(54);
    screen.keyboardTo(KEYBOARD_TOP);
    screen.keyboardTo(KEYBOARD_TOP);
    expect(screen.phone.animations).toBe(1);
    screen.keyboardTo(KEYBOARD_TOP - 44);
    expect(screen.phone.animations).toBe(2);
    screen.keyboardAway();
    screen.keyboardTo(KEYBOARD_TOP - 44);
    expect(screen.phone.animations).toBe(3);
  });

  it("stops listening when the screen closes", async () => {
    const screen = await openScreen(54);
    expect(screen.listeners.size).toBe(2);
    screen.root.unmount();
    expect(screen.listeners.size).toBe(0);
  });

  // Android resizes the window or not by itself (w21/608).
  it("leaves Android alone", async () => {
    const screen = await openScreen(54, "android");
    expect(screen.listeners.size).toBe(0);
    expect(screen.padding()).toBe(0);
  });
});
