import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import type { ReactNode } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollaboratorsSection } from "../collaborators-section";

/**
 * A failed Collaborators read offers Try Again in its card (w4/1050). It
 * said "Error Loading Collaborators / Failed to fetch" with no action, so an
 * administrator had to reload Settings. The real card and Apollo observer
 * run; only the network answers are scripted.
 */
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouteContext: () => ({ userProfile: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({
    limits: { collaboratorsPerLedgerMax: 50 },
    tier: "ORGANIZATION",
  }),
}));
vi.mock("@/common/components/ledger-permission/admin", () => ({
  LedgerAdminPermission: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/common/components/limit-indicator", () => ({
  LimitIndicator: ({ used }: { used: number }) => (
    <span data-testid="collaborator-count">{used}</span>
  ),
}));
// The member rows have their own suites; here they only name the member.
vi.mock("@/features/collaboration/components/collaborator-row", () => ({
  CollaboratorRow: ({
    collaborator,
  }: {
    collaborator: { fullName: string | null };
  }) => (
    <tr>
      <td>{collaborator.fullName}</td>
    </tr>
  ),
}));
vi.mock(
  "@/features/collaboration/components/invite-collaborators-dialog",
  () => ({ InviteCollaboratorsDialog: () => <button>invite</button> }),
);

type Read = {
  variables: Record<string, unknown>;
  resolve: (members: string[]) => void;
  reject: () => void;
};

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
});

function setup(allMembers?: string[]) {
  const reads: Read[] = [];
  const mutations: string[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName === "GetCurrentUser") {
            observer.next({ data: { userProfile: null } });
            observer.complete();
            return;
          }
          if (operation.operationName !== "ListLedgerCollaborators") {
            mutations.push(operation.operationName ?? "");
            observer.error(new Error("Unexpected operation"));
            return;
          }
          // Match the server's default page size when the caller omits it.
          const page = Number(operation.variables.page ?? 1);
          const limit = Number(operation.variables.limit ?? 10);
          const start = (page - 1) * limit;
          const read: Read = {
            variables: { ...operation.variables },
            resolve: (members) => {
              observer.next({
                data: {
                  listLedgerCollaborators: members.map((login, index) => ({
                    __typename: "CollaboratorUser",
                    login,
                    lastLogin: null,
                    isAdmin: false,
                    id: start + index + 1,
                    fullName: `QA ${login}`,
                    email: null,
                    created: null,
                    active: true,
                    permission: "read",
                  })),
                },
              });
              observer.complete();
            },
            reject: () => observer.error(new TypeError("Failed to fetch")),
          };
          reads.push(read);
          if (allMembers) read.resolve(allMembers.slice(start, start + limit));
        }),
    ),
  });
  clients.push(client);
  const section = (ledgerId: string) => (
    <ApolloProvider client={client}>
      <CollaboratorsSection ledgerId={ledgerId} />
    </ApolloProvider>
  );
  const { rerender } = render(section("qa-owner/qa-books"));
  const tryAgain = () =>
    screen.getByRole("button", { name: "common.tryAgain" });
  const failed = () =>
    screen.queryByText("collaboration.errorLoadingCollaborators");
  return {
    reads,
    mutations,
    tryAgain,
    failed,
    user: userEvent.setup(),
    switchLedger: (ledgerId: string) => rerender(section(ledgerId)),
  };
}

describe("Collaborators read retry", () => {
  it("retries once at a time, keeps focus after another failure, and then lists members", async () => {
    const { reads, mutations, tryAgain, failed, user } = setup();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].reject());
    expect(failed()).toBeInTheDocument();
    // A localized message, never the raw transport text.
    expect(screen.getByText("common.errors.network")).toBeInTheDocument();
    expect(screen.queryByText("Failed to fetch")).toBeNull();

    tryAgain().focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(failed()).toBeInTheDocument();
    expect(tryAgain()).toHaveAttribute("aria-busy", "true");
    await user.keyboard("{Enter}");
    expect(reads).toHaveLength(2);

    await act(async () => reads[1].reject());
    await waitFor(() => expect(tryAgain()).toBeEnabled());
    expect(tryAgain()).toHaveFocus();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(reads).toHaveLength(3));
    await act(async () => reads[2].resolve(["qa-member"]));
    await waitFor(() => expect(reads).toHaveLength(4));
    await act(async () => reads[3].resolve([]));
    expect(await screen.findByText("QA qa-member")).toBeInTheDocument();
    expect(failed()).toBeNull();
    expect(reads.map((read) => read.variables)).toEqual(
      [1, 1, 1, 2].map((page) => ({
        ledgerId: "qa-owner/qa-books",
        limit: 50,
        page,
      })),
    );
    expect(mutations).toEqual([]);
  });

  it("says a retried ledger with no members has none", async () => {
    const { reads, tryAgain, failed, user } = setup();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].reject());
    await user.click(tryAgain());
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => reads[1].resolve([]));

    expect(
      await screen.findByText("collaboration.noCollaborators"),
    ).toBeInTheDocument();
    expect(failed()).toBeNull();
  });
});

