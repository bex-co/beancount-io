/**
 * Edit Ledger Settings sent the name, description and visibility of the list
 * it was opened from (w31-routine/702). When the list was old, editing the
 * description made a ledger public again that someone else had made private.
 * It now sends what the user changed. The real sidebar, form and Apollo cache
 * run here; only the network answers are scripted.
 */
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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { GraphQLError } from "graphql";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/common/components/ui/sidebar";
import { ReactNativeContext } from "@/common/providers/react-native-bridge-provider/react-native-bridge-context";
import { matchesViewport } from "@/test/viewport-media";
import { DashboardSidebar } from "../dashboard-sidebar";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

const books = { name: "books", description: "Household", private: true };
/** The ledger as the server has it, also when someone else changes it. */
const server = {
  ledger: books,
  /** What the next save does instead of answering. */
  save: undefined as "refuse" | "lose the answer" | undefined,
  offline: false,
  /** While set, a read of the list waits here with what it has read. */
  held: undefined as (() => void)[] | undefined,
  /** What each save sent. */
  updates: [] as Record<string, unknown>[],
};

const ledger = () => ({
  __typename: "Ledger",
  // A ledger that was renamed is still found under its old address.
  id: `alice/${server.ledger.name}`,
  fullName: `alice/${server.ledger.name}`,
  ...server.ledger,
  httpUrl: "https://example.invalid/alice/books",
  sshUrl: "git@example.invalid:alice/books",
  empty: false,
  size: 42,
  createdAt: "2026-01-01T10:00:00.000Z",
  updatedAt: "2026-01-02T10:00:00.000Z",
  permissions: {
    __typename: "Permission",
    admin: true,
    pull: true,
    push: true,
  },
});

const link = new ApolloLink(
  ({ operationName, variables }) =>
    new Observable((observer) => {
      const answer = (data: Record<string, unknown>) => () => {
        observer.next({ data });
        observer.complete();
      };
      if (operationName === "ListLedgers") {
        const respond = answer({ listLedgers: [ledger()] });
        if (server.offline)
          setTimeout(() => observer.error(new TypeError("Failed to fetch")));
        else if (server.held) server.held.push(respond);
        else setTimeout(respond);
      } else if (operationName === "UpdateLedger") {
        const { ledgerId: _, ...changes } = variables;
        server.updates.push(changes);
        const { save } = server;
        if (save === "refuse") {
          observer.next({
            errors: [
              new GraphQLError("No", { extensions: { code: "FORBIDDEN" } }),
            ],
          });
          observer.complete();
          return;
        }
        server.ledger = { ...server.ledger, ...changes };
        if (save) observer.error(new TypeError("Failed to fetch"));
        else setTimeout(answer({ updateLedger: ledger() }));
      } else setTimeout(answer({ userProfile: null }));
    }),
);

let client: ApolloClient;
const user = userEvent.setup();
const settle = () => act(() => new Promise((done) => setTimeout(done, 20)));

/** Someone else, or an agent, changes the ledger. */
const elsewhere = (changes: Partial<typeof books>) => {
  server.ledger = { ...server.ledger, ...changes };
};

async function openEdit() {
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <DashboardSidebar />
      </SidebarProvider>
    ),
  });
  const routes = ["/ledger", "/ledger/$ledgerOwner/$ledgerName"].map((path) =>
    createRoute({ getParentRoute: () => root, path }),
  );
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ["/ledger"] }),
  });
  await router.load();
  render(
    <ReactNativeContext.Provider value={{ isReactNative: false }}>
      <ApolloProvider client={client}>
        <RouterProvider router={router} />
      </ApolloProvider>
    </ReactNativeContext.Provider>,
  );
  await user.click(await screen.findByTestId("ledger-settings-btn"));
  await user.click(
    await screen.findByRole("menuitem", { name: "Edit Ledger" }),
  );
  await screen.findByRole("dialog", { name: "Edit Ledger Settings" });
}

const dialog = () =>
  screen.queryByRole("dialog", { name: "Edit Ledger Settings" });
const name = () => screen.getByLabelText("Ledger Name");
const description = () => screen.getByLabelText("Description (Optional)");
const visibility = () => screen.getByRole("switch");
const row = () => screen.getByRole("link", { name: /books/ });
const save = () => screen.getByRole("button", { name: "Save" });
const question = () =>
  screen.queryByRole("alertdialog", { name: "Make this ledger public?" });
const makePublic = () => screen.getByRole("button", { name: "Make public" });

async function replace(field: HTMLElement, text: string) {
  await user.clear(field);
  if (text) await user.type(field, text);
}
async function publish() {
  await user.click(visibility());
  await user.click(save());
  await waitFor(() => expect(question()).toBeVisible());
  await user.click(makePublic());
}
async function saveAndClose() {
  await user.click(save());
  await waitFor(() => expect(dialog()).toBeNull());
}

