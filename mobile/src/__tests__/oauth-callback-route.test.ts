import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { callbackUrlFromParams } from "../common/oauth/callback-url";
import { OAuthAuthorizationError } from "../common/oauth/authorization-result";

/**
 * `/oauth/callback` can open without a sign-in in progress: from a bare URL, or
 * from one whose response cannot be completed. A signed-in arrival goes back
 * into the app; anyone else gets the failure card and its way out. A sign-in
 * that completes here is left to its finisher, which owns the navigation.
 */
type Element = {
  type: unknown;
  props: Record<string, any>;
  children: unknown[];
};
type Params = Record<string, string | string[]>;

const SRC = path.join(__dirname, "..");
const SERVER = "https://books.example.test/";
const TABS = "/(app)/(tabs)";
const RESPONSE: Params = { code: "c", state: "s", iss: "i" };

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Opens the screen, with its real arrival hook, over a small React. */
function open(options: { params: Params; signedIn: boolean; guest?: boolean }) {
  let session = options.signedIn ? { userId: "ada" } : null;
  const replaced: string[] = [];
  const completing: string[] = [];
  let guestEnded = false;
  let settle = { resolve: () => {}, reject: (_error: Error) => {} };

  const slots: any[] = [];
  let at = 0;
  let effects: (() => void)[] = [];
  const react = {
    createElement: (
      type: unknown,
      props: Record<string, unknown> | null,
      ...children: unknown[]
    ): Element => ({ type, props: props ?? {}, children: children.flat() }),
    useState: (initial: unknown) => {
      const slot = at++;
      if (!(slot in slots)) {
        slots[slot] = typeof initial === "function" ? initial() : initial;
      }
      return [slots[slot], (next: unknown) => (slots[slot] = next)];
    },
    useRef: (initial: unknown) => (slots[at++] ??= { current: initial }),
    useCallback: (fn: unknown) => fn,
    useEffect: (effect: () => void, deps: unknown[]) => {
      const slot = at++;
      const before: unknown[] | undefined = slots[slot];
      if (before && deps.every((dep, i) => Object.is(dep, before[i]))) return;
      slots[slot] = deps;
      effects.push(effect);
    },
  };

  let focused = false;
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Redirect: "Redirect",
      router: { replace: (href: string) => replaced.push(href) },
      useLocalSearchParams: () => options.params,
      // The screen takes focus once, when it opens.
      useFocusEffect: (effect: () => void) => {
        if (!focused) effects.push(effect);
        focused = true;
      },
    },
    "@/common/oauth/authorization-completion": {
      completeOAuthAuthorization: (url: string) => {
        completing.push(url);
        return new Promise<void>((resolve, reject) => {
          settle = { resolve, reject };
        });
      },
    },
    "@/common/oauth/authorization-result": { OAuthAuthorizationError },
    "@/common/oauth/callback-url": { callbackUrlFromParams },
    "@/common/oauth/native-redirect": {
      currentOAuthRedirectUri: () => "io.beancount.ios:/oauth/callback",
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
    "@/common/vars": { sessionVar: () => session },
    "@/common/vars/server-url": { getServerUrl: () => SERVER },
    "@/common/guest/guest-state": {
      guestVisitVar: () => (options.guest ? { serverUrl: SERVER } : null),
      endGuestSignIn: () => {
        guestEnded = true;
      },
    },
    "@/components/button": { Button: "Button" },
  };
  const load = (file: string): Record<string, any> => {
    const { outputText } = ts.transpileModule(
      fs.readFileSync(path.join(SRC, file), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2019,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      },
    );
    const exports: Record<string, any> = {};
    vm.runInNewContext(outputText, {
      exports,
      React: react,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`No stand-in for ${id}`);
        return modules[id];
      },
    });
    return exports;
  };
  modules["@/common/hooks/use-signed-in-on-arrival"] = load(
    "common/hooks/use-signed-in-on-arrival.ts",
  );
  const { OAuthCallbackScreen } = load(
    "screens/oauth-callback-screen/oauth-callback-screen.tsx",
  );

  /** Renders, runs the effects that are due, and renders what they changed. */
  const render = (): Element => {
    at = 0;
    const tree = OAuthCallbackScreen();
    if (effects.length === 0) return tree;
    const due = effects;
    effects = [];
    due.forEach((effect) => effect());
    return render();
  };
  const find = (type: string, node: unknown = render()): Element[] => {
    if (!node || typeof node !== "object") return [];
    const element = node as Element;
    return [
      ...(element.type === type ? [element] : []),
      ...element.children.flatMap((child) => find(type, child)),
    ];
  };
  render();

  return {
    replaced,
    completing,
    guestEnded: () => guestEnded,
    signIn: () => {
      session = { userId: "ada" };
    },
    complete: async () => {
      settle.resolve();
      await flush();
    },
    fail: async (error = new OAuthAuthorizationError("invalid_response")) => {
      settle.reject(error);
      await flush();
    },
    /** What the user sees: where it redirects, or the card's text. */
    shows: () => {
      const [redirect] = find("Redirect");
      if (redirect) return `redirect ${redirect.props.href}`;
      return find("Text")
        .map((text) => text.children.join(""))
        .join(" / ");
    },
    buttons: () => find("Button"),
  };
}

