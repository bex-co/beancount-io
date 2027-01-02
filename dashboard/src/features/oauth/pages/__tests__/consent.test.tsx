import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "@/test/stub-local-storage";
import OAuthConsentPage from "../consent";
import IdentityOAuthConsentPage from "../identity-consent";
import MobileOAuthConsentPage from "../mobile-consent";

const state = vi.hoisted(() => {
  const readPage = vi.fn();
  return {
    signedOut: false,
    uid: "interaction-1",
    scope: "openid ledger.read",
    ledgers: [{ id: "1", fullName: "ada/personal", name: "Personal" }],
    requester: null as Record<string, unknown> | null,
    chooseMobileAccount: false,
    client: { query: readPage },
    readPage,
    resetStore: vi.fn(),
    clearStore: vi.fn(),
    mutate: vi.fn(),
  };
});

const CURSOR = {
  redirect: "cursor://anysphere.cursor-mcp",
  clientName: "Cursor",
  vouchedBy: null,
  loopbackOnly: false,
};
vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    client: state.client,
    data: {
      listLedgers: state.ledgers,
      userProfile: { email: "ada@example.com" },
    },
    loading: false,
  }),
  useApolloClient: () => ({
    resetStore: state.resetStore,
    clearStore: state.clearStore,
  }),
  // Every mutation: signing out, and the sign-up form's.
  useMutation: () => [state.mutate],
}));
vi.mock("@/features/auth/hooks/use-login-form", () => ({
  useLoginForm: ({ onSuccess }: { onSuccess: () => Promise<void> }) => ({
    onSubmit: onSuccess,
    isLoading: false,
    serverError: "",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: (path: string) => ({
    useSearch: () => ({ uid: state.uid, scope: state.scope }),
    useLoaderData: () =>
      path === "/oauth/mobile-consent"
        ? {
            initialState: state.signedOut
              ? { step: "login" }
              : state.chooseMobileAccount
                ? {
                    step: "choose_account",
                    email: "ada@example.com",
                    alternative: "login",
                  }
                : { step: "approve" },
          }
        : {
            initialStep: state.signedOut
              ? "login"
              : path === "/oauth/consent"
                ? "ledger"
                : "approve",
          },
  }),
  useLocation: () => ({ href: `/oauth/consent?uid=${state.uid}` }),
  Link: ({
    children,
    to,
    search,
    ...props
  }: React.ComponentProps<"a"> & {
    to: string;
    search: Record<string, string>;
  }) => (
    <a {...props} href={`${to}?${new URLSearchParams(search)}`}>
      {children}
    </a>
  ),
}));

/** The requester summary has loaded; approval depends on it. */
function whoIsAsking() {
  return screen.findByRole("region", { name: "Who is asking" });
}

function approvalForm() {
  return screen
    .getByRole("button", { name: "Approve access" })
    .closest("form")!;
}

beforeEach(() => {
  state.signedOut = false;
  state.uid = "interaction-1";
  state.scope = "openid ledger.read";
  state.ledgers = [{ id: "1", fullName: "ada/personal", name: "Personal" }];
  state.requester = CURSOR;
  state.chooseMobileAccount = false;
  state.readPage.mockReset();
  state.resetStore.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      expect(url).toMatch(
        /^\/oauth\/(consent|identity-consent|mobile-consent)\/requester\?uid=interaction-1$/,
      );
      return state.requester
        ? Response.json(state.requester)
        : Response.json(null, { status: 404 });
    }),
  );
});

