import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { GraphQLError } from "graphql";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { CollaboratorsSection } from "../collaborators-section";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.unmock("@/i18n");

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({ limits: null, tier: "GROWTH" }),
}));
vi.mock("@/common/components/ledger-permission/admin", () => ({
  LedgerAdminPermission: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/common/components/limit-indicator", () => ({
  LimitIndicator: () => null,
}));
vi.mock("@/features/collaboration/components/collaborator-row", () => ({
  CollaboratorRow: ({ collaborator }: { collaborator: { login: string } }) => (
    <tr>
      <td>{collaborator.login}</td>
    </tr>
  ),
}));

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

const ledgerId = "alice/books";
const available = ["fixture-alex", "fixture-blair"];

function renderSettings({
  holdFirst = false,
  refuseSecond = false,
  authFailureAt,
  initialMembers = [],
  searchFailure,
}: {
  holdFirst?: boolean;
  refuseSecond?: boolean;
  authFailureAt?: number;
  initialMembers?: Array<[string, string | null]>;
  searchFailure?: (keyword: string) => Error | undefined;
} = {}) {
  const writes: Array<Record<string, unknown>> = [];
  const members = new Map(initialMembers);
  const listReads = vi.fn();
  const searchReads = vi.fn();
  const pending: Array<() => void> = [];
  let signedOut = false;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const send = (data: Record<string, unknown>) => {
            observer.next({ data });
            observer.complete();
          };
          const refuseSession = () => {
            observer.next({
              errors: [
                new GraphQLError("Session ended", {
                  extensions: { code: "UNAUTHENTICATED" },
                }),
              ],
            });
            observer.complete();
          };
          switch (operation.operationName) {
            case "GetCurrentUser":
              return send({
                userProfile:
                  !authFailureAt || signedOut
                    ? null
                    : {
                        __typename: "UserProfileResponse",
                        id: "fixture",
                        username: "alice",
                        email: "fixture@example.test",
                        firstName: "June",
                        lastName: "Reader",
                        tier: "GROWTH",
                        locale: "en",
                        defaultCurrency: "USD",
                        emailReportStatus: null,
                        hasEverSubscribed: false,
                        limits: null,
                      },
              });
            case "GetUserByExactMatch": {
              const username = String(operation.variables.keyword);
              searchReads(username);
              const error = searchFailure?.(username);
              if (error) return observer.error(error);
              return send({
                getUserByExactMatch: [...available, "fixture-casey"].includes(
                  username.toLowerCase(),
                )
                  ? [{ username, email: null }]
                  : [],
              });
            }
            case "ListLedgerCollaborators": {
              const { page = 1, limit = 10 } = operation.variables;
              listReads(page);
              if (signedOut) return refuseSession();
              const offset = (page - 1) * limit;
              return send({
                listLedgerCollaborators: Array.from(members)
                  .slice(offset, offset + limit)
                  .map(([login, permission], index) => ({
                    id: offset + index + 1,
                    login,
                    lastLogin: null,
                    isAdmin: false,
                    fullName: login,
                    email: null,
                    created: null,
                    active: true,
                    permission,
                  })),
              });
            }
            case "AddLedgerCollaborator": {
              const username = String(operation.variables.collaborator);
              writes.push(operation.variables);
              if (writes.length === authFailureAt) signedOut = true;
              if (signedOut) return refuseSession();
              if (refuseSecond && writes.length === 2) {
                return send({
                  addOrUpdateLedgerCollaborator: {
                    success: false,
                    message: "Invitation was refused",
                  },
                });
              }
              const add = () => {
                members.set(
                  username.toLowerCase(),
                  String(operation.variables.permission),
                );
                send({
                  addOrUpdateLedgerCollaborator: {
                    success: true,
                    message: null,
                  },
                });
              };
              if (holdFirst && writes.length === 1) pending.push(add);
              else add();
              return;
            }
            default:
              observer.error(
                new Error(`Unexpected operation ${operation.operationName}`),
              );
          }
        }),
    ),
  });
  if (authFailureAt)
    client.setLink(ApolloLink.from([authErrorLink, client.link]));
  clients.push(client);
  render(
    <LocalizationProvider localization={createLocalization()}>
      <ApolloProvider client={client}>
        <CollaboratorsSection ledgerId={ledgerId} />
      </ApolloProvider>
    </LocalizationProvider>,
  );
  const user = userEvent.setup();
  const search = () => screen.getByRole("combobox", { name: "Search Users" });
  const findUser = async (username: string) => {
    await user.clear(search());
    await user.type(search(), username);
    return screen.findByRole("option", { name: new RegExp(username, "i") });
  };
  const choose = async (username: string) => {
    await findUser(username);
    await user.keyboard("{ArrowDown}{Enter}");
  };
  return {
    user,
    search,
    findUser,
    choose,
    writes,
    listReads,
    searchReads,
    pending,
    signIn: () => {
      signedOut = false;
      fireEvent(window, new Event("focus"));
    },
  };
}

