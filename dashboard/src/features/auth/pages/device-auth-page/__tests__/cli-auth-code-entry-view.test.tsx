import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { CliAuthCodeEntryView } from "../cli-auth-code-entry-view";
import { CliAuthStatus } from "@/graphql/definitions";
import DeviceAuthPage from "../index";

// PageSEO reads the router location, which these tests do not provide.
vi.mock("@/common/components/seo/page-seo", () => ({
  PageSEO: () => null,
}));

const pendingRequest = {
  data: {
    userProfile: { email: "ada@example.com" },
    getCliAuthRequest: {
      status: CliAuthStatus.Pending,
      client: {
        name: "bea",
        version: "0.0.0",
        deviceLabel: "Synthetic terminal",
        platform: null,
        ipAddress: null,
      },
    },
  },
};

const query = vi.hoisted(() => ({ result: {} as Record<string, unknown> }));

vi.mock("@apollo/client/react", () => ({
  useQuery: () => query.result,
  useMutation: () => [vi.fn(), { loading: false }],
}));

beforeEach(() => {
  query.result = pendingRequest;
});

function expectOneH1(name: string) {
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(
    within(screen.getByRole("main")).getByRole("heading", { level: 1, name }),
  ).toBeInTheDocument();
}

describe("device authorization page outline (w5/1163)", () => {
  it("names the code entry page with one main and one h1", () => {
    render(<DeviceAuthPage />);
    const main = screen.getByRole("main");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      within(main).getByRole("heading", {
        level: 1,
        name: "Authorize a device",
      }),
    ).toBeInTheDocument();
    expect(
      within(main).getByRole("textbox", { name: "One-time code" }),
    ).toBeInTheDocument();
  });

  it("names the consent page with one main and one h1 after an accepted code", async () => {
    const user = userEvent.setup();
    render(<DeviceAuthPage />);
    await user.type(
      screen.getByRole("textbox", { name: "One-time code" }),
      "CBTW-74V6",
    );
    expect(await screen.findByText("Synthetic terminal")).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      within(main).getByRole("heading", {
        level: 1,
        name: "Authorize CLI Access",
      }),
    ).toBeInTheDocument();
  });

  it("names the account the CLI login will belong to before approval", async () => {
    const user = userEvent.setup();
    render(<DeviceAuthPage />);
    await user.type(
      screen.getByRole("textbox", { name: "One-time code" }),
      "CBTW-74V6",
    );
    expect(
      await screen.findByText("Signed in as ada@example.com"),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Authorize" })).toBeEnabled();
  });
});

