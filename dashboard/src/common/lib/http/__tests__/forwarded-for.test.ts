import { describe, expect, it } from "vitest";
import { forwardedForHeader, nearestForwardedAddress } from "../forwarded-for";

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
    expect(
      forwardedForHeader("198.51.100.4,2001:db8::1 ,\t203.0.113.7"),
    ).toEqual({ "x-forwarded-for": "198.51.100.4,2001:db8::1 ,\t203.0.113.7" });
  });

  it("keeps the addresses to the right of an entry that is not one", () => {
    for (const prefix of ["x", "unknown", "", "203.0.113.7;evil"]) {
      expect(forwardedForHeader(`${prefix}, 203.0.113.7`)).toEqual({
        "x-forwarded-for": "203.0.113.7",
      });
    }
    expect(
      forwardedForHeader("192.0.2.1, x, 198.51.100.4, 203.0.113.7"),
    ).toEqual({ "x-forwarded-for": "198.51.100.4, 203.0.113.7" });
  });

  it("keeps the right-most addresses of a list that is too long", () => {
    const value =
      forwardedForHeader("1.1.1.1,".repeat(100) + "203.0.113.7")[
        "x-forwarded-for"
      ] ?? "";
    // 62 whole entries of 8 characters and the last one: 507 of 512.
    expect(value).toBe("1.1.1.1,".repeat(62) + "203.0.113.7");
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
    expect(forwardedForHeader("203.0.113.7, unknown")).toEqual({});
    expect(forwardedForHeader("203.0.113.7,")).toEqual({});
    expect(forwardedForHeader("1".repeat(600))).toEqual({});
  });
});

describe("nearestForwardedAddress", () => {
  it("is the address the reverse proxy saw", () => {
    expect(nearestForwardedAddress("203.0.113.7")).toBe("203.0.113.7");
    expect(nearestForwardedAddress("x, 198.51.100.4 , 2001:db8::1 ")).toBe(
      "2001:db8::1",
    );
  });

  it("is absent when the right-most entry is not an address", () => {
    expect(nearestForwardedAddress(null)).toBeUndefined();
    expect(nearestForwardedAddress("")).toBeUndefined();
    expect(nearestForwardedAddress("203.0.113.7, unknown")).toBeUndefined();
  });
});
