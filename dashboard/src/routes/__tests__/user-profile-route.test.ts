import { describe, expect, it } from "vitest";
import { createLocalization } from "@/i18n/init";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";
import { Route } from "../ledger.$username";

const username = "user-name_123";
const pathname = `/ledger/${username}`;
const canonicalUrl = `https://beancount.io${pathname}`;
const profileHead = Route.options.head!;

async function head({
  search = {},
  status = "success",
  profileExists = true,
}: {
  search?: Record<string, unknown>;
  status?: "success" | "error" | "notFound";
  profileExists?: boolean;
} = {}) {
  return profileHead({
    params: { username },
    match: {
      pathname,
      search,
      status,
      context: { localization: createLocalization() },
    },
    loaderData: profileExists ? { profileExists: true } : undefined,
  } as Parameters<typeof profileHead>[0]);
}

describe("Public profile route head", () => {
  it("emits one title, description and complete social preview", async () => {
    const title = `${username} - User Profile`;
    const description = `View ${username}'s profile, ledgers, and activity on beancount.io.`;
    const result = await head();
    const meta = (result.meta ?? []) as Array<Record<string, unknown>>;
    const values = (key: string) =>
      meta
        .filter((item) => (item.name ?? item.property) === key)
        .map((item) => item.content);

    expect(meta.filter((item) => "title" in item)).toEqual([{ title }]);
    expect(values("description")).toEqual([description]);
    expect(values("og:locale")).toEqual(["en_US"]);
    expect(values("og:title")).toEqual([title]);
    expect(values("og:description")).toEqual([description]);
    expect(values("og:image")).toEqual([
      "https://beancount.io/lgasset/logo.png",
    ]);
    expect(values("og:image:type")).toEqual(["image/png"]);
    expect(values("og:image:width")).toEqual(["256"]);
    expect(values("og:image:height")).toEqual(["256"]);
    expect(values("og:image:alt")).toHaveLength(1);
    expect(values("twitter:card")).toEqual(["summary"]);
    expect(values("twitter:title")).toEqual([title]);
    expect(values("twitter:description")).toEqual([description]);
    expect(values("twitter:image")).toEqual(values("og:image"));
    expect(values("twitter:image:alt")).toEqual(values("og:image:alt"));
    expect(values("robots")).toEqual([]);
    expect(values("apple-itunes-app")).toEqual([]);
  });

  it.each([
    { search: {}, href: canonicalUrl },
    { search: { tab: "starred" }, href: canonicalUrl },
    {
      search: {
        lang: "de",
        tab: "starred",
        q: "stocks",
        show: 24,
        sort: "name",
      },
      href: canonicalUrl + "?lang=de",
    },
    { search: { lang: "xx", tab: "starred" }, href: canonicalUrl },
  ])(
    "canonicalizes $search to $href and keeps every language alternate",
    async ({ search, href }) => {
      const { links } = await head({ search });
      expect(links?.filter((link) => link?.rel === "canonical")).toEqual([
        { rel: "canonical", href },
      ]);
      expect(links?.filter((link) => link?.rel === "alternate")).toEqual([
        ...SUPPORTED_LANGUAGES.map((lang) => ({
          rel: "alternate",
          hrefLang: lang,
          href: canonicalUrl + "?lang=" + lang,
        })),
        { rel: "alternate", hrefLang: "x-default", href: canonicalUrl },
      ]);
    },
  );

  it.each([
    { profileExists: false },
    { status: "notFound" },
    { status: "error" },
  ] as const)(
    "leaves the head to the unavailable profile view for %j",
    async (options) => {
      expect(await head(options)).toEqual({ meta: [], links: [] });
    },
  );
});