beforeEach(() => {
  Object.assign(server, {
    ledger: books,
    save: undefined,
    offline: false,
    held: undefined,
    updates: [],
  });
  client = new ApolloClient({ cache: new InMemoryCache(), link });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  cleanup();
  await settle();
  client.stop();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Edit Ledger Settings sends what the user changed", () => {
  it("the description alone, so a ledger made private elsewhere stays private", async () => {
    server.ledger = { ...books, private: false };
    await openEdit();
    elsewhere({ name: "household", private: true });
    await replace(description(), "Family");
    await saveAndClose();
    expect(server.updates).toEqual([{ description: "Family" }]);
    expect(server.ledger).toEqual({
      name: "household",
      description: "Family",
      private: true,
    });
    expect(question()).toBeNull();
  });

  it.each([
    [
      "the name",
      () => replace(name(), "My Books"),
      { name: "my-books" },
      { description: "From an agent", private: false },
    ],
    [
      "an emptied description",
      () => replace(description(), ""),
      { description: "" },
      { name: "household", private: false },
    ],
    [
      "every changed field",
      async () => {
        await replace(name(), "My Books");
        await replace(description(), " Family ");
      },
      { name: "my-books", description: "Family" },
      { private: false },
    ],
  ])("%s alone", async (_, type, sent, others) => {
    await openEdit();
    elsewhere(others);
    await type();
    await saveAndClose();
    expect(server.updates).toEqual([sent]);
    expect(server.ledger).toEqual({ ...books, ...others, ...sent });
  });

  it("nothing when the fields would save as they are", async () => {
    await openEdit();
    expect(save()).toBeDisabled();
    await replace(name(), "Books");
    await user.type(description(), "  ");
    await user.click(visibility());
    await user.click(visibility());
    expect(save()).toBeDisabled();
    fireEvent.submit(name().closest("form")!);
    await settle();
    expect(server.updates).toEqual([]);
  });
});

describe("Edit Ledger Settings while the list is read again", () => {
  /** Opens the dialog on the list that is in the cache. */
  async function openWhileReading() {
    server.held = [];
    const opened = openEdit();
    await waitFor(() => expect(server.held).toHaveLength(1));
    server.held.shift()!();
    await opened;
  }
  async function readAgain() {
    const { held } = server;
    act(
      () =>
        void client
          .refetchQueries({ include: ["ListLedgers"] })
          .catch(() => {}),
    );
    await waitFor(() => expect(held).toHaveLength(1));
    act(() => held!.shift()!());
    server.held = undefined;
    await settle();
  }

  it("shows the new values of the fields left alone, and keeps what was typed", async () => {
    await openWhileReading();
    const field = description();
    await replace(field, "Half typed");
    elsewhere({ description: "From an agent", private: false });
    await readAgain();
    expect(description()).toBe(field);
    expect(field).toHaveValue("Half typed");
    expect(visibility()).not.toBeChecked();
    await saveAndClose();
    expect(server.updates).toEqual([{ description: "Half typed" }]);
  });

  it("shows the new value of a field whose text would save as the same", async () => {
    await openWhileReading();
    await user.type(description(), "  ");
    elsewhere({ description: "From an agent" });
    await readAgain();
    expect(description()).toHaveValue("From an agent");
    expect(save()).toBeDisabled();
  });
});

describe("Edit Ledger Settings asks before a private ledger becomes public", () => {
  it("and sends the change once the user agrees", async () => {
    await openEdit();
    await user.click(visibility());
    expect(question()).toBeNull();
    await user.click(save());
    await waitFor(() => expect(question()).toBeVisible());
    expect(question()).toHaveTextContent(/search engines/);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(server.updates).toEqual([]);

    await user.click(makePublic());
    await waitFor(() => expect(dialog()).toBeNull());
    expect(server.updates).toEqual([{ private: false }]);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "Cancel",
      () => user.click(screen.getByRole("button", { name: "Cancel" })),
    ],
    ["Escape", () => user.keyboard("{Escape}")],
  ])("and keeps the draft after %s", async (_, leave) => {
    await openEdit();
    await replace(description(), "Family");
    await user.click(visibility());
    await user.click(save());
    await waitFor(() => expect(question()).toBeVisible());
    await leave();
    await waitFor(() => expect(question()).toBeNull());
    expect(dialog()).toBeVisible();
    expect(description()).toHaveValue("Family");
    expect(visibility()).not.toBeChecked();
    await waitFor(() => expect(save()).toHaveFocus());
    expect(server.updates).toEqual([]);

    // Private again, there is nothing to ask.
    await user.click(visibility());
    await saveAndClose();
    expect(server.updates).toEqual([{ description: "Family" }]);
  });

  it("but not before a public one becomes private", async () => {
    server.ledger = { ...books, private: false };
    await openEdit();
    await user.click(visibility());
    await saveAndClose();
    expect(server.updates).toEqual([{ private: true }]);
  });
});

describe("Edit Ledger Settings when a save fails", () => {
  it("keeps the draft and gives focus back to Save after a refusal", async () => {
    server.save = "refuse";
    await openEdit();
    await publish();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(save()).toHaveFocus());
    expect(visibility()).not.toBeChecked();
    expect(within(dialog()!).getByText("Public")).toBeVisible();
  });

  it("shows the ledger as it is when only the answer was lost", async () => {
    server.save = "lose the answer";
    await openEdit();
    await publish();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await settle();
    // Saved after all: nothing is left to save.
    expect(server.ledger.private).toBe(false);
    expect(save()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(row()).toHaveAccessibleName(/Public/);
  });

  it("shows the saved ledger when only the read after it fails", async () => {
    await openEdit();
    server.offline = true;
    await publish();
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(row()).toHaveAccessibleName(/Public/);
  });
});
