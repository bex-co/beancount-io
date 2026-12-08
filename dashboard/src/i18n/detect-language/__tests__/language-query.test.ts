import { getCookie, getRequest } from "@tanstack/react-start/server";
import Cookies from "js-cookie";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDateTime } from "@/common/lib/format/format-datetime";
import { getSearchParamOnClient } from "@/common/lib/search-params/client";
import { getSearchParamOnServer } from "@/common/lib/search-params/server";
import { detectLanguageOnClient } from "../client";
import { detectLanguageOnServer } from "../server";

vi.mock("@tanstack/react-start/server", () => ({
  getCookie: vi.fn(),
  getRequest: vi.fn(),
}));

vi.mock("@/i18n/detect-language", async () => ({
  detectLanguage: (await import("../client")).detectLanguageOnClient,
}));

const initialUrl = window.location.href;

function setSearch(query: string) {
  window.history.replaceState(null, "", `/${query}`);
  vi.mocked(getRequest).mockReturnValue(new Request(window.location.href));
}

afterEach(() => {
  window.history.replaceState(null, "", initialUrl);
  Cookies.remove("i18nextLng");
  vi.mocked(getCookie).mockReset();
});

describe.each([
  ["browser", getSearchParamOnClient],
  ["server", getSearchParamOnServer],
])("language query in the %s", (_, readParam) => {
  it.each([
    ["?lang=%25", "%"],
    ["?lang=%", "%"],
    ["?lang=50%25", "50%"],
    ["?lang=en%2", "en%2"],
    ["?lang=%2564e", "%64e"],
    ["?lang=%64e", "de"],
    ["?lang=", ""],
    ["?other=de", null],
  ])("reads %s once", (query, expected) => {
    setSearch(query);
    expect(readParam("lang")).toBe(expected);
  });
});

it("uses the saved language when the URL carries a literal percent", () => {
  setSearch("?lang=%25");
  vi.mocked(getCookie).mockReturnValue("de");
  Cookies.set("i18nextLng", "de");

  expect(detectLanguageOnServer()).toBe("de");
  expect(detectLanguageOnClient()).toBe("de");
});

it("uses English without a saved language and still formats dates", () => {
  setSearch("?lang=%25");
  expect(detectLanguageOnServer()).toBe("en");
  expect(formatDateTime("2026-12-04T13:00:00Z", { timeZone: "UTC" })).toMatch(
    /Dec 4, 2026/,
  );
});
