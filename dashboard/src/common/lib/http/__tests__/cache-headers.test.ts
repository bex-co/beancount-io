import { describe, it, expect } from "vitest";
import { applyCacheHeaders } from "../cache-headers";

const html = { "Content-Type": "text/html; charset=utf-8" };
const session = "i18nextLng=en; authSess:beancount.io=synthetic-session";

function apply(path: string, response: Response, cookie?: string) {
  return applyCacheHeaders(
    new Request(`https://beancount.io${path}`, {
      headers: cookie ? { Cookie: cookie } : undefined,
    }),
    response,
  );
}

describe("applyCacheHeaders", () => {
  it("never lets a missing build asset be stored", () => {
    const result = apply(
      "/lgassets/main-OLDHASH.js",
      new Response("<html>", { status: 404, headers: html }),
      session,
    );
    expect(result.headers.get("Cache-Control")).toBe("no-store");
  });

  it("leaves a build asset that exists alone", () => {
    const result = apply(
      "/lgassets/main-HASH.js",
      new Response("js", {
        status: 200,
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
      }),
    );
    expect(result.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  it("makes pages revalidate", () => {
    const result = apply(
      "/auth/login",
      new Response("<html>", { headers: html }),
    );
    expect(result.headers.get("Cache-Control")).toBe("no-cache");
  });

  it.each(["/auth/login", "/auth/sign-up"])(
    "lets the back/forward cache keep %s",
    (path) => {
      const result = apply(path, new Response("<html>", { headers: html }));
      expect(result.headers.get("Cache-Control")).toBe("no-cache");
    },
  );

  it.each(["/auth/reset-password?token=x", "/Auth/Callback?oneTimeToken=x"])(
    "never stores the page at %s",
    (path) => {
      const result = apply(path, new Response("<html>", { headers: html }));
      expect(result.headers.get("Cache-Control")).toBe("no-store");
    },
  );

  it.each(["/auth/reset-password/?token=x", "/reset-password?token=x"])(
    "never stores the redirect from %s",
    (path) => {
      const destination = "https://beancount.io/auth/reset-password?token=x";
      const result = apply(path, Response.redirect(destination, 307));
      expect(result.status).toBe(307);
      expect(result.headers.get("Location")).toBe(destination);
      expect(result.headers.get("Cache-Control")).toBe("no-store");
    },
  );

  it.each([200, 404])(
    "keeps signed-in HTML with status %s out of caches",
    (status) => {
      const result = apply(
        "/ledger/open_ledger/example",
        new Response("<html>", { status, headers: html }),
        session,
      );
      expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    },
  );

  it("revalidates the same HTML without the session cookie", () => {
    const result = apply(
      "/ledger/open_ledger/example",
      new Response("<html>", { headers: html }),
      "i18nextLng=en; obsolete-authSess:beancount.io=old",
    );
    expect(result.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("keeps a signed-in redirect out of caches", () => {
    const destination = "https://beancount.io/ledger/alice/books";
    const result = apply(
      "/ledger/alice/Books",
      Response.redirect(destination, 301),
      session,
    );
    expect(result.status).toBe(301);
    expect(result.headers.get("Location")).toBe(destination);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("revalidates page-level not-found responses too", () => {
    const result = apply(
      "/nope",
      new Response("<html>", { status: 404, headers: html }),
    );
    expect(result.headers.get("Cache-Control")).toBe("no-cache");
  });

  it.each(["public, max-age=60", "no-store"])(
    "keeps a route's own %s policy with a session cookie",
    (policy) => {
      const result = apply(
        "/feed",
        new Response("<html>", {
          headers: { ...html, "Cache-Control": policy },
        }),
        session,
      );
      expect(result.headers.get("Cache-Control")).toBe(policy);
    },
  );

  it("does not touch non-HTML responses", () => {
    const result = apply(
      "/api/thing",
      new Response("{}", { headers: { "Content-Type": "application/json" } }),
      session,
    );
    expect(result.headers.has("Cache-Control")).toBe(false);
  });

  it("copies a response whose headers are immutable", () => {
    const frozen = Response.redirect("https://beancount.io/x", 302);
    const result = applyCacheHeaders(
      new Request("https://beancount.io/lgassets/gone.js"),
      new Proxy(frozen, {
        get(target, prop) {
          if (prop === "status") return 404;
          const value = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
    );
    expect(result.headers.get("Cache-Control")).toBe("no-store");
  });
});
