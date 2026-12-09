import type { ReactNode } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ListLedgerCollaboratorsDocument,
  GetCurrentUserDocument,
  LeaveLedgerDocument,
  type GetLedgerQuery,
} from "@/graphql/definitions";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { LedgerSettingsContent } from "../index";

const fixture = vi.hoisted(() => ({
  isAdmin: false,
  viewer: "alice" as string | null,
  withCollaborator: false,
  listCollaboratorsQuery: vi.fn(),
  leave: vi.fn(),
  preview: vi.fn(),
  clearStore: vi.fn(),
  clearRouteCache: vi.fn(),
  navigate: vi.fn(),
}));

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  // The page guards unsaved input with a router blocker (w3-routine/675).
  useBlocker: () => ({ status: "idle" }),
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useNavigate: () => fixture.navigate,
  useRouter: () => ({ clearCache: fixture.clearRouteCache }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => fixture.viewer !== null,
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => (fixture.viewer ? "signed-in" : "signed-out"),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: fixture.isAdmin }),
}));
vi.mock("@/common/hooks/use-user-limits", () => ({
  useUserLimits: () => ({ limits: null, tier: "GROWTH" }),
}));
vi.mock("@apollo/client/react", () => {
  const client = {
    clearStore: fixture.clearStore,
    query: async ({
      query,
      variables,
    }: {
      query: unknown;
      variables: { ledgerId: string; page: number };
    }) => {
      if (query !== ListLedgerCollaboratorsDocument) return {};
      fixture.listCollaboratorsQuery(variables.ledgerId);
      return {
        data: {
          listLedgerCollaborators:
            fixture.withCollaborator && variables.page === 1
              ? [
                  {
                    id: 1,
                    login: "reader",
                    fullName: "Ledger Reader",
                    permission: "read",
                  },
                ]
              : [],
        },
      };
    },
  };
  return {
    useApolloClient: () => client,
    useMutation: (document: unknown) => [
      document === LeaveLedgerDocument ? fixture.leave : fixture.preview,
      { loading: false },
    ],
    useQuery: (document: unknown) =>
      document === GetCurrentUserDocument
        ? {
            data: {
              userProfile: fixture.viewer ? { username: fixture.viewer } : null,
            },
          }
        : {},
  };
});

async function settings({
  isAdmin,
  withCollaborator = false,
  privateLedger = isAdmin,
  canWrite = isAdmin,
  viewer = "alice",
}: {
  isAdmin: boolean;
  withCollaborator?: boolean;
  privateLedger?: boolean;
  canWrite?: boolean;
  viewer?: string | null;
}) {
  fixture.isAdmin = isAdmin;
  fixture.viewer = viewer;
  fixture.withCollaborator = withCollaborator;
  fixture.listCollaboratorsQuery.mockClear();
  const ledger = {
    id: "alice/books",
    name: "books",
    fullName: "alice/books",
    description: "Sample books",
    private: privateLedger,
    permissions: { admin: isAdmin, push: canWrite, pull: true },
    options: { title: "Books", operatingCurrency: ["USD"] },
    favaOptions: { fiscalYearEnd: { month: 12, day: 31 } },
  } as NonNullable<GetLedgerQuery["getLedger"]>;
  const localization = createLocalization();
  await localization.changeLanguage("en");
  return (
    <LocalizationProvider localization={localization}>
      <LedgerSettingsContent ledger={ledger} ledgerId={ledger.id} />
    </LocalizationProvider>
  );
}

async function mountSettings(options: Parameters<typeof settings>[0]) {
  const view = render(await settings(options));
  if (options.isAdmin) {
    if (options.withCollaborator) {
      await screen.findByRole("table", { name: "Collaborators" });
    } else {
      await screen.findByRole("heading", { name: "No Collaborators" });
    }
  }
  return view;
}

