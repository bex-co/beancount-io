import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RegisterForm } from "../index";

describe("RegisterForm with the username hidden", () => {
  it("submits the generated username without asking the user to type it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        defaultUsername="un_generated1"
        hideUsername={true}
        showSignInLink={false}
      />,
    );

    expect(screen.queryByLabelText("Username")).toBeNull();

    await user.type(screen.getByLabelText("First Name"), "Ada");
    await user.type(screen.getByLabelText("Last Name"), "Lovelace");
    await user.type(screen.getByLabelText("Email address"), "ada@example.test");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.type(screen.getByLabelText("Confirm Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      email: "ada@example.test",
      username: "un_generated1",
    });
  });

  it("marks the email as the sign-in credential and the username as a public handle", () => {
    render(
      <RegisterForm
        onSubmit={vi.fn()}
        isLoading={false}
        serverError=""
        defaultUsername="un_generated1"
        showSignInLink={false}
      />,
    );
    const email = screen.getByLabelText("Email address");
    expect(email).toHaveAttribute("type", "email");
    expect(email).toHaveAttribute("autocomplete", "username");
    const username = screen.getByLabelText("Username");
    expect(username).toHaveValue("un_generated1");
    expect(username).toHaveAttribute("autocomplete", "nickname");
  });
});

describe("RegisterForm username validation focus", () => {
  it("focuses Email before Username when both are invalid", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        showSignInLink={false}
      />,
    );

    const email = screen.getByLabelText("Email address");
    const username = screen.getByLabelText("Username");
    await user.type(email, "alex@example");
    await user.type(username, "alex smith");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.type(screen.getByLabelText("Confirm Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => expect(email).toHaveFocus());
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAccessibleDescription(
      "Please enter a valid email address",
    );
    expect(username).toHaveAttribute("aria-invalid", "true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("focuses Username and associates its error after an invalid submit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        defaultUsername=""
        showSignInLink={false}
      />,
    );

    await user.type(screen.getByLabelText("Email address"), "ada@example.test");
    await user.clear(screen.getByLabelText("Username"));
    await user.type(screen.getByLabelText("Username"), "qa-invalid-name");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.type(screen.getByLabelText("Confirm Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    const username = screen.getByLabelText("Username");
    await waitFor(() => {
      expect(username).toHaveFocus();
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(username).toHaveAttribute("aria-invalid", "true");
    expect(username.getAttribute("aria-describedby") ?? "").toContain(
      "username-error",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Username can only contain lowercase letters, numbers, and underscores",
    );
  });

  it("normalizes mixed-case usernames and clears the error when repaired", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        defaultUsername=""
        showSignInLink={false}
      />,
    );

    await user.type(screen.getByLabelText("Email address"), "ada@example.test");
    await user.type(screen.getByLabelText("Username"), "qa-invalid-name");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.type(screen.getByLabelText("Confirm Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Username")).toHaveFocus();
    });

    await user.clear(screen.getByLabelText("Username"));
    await user.type(screen.getByLabelText("Username"), "Qa_valid_name");
    expect(screen.getByLabelText("Username")).toHaveValue("qa_valid_name");
    await user.tab();

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });
});

