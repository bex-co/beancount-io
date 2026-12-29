import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as siteUrl from "../../site-url";

/**
 * On Android the app claims `https://beancount.io/ledger/…`, so the system
 * gives such a link back to it unless the link names the browser it is for.
 */
const LINK = "https://beancount.io/ledger/org/books/files/blob/dev/a.bean";
const MARKED = `${LINK}?beancount_app=1`;
const source = ts.transpileModule(
  fs.readFileSync(path.join(__dirname, "../open-in-browser.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;

let now: number;
/** What opened, and in which browser when one was named. */
let opened: [url: string, browser?: string][];

function load(
  os: "android" | "ios",
  browsers: () => Record<string, unknown> = () => ({ browserPackages: [] }),
  openNamed: () => void = () => undefined,
) {
  const modules: Record<string, unknown> = {
    "@/common/site-url": siteUrl,
    "react-native": {
      Platform: { OS: os },
      Linking: { openURL: async (url: string) => void opened.push([url]) },
    },
    "expo-web-browser": {
      getCustomTabsSupportingBrowsersAsync: async () => browsers(),
      openBrowserAsync: async (
        url: string,
        options: { browserPackage: string },
      ) => {
        openNamed();
        opened.push([url, options.browserPackage]);
      },
    },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    Date: { now: () => now },
    require: (id: string) => modules[id],
  });
  return exports.openLinkInBrowser as (url: string) => Promise<void>;
}

const fails = () => {
  throw new Error("No matching browser activity found");
};

describe("a link handed to the browser", () => {
  beforeEach(() => {
    now = 1_000_000;
    opened = [];
  });

  it("names the browser on Android, the user's own first", async () => {
    const all = ["org.first", "org.default", "org.preferred"];
    for (const [browsers, expected] of [
      [
        {
          preferredBrowserPackage: "org.preferred",
          defaultBrowserPackage: "org.default",
          browserPackages: all,
        },
        "org.preferred",
      ],
      // The native side sends null for one that is missing.
      [
        {
          preferredBrowserPackage: null,
          defaultBrowserPackage: "org.default",
          browserPackages: all,
        },
        "org.default",
      ],
      [{ browserPackages: all }, "org.first"],
    ] as const) {
      opened = [];
      await load("android", () => browsers)(LINK);
      expect(opened).toEqual([[MARKED, expected]]);
    }
  });

  it("is left to the system when no browser can be named", async () => {
    for (const open of [
      load("ios", fails),
      load("android"),
      load("android", fails),
      load("android", () => ({ browserPackages: ["org.first"] }), fails),
    ]) {
      opened = [];
      await open(LINK);
      expect(opened).toEqual([[MARKED]]);
    }
  });

  it("opens again only after 15 seconds, marked or not", async () => {
    for (const os of ["ios", "android"] as const) {
      const open = load(os);
      opened = [];
      await open(LINK);
      now += 14_999;
      await open(LINK);
      await open(MARKED);
      expect(opened.length).toBe(1);
      now += 1;
      await open(LINK);
      expect(opened.length).toBe(2);
    }
  });
});