it("takes edits and activations when the server-rendered settings hydrate", async () => {
  const user = userEvent.setup();
  const ui = await settings({ isAdmin: true });
  const container = document.createElement("div");
  container.innerHTML = renderToString(ui);
  const view = within(container);
  const name = view.getByLabelText("Ledger Name");
  const description = view.getByLabelText("Description");
  const visibility = view.getByRole("switch", { name: "Private Ledger" });
  const deleteLedger = view.getByRole("button", { name: "Delete Ledger" });
  const beancount = view.getByRole("tab", { name: "Beancount Options" });
  const fava = view.getByRole("tab", { name: "Fava Options" });
  const controls = [
    name,
    description,
    visibility,
    deleteLedger,
    beancount,
    fava,
  ];
  for (const control of controls) expect.soft(control).toBeDisabled();
  expect(visibility).toBeChecked();
  expect(beancount).toHaveAttribute("aria-selected", "true");

  const onRecoverableError = vi.fn();
  document.body.appendChild(container);
  render(ui, { container, hydrate: true, onRecoverableError });
  await screen.findByRole("heading", { name: "No Collaborators" });
  for (const control of controls) expect(control).toBeEnabled();

  await user.type(name, "-changed");
  await user.type(description, " for testing");
  expect(name).toHaveValue("books-changed");
  expect(description).toHaveValue("Sample books for testing");
  expect(view.getByRole("button", { name: /^Save/ })).toBeEnabled();
  await user.click(fava);
  expect(fava).toHaveAttribute("aria-selected", "true");
  await user.click(beancount);
  expect(beancount).toHaveAttribute("aria-selected", "true");
  await user.click(visibility);
  expect(
    screen.getByRole("alertdialog", { name: "Make this ledger public?" }),
  ).toBeVisible();
  await user.keyboard("{Escape}");
  expect(visibility).toBeChecked();
  await user.click(deleteLedger);
  expect(screen.getByRole("dialog", { name: "Delete Ledger" })).toBeVisible();
  expect(onRecoverableError).not.toHaveBeenCalled();
});

function headingOutline() {
  return screen
    .getAllByRole("heading")
    .map(
      (heading) => `${heading.tagName.toLowerCase()} ${heading.textContent}`,
    );
}

describe("Ledger Settings headings and collaborator permissions (w5/1156)", () => {
  it("exposes the admin sections and the selected options tab as headings", async () => {
    const user = userEvent.setup();
    await mountSettings({ isAdmin: true });
    const adminOutline = [
      "h1 Ledger Settings",
      "h2 General Settings",
      "h2 Visibility",
      "h2 Collaborators",
      "h3 No Collaborators",
      "h2 Danger Zone",
    ];
    expect(headingOutline()).toEqual([
      ...adminOutline,
      "h2 Beancount Options",
      "h2 Related Pages",
    ]);
    expect(
      screen.getByRole("table", { name: "Beancount Options" }),
    ).toBeInTheDocument();
    expect(fixture.listCollaboratorsQuery).toHaveBeenCalledWith("alice/books");

    await user.click(screen.getByRole("tab", { name: "Fava Options" }));
    expect(headingOutline()).toEqual([
      ...adminOutline,
      "h2 Fava Options",
      "h2 Related Pages",
    ]);
    expect(
      screen.getByRole("table", { name: "Fava Options" }),
    ).toBeInTheDocument();
  });

  it("exposes only the read-only sections to a signed-in public reader", async () => {
    fixture.preview.mockRejectedValueOnce(new Error("Not a collaborator"));
    await mountSettings({ isAdmin: false, viewer: "reader" });
    expect(headingOutline()).toEqual([
      "h1 Ledger Settings",
      "h2 General Settings",
      "h2 Visibility",
      "h3 Public Sharing",
      "h2 Beancount Options",
      "h2 Related Pages",
    ]);
    expect(fixture.listCollaboratorsQuery).not.toHaveBeenCalled();
  });

  it("uses the Collaborators heading as the member table's accessible name", async () => {
    await mountSettings({ isAdmin: true, withCollaborator: true });
    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Collaborators",
    });
    expect(
      screen.getByRole("table", { name: "Collaborators" }),
    ).toHaveAttribute("aria-labelledby", heading.id);
  });
});

