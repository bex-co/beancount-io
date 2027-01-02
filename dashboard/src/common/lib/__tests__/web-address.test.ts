import { describe, expect, it } from "vitest";
import { isWebAddress } from "../web-address";

describe("isWebAddress", () => {
  it.each([
    "https://example.com",
    "http://example.com/a?b#c",
    "HTTPS://EXAMPLE.COM",
  ])("takes %s", (value) => {
    expect(isWebAddress(value)).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "mailto:a@example.com",
    "ftp://example.com",
    "/api-gateway/x",
    "//example.com",
    "http\u017f://example.com",
    "example.com",
    "",
  ])("refuses %j", (value) => {
    expect(isWebAddress(value)).toBe(false);
  });
});