describe("MCP consent", () => {
  it("can grant access to a ledger from the second catalog page", async () => {
    const ledgers = Array.from({ length: 31 }, (_, index) => ({
      id: String(index + 1),
      fullName: `ada/ledger-${index + 1}`,
      name: `Ledger ${index + 1}`,
    }));
    state.ledgers = ledgers.slice(0, 30);
    const page = Promise.withResolvers<{
      data: { listLedgers: typeof ledgers };
    }>();
    state.readPage.mockReturnValue(page.promise);
    render(<OAuthConsentPage />);
    await whoIsAsking();
    await act(async () => {
      page.resolve({ data: { listLedgers: ledgers.slice(30) } });
    });
    fireEvent.click(screen.getByRole("radio", { name: /Ledger 31/ }));
    expect(new FormData(approvalForm()).get("ledgerId")).toBe("ada/ledger-31");
    expect(
      screen.getByRole("button", { name: "Approve access" }),
    ).toBeEnabled();
  });

  it("requires a choice and submits exactly the selected restriction", async () => {
    render(<OAuthConsentPage />);
    await whoIsAsking();
    const approve = screen.getByRole("button", { name: "Approve access" });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Personal/ }));
    expect(approve).toBeEnabled();
    expect(Object.fromEntries(new FormData(approvalForm()))).toEqual({
      ledgerId: "ada/personal",
      scope: "openid ledger.read",
    });
    fireEvent.click(
      screen.getByRole("radio", { name: /All accessible ledgers/ }),
    );
    expect(Object.fromEntries(new FormData(approvalForm()))).toEqual({
      accountWide: "true",
      scope: "openid ledger.read",
    });
    fireEvent.click(screen.getByRole("radio", { name: /Personal/ }));
    expect(new FormData(approvalForm()).has("accountWide")).toBe(false);
    expect(approvalForm().getAttribute("action")).toBe(
      "/oauth/consent?uid=interaction-1",
    );
  });

  it("allows explicit account-wide consent before a ledger exists", async () => {
    state.ledgers = [];
    render(<OAuthConsentPage />);
    await whoIsAsking();
    const createLink = screen.getByRole("link", { name: "Create Ledger" });
    expect(createLink.getAttribute("href")).toBe(
      "/auth/welcome?oauthUid=interaction-1&oauthScope=openid+ledger.read",
    );
    expect(createLink).toHaveClass("w-full");
    expect(createLink.querySelector("button")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Approve access" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("radio", { name: /All accessible ledgers/ }),
    );
    expect(
      screen.getByRole("button", { name: "Approve access" }),
    ).toBeEnabled();
    expect(new FormData(approvalForm()).get("accountWide")).toBe("true");
  });

  it("keeps cancellation separate from the selected authority", async () => {
    render(<OAuthConsentPage />);
    await whoIsAsking();
    const cancel = screen.getByRole("button", {
      name: "Cancel",
    }) as HTMLButtonElement;
    expect(cancel.name).toBe("decision");
    expect(cancel.value).toBe("cancel");
    expect(cancel.form).not.toBe(approvalForm());
    expect(cancel.form?.getAttribute("action")).toBe(
      "/oauth/consent?uid=interaction-1",
    );
  });

  it("preserves old ledger-only links without offering undisclosed broader scopes", async () => {
    state.scope = "";
    render(<OAuthConsentPage />);
    await whoIsAsking();
    expect(
      screen.queryByRole("radio", { name: /All accessible ledgers/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Personal/ }));
    expect(Object.fromEntries(new FormData(approvalForm()))).toEqual({
      ledgerId: "ada/personal",
    });
  });
});

describe.each([
  ["MCP", OAuthConsentPage],
  ["identity", IdentityOAuthConsentPage],
  ["mobile", MobileOAuthConsentPage],
])("%s consent names the signed-in account", (_, Page) => {
  it("before approval, when the visitor arrived signed in", async () => {
    render(<Page />);
    await screen.findByRole("button", { name: "Approve access" });
    expect(screen.getByText("Signed in as ada@example.com")).toBeVisible();
  });

  it("before approval, when the visitor signed in on this page", async () => {
    state.signedOut = true;
    const user = userEvent.setup();
    render(<Page />);
    await user.type(
      await screen.findByRole("textbox", { name: /email/i }),
      "ada@example.com",
    );
    await user.type(screen.getByLabelText("Password"), "example-password");
    await user.click(screen.getByRole("button", { name: "Sign In" }));
    await screen.findByRole("button", { name: "Approve access" });
    expect(screen.getByText("Signed in as ada@example.com")).toBeVisible();
  });
});

it("names the signed-in account on MCP consent when it has no ledgers to list", async () => {
  state.ledgers = [];
  render(<OAuthConsentPage />);
  await whoIsAsking();
  expect(screen.getByText("Signed in as ada@example.com")).toBeVisible();
});

