import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { CollaboratorsSection } from "../collaborators-section";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.unmock("@/i18n");

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({
    limits: { collaboratorsPerLedgerMax: 5 },
    tier: "GROWTH",
  }),
}));
vi.mock("@/common/components/ledger-permission/admin", () => ({
  LedgerAdminPermission: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/common/components/limit-indicator", () => ({
  LimitIndicator: ({ used }: { used: number }) => (
    <p data-testid="limit-notice">{used} collaborators</p>
  ),
}));

const ledgerId = "qa-owner/qa-books";
const fixtureMembers = [
  { id: 1, login: "fixture-alex", fullName: "Sample Alex" },
  { id: 2, login: "fixture-blair", fullName: null },
  { id: 3, login: "fixture-charlie", fullName: "Sample Charlie" },
];
const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

function setup(initialMembers = fixtureMembers) {
  let members = [...initialMembers];
  let pauseNextRead = false;
  const removals: Array<{
    login: string;
    succeed: () => void;
    reject: () => void;
    refuse: () => void;
  }> = [];
  const refreshes: Array<{ succeed: () => void; reject: () => void }> = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const send = (data: Record<string, unknown>) => {
            observer.next({ data });
            observer.complete();
          };
          const reject = () => observer.error(new TypeError("Failed to fetch"));
          switch (operation.operationName) {
            case "GetCurrentUser":
              return send({ userProfile: null });
            case "ListLedgerCollaborators": {
              const { page, limit } = operation.variables;
              const offset = (page - 1) * limit;
              const succeed = () =>
                send({
                  listLedgerCollaborators: members
                    .slice(offset, offset + limit)
                    .map((member) => ({
                      ...member,
                      created: null,
                      permission: "read",
                    })),
                });
              if (pauseNextRead) {
                pauseNextRead = false;
                refreshes.push({ succeed, reject });
              } else {
                succeed();
              }
              return;
            }
            case "DeleteLedgerCollaborator": {
              const login = String(operation.variables.collaborator);
              removals.push({
                login,
                succeed: () => {
                  members = members.filter((member) => member.login !== login);
                  send({
                    deleteLedgerCollaborator: { success: true, message: null },
                  });
                },
                reject,
                refuse: () =>
                  send({
                    deleteLedgerCollaborator: {
                      success: false,
                      message: "The collaborator could not be removed",
                    },
                  }),
              });
              return;
            }
            case "GetUserByExactMatch":
              return send({
                getUserByExactMatch: [{ username: "fixture-new", email: null }],
              });
            case "AddLedgerCollaborator":
              members.push({ id: 4, login: "fixture-new", fullName: null });
              return send({
                addOrUpdateLedgerCollaborator: { success: true, message: null },
              });
            default:
              return observer.error(
                new Error(`Unexpected operation ${operation.operationName}`),
              );
          }
        }),
    ),
  });
  clients.push(client);
  render(
    <LocalizationProvider localization={createLocalization()}>
      <ApolloProvider client={client}>
        <CollaboratorsSection ledgerId={ledgerId} />
      </ApolloProvider>
    </LocalizationProvider>,
  );
  const user = userEvent.setup();
  const rowButton = (name: string) =>
    within(screen.getByText(name, { exact: true }).closest("tr")!).getByRole(
      "button",
    );
  const invite = () =>
    screen.getByRole("button", { name: "Invite Collaborator" });
  const dialog = () =>
    screen.getByRole("dialog", { name: "Remove Collaborator" });
  const confirm = () =>
    within(dialog()).getByRole("button", { name: "Remove Collaborator" });
  const openRemove = async (name: string) => {
    await user.click(rowButton(name));
    return dialog();
  };
  const startRemoval = async (name: string) => {
    await openRemove(name);
    await user.click(confirm());
    await waitFor(() => expect(removals).toHaveLength(1));
  };

  return {
    user,
    rowButton,
    invite,
    dialog,
    confirm,
    openRemove,
    startRemoval,
    removals,
    refreshes,
    pauseRead: () => {
      pauseNextRead = true;
    },
  };
}

