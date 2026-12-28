import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LedgerForm } from "../ledger-form";
import { creationKey, unsettledCreations } from "../../lib/unsettled-creations";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";
import type { TranslationEntry } from "@/i18n";
import {
  LedgerTemplate,
  ListLedgersDocument,
  type CreateLedgerMutationVariables,
} from "@/graphql/definitions";
import * as apolloClient from "@apollo/client/react";
import {
  createMockQueryResult,
  type GetCurrentUserQueryResult,
} from "@/test/apollo-test-utils";

const ledgerListLocales = import.meta.glob<Record<string, TranslationEntry>>(
  "../../locales/*.ts",
  { eager: true, import: "default" },
);

// Mock Apollo Client
vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@apollo/client/react")>()),
  useQuery: vi.fn(),
}));

// The limit notice links to the plans, which needs a router.
vi.mock("@/common/components/upgrade-prompt-link", () => ({
  UpgradePromptLink: () => null,
}));

// Mock ReactNativeBridgeProvider context
vi.mock(
  "@/common/providers/react-native-bridge-provider/react-native-bridge-context",
  () => ({
    useReactNativeContext: () => ({ isReactNative: false }),
  }),
);

describe("LedgerForm", () => {
  const mockOnSubmit = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    // Create a call counter to distinguish between different useQuery calls
    let queryCallCount = 0;

    // Mock useQuery to return different results based on the call order and options
    vi.mocked(apolloClient.useQuery).mockImplementation(
      (_document: unknown, options?: { skip?: boolean }): unknown => {
        queryCallCount++;

        // First call is for user limits (from useUserLimits hook)
        if (queryCallCount === 1) {
          const mockUserQueryResult: GetCurrentUserQueryResult =
            createMockQueryResult({
              data: {
                userProfile: {
                  __typename: "UserProfileResponse",
                  id: "user-1",
                  tier: "FREE",
                  username: "testuser",
                  email: "test@example.com",
                  firstName: null,
                  lastName: null,
                  locale: "en",
                  emailReportStatus: null,
                  limits: {
                    __typename: "UserLimits",
                    ledgersUsed: 0,
                    ledgersMax: 1,
                    collaboratorsPerLedgerMax: 2,
                  },
                },
              },
            });
          return mockUserQueryResult;
        }

        // Second call is for ledger list (for default name generation)
        // Return skipped query result if skip is true (edit mode)
        if (options?.skip) {
          return createMockQueryResult({
            data: undefined,
            loading: false,
          });
        }

        const mockLedgerListQueryResult = createMockQueryResult({
          data: {
            listLedgers: [],
          },
        });
        return mockLedgerListQueryResult;
      },
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("should render all form fields", () => {
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Check for form fields
    expect(screen.getByLabelText("Ledger Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Description (Optional)")).toBeInTheDocument();
    expect(screen.getByLabelText("Private")).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Starter template/i }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: /Sample ledger/i }),
    ).toBeInTheDocument();

    // Check for buttons
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create Ledger" }),
    ).toBeInTheDocument();
  });

  it("avoids a default name that is already used on the second catalog page", async () => {
    const readPage = vi.fn().mockResolvedValue({
      data: { listLedgers: [{ id: "testuser/my-book", name: "my-book" }] },
    });
    const first = {
      client: { query: readPage },
      data: {
        listLedgers: Array.from({ length: 30 }, (_, index) => ({
          id: `testuser/ledger-${index}`,
          name: `ledger-${index}`,
        })),
      },
      loading: false,
    };
    const query = vi.mocked(apolloClient.useQuery);
    const defaultQuery = query.getMockImplementation();
    query.mockImplementation((document, options) =>
      document === ListLedgersDocument
        ? first
        : defaultQuery?.(document, options),
    );

    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    await waitFor(() =>
      expect(screen.getByLabelText("Ledger Name")).toHaveValue("my-book-1"),
    );
  });

  it("should describe the Starter as empty books in every locale (w3-routine/648)", () => {
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    expect(
      screen.getByText("Empty books with a standard chart of accounts."),
    ).toBeInTheDocument();
    // The hosted Starter seeds no example transaction, so no locale's
    // Starter copy may promise one.
    const examplePromise =
      /example|beispiel|ejemplo|exemple|exemplo|voorbeeld|vzorová|примерн|прикладна|サンプル|例|نمونه/i;
    for (const language of SUPPORTED_LANGUAGES) {
      const languageMessages =
        ledgerListLocales[`../../locales/${language}.ts`];
      expect(
        languageMessages["page.dashboard.starterTemplateDescription"].message,
      ).not.toMatch(examplePromise);
    }
  });

  it("should populate form with initial data", () => {
    const initialData: Partial<CreateLedgerMutationVariables> = {
      name: "Test Ledger",
      description: "Test Description",
      private: true,
    };

    render(
      <LedgerForm
        initialData={initialData}
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />,
    );

    expect(screen.getByDisplayValue("Test Ledger")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Test Description")).toBeInTheDocument();

    const privateSwitch = screen.getByRole("switch");
    expect(privateSwitch).toBeChecked();
  });

  it("should call onSubmit with slugified form data when submitted", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Fill out form (select all and replace default value)
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("My Ledger");
    await user.type(
      screen.getByLabelText("Description (Optional)"),
      "My Description",
    );
    // Private is true by default, no need to click

    // Submit form
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      // Name should be slugified before submission
      expect(mockOnSubmit).toHaveBeenCalledWith({
        name: "my-ledger",
        description: "My Description",
        private: true,
      });
    });
  });

  it("should pass the selected sample template through submission", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("Sample Book");
    await user.click(screen.getByRole("radio", { name: /Sample ledger/i }));
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalledWith({
        name: "sample-book",
        description: undefined,
        private: true,
        template: LedgerTemplate.Sample,
      });
    });
  });

  it("gates the forced-colors highlight on each card's checked radio (w4/m43)", () => {
    // The checked card's ring and faint fill vanish in forced colors; it
    // claims the system highlight instead, and focus keeps its own outline.
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio.closest("label")).toHaveClass(
        "has-[:checked]:forced-selected",
        "forced-colors:has-[:focus-visible]:outline-[CanvasText]",
      );
    }
  });

  it("draws keyboard focus on the template card whose hidden radio has it (w3-routine/561)", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
    const sample = screen.getByRole("radio", { name: /Sample ledger/i });

    for (let i = 0; i < 15 && document.activeElement !== sample; i++) {
      await user.tab();
      // Tab lands on the checked radio of the group; arrows move within it.
      if ((document.activeElement as HTMLInputElement)?.type === "radio") {
        await user.keyboard("{ArrowDown}");
      }
    }

    expect(sample).toHaveFocus();
    expect(sample).toHaveClass("sr-only");
    expect(sample.closest("label")).toHaveClass("has-[:focus-visible]:ring-2");
  });

  it("should call onSubmit with undefined description when empty", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Fill only name (select all and replace default value)
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("My Ledger");

    // Submit form
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      // Name should be slugified before submission
      expect(mockOnSubmit).toHaveBeenCalledWith({
        name: "my-ledger",
        description: undefined,
        private: true,
      });
    });
  });

  it("should show validation error for empty name", async () => {
    // No ledgers resolve, so no default name is generated and the field
    // starts empty; the submit below exercises the min(1) rule directly.
    // (Clearing a prefilled input is not reliable here: the default-name
    // effect repopulates it after every render while the mocked list query
    // returns a fresh object.)
    vi.mocked(apolloClient.useQuery).mockImplementation(() =>
      createMockQueryResult({ data: undefined, loading: false }),
    );
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(screen.getByText("Name is required")).toBeInTheDocument();
    });

    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it("should show validation error for name exceeding max length", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Fill with name exceeding 100 characters
    const longName = "a".repeat(101);
    await user.type(screen.getByLabelText("Ledger Name"), longName);
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Name can be at most 100 characters in its web address",
        ),
      ).toBeInTheDocument();
    });

    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  // The service judges the slug, so does the form (w2/130).
  it("accepts a name whose slug is exactly 100 characters", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard(`${"a".repeat(100)}  `);
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ name: "a".repeat(100) }),
      ),
    );
    expect(
      screen.queryByText(
        "Name can be at most 100 characters in its web address",
      ),
    ).not.toBeInTheDocument();
  });

  it.each(["___", "-_-"])(
    "refuses %s, whose slug has no letter or digit, before sending it",
    async (name) => {
      const user = userEvent.setup();
      render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const nameInput = screen.getByLabelText("Ledger Name");
      await user.tripleClick(nameInput);
      await user.keyboard(name);
      await user.click(screen.getByRole("button", { name: "Create Ledger" }));

      expect(
        await screen.findByText(
          "Use at least one Latin letter (A–Z) or digit: the name becomes the ledger's web address.",
        ),
      ).toBeInTheDocument();
      expect(mockOnSubmit).not.toHaveBeenCalled();
    },
  );

  it("keeps pasted emoji and prevents creating with an over-limit description", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const description = screen.getByLabelText("Description (Optional)");
    const create = screen.getByRole("button", { name: "Create Ledger" });
    const message = "The description can be at most 2048 characters.";
    const emoji = "😀".repeat(1100);
    const atLimit = "a".repeat(1900) + "😀".repeat(148);
    const overLimit = atLimit + "😀".repeat(52);

    await user.click(description);
    await user.paste(emoji);
    expect(description).toHaveValue(emoji);
    expect(screen.queryByText(/ \/ 2,048$/)).toBeNull();
    expect(create).toBeEnabled();

    await user.clear(description);
    await user.paste(overLimit);
    expect(description).toHaveValue(overLimit);
    expect(screen.getByText("2,100 / 2,048")).toHaveClass("text-destructive");
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(description).toHaveAccessibleDescription(message);
    expect(create).toBeDisabled();
    await user.click(create);
    expect(mockOnSubmit).not.toHaveBeenCalled();

    await user.clear(description);
    await user.paste(atLimit);
    expect(description).toHaveValue(atLimit);
    expect(screen.getByText("2,048 / 2,048")).toBeInTheDocument();
    expect(screen.queryByText(message)).toBeNull();
    expect(create).toBeEnabled();
    await user.click(create);
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ description: atLimit }),
      ),
    );
  });

  it("should call onCancel when cancel button is clicked", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mockOnCancel).toHaveBeenCalled();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it("should disable form fields and buttons when loading", () => {
    render(
      <LedgerForm
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
        isLoading={true}
      />,
    );

    expect(screen.getByLabelText("Ledger Name")).toBeDisabled();
    expect(screen.getByLabelText("Description (Optional)")).toBeDisabled();
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
  });

  it("should show 'Saving...' text on submit button when loading", () => {
    render(
      <LedgerForm
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
        isLoading={true}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Saving..." }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create Ledger" }),
    ).not.toBeInTheDocument();
  });

  it("should handle async onSubmit", async () => {
    const user = userEvent.setup();
    const asyncOnSubmit = vi.fn().mockResolvedValue(undefined);

    render(<LedgerForm onSubmit={asyncOnSubmit} onCancel={mockOnCancel} />);

    await user.type(screen.getByLabelText("Ledger Name"), "Test");
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(asyncOnSubmit).toHaveBeenCalled();
    });
  });

  it("should set private to true by default", () => {
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const privateSwitch = screen.getByRole("switch");
    expect(privateSwitch).toBeChecked();
  });

  it("should update private switch when toggled", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const privateSwitch = screen.getByRole("switch");
    expect(privateSwitch).toBeChecked();

    await user.click(privateSwitch);
    expect(privateSwitch).not.toBeChecked();

    await user.click(privateSwitch);
    expect(privateSwitch).toBeChecked();
  });

  it("should show validation error for invalid name (only special characters)", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Fill with only special characters (select all and replace default value)
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("!@#$%^");
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Use at least one Latin letter (A–Z) or digit: the name becomes the ledger's web address.",
        ),
      ).toBeInTheDocument();
    });

    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it("explains the Latin-letter rule for an all non-Latin name (w0/023)", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("我的账本");
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(screen.getByText(/at least one Latin letter/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/letter or number/)).not.toBeInTheDocument();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it("should show slugified name preview when name differs", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Type a name with spaces (select all and replace default value)
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("My Personal Ledger");

    await waitFor(() => {
      // Should show the slugified version
      expect(screen.getByText("Repository name:")).toBeInTheDocument();
      expect(screen.getByText("my-personal-ledger")).toBeInTheDocument();
    });
  });

  it("should not show slugified preview when name is already slugified", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Type a name that's already slugified
    await user.type(screen.getByLabelText("Ledger Name"), "my-ledger");

    // Wait a bit for any potential preview to appear
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Should NOT show the preview since name is already slugified
    expect(screen.queryByText("Repository name:")).not.toBeInTheDocument();
  });

  it("should accept names with underscores", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Select all and replace default value
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("my_ledger_2024");
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalledWith({
        name: "my_ledger_2024",
        description: undefined,
        private: true,
      });
    });
  });

  it("should accept names with numbers", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Select all and replace default value
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("budget-2024");
    await user.click(screen.getByRole("button", { name: "Create Ledger" }));

    await waitFor(() => {
      expect(mockOnSubmit).toHaveBeenCalledWith({
        name: "budget-2024",
        description: undefined,
        private: true,
      });
    });
  });

  it("should show preview with special characters removed", async () => {
    const user = userEvent.setup();
    render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

    // Type a name with special characters (select all and replace default value)
    const nameInput = screen.getByLabelText("Ledger Name");
    await user.tripleClick(nameInput);
    await user.keyboard("My Ledger! (2024)");

    await waitFor(() => {
      // Should show the slugified version without special chars
      expect(screen.getByText("Repository name:")).toBeInTheDocument();
      expect(screen.getByText("my-ledger-2024")).toBeInTheDocument();
    });
  });

  // w23-routine/568
  describe("after a create whose answer was lost", () => {
    const limits = { ledgersUsed: 1, ledgersMax: 1 };
    const show = (listLedgers: { id: string; name: string }[]) =>
      vi.mocked(apolloClient.useQuery).mockImplementation(((
        document: unknown,
      ) =>
        createMockQueryResult({
          data:
            document === ListLedgersDocument
              ? { listLedgers }
              : { userProfile: { tier: "FREE", limits } },
        })) as never);
    const form = () => (
      <LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    afterEach(() => void unsettledCreations(new Map()));

    it("lets the same creation through at the plan's limit, and no other", async () => {
      show([]);
      unsettledCreations(
        new Map([
          [
            creationKey({
              name: "lost",
              description: undefined,
              private: true,
            }),
            "id-1",
          ],
        ]),
      );
      const user = userEvent.setup();
      render(form());
      const name = screen.getByLabelText("Ledger Name");
      const submit = screen.getByRole("button", { name: "Create Ledger" });

      await user.clear(name);
      await user.type(name, "another");
      expect(submit).toBeDisabled();
      expect(screen.getByText("Ledger Limit Reached")).toBeInTheDocument();

      await user.clear(name);
      await user.type(name, "Lost");
      expect(submit).toBeEnabled();
      expect(screen.queryByText("Ledger Limit Reached")).toBeNull();
      await user.click(submit);
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalledTimes(1));
    });

    it("does not refill a cleared name when the list is read again", async () => {
      show([]);
      const user = userEvent.setup();
      const { rerender } = render(form());
      const name = screen.getByLabelText("Ledger Name");
      expect(name).toHaveValue("my-book");
      await user.clear(name);
      show([{ id: "testuser/my-book", name: "my-book" }]);
      rerender(form());
      expect(name).toHaveValue("");
    });
  });

  describe("Default ledger name generation", () => {
    it("should populate with 'my-book' when no ledgers exist", async () => {
      let queryCallCount = 0;

      // Override mock to return empty ledger list
      vi.mocked(apolloClient.useQuery).mockImplementation(() => {
        queryCallCount++;

        if (queryCallCount === 1) {
          const mockUserQueryResult: GetCurrentUserQueryResult =
            createMockQueryResult({
              data: {
                userProfile: {
                  __typename: "UserProfileResponse",
                  id: "user-1",
                  tier: "FREE",
                  username: "testuser",
                  email: "test@example.com",
                  firstName: null,
                  lastName: null,
                  locale: "en",
                  emailReportStatus: null,
                  limits: {
                    __typename: "UserLimits",
                    ledgersUsed: 0,
                    ledgersMax: 1,
                    collaboratorsPerLedgerMax: 2,
                  },
                },
              },
            });
          return mockUserQueryResult;
        }

        const mockLedgerListQueryResult = createMockQueryResult({
          data: {
            listLedgers: [],
          },
        });
        return mockLedgerListQueryResult;
      });

      render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByDisplayValue("my-book")).toBeInTheDocument();
      });
    });

    it("should populate with 'my-book-1' when 'my-book' exists", async () => {
      let queryCallCount = 0;

      // Override mock to return ledger list with 'my-book'
      vi.mocked(apolloClient.useQuery).mockImplementation(() => {
        queryCallCount++;

        if (queryCallCount === 1) {
          const mockUserQueryResult: GetCurrentUserQueryResult =
            createMockQueryResult({
              data: {
                userProfile: {
                  __typename: "UserProfileResponse",
                  id: "user-1",
                  tier: "FREE",
                  username: "testuser",
                  email: "test@example.com",
                  firstName: null,
                  lastName: null,
                  locale: "en",
                  emailReportStatus: null,
                  limits: {
                    __typename: "UserLimits",
                    ledgersUsed: 1,
                    ledgersMax: 3,
                    collaboratorsPerLedgerMax: 2,
                  },
                },
              },
            });
          return mockUserQueryResult;
        }

        const mockLedgerListQueryResult = createMockQueryResult({
          data: {
            listLedgers: [
              {
                __typename: "Ledger",
                id: "1",
                name: "my-book",
                fullName: "user/my-book",
                httpUrl: "http://example.com/user/my-book",
                sshUrl: "git@example.com:user/my-book.git",
                private: true,
                empty: false,
                size: 1000,
                createdAt: "2024-01-01",
                updatedAt: "2024-01-01",
                description: "My first book",
                permissions: {
                  __typename: "LedgerPermissions",
                  admin: true,
                  pull: true,
                  push: true,
                },
              },
            ],
          },
        });
        return mockLedgerListQueryResult;
      });

      render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByDisplayValue("my-book-1")).toBeInTheDocument();
      });
    });

    it("should populate with 'my-book-2' when 'my-book' and 'my-book-1' exist", async () => {
      let queryCallCount = 0;

      // Override mock to return ledger list with 'my-book' and 'my-book-1'
      vi.mocked(apolloClient.useQuery).mockImplementation(() => {
        queryCallCount++;

        if (queryCallCount === 1) {
          const mockUserQueryResult: GetCurrentUserQueryResult =
            createMockQueryResult({
              data: {
                userProfile: {
                  __typename: "UserProfileResponse",
                  id: "user-1",
                  tier: "FREE",
                  username: "testuser",
                  email: "test@example.com",
                  firstName: null,
                  lastName: null,
                  locale: "en",
                  emailReportStatus: null,
                  limits: {
                    __typename: "UserLimits",
                    ledgersUsed: 2,
                    ledgersMax: 5,
                    collaboratorsPerLedgerMax: 2,
                  },
                },
              },
            });
          return mockUserQueryResult;
        }

        const mockLedgerListQueryResult = createMockQueryResult({
          data: {
            listLedgers: [
              {
                __typename: "Ledger",
                id: "1",
                name: "my-book",
                fullName: "user/my-book",
                httpUrl: "http://example.com/user/my-book",
                sshUrl: "git@example.com:user/my-book.git",
                private: true,
                empty: false,
                size: 1000,
                createdAt: "2024-01-01",
                updatedAt: "2024-01-01",
                description: "My first book",
                permissions: {
                  __typename: "LedgerPermissions",
                  admin: true,
                  pull: true,
                  push: true,
                },
              },
              {
                __typename: "Ledger",
                id: "2",
                name: "my-book-1",
                fullName: "user/my-book-1",
                httpUrl: "http://example.com/user/my-book-1",
                sshUrl: "git@example.com:user/my-book-1.git",
                private: true,
                empty: false,
                size: 2000,
                createdAt: "2024-01-02",
                updatedAt: "2024-01-02",
                description: "My second book",
                permissions: {
                  __typename: "LedgerPermissions",
                  admin: true,
                  pull: true,
                  push: true,
                },
              },
            ],
          },
        });
        return mockLedgerListQueryResult;
      });

      render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByDisplayValue("my-book-2")).toBeInTheDocument();
      });
    });

    it("should not populate default name when editing existing ledger", async () => {
      const initialData: Partial<CreateLedgerMutationVariables> = {
        name: "existing-ledger",
        description: "Existing Description",
        private: true,
      };

      render(
        <LedgerForm
          initialData={initialData}
          onSubmit={mockOnSubmit}
          onCancel={mockOnCancel}
        />,
      );

      // Should show the initial data, not a default name
      expect(screen.getByDisplayValue("existing-ledger")).toBeInTheDocument();
      expect(screen.queryByDisplayValue("my-book")).not.toBeInTheDocument();
    });

    it("should allow user to override default name", async () => {
      const user = userEvent.setup();
      render(<LedgerForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      await waitFor(() => {
        expect(screen.getByDisplayValue("my-book")).toBeInTheDocument();
      });

      // Select all and replace with new name
      const nameInput = screen.getByLabelText("Ledger Name");
      await user.tripleClick(nameInput);
      await user.keyboard("custom-ledger");

      await user.click(screen.getByRole("button", { name: "Create Ledger" }));

      await waitFor(() => {
        expect(mockOnSubmit).toHaveBeenCalledWith({
          name: "custom-ledger",
          description: undefined,
          private: true,
        });
      });
    });
  });
});