describe("mobile consent, Use another account", () => {
  const history = "beancount-query-history.ada-id";
  const gtag = vi.fn();
  let store: Map<string, string>;

  beforeEach(() => {
    gtag.mockReset();
    state.mutate.mockReset();
    vi.stubGlobal("gtag", gtag);
    store = stubLocalStorage({ [history]: "[]", "vite-ui-theme": "dark" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["before approval", false],
    ["when choosing the account", true],
  ])("forgets the account it signs out %s", async (_, choose) => {
    state.chooseMobileAccount = choose;
    state.mutate.mockResolvedValue({ data: { logout: { success: true } } });
    render(<MobileOAuthConsentPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Use another account" }),
    );

    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
    expect([...store.keys()]).toEqual(["vite-ui-theme"]);
    expect(gtag).toHaveBeenCalledWith("set", { user_id: null });
  });

  it("forgets nothing while the account is still signed in", async () => {
    state.mutate.mockRejectedValue(new Error("offline"));
    render(<MobileOAuthConsentPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Use another account" }),
    );

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(store.has(history)).toBe(true);
    expect(gtag).not.toHaveBeenCalled();
  });
});

describe("MCP consent keyboard focus (w3-routine/561)", () => {
  it("draws focus on the ledger card whose hidden radio has it, before any choice", async () => {
    const user = userEvent.setup();
    render(<OAuthConsentPage />);
    await whoIsAsking();
    const radio = screen.getByRole("radio", { name: /Personal/ });

    for (let i = 0; i < 10 && document.activeElement !== radio; i++) {
      await user.tab();
    }

    expect(radio).toHaveFocus();
    expect(radio).not.toBeChecked();
    expect(radio).toHaveClass("sr-only");
    // The card draws the ring for the hidden radio, apart from selection.
    const card = radio.closest("label")!;
    expect(card).toHaveClass("has-[:focus-visible]:ring-2");
    expect(card).not.toHaveClass("border-primary");
  });
});

describe("MCP consent names who is asking (ADR 019 D4)", () => {
  function serve(requester: Record<string, unknown> | null) {
    state.requester = requester;
  }

  it("shows where the code goes and labels the name as the app's own", async () => {
    serve(CURSOR);
    render(<OAuthConsentPage />);
    const region = await whoIsAsking();
    expect(region).toHaveTextContent(
      "you return to cursor://anysphere.cursor-mcp",
    );
    expect(region).toHaveTextContent("It calls itself “Cursor”");
    expect(region).not.toHaveTextContent("published by");
  });

  it("names the vouching domain of a metadata-document client", async () => {
    serve({
      ...CURSOR,
      redirect: "claude.ai",
      clientName: "Claude",
      vouchedBy: "claude.ai",
    });
    render(<OAuthConsentPage />);
    expect(await whoIsAsking()).toHaveTextContent("published by claude.ai");
  });

  it("says when the app gave no name", async () => {
    serve({ ...CURSOR, clientName: null });
    render(<OAuthConsentPage />);
    expect(await whoIsAsking()).toHaveTextContent("did not give a name");
  });

  it("warns when every redirect is this computer", async () => {
    serve({ ...CURSOR, redirect: "127.0.0.1:61000", loopbackOnly: true });
    render(<OAuthConsentPage />);
    expect(await whoIsAsking()).toHaveTextContent(
      "only returns to your own computer",
    );
  });
});

const consentPages = [
  {
    path: "consent",
    Page: OAuthConsentPage,
    title: "Choose a ledger",
    signInTitle: "Sign in to continue",
  },
  {
    path: "identity-consent",
    Page: IdentityOAuthConsentPage,
    title: "Continue to sign in",
    signInTitle: "Sign in to continue",
  },
  {
    path: "mobile-consent",
    Page: MobileOAuthConsentPage,
    title: "Allow Beancount Mobile?",
    signInTitle: "Sign in to Beancount",
  },
];

function expectPageTitle(title: string) {
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByRole("main")).toContainElement(
    screen.getByRole("heading", { level: 1, name: title }),
  );
  expect(document.title).toBe(`${title} · Beancount.io`);
  expect(document.head.querySelectorAll("title")).toHaveLength(1);
}

describe.each(consentPages)(
  "/oauth/$path requester verification",
  ({ path, Page, title }) => {
    it("offers recovery when the interaction is unavailable", async () => {
      state.requester = null;
      const { container } = render(<Page />);
      expect(container.querySelector("form")).toBeNull();
      expect(
        await screen.findByRole("heading", {
          name: "Authorization request unavailable",
        }),
      ).toBeInTheDocument();
      expectPageTitle("Authorization request unavailable");
      expect(screen.getByText(/start again from the app/i)).toBeInTheDocument();
      expect(container.querySelector("form")).toBeNull();
      expect(screen.queryByRole("radio")).not.toBeInTheDocument();
      expect(fetch).toHaveBeenCalledWith(
        `/oauth/${path}/requester?uid=interaction-1`,
        expect.objectContaining({ credentials: "same-origin" }),
      );
    });

    it("shows the decision form after the interaction is verified", async () => {
      const { container } = render(<Page />);
      expect(container.querySelector("form")).toBeNull();
      const approve = await screen.findByRole("button", {
        name: "Approve access",
      });
      expect(approve.closest("form")?.getAttribute("action")).toMatch(
        new RegExp(`^/oauth/${path}\\?uid=interaction-1(?:&|$)`),
      );
      expectPageTitle(title);
    });
  },
);

describe.each(consentPages)(
  "/oauth/$path signed-out entry",
  ({ Page, signInTitle }) => {
    beforeEach(() => {
      state.signedOut = true;
    });

    it("offers recovery for a malformed UID without reading the requester", () => {
      state.uid = "bad.uid";
      render(<Page />);
      expectPageTitle("Authorization request unavailable");
      expect(screen.getByRole("link", { name: "Go Home" })).toBeVisible();
      expect(fetch).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("Email Address")).toBeNull();
    });

    it("withholds authentication when a well-formed request is unavailable", async () => {
      state.requester = null;
      const { container } = render(<Page />);
      expect(container.querySelector("form")).toBeNull();
      await screen.findByRole("link", { name: "Go Home" });
      expectPageTitle("Authorization request unavailable");
      expect(container.querySelector("form")).toBeNull();
      expect(screen.queryByText("Sign Up")).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("opens sign-in and checks the request again before the decision", async () => {
      const { container } = render(<Page />);
      expect(container.querySelector("form")).toBeNull();
      const email = await screen.findByRole("textbox", { name: /email/i });
      const user = userEvent.setup();
      expectPageTitle(signInTitle);
      expect(screen.getByRole("button", { name: "Sign Up" })).toBeVisible();
      expect(fetch).toHaveBeenCalledTimes(1);

      state.requester = null;
      await user.type(email, "ada@example.test");
      await user.type(screen.getByLabelText("Password"), "example-password");
      await user.click(screen.getByRole("button", { name: "Sign In" }));
      await screen.findByRole("link", { name: "Go Home" });
      expectPageTitle("Authorization request unavailable");
      expect(container.querySelector("form")).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("says at sign-up that the email has an account, and goes to sign-in", async () => {
      state.mutate.mockRejectedValueOnce(
        new CombinedGraphQLErrors({
          errors: [
            {
              message: "Email conflict: ada@example.test",
              extensions: { code: "CONFLICT", resource: "Email" },
            },
          ],
        }),
      );
      const user = userEvent.setup();
      render(<Page />);
      await user.click(await screen.findByRole("button", { name: "Sign Up" }));
      const email = screen.getByLabelText("Email address");
      await user.type(email, "ada@example.test");
      await user.type(screen.getByLabelText("Password"), "secret123");
      await user.type(screen.getByLabelText("Confirm Password"), "secret123");
      await user.click(screen.getByRole("button", { name: "Create account" }));

      const refusal = await screen.findByRole("alert");
      expect(refusal).toHaveTextContent("An account already uses this email.");
      expect(email).toHaveFocus();
      await user.click(
        within(refusal).getByRole("button", { name: "Sign In" }),
      );
      expectPageTitle(signInTitle);
    });
  },
);

it("updates the heading and title when continuing with the chosen mobile account", async () => {
  state.chooseMobileAccount = true;
  const user = userEvent.setup();
  render(<MobileOAuthConsentPage />);
  const continueAs = await screen.findByRole("button", {
    name: /Continue as ada@example.com/,
  });
  expectPageTitle("Which account should the app use?");
  await user.click(continueAs);
  await screen.findByRole("button", { name: "Approve access" });
  expectPageTitle("Allow Beancount Mobile?");
});