describe("Leaving a shared ledger from Settings", () => {
  const leaveName = /^Leave Ledger .*books/;
  const leaveButton = () => screen.getByRole("button", { name: leaveName });

  it.each([
    {
      name: "private Read",
      isAdmin: false,
      privateLedger: true,
      canWrite: false,
    },
    {
      name: "private Write",
      isAdmin: false,
      privateLedger: true,
      canWrite: true,
    },
    {
      name: "private Admin",
      isAdmin: true,
      privateLedger: true,
      canWrite: true,
    },
    {
      name: "public Write",
      isAdmin: false,
      privateLedger: false,
      canWrite: true,
    },
  ])(
    "offers Leave to a $name collaborator",
    async ({ name: _name, ...permission }) => {
      fixture.preview.mockClear();
      await mountSettings({ ...permission, viewer: "collaborator" });
      expect(leaveButton()).toBeVisible();
      expect(fixture.preview).not.toHaveBeenCalled();
      if (!permission.isAdmin)
        expect(fixture.listCollaboratorsQuery).not.toHaveBeenCalled();
    },
  );

  it("keeps Leave out of the owner's and signed-out views", async () => {
    const owner = await mountSettings({ isAdmin: true, viewer: "Alice" });
    expect(screen.queryByRole("button", { name: leaveName })).toBeNull();
    owner.unmount();
    await mountSettings({ isAdmin: false, viewer: null });
    expect(screen.queryByRole("button", { name: leaveName })).toBeNull();
  });

  it("shows Leave after a public Read collaborator passes the server preview", async () => {
    const response = Promise.withResolvers<{
      data: { leaveLedger: { success: boolean; dryRun: boolean } };
    }>();
    fixture.preview.mockReturnValueOnce(response.promise);
    await mountSettings({ isAdmin: false, viewer: "public-collaborator" });
    expect(screen.queryByRole("button", { name: leaveName })).toBeNull();
    await act(async () => {
      response.resolve({
        data: { leaveLedger: { success: true, dryRun: true } },
      });
    });
    expect(
      await screen.findByRole("button", { name: leaveName }),
    ).toBeVisible();
    expect(fixture.listCollaboratorsQuery).not.toHaveBeenCalled();
  });

  it("keeps the confirmation open on a pending or failed write", async () => {
    const user = userEvent.setup();
    const response = Promise.withResolvers<never>();
    fixture.leave.mockClear().mockReturnValueOnce(response.promise);
    fixture.clearStore.mockClear();
    await mountSettings({
      isAdmin: false,
      privateLedger: true,
      viewer: "reader",
    });
    await user.click(leaveButton());
    const dialog = screen.getByRole("dialog", { name: "Leave Ledger" });
    const confirm = within(dialog).getByRole("button", {
      name: "Leave Ledger",
    });
    expect(within(dialog).getByText(/You will lose access/)).toBeVisible();
    await user.click(confirm);
    expect(confirm).toHaveAttribute("aria-busy", "true");
    await user.keyboard("{Escape}");
    expect(dialog).toBeVisible();
    expect(confirm).toBeDisabled();
    expect(fixture.leave).toHaveBeenCalledExactlyOnceWith({
      variables: { ledgerId: "alice/books" },
    });
    await act(async () => response.reject(new TypeError("Failed to fetch")));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Please check your internet connection",
    );
    expect(confirm).toBeEnabled();
    expect(fixture.clearStore).not.toHaveBeenCalled();
  });

  it("clears saved data before opening the ledger list after a successful leave", async () => {
    const user = userEvent.setup();
    fixture.leave
      .mockClear()
      .mockResolvedValueOnce({ data: { leaveLedger: { success: true } } });
    fixture.clearStore.mockClear().mockResolvedValueOnce(undefined);
    fixture.navigate.mockClear().mockResolvedValueOnce(undefined);
    fixture.clearRouteCache.mockClear();
    await mountSettings({
      isAdmin: false,
      privateLedger: true,
      viewer: "reader",
    });
    await user.click(leaveButton());
    await user.click(
      within(screen.getByRole("dialog", { name: "Leave Ledger" })).getByRole(
        "button",
        { name: "Leave Ledger" },
      ),
    );
    await waitFor(() =>
      expect(fixture.navigate).toHaveBeenCalledWith({
        to: "/ledger",
        replace: true,
        ignoreBlocker: true,
      }),
    );
    expect(fixture.clearStore).toHaveBeenCalledOnce();
    expect(fixture.clearStore.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.navigate.mock.invocationCallOrder[0],
    );
    expect(fixture.clearRouteCache).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Leave Ledger" })).toBeNull();
  });
});
