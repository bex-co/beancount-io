import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { LedgerLayoutError } from "../ledger-layout-error";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    activeOptions: _activeOptions,
    ...props
  }: React.ComponentProps<"a"> & { activeOptions?: unknown }) => (
    <a {...props}>{children}</a>
  ),
}));

describe("LedgerLayoutError", () => {
  it("treats private-ledger authorization failures as an intentional unavailable state", () => {
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message: "Access denied",
          extensions: { code: "FORBIDDEN" },
        },
      ],
    });

    render(
      <LedgerLayoutError
        error={error}
        onBackToDashboard={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/doesn't exist or has been moved/),
    ).toBeInTheDocument();
  });

  it("asks guests to sign in without claiming a session expired", () => {
    const error = new CombinedGraphQLErrors({
      errors: [
        {
          message: "Unauthenticated",
          extensions: { code: "UNAUTHENTICATED" },
        },
      ],
    });

    render(
      <LedgerLayoutError
        error={error}
        onBackToDashboard={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Sign in required")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Sign In" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Please sign in to continue.")).toBeInTheDocument();
    expect(screen.queryByText(/session has expired/i)).not.toBeInTheDocument();
  });

  describe("a rate-limited ledger read (w4/1009)", () => {
    const RATE_LIMITED = "Too many requests. Please try again later.";

    it.each([
      [
        "a RATE_LIMITED GraphQL refusal",
        new CombinedGraphQLErrors({
          errors: [
            { message: RATE_LIMITED, extensions: { code: "RATE_LIMITED" } },
          ],
        }),
      ],
      // What reaches the route error after SSR: only the message survives.
      ["the SSR-deserialized refusal", new Error(RATE_LIMITED)],
    ])("says why and to wait, for %s", async (_name, error) => {
      const user = userEvent.setup();
      const onRetry = vi.fn();
      render(
        <LedgerLayoutError
          error={error}
          onBackToDashboard={vi.fn()}
          onRetry={onRetry}
        />,
      );

      expect(
        screen.getByRole("heading", { name: "Failed to Load Ledger" }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Too many requests. Please wait a moment and try again.",
        ),
      ).toBeVisible();
      expect(
        screen.queryByText(/unexpected error occurred/i),
      ).not.toBeInTheDocument();
      // Retry and the diagnostics stay.
      await user.click(screen.getByRole("button", { name: /try again/i }));
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Error Details")).toBeInTheDocument();
    });

    it("keeps the generic guidance for an error it cannot name", () => {
      render(
        <LedgerLayoutError
          error={new Error("Unexpected token < in JSON")}
          onBackToDashboard={vi.fn()}
          onRetry={vi.fn()}
        />,
      );
      expect(
        screen.getByText(/unexpected error occurred/i),
      ).toBeInTheDocument();
      expect(screen.queryByText(/wait a moment/i)).not.toBeInTheDocument();
    });
  });

  // What the server's page says has to stay once the scripts have loaded. Of
  // the error the browser then has the message, and the key that the server's
  // router found for it (w31-routine/739, 749).
  it.each([
    ["SERVICE_UNAVAILABLE", "Error", /^The service is temporarily unavailable/],
    ["INTERNAL_SERVER_ERROR", "500", /^We encountered an unexpected error/],
    ["RATE_LIMITED", "429", /^Too many requests/],
    ["FORBIDDEN", "404", /doesn't exist or has been moved/],
    ["NOT_FOUND", "404", /doesn't exist or has been moved/],
    ["UNAUTHENTICATED", "Sign in required", /^Please sign in to continue/],
  ])("shows %s in the browser as on the server", (code, badge, words) => {
    const refused = new CombinedGraphQLErrors({
      errors: [{ message: "Synthetic refusal", extensions: { code } }],
    });
    const handedOver = Object.assign(new Error(refused.message), {
      messageKey: getErrorMessageKey(refused),
    });
    for (const error of [refused, handedOver]) {
      const { unmount } = render(
        <LedgerLayoutError
          error={error}
          onBackToDashboard={vi.fn()}
          onRetry={vi.fn()}
        />,
      );
      expect(screen.getByText(badge)).toBeVisible();
      expect(screen.getByText(words)).toBeVisible();
      unmount();
    }
  });

  it("does not call a 429 an outage", () => {
    const message = "Response not successful: Received status code 429";
    const refused = new ServerError(message, {
      response: new Response(null, { status: 429 }),
      bodyText: "",
    });
    const handedOver = Object.assign(new Error(message), {
      messageKey: getErrorMessageKey(refused),
    });
    for (const error of [refused, handedOver]) {
      const { unmount } = render(
        <LedgerLayoutError
          error={error}
          onBackToDashboard={vi.fn()}
          onRetry={vi.fn()}
        />,
      );
      expect(screen.getByText(/^Too many requests/)).toBeVisible();
      unmount();
    }
  });

  it("puts the failure content in the page's single main landmark", () => {
    // Both LedgerLayout and LedgerRouteError render this shell, and it is the
    // whole document when a ledger read fails — so it owns the main landmark.
    const error = new Error("Network request failed");

    render(
      <LedgerLayoutError
        error={error}
        onBackToDashboard={vi.fn()}
        onRetry={vi.fn()}
      />,
    );

    const mains = [...document.querySelectorAll("main, [role='main']")];
    expect(mains).toHaveLength(1);
    const main = mains[0];

    expect(main.contains(screen.getByRole("heading", { level: 1 }))).toBe(true);
    expect(
      main.contains(screen.getByRole("button", { name: /try again/i })),
    ).toBe(true);
    // The shell's own header sits outside the main, as a banner should.
    const header = document.querySelector("header");
    expect(header).not.toBeNull();
    expect(main.contains(header as Node)).toBe(false);
  });
});