describe("The complete collaborator list", () => {
  it.each([
    { count: 12, pages: [1, 2] },
    { count: 51, pages: [1, 2, 3] },
  ])("lists and counts all $count collaborators", async ({ count, pages }) => {
    const members = Array.from(
      { length: count },
      (_, index) => `sample-${index + 1}`,
    );
    const { reads } = setup(members);

    expect(await screen.findByText(`QA sample-${count}`)).toBeInTheDocument();
    expect(screen.getAllByRole("cell")).toHaveLength(count);
    expect(screen.getByTestId("collaborator-count")).toHaveTextContent(
      String(count),
    );
    expect(reads.map((read) => read.variables)).toEqual(
      pages.map((page) => ({ ledgerId: "qa-owner/qa-books", limit: 50, page })),
    );
  });

  it("continues after a short page and publishes only after the empty page", async () => {
    const { reads } = setup();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].resolve(["sample-1"]));
    await waitFor(() => expect(reads).toHaveLength(2));
    expect(screen.queryByText("QA sample-1")).toBeNull();
    expect(screen.queryByTestId("collaborator-count")).toBeNull();
    await act(async () => reads[1].resolve(["sample-51"]));
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(screen.queryByText("QA sample-51")).toBeNull();
    await act(async () => reads[2].resolve([]));
    expect(await screen.findByText("QA sample-51")).toBeInTheDocument();
    expect(screen.getByTestId("collaborator-count")).toHaveTextContent("2");
  });

  it("hides a partial list on a later-page error and retries from page one", async () => {
    const { reads, tryAgain, failed, user } = setup();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].resolve(["old-member"]));
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => reads[1].reject());
    expect(failed()).toBeInTheDocument();
    expect(screen.queryByText("QA old-member")).toBeNull();
    expect(screen.queryByTestId("collaborator-count")).toBeNull();
    expect(screen.queryByRole("button", { name: "invite" })).toBeNull();

    await user.click(tryAgain());
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(tryAgain()).toHaveAttribute("aria-busy", "true");
    await act(async () => reads[2].resolve(["first-member"]));
    await waitFor(() => expect(reads).toHaveLength(4));
    expect(tryAgain()).toHaveAttribute("aria-busy", "true");
    await act(async () => reads[3].resolve(["last-member"]));
    await waitFor(() => expect(reads).toHaveLength(5));
    await act(async () => reads[4].resolve([]));

    expect(await screen.findByText("QA first-member")).toBeInTheDocument();
    expect(screen.getByText("QA last-member")).toBeInTheDocument();
    expect(screen.queryByText("QA old-member")).toBeNull();
    expect(failed()).toBeNull();
    expect(reads.map(({ variables }) => variables.page)).toEqual([
      1, 2, 1, 2, 3,
    ]);
  });

  it("discards a pending page when switching to another ledger", async () => {
    const { reads, switchLedger } = setup();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].resolve(["first-old-member"]));
    await waitFor(() => expect(reads).toHaveLength(2));

    switchLedger("qa-owner/other-books");
    await waitFor(() => expect(reads).toHaveLength(3));
    await act(async () => reads[1].resolve(["last-old-member"]));
    expect(reads).toHaveLength(3);
    await act(async () => reads[2].resolve(["new-member"]));
    await waitFor(() => expect(reads).toHaveLength(4));
    await act(async () => reads[3].resolve([]));

    expect(await screen.findByText("QA new-member")).toBeInTheDocument();
    expect(screen.queryByText(/old-member/)).toBeNull();
    expect(reads.slice(2).map(({ variables }) => variables.ledgerId)).toEqual([
      "qa-owner/other-books",
      "qa-owner/other-books",
    ]);
  });
});
