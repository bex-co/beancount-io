import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as modalRoutes from "../modal-routes";
import * as pending from "../pending-app-link";
import * as resolve from "../resolve-app-link";
import * as rewrite from "../rewrite-system-path";
import * as serverLink from "../server-link";

/**
 * A link reaches both `+native-intent` and `useAppLinkHandler`, at a cold start
 * and in a running app. Runs the real two over one app, and counts what opens.
 */
const HOSTED = "https://beancount.io/";
const SELF = "https://books.example.test/";
const PREFIXED = "https://host.example/bc/";
const JOURNAL = "beancount://ledger/org/books/journal";
const NO_SCREEN = "ledger/org/books/files/blob/dev/payroll.bean";

let browsed: string[];
let opened: string[];

function load(file: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, file), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  vm.runInNewContext(source, {
    exports,
    URL,
    require: (id: string) => {
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  });
  return exports;
}

/** The app on `server`; `launchUrl` is the link that started it, if any. */
function startApp(
  server: string,
  signedIn: boolean,
  launchUrl: string | null = null,
) {
  let session = signedIn ? { userId: "u1", serverUrl: server } : null;
  let listener: (event: { url: string }) => void = () => {};
  const slots: { current: any }[] = [];
  let cursor = 0;
  const modules: Record<string, unknown> = {
    react: {
      useRef: (initial: unknown) => (
        (slots[cursor] ??= { current: initial }),
        slots[cursor++]
      ),
      useEffect: (effect: () => unknown, deps: unknown[]) => {
        const before = slots[cursor]?.current;
        slots[cursor++] = { current: deps };
        if (!before || deps.some((dep, i) => dep !== before[i])) effect();
      },
    },
    "react-native": {
      Linking: {
        getInitialURL: async () => launchUrl,
        openURL: async (url: string) => void browsed.push(url),
      },
    },
    "expo-linking": {
      getLinkingURL: () => launchUrl,
      addEventListener: (_: string, listen: typeof listener) => {
        listener = listen;
        return { remove() {} };
      },
    },
    "expo-router": {
      router: {},
      usePathname: () => "/",
      useGlobalSearchParams: () => ({}),
      useNavigationContainerRef: () => ({ current: null }),
    },
    "@apollo/client": {
      useApolloClient: () => modules,
      useReactiveVar: () => session,
    },
    "@/common/vars": {},
    "@/common/opening-ledger": { openingLedgerVar: () => undefined },
    "@/common/vars/server-url": { getServerUrl: () => server },
    "@/common/guest/guest-state": {},
    "@/screens/examples/example-routes": {},
    "./guest-link-visit": { guestLinkVisit: () => null },
    "./open-app-link": {
      isOAuthCallbackUrl: () => false,
      openAppLinkTarget: async (link: { sourceUrl: string }) =>
        void opened.push(link.sourceUrl),
    },
    "./modal-routes": modalRoutes,
    "@/common/app-links/modal-routes": modalRoutes,
    "./pending-app-link": pending,
    "./server-link": serverLink,
    "./rewrite-system-path": rewrite,
    "@/common/app-links/rewrite-system-path": rewrite,
    "@/common/app-links/resolve-app-link": resolve,
    "@/common/site-url": { withAppMarker: (url: string) => url },
    "@/common/unsaved-edits-guard": { hasUnsavedEdits: () => false },
    "@/common/hooks/use-close-on-link": { closeOpenOverlays: () => undefined },
  };
  const { redirectSystemPath } = load(
    "../../../../app/+native-intent.tsx",
    modules,
  );
  const handler = load("../use-app-link-handler.ts", modules);
  const render = () => {
    cursor = 0;
    handler.useAppLinkHandler();
  };
  if (launchUrl) redirectSystemPath({ path: launchUrl, initial: true });
  render();
  return {
    receive: (url: string) => {
      redirectSystemPath({ path: url, initial: false });
      listener({ url });
    },
    /** A sign-in or a token refresh: both publish a new session object. */
    newSession: () => {
      session = { userId: "u1", serverUrl: server };
      render();
    },
  };
}

const settle = () => new Promise<void>((done) => setTimeout(done, 0));

/** Delivers `url` to a fresh app, at its launch or while it is running. */
async function deliver(
  url: string,
  server: string,
  signedIn: boolean,
  cold: boolean,
) {
  browsed = [];
  opened = [];
  pending.clearPendingAppLink();
  const app = startApp(server, signedIn, cold ? url : null);
  if (!cold) app.receive(url);
  await settle();
  return app;
}

const STATES = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
] as const;

describe("a link on the selected server", () => {
  beforeEach(() => {
    browsed = [];
    opened = [];
  });
  afterEach(() => pending.clearPendingAppLink());

  it("opens its ledger once under a path prefix, and leaves nothing queued", async () => {
    const url = `${PREFIXED}ledger/org/books/journal`;
    for (const [signedIn, cold] of STATES) {
      const app = await deliver(JOURNAL, PREFIXED, signedIn, cold);
      expect(opened).toEqual(signedIn ? [url] : []);
      // Signed out, it waits for the sign-in.
      expect(pending.peekPendingAppLink()?.sourceUrl).toBe(
        signedIn ? undefined : url,
      );
      app.newSession();
      app.newSession();
      await settle();
      expect(opened).toEqual([url]);
      expect(pending.peekPendingAppLink()).toBe(null);
      expect(browsed).toEqual([]);
    }
  });

  it("opens the browser once when the app has no screen for it", async () => {
    for (const server of [HOSTED, SELF, PREFIXED]) {
      for (const [signedIn, cold] of STATES) {
        await deliver(`beancount://${NO_SCREEN}`, server, signedIn, cold);
        expect(browsed).toEqual([`${server}${NO_SCREEN}`]);
        expect(opened).toEqual([]);
      }
    }
  });

  it("opens an https link once on the server it names", async () => {
    for (const server of [HOSTED, SELF, PREFIXED]) {
      for (const [signedIn, cold] of STATES) {
        await deliver(`${HOSTED}${NO_SCREEN}`, server, signedIn, cold);
        expect(browsed).toEqual([`${HOSTED}${NO_SCREEN}`]);
        expect(opened).toEqual([]);
      }
    }
  });

  it("opens another server's ledger in the browser, with nothing to replay", async () => {
    const url = `${HOSTED}ledger/org/books/journal`;
    for (const [signedIn, cold] of STATES) {
      await deliver(url, SELF, signedIn, cold);
      expect(browsed).toEqual([url]);
      expect(opened).toEqual([]);
      expect(pending.peekPendingAppLink()).toBe(null);
    }
  });

  it("keeps waiting for sign-in when a link that opens no ledger follows", async () => {
    for (const server of [HOSTED, PREFIXED]) {
      const app = await deliver(JOURNAL, server, false, false);
      for (const next of [
        "beancount://plan",
        "beancount://",
        `beancount://${NO_SCREEN}`,
      ]) {
        app.receive(next);
        await settle();
        expect(pending.peekPendingAppLink()?.sourceUrl).toBe(
          `${server}ledger/org/books/journal`,
        );
      }
    }
  });
});