const openInvite = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(
    await screen.findByRole("button", { name: "Invite Collaborator" }),
  );

describe("Searching for collaborators", () => {
  it.each([
    ["fixture-alex", "fixture-alex"],
    ["no-match", "No exact match. Check the username or email address."],
  ])(
    "dismisses the search for %s before closing the invite dialog",
    async (keyword, result) => {
      const { user, search } = renderSettings();
      await openInvite(user);
      await user.type(search(), keyword);
      await screen.findByText(result);

      await user.keyboard("{Escape}");
      expect(
        screen.getByRole("dialog", { name: "Invite Collaborators" }),
      ).toBeVisible();
      expect(search()).toHaveValue(keyword);
      expect(search()).toHaveFocus();
      expect(screen.queryByText(result)).toBeNull();

      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    },
  );

  it.each([false, true])(
    "closes the list when leaving with Tab (shift=%s)",
    async (shift) => {
      const { user, search } = renderSettings();
      await openInvite(user);
      await user.type(search(), "no-match");
      const noMatch = "No exact match. Check the username or email address.";
      await screen.findByText(noMatch);

      await user.tab({ shift });
      if (shift) expect(search()).not.toHaveFocus();
      else
        expect(
          screen.getByRole("combobox", { name: "Permission" }),
        ).toHaveFocus();
      expect(screen.queryByText(noMatch)).toBeNull();
    },
  );

  it("selects an active option with ArrowDown and Enter while focus stays in search", async () => {
    const { user, search, writes } = renderSettings();
    await openInvite(user);
    await user.type(search(), "fixture-alex");
    await screen.findByText("fixture-alex");

    await user.keyboard("{ArrowDown}");
    expect(search()).toHaveFocus();
    const activeId = search().getAttribute("aria-activedescendant");
    await user.keyboard("{Enter}");
    expect(
      screen.getByRole("button", { name: "Remove fixture-alex" }),
    ).toBeVisible();
    expect(activeId).toBeTruthy();
    expect(search()).toHaveFocus();
    expect(search()).toHaveValue("");
    expect(search()).not.toHaveAttribute("aria-activedescendant");
    expect(writes).toEqual([]);
  });

  it("connects the search to its list and updates one mounted status", async () => {
    const { user, search } = renderSettings();
    await openInvite(user);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(search()).toHaveRole("combobox");
    expect(search()).toHaveAttribute("aria-expanded", "false");

    await user.type(search(), "fixture-alex");
    const list = screen.getByRole("listbox", { name: "Search Users" });
    expect(search()).toHaveAttribute("aria-controls", list.id);
    expect(search()).toHaveAttribute("aria-expanded", "true");
    expect(status).toHaveTextContent("Searching...");
    await waitFor(() => expect(status).toHaveTextContent("Match found."));
    await user.keyboard("{ArrowUp}");
    const option = screen.getByRole("option", {
      name: /fixture-alex/,
      selected: true,
    });
    expect(search()).toHaveAttribute("aria-activedescendant", option.id);
    expect(screen.getByRole("status")).toBe(status);
  });

  it("leaves the invitation and search list open on a composing Escape", async () => {
    const { user, search } = renderSettings();
    await openInvite(user);
    await user.type(search(), "fixture-alex");
    await screen.findByText("fixture-alex");
    fireEvent.keyDown(search(), { key: "ArrowDown", isComposing: true });
    expect(search()).not.toHaveAttribute("aria-activedescendant");
    await user.keyboard("{ArrowDown}");
    fireEvent.keyDown(search(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(search(), { key: "Escape", isComposing: true });
    expect(search()).toHaveValue("fixture-alex");
    expect(
      screen.queryByRole("button", { name: "Remove fixture-alex" }),
    ).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Invite Collaborators" }),
    ).toBeVisible();
    expect(screen.getByText("fixture-alex")).toBeVisible();
  });

  it.each([
    [new TypeError("Failed to fetch"), /Connection problem/],
    [
      new ServerError("Upstream error", {
        response: new Response(null, { status: 500 }),
        bodyText: "",
      }),
      /temporarily unavailable/,
    ],
    [
      new CombinedGraphQLErrors({
        errors: [
          { message: "Rate limit", extensions: { code: "RATE_LIMITED" } },
        ],
      }),
      /Too many requests/,
    ],
  ])(
    "shows a failed search and retries it in place ($0)",
    async (error, message) => {
      const failOnce = vi.fn().mockReturnValueOnce(error);
      const { user, search, choose, searchReads, writes } = renderSettings({
        searchFailure: (keyword) =>
          keyword === "fixture-blair" ? failOnce() : undefined,
      });
      await openInvite(user);
      await choose("fixture-alex");
      await user.type(search(), "fixture-blair");

      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveTextContent(message),
      );
      expect(screen.queryByText(/No users found|No exact match/)).toBeNull();
      await user.tab();
      expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(
        await screen.findByRole("option", { name: /fixture-blair/ }),
      ).toBeVisible();
      expect(search()).toHaveFocus();
      expect(
        screen.getByRole("button", { name: "Remove fixture-alex" }),
      ).toBeVisible();
      expect(searchReads.mock.calls).toEqual([
        ["fixture-alex"],
        ["fixture-blair"],
        ["fixture-blair"],
      ]);
      expect(writes).toEqual([]);
    },
  );

  it("ignores surrounding spaces while preserving the text and settled results", async () => {
    const { user, search, searchReads } = renderSettings();
    await openInvite(user);
    await user.type(search(), "  fixture-alex ");

    const match = await screen.findByRole("option", { name: /fixture-alex/ });
    expect(search()).toHaveValue("  fixture-alex ");
    expect(searchReads.mock.calls).toEqual([["fixture-alex"]]);
    await user.type(search(), " ");
    expect(match).toBeVisible();
    expect(screen.queryByText("Searching...")).toBeNull();
    expect(search()).toHaveValue("  fixture-alex  ");
  });
});

