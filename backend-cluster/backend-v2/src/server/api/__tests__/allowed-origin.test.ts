import { isAllowedOrigin } from "../allowed-origin";

describe("isAllowedOrigin", () => {
  it.each([
    "https://beancount.io",
    "https://sub.beancount.io",
    "https://app.beancount.io",
    "https://git.beancount.io",
    "https://beancount.io:8443",
    "http://localhost",
    "http://localhost:3000",
    "https://localhost:3000",
    "http://127.0.0.1",
    "http://127.0.0.1:42601",
    "https://127.0.0.1:8443",
  ])("allows canonical trusted origin %s", (origin) => {
    expect(isAllowedOrigin(origin)).toBe(true);
  });

  it.each([
    // Downgraded plaintext beancount.io hosts
    "http://beancount.io",
    "http://sub.beancount.io",
    "http://beancount.io:8080",
    // Non-HTTP schemes
    "javascript://beancount.io/%0aalert(1)",
    "javascript://localhost/%0aalert(1)",
    "ws://beancount.io",
    "wss://beancount.io",
    "ws://localhost:3000",
    "ftp://beancount.io",
    "ftp://localhost",
    // Non-canonical origins (userinfo, paths, trailing slash, query, fragment, default port)
    "https://evil@beancount.io",
    "https://user:pass@beancount.io",
    "http://evil@localhost:3000",
    "https://beancount.io/evil?a=1",
    "https://beancount.io/",
    "https://beancount.io?a=1",
    "https://beancount.io#frag",
    "https://beancount.io:443",
    "http://localhost:3000/path",
    "http://localhost:3000/",
    // Malformed subdomain labels and untrusted hosts
    "https://.beancount.io",
    "https://sub..beancount.io",
    "https://beancount.io.",
    "https://evil.example",
    "https://beancount.io.evil.example",
    "null",
    "",
    "not a url",
  ])("rejects untrusted or non-canonical origin %s", (origin) => {
    expect(isAllowedOrigin(origin)).toBe(false);
  });
});