describe("OAuth callback screen", () => {
  it("sends a signed-in arrival with no response back into the app", () => {
    const screen = open({ params: {}, signedIn: true });
    expect(screen.shows()).toBe(`redirect ${TABS}`);
    expect(screen.completing).toEqual([]);
  });

  it("sends a signed-in arrival back into the app when its response cannot be completed", async () => {
    const screen = open({ params: { x: "1" }, signedIn: true });
    expect(screen.completing).toEqual(["io.beancount.ios:/oauth/callback?x=1"]);
    expect(screen.shows()).toBe("signIn / loading");
    await screen.fail();
    expect(screen.shows()).toBe(`redirect ${TABS}`);
  });

  it("shows a signed-out arrival the failure card, with its button", async () => {
    const bare = open({ params: {}, signedIn: false });
    const failed = open({ params: { x: "1" }, signedIn: false });
    await failed.fail();
    for (const screen of [bare, failed]) {
      expect(screen.shows()).toBe("journalError");
      expect(screen.buttons().length).toBe(1);
      screen.buttons()[0].props.onPress();
      expect(screen.replaced).toEqual(["/auth/welcome"]);
    }
  });

  it("leaves a sign-in that completes here to its finisher", async () => {
    const screen = open({ params: RESPONSE, signedIn: false });
    expect(screen.shows()).toBe("signIn / loading");
    // The session appears before the finisher has chosen where to go.
    screen.signIn();
    expect(screen.shows()).toBe("signIn / loading");
    await screen.complete();
    expect(screen.shows()).toBe("signIn / loading");
    expect(screen.replaced).toEqual([]);
  });

  it("waits for a signed-in arrival's response to complete", async () => {
    const screen = open({ params: RESPONSE, signedIn: true });
    expect(screen.shows()).toBe("signIn / loading");
    await screen.complete();
    expect(screen.shows()).toBe("signIn / loading");
    expect(screen.replaced).toEqual([]);
  });

  it("returns a guest to the examples, and a cancelled sign-in to Welcome", async () => {
    const guest = open({ params: { x: "1" }, signedIn: false, guest: true });
    await guest.fail();
    expect(guest.guestEnded()).toBe(true);
    expect(guest.replaced).toEqual(["/examples"]);
    expect(guest.shows()).toBe("signIn / loading");

    const cancelled = open({ params: RESPONSE, signedIn: false });
    await cancelled.fail(new OAuthAuthorizationError("access_denied", true));
    expect(cancelled.replaced).toEqual(["/auth/welcome"]);
    expect(cancelled.shows()).toBe("signIn / loading");
  });
});