describe("Inviting ledger collaborators", () => {
  it("retains uninvited people and refreshes completed invites after sign-in (w5/1541)", async () => {
    const { user, choose, writes, listReads, signIn } = renderSettings({
      authFailureAt: 2,
    });
    await openInvite(user);
    for (const username of [...available, "fixture-casey"])
      await choose(username);
    await user.click(screen.getByRole("button", { name: "Invite (3)" }));
    const notice = /signed out.*save what you typed/i;
    expect(await screen.findByText(notice)).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Invite (2)" })).toBeEnabled(),
    );
    expect(screen.queryByText("Please sign in to continue.")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove fixture-alex" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Remove fixture-blair" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Remove fixture-casey" }),
    ).toBeVisible();
    expect(writes.map((write) => write.collaborator)).toEqual(available);
    expect(listReads.mock.calls).toEqual([[1]]);

    signIn();
    await waitFor(() => expect(screen.queryByText(notice)).toBeNull());
    await waitFor(() => expect(listReads.mock.calls).toEqual([[1], [1], [2]]));
    await user.click(screen.getByRole("button", { name: "Invite (2)" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes.map((write) => write.collaborator)).toEqual([
      ...available,
      "fixture-blair",
      "fixture-casey",
    ]);
  });

  it("writes both collaborators sequentially and refreshes the table once", async () => {
    const { user, choose, findUser, writes, listReads, pending } =
      renderSettings({
        holdFirst: true,
      });
    await openInvite(user);
    await choose(available[0]!);
    await choose(available[1]!);
    await user.click(screen.getByRole("button", { name: "Invite (2)" }));
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(writes).toEqual([
      { ledgerId, collaborator: available[0], permission: "read" },
    ]);
    expect(listReads).toHaveBeenCalledOnce();
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", { name: "Invite Collaborators" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Invite (2)" })).toBeDisabled();

    await act(async () => pending[0]!());
    await waitFor(() =>
      expect(writes).toEqual(
        available.map((collaborator) => ({
          ledgerId,
          collaborator,
          permission: "read",
        })),
      ),
    );
    expect(
      await screen.findByRole("table", { name: "Collaborators" }),
    ).toHaveTextContent(available[0]!);
    expect(
      screen.getByRole("table", { name: "Collaborators" }),
    ).toHaveTextContent(available[1]!);
    expect(listReads.mock.calls).toEqual([[1], [1], [2]]);
    expect(toast.success).toHaveBeenCalledWith("Added 2 collaborators");

    await openInvite(user);
    expect(await findUser("fixture-alex")).toHaveTextContent(
      "Existing collaborator with Read access",
    );
  });

  it("keeps only the failed user selected after refreshing the initially empty list", async () => {
    const { user, choose, search, writes, listReads } = renderSettings({
      refuseSecond: true,
    });
    await openInvite(user);
    await choose(available[0]!);
    await choose(available[1]!);
    await user.click(screen.getByRole("button", { name: "Invite (2)" }));
    expect(
      await screen.findByText("Invitation was refused", { exact: false }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Remove fixture-blair" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Remove fixture-alex" }),
    ).toBeNull();
    expect(listReads.mock.calls).toEqual([[1], [1], [2]]);
    expect(toast.success).toHaveBeenCalledWith("Added 1 collaborator", {
      description: "fixture-alex",
    });

    await user.type(search(), available[0]!);
    expect(
      await screen.findByText(
        "This user is already included in this invitation.",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Invite (1)" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes.map((write) => write.collaborator)).toEqual([
      available[0],
      available[1],
      available[1],
    ]);
  });

  it("names removal, returns focus after choosing, and confirms a dirty Escape", async () => {
    const { user, choose, search, writes } = renderSettings();
    await openInvite(user);
    await choose(available[0]!);
    expect(search()).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Remove fixture-alex" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    const confirmation = await screen.findByRole("dialog", {
      name: "Discard what you typed?",
    });
    expect(confirmation).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(search()).toHaveFocus());
    expect(
      screen.getByRole("button", { name: "Remove fixture-alex" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(
      screen.getByRole("button", { name: "Discard", exact: true }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes).toHaveLength(0);
  });

  it.each([
    { remove: "fixture-alex", next: "fixture-blair" },
    { remove: "fixture-blair", next: "fixture-alex" },
  ])(
    "keeps focus on the adjacent selection after removing $remove",
    async ({ remove, next }) => {
      const { user, choose, search, writes } = renderSettings();
      await openInvite(user);
      await choose("fixture-alex");
      await choose("fixture-blair");
      const removeButton = (username: string) =>
        screen.getByRole("button", { name: `Remove ${username}` });

      act(() => removeButton(remove).focus());
      await user.keyboard("{Enter}");
      expect(removeButton(next)).toHaveFocus();
      await user.keyboard(" ");
      expect(search()).toHaveFocus();
      expect(
        screen.getByRole("dialog", { name: "Invite Collaborators" }),
      ).toBeVisible();
      expect(writes).toEqual([]);
    },
  );

  it("previews a change for a collaborator on page two and counts it as updated", async () => {
    const initialMembers: Array<[string, string]> = Array.from(
      { length: 50 },
      (_, index) => [`member-${index + 1}`, "read"],
    );
    initialMembers.push(["fixture-alex", "write"]);
    const { user, search, findUser, choose, writes } = renderSettings({
      initialMembers,
    });
    await openInvite(user);

    const result = await findUser("FIXTURE-ALEX");
    expect(result).toHaveTextContent("Existing collaborator with Write access");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(
      screen.getByText("Existing collaborator with Write access"),
    ).toBeVisible();
    expect(
      screen.getByText("Access will change from Write to Read"),
    ).toBeVisible();
    await user.type(search(), "fixture-alex");
    expect(
      await screen.findByText(
        "This user is already included in this invitation.",
      ),
    ).toBeVisible();
    expect(writes).toEqual([]);
    const submit = screen.getByRole("button", { name: "Invite (1)" });
    expect(submit).toHaveAccessibleDescription(
      /Access will change from Write to Read/,
    );
    await user.click(submit);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Updated access for 1 collaborator",
      ),
    );
    expect(writes).toEqual([
      { ledgerId, collaborator: "FIXTURE-ALEX", permission: "read" },
    ]);

    await openInvite(user);
    expect(await findUser("fixture-alex")).toHaveTextContent(
      "Existing collaborator with Read access",
    );
    await choose("fixture-alex");
    expect(
      screen.getByRole("button", { name: "Invite", exact: true }),
    ).toBeDisabled();
  });

  it("skips a collaborator who already has the chosen permission", async () => {
    const { user, choose, writes } = renderSettings({
      initialMembers: [["fixture-alex", "write"]],
    });
    await openInvite(user);
    await choose("fixture-alex");
    const permission = screen.getByRole("combobox", { name: "Permission" });
    act(() => permission.focus());
    await user.keyboard("{Enter}");
    const write = await screen.findByRole("option", { name: "Write" });
    act(() => write.focus());
    await user.keyboard("{Enter}");

    expect(screen.getByText("Already has the selected access")).toBeVisible();
    expect(
      screen.queryByText("Access will change from Write to Read"),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Invite", exact: true }),
    ).toBeDisabled();
    expect(writes).toEqual([]);
  });

  it("requires a known current permission for an existing collaborator", async () => {
    const { user, choose, writes } = renderSettings({
      initialMembers: [["fixture-alex", null]],
    });
    await openInvite(user);
    await choose("fixture-alex");

    expect(screen.getByText("Current access needs verification")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Invite", exact: true }),
    ).toBeDisabled();
    expect(writes).toEqual([]);
  });

  it("counts a new collaborator and a permission update separately", async () => {
    const { user, choose, writes } = renderSettings({
      initialMembers: [["fixture-alex", "write"]],
    });
    await openInvite(user);
    await choose("fixture-alex");
    await choose("fixture-blair");
    await user.click(screen.getByRole("button", { name: "Invite (2)" }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Added 1 collaborator · Updated access for 1 collaborator",
      ),
    );
    expect(writes).toHaveLength(2);
  });

  it("keeps only the failed person selected after a mixed invite", async () => {
    const { user, choose } = renderSettings({
      initialMembers: [["fixture-alex", "write"]],
      refuseSecond: true,
    });
    await openInvite(user);
    await choose("fixture-alex");
    await choose("fixture-blair");
    await user.click(screen.getByRole("button", { name: "Invite (2)" }));

    expect(
      await screen.findByText("Invitation was refused", { exact: false }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Remove fixture-blair" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Remove fixture-alex" }),
    ).toBeNull();
    expect(toast.success).toHaveBeenCalledWith(
      "Updated access for 1 collaborator",
      {
        description: "fixture-alex",
      },
    );
  });
});
