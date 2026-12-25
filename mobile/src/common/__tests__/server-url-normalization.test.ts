import { createRequire } from "module";
import {
  asciiHost,
  isOfficialServerUrl,
  validateServerUrl,
} from "../server-url-validation";

// w21/216: these passed validation as a separate override that could never
// match the backend's issuer, and failed as "incompatible".
describe("server URL normalization", () => {
  const ok = (input: string): string => {
    const result = validateServerUrl(input, { allowInsecureLocalhost: false });
    return result.ok ? result.url : `rejected:${result.code}`;
  };

  it("drops an empty query or fragment, so the default stays the default", () => {
    expect(ok("https://beancount.io/?")).toBe("https://beancount.io/");
    expect(ok("https://beancount.io/#")).toBe("https://beancount.io/");
    expect(ok("https://beancount.io/?#")).toBe("https://beancount.io/");
    expect(isOfficialServerUrl("https://beancount.io/?")).toBe(true);
    expect(ok("https://host.example/beancount#")).toBe(
      "https://host.example/beancount/",
    );
  });

  it("still rejects a query or fragment that says something", () => {
    expect(ok("https://host.example/?a=1")).toBe("rejected:query");
    expect(ok("https://host.example/#top")).toBe("rejected:query");
  });

  it("drops a trailing dot, which names the same host", () => {
    expect(ok("https://host.example./")).toBe("https://host.example/");
    expect(ok("https://host.example.:8443/x")).toBe(
      "https://host.example:8443/x/",
    );
  });

  it("writes a Unicode host the way the backend's issuer does", () => {
    // The reference forms are what the platform's own IDNA conversion gives.
    const expected: Record<string, string> = {
      "bücher.example": "xn--bcher-kva.example",
      "BÜCHER.example": "xn--bcher-kva.example",
      "münchen.de": "xn--mnchen-3ya.de",
      "日本語.jp": "xn--wgv71a119e.jp",
      "почта.рф": "xn--80a1acny.xn--p1ai",
      "ドメイン名例.jp": "xn--eckwd4c7cu47r2wf.jp",
      "a-ü.example": "xn--a--yka.example",
      "😀.example": "xn--e28h.example",
    };
    for (const [unicode, ascii] of Object.entries(expected)) {
      expect(asciiHost(unicode)).toBe(ascii);
    }
  });

  // w23-routine/507: the Pinyin keyboard keeps U+2006 inside `ledger` until
  // Return. The host was refused, and the path kept it as %E2%80%86.
  it("drops the marks nobody sees", () => {
    for (const typed of [
      "https://led\u2006ger.example/books",
      "https://ledger.example/bo\u2006oks",
      "\u200bhttps://ledger.example/books\u200e",
    ]) {
      expect(ok(typed)).toBe("https://ledger.example/books/");
    }
    expect(ok("https://led ger.example/")).toBe("rejected:invalid");
  });

  it("leaves an ASCII host, an IP and a port alone", () => {
    expect(ok("https://Host.Example/")).toBe("https://host.example/");
    expect(ok("https://203.0.113.7:8443/")).toBe("https://203.0.113.7:8443/");
    expect(asciiHost("localhost")).toBe("localhost");
  });
});

// Expo installs `whatwg-url-minimum` as the global URL on native. Unlike
// Node's, it leaves compatibility characters in the host for the app to fold.
describe("server URL normalization with the native URL implementation", () => {
  const platformUrl = global.URL;

  beforeAll(() => {
    const expoRequire = createRequire(require.resolve("expo/package.json"));
    global.URL = expoRequire("whatwg-url-minimum").URL;
  });

  afterAll(() => {
    global.URL = platformUrl;
  });

  const validate = (input: string, allowInsecureLocalhost = false): string => {
    const result = validateServerUrl(input, { allowInsecureLocalhost });
    return result.ok ? result.url : `rejected:${result.code}`;
  };

  it("runs on an implementation that keeps a Unicode host as typed", () => {
    expect(new URL("https://bücher.example/").hostname).toBe("bücher.example");
  });

  it("rejects a host that folds into a URL delimiter", () => {
    for (const input of [
      "https://ledger.example＠other.example/",
      "https://ledger.example？x/",
      "https://ledger.example＃x/",
      "https://ledger.example／x/",
      "https://ledger.example：8443/",
      "https://ledger.example＼x/",
      "https://ledger％41.example/",
      "https://［ledger.example/",
      "https://［abc］/",
      "https://ledger\u3000x.example/",
      "https://℀.example/",
    ]) {
      expect([input, validate(input)]).toEqual([input, "rejected:invalid"]);
    }
  });

  it("rejects a host with an empty label", () => {
    for (const input of [
      "https://ledger。。example/",
      "https://。ledger.example/",
      "https://ledger⒈.example/",
      "https://ledger..example/",
      "https://。/",
    ]) {
      expect([input, validate(input)]).toEqual([input, "rejected:invalid"]);
    }
  });

  it("accepts international domains and full-width letters and dots", () => {
    const expected: Record<string, string> = {
      "https://bücher.example/": "https://xn--bcher-kva.example/",
      "https://bücher.example:8443/base":
        "https://xn--bcher-kva.example:8443/base/",
      "https://日本語。jp/": "https://xn--wgv71a119e.jp/",
      "https://почта.рф/": "https://xn--80a1acny.xn--p1ai/",
      "https://ｂeancount.io/": "https://beancount.io/",
      "https://beancount．io/": "https://beancount.io/",
      "https://beancount｡io。/": "https://beancount.io/",
    };
    for (const [input, url] of Object.entries(expected)) {
      expect(validate(input)).toBe(url);
      // Saving validates the accepted address once more.
      expect(validate(url)).toBe(url);
    }
  });

  it("keeps IP addresses, IPv6 literals included", () => {
    expect(validate("https://203.0.113.7:8443/")).toBe(
      "https://203.0.113.7:8443/",
    );
    expect(validate("https://[2001:db8::1]:8443/")).toBe(
      "https://[2001:db8::1]:8443/",
    );
    expect(validate("http://[::1]:4104/", true)).toBe("http://[::1]:4104/");
  });
});