describe("device authorization error states (w5/1232)", () => {
  it("associates a too-short code's message with the focused field", async () => {
    const user = userEvent.setup();
    render(<DeviceAuthPage />);
    const input = screen.getByRole("textbox", { name: "One-time code" });

    await user.type(input, "abc{Enter}");

    const message = "Enter the 8-character code shown in your terminal.";
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", alert.id);
    expect(input).toHaveAccessibleDescription(message);
    expect(input.nextElementSibling).toBe(alert);
    expect(
      screen.getByRole("main").querySelector(".lucide-shield-alert"),
    ).toBeNull();
    expectOneH1("Authorize a device");
    expect(input).toHaveFocus();

    await user.type(input, "d");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(input).toHaveFocus();
  });

  it("keeps one h1 while the code is being looked up", async () => {
    query.result = { loading: true };
    const user = userEvent.setup();
    render(<DeviceAuthPage />);

    await user.type(
      screen.getByRole("textbox", { name: "One-time code" }),
      "ZZZZ9999",
    );

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expectOneH1("Authorize a device");
  });

  it("moves focus into the card, not the page body, after an unknown code", async () => {
    query.result = {
      error: new CombinedGraphQLErrors({
        errors: [
          {
            message: "CLI auth session not found or expired",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      }),
    };
    const user = userEvent.setup();
    render(<DeviceAuthPage />);

    await user.type(
      screen.getByRole("textbox", { name: "One-time code" }),
      "ZZZZ9999",
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("This code is unknown or has expired.");
    expectOneH1("Authorize a device");
    expect(document.activeElement).not.toBe(document.body);
    expect(alert).toHaveFocus();
    expect(
      screen.getByRole("main").querySelector(".lucide-shield-alert"),
    ).not.toBeNull();

    await user.tab();
    expect(
      screen.getByRole("button", { name: "Use a different code" }),
    ).toHaveFocus();
  });

  it("moves focus into the card when the code was already used", async () => {
    query.result = {
      data: {
        getCliAuthRequest: {
          ...pendingRequest.data.getCliAuthRequest,
          status: CliAuthStatus.Authorized,
        },
      },
    };
    const user = userEvent.setup();
    render(<DeviceAuthPage />);

    await user.type(
      screen.getByRole("textbox", { name: "One-time code" }),
      "ZZZZ9999",
    );

    expect(screen.getByRole("alert")).toHaveFocus();
    expectOneH1("Authorize a device");
  });
});

function renderView() {
  const onSubmit = vi.fn();
  const user = userEvent.setup();
  render(<CliAuthCodeEntryView onSubmit={onSubmit} />);
  const input = screen.getByLabelText<HTMLInputElement>("One-time code");
  return { onSubmit, user, input };
}

async function blurInput(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
) {
  await user.click(
    screen.getByText("Enter the one-time code shown in your terminal."),
  );
  expect(input).not.toHaveFocus();
}

describe("CliAuthCodeEntryView", () => {
  it("continues on its own once the code is complete", async () => {
    const { onSubmit, user, input } = renderView();

    await user.type(input, "cbtw74v");
    expect(input).toHaveValue("CBTW-74V");
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(input, "6");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("CBTW-74V6");
  });

  it("accepts a code typed with its hyphen", async () => {
    const { onSubmit, user, input } = renderView();

    await user.type(input, "CBTW-74V6");

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("CBTW-74V6");
  });

  it("keeps the caret at a middle deletion so the next character replaces it", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "abcdefg");
    expect(input).toHaveValue("ABCD-EFG");
    expect(input.selectionStart).toBe(8);

    await user.type(input, "{Backspace}", {
      initialSelectionStart: 2,
      initialSelectionEnd: 2,
    });
    expect(input).toHaveValue("ACDE-FG");
    expect(input.selectionStart).toBe(1);

    await user.keyboard("x");
    expect(input).toHaveValue("AXCD-EFG");
    expect(input.selectionStart).toBe(2);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    [5, "{Backspace}", "ABCE-FG", 3],
    [4, "{Delete}", "ABCD-FG", 4],
  ])(
    "deletes the adjacent code character across the separator at %i",
    async (offset, key, value, caret) => {
      const { onSubmit, user, input } = renderView();
      await user.type(input, "abcdefg");
      await user.type(input, key, {
        initialSelectionStart: offset,
        initialSelectionEnd: offset,
      });

      expect(input).toHaveValue(value);
      expect(input.selectionStart).toBe(caret);
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it("keeps lowercase insertions together when formatting moves the separator", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "abcde");
    await user.type(input, "z", {
      initialSelectionStart: 1,
      initialSelectionEnd: 1,
    });
    expect(input).toHaveValue("AZBC-DE");
    expect(input.selectionStart).toBe(2);

    await user.keyboard("y");
    expect(input).toHaveValue("AZYB-CDE");
    expect(input.selectionStart).toBe(3);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the code when only the separator is selected and deleted", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "abcdefg");
    await user.type(input, "{Backspace}", {
      initialSelectionStart: 4,
      initialSelectionEnd: 5,
    });

    expect(input).toHaveValue("ABCD-EFG");
    expect(input.selectionStart).toBe(4);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the caret after the separator when an inserted character is ignored", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "abcdefg");
    await user.type(input, "!", {
      initialSelectionStart: 5,
      initialSelectionEnd: 5,
    });

    expect(input).toHaveValue("ABCD-EFG");
    expect(input.selectionStart).toBe(5);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("captures a code typed while the input is not focused", async () => {
    const { onSubmit, user, input } = renderView();
    await blurInput(user, input);

    await user.keyboard("cbtw");
    expect(input).toHaveValue("CBTW");
    expect(input).toHaveFocus();

    await user.keyboard("{Backspace}");
    expect(input).toHaveValue("CBT");

    await user.keyboard("w74v6");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("CBTW-74V6");
  });

  it("captures a code pasted while the input is not focused", async () => {
    const { onSubmit, user, input } = renderView();
    await blurInput(user, input);

    fireEvent.paste(document.body, {
      clipboardData: { getData: () => "  Your code: cbtw-74v6\n" },
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("CBTW-74V6");
  });

  it("replaces a partial entry when a whole code is pasted into the input", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "CB");

    fireEvent.paste(input, {
      clipboardData: { getData: () => "CBTW-74V6" },
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("CBTW-74V6");
  });

  it("keeps modified shortcuts for the browser", async () => {
    const { user, input } = renderView();
    await blurInput(user, input);

    await user.keyboard("{Control>}a{/Control}{Meta>}r{/Meta}");

    expect(input).toHaveValue("");
  });

  it("explains an incomplete code instead of continuing", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "CBTW");

    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      screen.getByText("Enter the 8-character code shown in your terminal."),
    ).toBeInTheDocument();
  });
});

/**
 * An input method (pinyin, romaji, Korean) sends its whole composing text on
 * every keystroke and commits it at the end. These replay what Chromium's
 * field holds at each step (w5/1556): the IME inserts at the caret and the
 * page must leave that text alone until the composition ends.
 */
describe("CliAuthCodeEntryView under an input method", () => {
  function compose(
    input: HTMLInputElement,
    steps: string[],
    { at = input.value.length } = {},
  ) {
    const before = input.value.slice(0, at);
    const after = input.value.slice(at);
    fireEvent.compositionStart(input);
    for (const text of steps) {
      const caret = before.length + text.length;
      fireEvent.input(input, {
        target: {
          value: before + text + after,
          selectionStart: caret,
          selectionEnd: caret,
        },
        isComposing: true,
      });
      // The value is what the IME wrote, not a reformatted code.
      expect(input).toHaveValue(before + text + after);
    }
    fireEvent.compositionEnd(input);
  }

  it("enters a composed code once, when the composition ends", () => {
    const { onSubmit, input } = renderView();
    act(() => input.focus());

    compose(input, ["a", "ab", "abc"]);

    expect(input).toHaveValue("ABC");
    expect(input.selectionStart).toBe(3);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("inserts composed text at the caret and keeps the caret after it", async () => {
    const { onSubmit, user, input } = renderView();
    await user.type(input, "abcde");
    expect(input).toHaveValue("ABCD-E");

    compose(input, ["x", "xy"], { at: 2 });

    expect(input).toHaveValue("ABXY-CDE");
    expect(input.selectionStart).toBe(4);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(["compositionend-last", "input-last"])(
    "continues with the code only after the composition that completes it (%s)",
    async (end) => {
      const { onSubmit, user, input } = renderView();
      await user.type(input, "abcdef");

      fireEvent.compositionStart(input);
      for (const text of ["g", "gh"]) {
        fireEvent.input(input, {
          target: { value: `ABCD-EF${text}` },
          isComposing: true,
        });
      }
      expect(onSubmit).not.toHaveBeenCalled();

      fireEvent.compositionEnd(input);
      if (end === "input-last") {
        // Safari reports the commit as one more input event, not composing.
        fireEvent.input(input, { target: { value: input.value } });
      }
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith("ABCD-EFGH");
    },
  );

  it("reads full-width letters an input method commits as the code", () => {
    const { input } = renderView();
    act(() => input.focus());

    compose(input, ["ａ", "ａｂ", "ａｂｃ"]);

    expect(input).toHaveValue("ABC");
  });
});
