import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { resolveServerLink } from "../server-link";

const HOSTED = "https://beancount.io/";
const SELF = "https://books.example.test/";
const JOURNAL = "https://beancount.io/ledger/bob/household/journal";

// The app's `URL` is the one Expo installs, not Node's.
const NodeURL = globalThis.URL;
const ExpoURL: typeof URL = createRequire(require.resolve("expo/package.json"))(
  "whatwg-url-minimum",
).URL;

describe("a link while a server is selected (w21/348)", () => {
  it("a beancount.io link goes to the browser on a self-hosted server", () => {
    expect(resolveServerLink(JOURNAL, SELF)).toEqual({
      kind: "browser",
      url: JOURNAL,
    });
  });

  it("opens on the hosted server and for the self-hosted server's own host", () => {
    const hosted = resolveServerLink(JOURNAL, HOSTED);
    expect(hosted.kind).toBe("open");
    const own = resolveServerLink(
      "https://books.example.test/ledger/bob/household/journal",
      SELF,
    );
    expect(own.kind).toBe("open");
  });

  it("a hostless link means the selected server", () => {
    for (const incoming of [
      "/ledger/bob/household/journal",
      "beancount:///ledger/bob/household/journal",
    ]) {
      const link = resolveServerLink(incoming, SELF);
      expect(link.kind).toBe("open");
      expect(link.kind === "open" && link.url).toBe(
        "https://books.example.test/ledger/bob/household/journal",
      );
    }
  });

  it("ignores links that are not ledger links, and other hosts", () => {
    expect(resolveServerLink("https://evil.example/ledger/a/b", SELF)).toEqual({
      kind: "ignore",
    });
    expect(resolveServerLink("https://beancount.io/pricing", SELF)).toEqual({
      kind: "ignore",
    });
  });

  it("the link handler opens the browser and clears the stash", () => {
    const src = fs
      .readFileSync(path.join(__dirname, "../use-app-link-handler.ts"), "utf8")
      .replace(/\s+/g, "");
    expect(
      src.includes(
        'if(link.kind==="browser"){clearPendingAppLink();awaitRnLinking.openURL(withAppMarker(link.url)).catch(()=>undefined);return;}',
      ),
    ).toBe(true);
  });
});

for (const [name, Implementation] of [
  ["Node", NodeURL],
  ["Expo", ExpoURL],
] as const) {
  describe(`a link's form, parsed by ${name}'s URL`, () => {
    beforeEach(() => {
      globalThis.URL = Implementation;
    });
    afterEach(() => {
      globalThis.URL = NodeURL;
    });

    it("is ignored when a hostless link's path has no leading slash", () => {
      for (const incoming of [
        "beancount:@beancount.io/ledger/a/b",
        "beancount::8443/ledger/a/b",
        "beancount:ledger/a/b",
      ]) {
        for (const server of [SELF, HOSTED]) {
          expect(resolveServerLink(incoming, server)).toEqual({
            kind: "ignore",
          });
        }
      }
    });

    it("opens a hostless link however many slashes follow the scheme", () => {
      for (const incoming of [
        "beancount:/ledger/a/b",
        "beancount://ledger/a/b",
        "beancount:///ledger/a/b",
        "beancount://beancount.io/ledger/a/b",
      ]) {
        const link = resolveServerLink(incoming, SELF);
        expect(link.kind === "open" && link.url).toBe(
          "https://books.example.test/ledger/a/b",
        );
      }
    });

    it("opens the server's own host over http or on another port", () => {
      for (const [incoming, server] of [
        ["http://books.example.test/ledger/a/b", SELF],
        ["https://books.example.test:8443/ledger/a/b", SELF],
        ["https://books.example.test/ledger/a/b", "http://books.example.test/"],
        ["http://beancount.io/ledger/a/b", HOSTED],
      ] as const) {
        const link = resolveServerLink(incoming, server);
        expect(link.kind === "open" && link.url).toBe(incoming);
      }
    });
  });
}
