import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/457: an overlay is drawn over every screen, so one left up covered
 * the page a link opened.
 */
let log: string[];
let dismissBrowser: () => Promise<void> | undefined;

/** One mounted component, calling the hook with new props on each render. */
function load() {
  const exports: Record<string, any> = {};
  let ref: { current: unknown } | undefined;
  let deps: unknown;
  let cleanup: (() => void) | undefined;
  const react = {
    useRef: (initial: unknown) => (ref ??= { current: initial }),
    useEffect: (effect: () => (() => void) | undefined, [dep]: unknown[]) => {
      if (dep === deps) return;
      deps = dep;
      cleanup?.();
      cleanup = effect();
    },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "../use-close-on-link.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (id: string) =>
      id === "react" ? react : { dismissBrowser: () => dismissBrowser() },
  });
  const mount = () => {
    let own: [typeof ref, unknown, typeof cleanup] = [
      undefined,
      undefined,
      undefined,
    ];
    return (visible: boolean, onClose: () => void) => {
      [ref, deps, cleanup] = own;
      exports.useCloseOnLink(visible, onClose);
      own = [ref, deps, cleanup];
    };
  };
  return {
    mount,
    close: exports.closeOpenOverlays as () => Promise<void>,
    listen: exports.onOverlayOrLink as (listener: () => void) => () => void,
  };
}
const says = (name: string) => () => void log.push(name);

beforeEach(() => {
  log = [];
  dismissBrowser = () => Promise.reject(new Error("no browser is open"));
});

describe("following a link", () => {
  it("closes what is showing, the newest first, and nothing else", async () => {
    const { mount, close } = load();
    const [drawer, menu, hidden] = [mount(), mount(), mount()];
    drawer(true, says("drawer"));
    menu(true, says("menu"));
    hidden(false, says("hidden"));
    await close();
    expect(log).toEqual(["menu", "drawer"]);
  });

  it("leaves one the user has closed, and uses the current handler", async () => {
    const { mount, close } = load();
    const [sheet, picker] = [mount(), mount()];
    sheet(true, says("old ledger"));
    sheet(true, says("sheet"));
    picker(true, says("picker"));
    picker(false, says("picker"));
    await close();
    expect(log).toEqual(["sheet"]);
  });

  // iOS dismissed only the browser when the sheet under it closed first, and
  // the sheet's empty view stayed over the app and took every tap.
  it("waits for the in-app browser to go before closing the sheet under it", async () => {
    const { mount, close } = load();
    let dismissed!: () => void;
    dismissBrowser = () => new Promise((resolve) => (dismissed = resolve));
    mount()(true, says("sheet"));
    const closing = close();
    await Promise.resolve();
    expect(log).toEqual([]);
    dismissed();
    await closing;
    expect(log).toEqual(["sheet"]);
  });

  it("closes them where the browser cannot be dismissed, as on Android", async () => {
    const { mount, close } = load();
    dismissBrowser = () => undefined;
    mount()(true, says("sheet"));
    await close();
    expect(log).toEqual(["sheet"]);
  });
});

describe("a screen waiting for something of its own", () => {
  it("hears of every overlay that opens and link that is followed, until it stops", async () => {
    const { mount, close, listen } = load();
    const drawer = mount();
    drawer(false, says("drawer"));
    const stop = listen(says("heard"));
    expect(log).toEqual([]);
    drawer(true, says("drawer"));
    expect(log).toEqual(["heard"]);
    drawer(false, says("drawer"));
    expect(log).toEqual(["heard"]);
    await close();
    expect(log).toEqual(["heard", "heard"]);
    stop();
    drawer(true, says("drawer"));
    expect(log).toEqual(["heard", "heard"]);
  });
});