// The Git host refuses these names, and did so only after the code from the
// mail had been typed (w31-routine/795).
describe("RegisterForm username the Git host refuses", () => {
  const submitWith = async (
    username: string,
    props: Partial<Parameters<typeof RegisterForm>[0]> = {},
  ) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        defaultUsername={props.hideUsername ? username : ""}
        showSignInLink={false}
        {...props}
      />,
    );
    await user.type(screen.getByLabelText("Email address"), "ada@example.test");
    if (!props.hideUsername)
      await user.type(screen.getByLabelText("Username"), username);
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.type(screen.getByLabelText("Confirm Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    return { user, onSubmit };
  };
  const reserved = "This username is reserved. Choose another one.";
  const refusal = { field: "username", message: reserved } as const;

  it.each(["john_", "_john", "a__b", "_"])(
    "says what is wrong with %s on the field, and sends nothing",
    async (username) => {
      const { onSubmit } = await submitWith(username);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Each underscore in a username must have a letter or number on both sides",
      );
      expect(screen.getByLabelText("Username")).toHaveFocus();
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it("sends a name with single underscores inside", async () => {
    const { onSubmit } = await submitWith("a_b_9");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the server's refusal on the field, and takes another name", async () => {
    const onSubmit = vi
      .fn()
      .mockResolvedValueOnce(refusal)
      .mockResolvedValueOnce(undefined);
    const { user } = await submitWith("user", { onSubmit });
    const username = screen.getByLabelText("Username");
    expect(await screen.findByRole("alert")).toHaveTextContent(reserved);
    expect(username).toHaveFocus();
    expect(username).toHaveAttribute("aria-invalid", "true");
    expect(username).toHaveAccessibleDescription(
      expect.stringContaining(reserved),
    );

    await user.type(username, "2");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.lastCall?.[0]).toMatchObject({ username: "user2" });
  });

  it("shows the refusal of a name that has no field above the button", async () => {
    await submitWith("un_generated1", {
      onSubmit: vi.fn().mockResolvedValue(refusal),
      hideUsername: true,
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(reserved);
  });
});

describe("RegisterForm password rule", () => {
  function renderForm() {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        defaultUsername="un_generated1"
        showSignInLink={false}
      />,
    );
    return onSubmit;
  }

  it("asks for the 8 characters the server requires", async () => {
    const user = userEvent.setup();
    const onSubmit = renderForm();

    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "placeholder",
      "Choose a password (min 8 characters)",
    );
    await user.type(screen.getByLabelText("Password"), "seven77");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(
      await screen.findByText("Password must be at least 8 characters"),
    ).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("refuses a password longer than bcrypt's 72 bytes", async () => {
    const user = userEvent.setup();
    renderForm();

    // 72 characters would fit; three bytes each, 25 do not.
    await user.type(screen.getByLabelText("Password"), "€".repeat(25));
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(
      await screen.findByText(/^Password is too long\. Use at most 72/),
    ).toBeInTheDocument();
  });
});

describe("RegisterForm legal links", () => {
  const TERMS = 'a[href="https://beancount.io/terms-of-service"]';
  const PRIVACY = 'a[href="https://beancount.io/privacy-policy"]';
  const props = {
    onSubmit: vi.fn(),
    isLoading: false,
    serverError: "",
    showSignInLink: false,
  };

  it("says the hosted service's terms and privacy policy apply, by default", () => {
    const { container } = render(<RegisterForm {...props} />);
    expect(container.querySelector(TERMS)).not.toBeNull();
    expect(container.querySelector(PRIVACY)).not.toBeNull();
  });

  it("leaves the line out for a self-hosted deployment, which those terms do not bind", () => {
    const { container } = render(
      <RegisterForm {...props} showLegalLinks={false} />,
    );
    expect(container.querySelector(TERMS)).toBeNull();
    expect(container.querySelector(PRIVACY)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Create account" }),
    ).toBeInTheDocument();
  });
});

// The links and buttons under a field lost their first click the same way on
// Sign Up when leaving the field inserted its error (w5/1549).
describe("RegisterForm validation timing", () => {
  it("adds nothing to the form when a mistyped email loses focus to Sign In", async () => {
    const user = userEvent.setup();
    const onSignInClick = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RegisterForm
        onSubmit={onSubmit}
        isLoading={false}
        serverError=""
        defaultUsername="un_generated1"
        showSignInLink={true}
        onSignInClick={onSignInClick}
      />,
    );
    const email = screen.getByLabelText("Email address");
    await user.type(email, "qa-20261208-not-an-email");

    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(onSignInClick).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(email).not.toHaveAttribute("aria-invalid");

    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(
      await screen.findByText("Please enter a valid email address"),
    ).toHaveAttribute("role", "alert");
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
