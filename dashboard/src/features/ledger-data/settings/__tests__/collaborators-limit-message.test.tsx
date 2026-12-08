import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GetCurrentUserDocument } from "@/graphql/definitions";
import { CollaboratorsSection } from "../collaborators-section";

const { mockAdd, mockOutcome, viewer } = vi.hoisted(() => ({
  mockAdd: vi.fn(),
  mockOutcome: vi.fn(),
  viewer: { username: "alice" },
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@apollo/client/react", () => {
  const client = {
    query: async () => ({ data: { listLedgerCollaborators: [] } }),
  };
  return {
    useApolloClient: () => client,
    useQuery: (document: unknown) =>
      document === GetCurrentUserDocument
        ? { data: { userProfile: { username: viewer.username } } }
        : {},
    useMutation: () => [mockAdd, { loading: false }],
  };
});
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({ limits: null, tier: "GROWTH" }),
}));
vi.mock("@/common/components/ledger-permission/admin", () => ({
  LedgerAdminPermission: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/common/components/limit-indicator", () => ({
  LimitIndicator: () => null,
}));
vi.mock(
  "@/features/collaboration/components/invite-collaborators-dialog",
  () => ({
    InviteCollaboratorsDialog: ({
      onInvite,
    }: {
      onInvite: (
        users: { username: string }[],
        permission: string,
      ) => Promise<unknown>;
    }) => (
      <button
        onClick={() =>
          void onInvite([{ username: "newcomer" }], "write").then(mockOutcome)
        }
      >
        invite
      </button>
    ),
  }),
);

const limitReached = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: "This ledger's owner is on the Free plan…",
        extensions: {
          code: "RESOURCE_LIMIT_REACHED",
          limitOwner: "LEDGER_OWNER",
        },
      },
    ],
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("adding a collaborator past a plan limit (w1/181)", () => {
  it("tells someone else's admin that only the owner's plan can lift the limit", async () => {
    viewer.username = "alice";
    mockAdd.mockRejectedValue(limitReached());
    render(<CollaboratorsSection ledgerId="bob/books" />);

    await userEvent.click(
      await screen.findByRole("button", { name: "invite" }),
    );

    await waitFor(() =>
      expect(mockOutcome).toHaveBeenCalledWith([
        { username: "newcomer", reason: "collaboration.ownerPlanLimitReached" },
      ]),
    );
  });

  it("tells the owner their own plan's limit, as any other limit reads", async () => {
    viewer.username = "Bob";
    mockAdd.mockRejectedValue(limitReached());
    render(<CollaboratorsSection ledgerId="bob/books" />);

    await userEvent.click(
      await screen.findByRole("button", { name: "invite" }),
    );

    await waitFor(() =>
      expect(mockOutcome).toHaveBeenCalledWith([
        { username: "newcomer", reason: "common.errors.resourceLimitReached" },
      ]),
    );
  });
});
