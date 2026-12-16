import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { Route as createRoute } from "../ledger.$ledgerOwner.$ledgerName.files.create";
import { Route as uploadRoute } from "../ledger.$ledgerOwner.$ledgerName.files.upload";

const params = { ledgerOwner: "alice", ledgerName: "books" };

function runRoute(
  route: typeof createRoute | typeof uploadRoute,
  pathname: string,
  rawSearch: Record<string, unknown>,
  targetPath = pathname,
) {
  const schema = route.options.validateSearch as {
    parse: (input: unknown) => { dirPath?: string };
  };
  const search = schema.parse(rawSearch);
  const buildLocation = vi.fn(() => ({ publicHref: targetPath }));
  const beforeLoad = route.options.beforeLoad as (args: {
    params: typeof params;
    search: { dirPath?: string };
    location: { pathname: string; searchStr: string };
    buildLocation: typeof buildLocation;
  }) => void;
  const searchStr = new URLSearchParams(
    Object.entries(rawSearch).map(([key, value]) => [key, String(value)]),
  ).toString();
  try {
    beforeLoad({
      params,
      search,
      location: { pathname, searchStr },
      buildLocation,
    });
  } catch (thrown) {
    if (isRedirect(thrown))
      return { search, redirect: thrown.options, buildLocation };
    throw thrown;
  }
  return { search, buildLocation };
}

describe("legacy Files redirects", () => {
  it.each([
    { source: "create", route: createRoute, destination: "new" },
    { source: "upload", route: uploadRoute, destination: "upload" },
  ])(
    "preserves search on the $source alias, apart from the path",
    ({ source, route, destination }) => {
      const targetPath = `/ledger/alice/books/files/${destination}/main/2026/Bank%20files`;
      const result = runRoute(
        route,
        `/ledger/alice/books/files/${source}`,
        {
          dirPath: "2026/Bank files",
          lang: "fa",
          theme: "system",
          source: "bookmark",
        },
        targetPath,
      );

      expect(result.buildLocation).toHaveBeenCalledWith({
        to: `/ledger/$ledgerOwner/$ledgerName/files/${destination}/$branch/$`,
        params: { ...params, branch: "main", _splat: "2026/Bank files" },
        search: {},
      });
      expect(result.redirect?.href).toBe(
        `${targetPath}?lang=fa&theme=system&source=bookmark`,
      );
    },
  );

  it("does not add the old dirPath search to a canonical upload URL", () => {
    const result = runRoute(
      uploadRoute,
      "/ledger/alice/books/files/upload/main",
      {
        lang: "de",
        theme: "dark",
      },
    );
    expect(result.redirect).toBeUndefined();
    expect(result.search.dirPath).toBeUndefined();
  });

  // The router matches `upload` in any case (#345), so a canonical
  // uppercase upload URL keeps its branch instead of redirecting to main.
  it.each([
    "/ledger/alice/books/files/UPLOAD/main/accounts",
    "/ledger/alice/books/files/Upload/main",
  ])("does not redirect the canonical upload URL %s", (pathname) => {
    const result = runRoute(uploadRoute, pathname, { lang: "de" });
    expect(result.redirect).toBeUndefined();
  });

  it("uses the router's encoded public path for a Unicode directory", () => {
    const path = "/ledger/alice/books/files/new/main/%E6%94%B6%E6%93%9A";
    const result = runRoute(
      createRoute,
      "/ledger/alice/books/files/create",
      { dirPath: "收據", lang: "zh" },
      path,
    );
    expect(result.redirect?.href).toBe(`${path}?lang=zh`);
  });
});
