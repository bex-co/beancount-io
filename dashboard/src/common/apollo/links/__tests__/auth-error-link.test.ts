import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { describe, expect, it, vi } from "vitest";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import {
  buildUnauthenticatedLoginHref,
  handleSignedOutSession,
  shouldRedirectForUnauthenticatedError,
  locationAsNext,
} from "../auth-error-link";

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

function graphQLError(code: string): CombinedGraphQLErrors {
  return new CombinedGraphQLErrors({
    errors: [{ message: "request failed", extensions: { code } }],
  });
}

describe("shouldRedirectForUnauthenticatedError", () => {
  it.each(["GetCurrentUser", "IsAuthenticated"])(
    "keeps the nullable identity probe %s on public pages",
    (operationName) => {
      expect(
        shouldRedirectForUnauthenticatedError(
          graphQLError("UNAUTHENTICATED"),
          operationName,
        ),
      ).toBe(false);
    },
  );

  it("still redirects protected operations after authentication fails", () => {
    expect(
      shouldRedirectForUnauthenticatedError(
        graphQLError("UNAUTHENTICATED"),
        "GetLedgerSettings",
      ),
    ).toBe(true);
  });

  it.each(["SignIn", "RequestSignInRecovery", "SignInWithEmailCode"])(
    "keeps expected %s failures on their current page",
    (operationName) => {
      expect(
        shouldRedirectForUnauthenticatedError(
          graphQLError("UNAUTHENTICATED"),
          operationName,
        ),
      ).toBe(false);
    },
  );

  it("ignores errors that are not authentication failures", () => {
    expect(
      shouldRedirectForUnauthenticatedError(
        graphQLError("FORBIDDEN"),
        "GetLedgerSettings",
      ),
    ).toBe(false);
  });
});

describe("buildUnauthenticatedLoginHref", () => {
  it("sends guests to login without claiming the session expired", () => {
    expect(
      buildUnauthenticatedLoginHref(
        "/ledger/open_ledger/budgeting-envelopes/commits",
      ),
    ).toBe(
      "/auth/login?next=%2Fledger%2Fopen_ledger%2Fbudgeting-envelopes%2Fcommits",
    );
  });

  it("sends a reader with no destination to the bare sign-in page", () => {
    expect(buildUnauthenticatedLoginHref(undefined)).toBe("/auth/login");
  });

  it("preserves Ask search so login return keeps question and mode", () => {
    const next =
      "/ledger/open_ledger/example/ask?mode=sandbox&q=qa-20260908-login-context+%2B+%E9%9B%B6+%26+savings&lang=en";
    expect(buildUnauthenticatedLoginHref(next)).toBe(
      `/auth/login?next=${encodeURIComponent(next)}`,
    );
  });
});

describe("locationAsNext", () => {
  const at = (pathname: string, search = "", hash = "") =>
    locationAsNext({ pathname, search, hash });

  it("keeps the query a reader had applied", () => {
    expect(at("/ledger/alice/books/journal", "?time=2016")).toBe(
      "/ledger/alice/books/journal?time=2016",
    );
  });

  it("keeps the fragment, with its delimiter intact", () => {
    // A native Location still carries the "#", unlike the router's parsed
    // hash — reassembling those by hand is what glues a fragment onto a query.
    expect(at("/ledger/alice/books/journal", "?time=2016", "#entry-7")).toBe(
      "/ledger/alice/books/journal?time=2016#entry-7",
    );
  });

  it("keeps a fragment that arrives without a query", () => {
    expect(at("/ledger/alice/books/journal", "", "#entry-7")).toBe(
      "/ledger/alice/books/journal#entry-7",
    );
  });

  it("returns a bare path unchanged", () => {
    expect(at("/settings/api-keys")).toBe("/settings/api-keys");
  });

  it("falls back to the root rather than repairing something hostile", () => {
    expect(at("//evil.example/path")).toBe("/");
    expect(at("/%2509/evil.example")).toBe("/");
  });

  // A browser that drops the session cookie answered a right password with
  // /auth/login?next=%2Fauth%2Flogin%3Flang%3Den and an empty form (w5/1536).
  it.each(["/auth/login", "/auth/login/", "/auth/sign-up", "/auth/logout"])(
    "never makes the sign-in page %s its own destination",
    (pathname) => {
      expect(at(pathname, "?lang=en")).toBeUndefined();
    },
  );

  // The router matches routes case-insensitively, so an uppercase spelling
  // is on the sign-in page too.
  it.each(["/AUTH/LOGIN", "/Auth/Sign-Up", "/auth/LOGOUT"])(
    "never makes the sign-in page %s its own destination, in any case",
    (pathname) => {
      expect(at(pathname, "?lang=en")).toBeUndefined();
    },
  );

  it("keeps the destination a sign-in page was carrying", () => {
    expect(
      at(
        "/auth/login",
        "?next=%2Fledger%2Falice%2Fbooks%3Ftime%3D2016&lang=en",
      ),
    ).toBe("/ledger/alice/books?time=2016");
  });

  it("drops a carried destination that is itself a sign-in page or hostile", () => {
    expect(at("/auth/login", "?next=%2Fauth%2Flogin%3Flang%3Den")).toBe(
      undefined,
    );
    expect(at("/auth/login", "?next=%2FAUTH%2FLOGIN%3Flang%3Den")).toBe(
      undefined,
    );
    expect(at("/auth/login", "?next=%2F%2Fevil.example")).toBeUndefined();
  });

  it("still returns to pages under /auth/ that are destinations", () => {
    expect(at("/auth/login/device")).toBe("/auth/login/device");
    expect(at("/auth/welcome")).toBe("/auth/welcome");
  });
});

describe("handleSignedOutSession", () => {
  it("sends a refused session on the sign-in page to the bare sign-in page", () => {
    window.history.replaceState(null, "", "/auth/login?lang=en");
    handleSignedOutSession();
    expect(hardNavigate).toHaveBeenCalledExactlyOnceWith("/auth/login");
  });
});