describe("Removing a ledger collaborator", () => {
  // Collaborator results carry no email, so the table has no column for one.
  it("lists members by name with no email column or cells", async () => {
    setup();
    const row = (await screen.findByText("Sample Alex")).closest("tr")!;
    const headers = screen.getAllByRole("columnheader");
    expect(headers.map((header) => header.textContent)).toEqual([
      "User",
      "Joined",
      "Permission",
      "Actions",
    ]);
    expect(within(row).getAllByRole("cell")).toHaveLength(headers.length);
    expect(screen.queryByText(/email/i)).toBeNull();
  });

  it("keeps the permission badge in the compact member cell", async () => {
    setup();
    const memberName = await screen.findByText("Sample Alex");
    const memberCell = memberName.closest("td")!;

    expect(within(memberCell).getByText("Read")).toBeInTheDocument();
  });

  it("names each action for the display name or fallback username", async () => {
    const { rowButton } = setup();
    await screen.findByText("Sample Alex");
    expect(rowButton("Sample Alex")).toHaveAccessibleName(
      /Remove.*Sample Alex/,
    );
    expect(rowButton("fixture-blair")).toHaveAccessibleName(
      /Remove.*fixture-blair/,
    );
  });

  it.each([
    { who: "Sample Alex", next: "fixture-blair", oneMember: false },
    { who: "Sample Charlie", next: "fixture-blair", oneMember: false },
    { who: "Sample Alex", next: null, oneMember: true },
  ])(
    "restores focus after removing $who (only member: $oneMember)",
    async ({ who, next, oneMember }) => {
      const { user, rowButton, invite, confirm, removals } = setup(
        oneMember ? fixtureMembers.slice(0, 1) : fixtureMembers,
      );
      await screen.findByText(who);
      act(() => rowButton(who).focus());
      await user.keyboard("{Enter}");
      act(() => confirm().focus());
      await user.keyboard("{Enter}");
      await waitFor(() => expect(removals).toHaveLength(1));
      await act(async () => removals[0]!.succeed());
      await waitFor(() =>
        expect(next ? rowButton(next) : invite()).toHaveFocus(),
      );
      expect(screen.queryByText(who)).toBeNull();
    },
  );

  it("keeps the confirmation open and sends one removal until the request settles", async () => {
    const { user, startRemoval, removals, dialog, confirm } = setup();
    await screen.findByText("Sample Alex");
    await startRemoval("Sample Alex");
    expect(confirm()).toBeDisabled();
    expect(
      within(dialog()).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await user.keyboard("{Escape}{Enter}");
    const overlay = document.querySelector('[data-slot="dialog-overlay"]')!;
    fireEvent.pointerDown(overlay, { button: 0 });
    expect(dialog()).toBeVisible();
    expect(
      within(dialog()).getByRole("button", { name: "Close" }),
    ).toBeDisabled();
    expect(removals).toHaveLength(1);
    await act(async () => removals[0]!.succeed());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([
    ["reject", /Connection problem/],
    ["refuse", /could not be removed/],
  ] as const)(
    "shows a %s failure in the dialog and retries from Remove",
    async (fail, reason) => {
      const { user, startRemoval, removals, dialog, confirm } = setup();
      await screen.findByText("Sample Alex");
      await startRemoval("Sample Alex");
      await act(async () => removals[0]![fail]());
      expect(within(dialog()).getByRole("alert")).toHaveTextContent(reason);
      expect(toast.error).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
      await waitFor(() => expect(confirm()).toHaveFocus());
      await user.keyboard("{Enter}");
      await waitFor(() => expect(removals).toHaveLength(2));
      await act(async () => removals[1]!.succeed());
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(removals.map(({ login }) => login)).toEqual([
        "fixture-alex",
        "fixture-alex",
      ]);
    },
  );

  it("keeps the list during and after a failed refresh, reports removal and retries the read", async () => {
    const { user, invite, startRemoval, removals, pauseRead, refreshes } =
      setup();
    const originalMember = await screen.findByText("Sample Alex");
    const table = screen.getByRole("table", { name: "Collaborators" });
    const trigger = invite();
    const limit = screen.getByTestId("limit-notice");
    await startRemoval("Sample Alex");
    pauseRead();
    await act(async () => removals[0]!.succeed());
    await waitFor(() => expect(refreshes).toHaveLength(1));
    expect(table).toBeVisible();
    expect(originalMember).toBeVisible();
    expect(trigger).toBeVisible();
    expect(limit).toBeVisible();
    await act(async () => refreshes[0]!.reject());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast.success).toHaveBeenCalledWith(
      "Collaborator removed successfully",
    );
    expect(screen.queryByText("Sample Alex")).toBeNull();
    expect(table).toBeVisible();
    expect(trigger).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull(),
    );
    expect(removals).toHaveLength(1);
  });

  it("keeps the existing table, invite trigger, and count while refreshing an invitation", async () => {
    const { user, invite, pauseRead, refreshes } = setup();
    await screen.findByText("Sample Alex");
    const table = screen.getByRole("table", { name: "Collaborators" });
    const trigger = invite();
    const limit = screen.getByTestId("limit-notice");
    await user.click(trigger);
    await user.type(
      screen.getByRole("combobox", { name: "Search Users" }),
      "fixture-new",
    );
    await user.click(
      await screen.findByRole("option", { name: "fixture-new" }),
    );
    pauseRead();
    await user.click(screen.getByRole("button", { name: "Invite (1)" }));
    await waitFor(() => expect(refreshes).toHaveLength(1));
    expect(table).toBeVisible();
    expect(trigger).toBeVisible();
    expect(limit).toHaveTextContent("3 collaborators");
    await act(async () => refreshes[0]!.succeed());
    expect(await screen.findByText("fixture-new")).toBeInTheDocument();
    expect(limit).toHaveTextContent("4 collaborators");
  });
});
