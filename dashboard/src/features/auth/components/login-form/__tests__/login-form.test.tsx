import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LoginForm } from "../index";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    children,
    search,
  }: {
    to: string;
    children: React.ReactNode;
    search?: (previous: { next?: string }) => { next?: string };
  }) => (
    <a
      href={to}
      data-search={typeof search === "function" ? "carry" : "none"}
      data-return-to={search?.({})?.next}
    >
      {children}
    </a>
  ),
}));

const deployment = vi.hoisted(() => ({
  oidcProviderName: null as string | null,
}));

vi.mock("@/common/hooks/use-deployment-info", () => ({
  useDeploymentInfo: () => deployment,
}));

const defaultProps = {
  onSubmit: vi.fn().mockResolvedValue(undefined),
  isLoading: false,
  serverError: "",
};

it("uses the email field for the saved sign-in credential", () => {
  render(<LoginForm {...defaultProps} />);

  const email = screen.getByLabelText("Email address");
  expect(email).toHaveAttribute("type", "email");
  expect(email).toHaveAttribute("autocomplete", "username");
  expect(screen.getByLabelText("Password")).toHaveAttribute(
    "autocomplete",
    "current-password",
  );
});

describe("LoginForm password recovery", () => {
  it("links to standalone password recovery by default", () => {
    render(<LoginForm {...defaultProps} />);

    const link = screen.getByRole("link", { name: "Forgot Password?" });
    expect(link).toHaveAttribute("href", "/auth/forgot-password");
    expect(link).toHaveAttribute("data-search", "carry");
  });

  it("can keep password recovery inside its parent flow", async () => {
    const user = userEvent.setup();
    const onForgotPasswordClick = vi.fn();
    render(
      <LoginForm
        {...defaultProps}
        onForgotPasswordClick={onForgotPasswordClick}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Forgot Password?" }));

    expect(onForgotPasswordClick).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("link", { name: "Forgot Password?" }),
    ).not.toBeInTheDocument();
  });
});

describe("LoginForm sign-up link", () => {
  it("offers sign-up by default", () => {
    const { container } = render(<LoginForm {...defaultProps} />);
    expect(container.querySelector('a[href="/auth/sign-up"]')).not.toBeNull();
  });

  it("offers none once the deployment takes no more sign-ups", () => {
    const { container } = render(
      <LoginForm {...defaultProps} showSignUpLink={false} />,
    );
    expect(container.querySelector('a[href="/auth/sign-up"]')).toBeNull();
    expect(
      screen.getByRole("button", { name: /sign in/i }),
    ).toBeInTheDocument();
  });
});

describe("LoginForm provider sign-in", () => {
  it("offers no provider button when none is set up", () => {
    deployment.oidcProviderName = null;
    render(<LoginForm {...defaultProps} />);
    expect(
      screen.queryByRole("link", { name: /sign in with/i }),
    ).not.toBeInTheDocument();
  });

  it("starts provider sign-in and returns to the given path", () => {
    deployment.oidcProviderName = "Keycloak";
    render(<LoginForm {...defaultProps} returnTo="/ledger?x=1" />);
    expect(
      screen.getByRole("link", { name: "Sign in with Keycloak" }),
    ).toHaveAttribute(
      "href",
      "/api-gateway/auth/oidc/start?next=%2Fledger%3Fx%3D1",
    );
  });

  it("shares the validated file continuation across all alternative sign-in links", () => {
    deployment.oidcProviderName = "Keycloak";
    const next = "/x/commit/abc#diff-file-accounts%2Fmain.bean";
    render(<LoginForm {...defaultProps} returnTo={next} />);
    for (const name of ["Forgot Password?", "Sign Up"]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute(
        "data-return-to",
        next,
      );
    }
    const provider = screen.getByRole("link", {
      name: "Sign in with Keycloak",
    });
    const url = new URL(provider.getAttribute("href")!, window.location.origin);
    expect(url.searchParams.get("next")).toBe(next);
    expect(url.hash).toBe("");
  });
});

describe("LoginForm password rule", () => {
  // Sign-up asks for 8 characters; an older account's password may be
  // shorter. Sign-in sends whatever was typed and lets the server decide.
  it("sends a password shorter than sign-up's minimum to the server", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<LoginForm {...defaultProps} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/^email/i), "reader@example.com");
    await user.type(screen.getByLabelText("Password"), "abc12");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      email: "reader@example.com",
      password: "abc12",
    });
    expect(screen.queryByText(/at least/i)).not.toBeInTheDocument();
  });

  it("states no length in the password field", () => {
    render(<LoginForm {...defaultProps} />);
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "placeholder",
      "Enter your password",
    );
  });
});

/**
 * Pressing a link or button blurs the field first. An error inserted on blur
 * moved Forgot Password? 14px down before the mouse came up, so the first
 * click after a mistyped email did nothing (w5/1549). jsdom has no layout:
 * what proves the layout stays still is that nothing is inserted until the
 * reader submits.
 */
describe("LoginForm validation timing", () => {
  it("adds nothing to the form when a mistyped email loses focus to Forgot Password?", async () => {
    const user = userEvent.setup();
    const onForgotPasswordClick = vi.fn();
    render(
      <LoginForm
        {...defaultProps}
        onForgotPasswordClick={onForgotPasswordClick}
      />,
    );
    const email = screen.getByLabelText(/^email/i);
    await user.type(email, "qa-20261208-not-an-email");

    await user.click(screen.getByRole("button", { name: "Forgot Password?" }));

    expect(onForgotPasswordClick).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(email).not.toHaveAttribute("aria-invalid");
  });

  it("still refuses the mistyped email on Sign In, then clears it as it is corrected", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<LoginForm {...defaultProps} onSubmit={onSubmit} />);
    const email = screen.getByLabelText(/^email/i);
    await user.type(email, "qa-20261208-not-an-email");
    await user.type(screen.getByLabelText("Password"), "synthetic-password");

    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please enter a valid email address",
    );
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription(
      "Please enter a valid email address",
    );
    expect(email).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(email);
    await user.type(email, "reader@example.com");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(email).not.toHaveAttribute("aria-invalid");
  });
});
