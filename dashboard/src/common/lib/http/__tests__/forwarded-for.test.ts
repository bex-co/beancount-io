import { describe, expect, it } from "vitest";
import { forwardedForHeader } from "../forwarded-for";

describe("forwardedForHeader", () => {
  it("forwards the address the reverse proxy set", () => {
    expect(forwardedForHeader("203.0.113.7")).toEqual({
      "x-forwarded-for": "203.0.113.7",
    });
    expect(forwardedForHeader("2001:db8::1")).toEqual({
      "x-forwarded-for": "2001:db8::1",
    });
  });

  it("forwards a proxy chain unchanged, so the backend picks its trusted entry", () => {
    expect(forwardedForHeader(" 198.51.100.4, 203.0.113.7 ")).toEqual({
      "x-forwarded-for": "198.51.100.4, 203.0.113.7",
    });
  });

  it("sends nothing when there is no address", () => {
    expect(forwardedForHeader(undefined)).toEqual({});
    expect(forwardedForHeader(null)).toEqual({});
    expect(forwardedForHeader("  ")).toEqual({});
  });

  it("drops a value that is not a list of IP addresses", () => {
    expect(forwardedForHeader("unknown")).toEqual({});
    expect(forwardedForHeader("203.0.113.7\r\nx-evil: 1")).toEqual({});
    expect(forwardedForHeader("203.0.113.7;evil")).toEqual({});
    expect(forwardedForHeader("1.1.1.1,".repeat(100) + "1.1.1.1")).toEqual({});
  });
});
