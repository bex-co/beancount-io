import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import { CloseAccountDialog } from "@/features/ledger-data/accounts/close-account-dialog";
import { ApiKeyCreateDialog } from "@/features/user-settings/pages/api-keys/api-key-create-dialog";
import { UserProfileSection } from "@/features/user-settings/pages/general/user-profile-section";
import { KeyCreateDialog } from "@/features/user-settings/pages/ssh-keys/key-create-dialog";
import type { GetCurrentUserQuery } from "@/graphql/definitions";

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const profile: NonNullable<GetCurrentUserQuery["userProfile"]> = {
  __typename: "UserProfileResponse",
  id: "fixture",
  username: "fixture",
  email: "fixture@example.test",
  firstName: "June",
  lastName: "Reader",
  defaultCurrency: "USD",
  locale: "en",
  tier: "GROWTH",
  hasEverSubscribed: false,
  emailReportStatus: null,
  limits: {
    __typename: "UserLimits",
    ledgersUsed: 1,
    ledgersMax: 3,
    collaboratorsPerLedgerMax: 5,
    maxDirectives: 1000,
  },
};

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

const noticeText = /signed out.*save what you typed/i;
const duplicateMessage = "Please sign in to continue.";

function renderWithSession(dialog: ReactNode, operationName: string) {
  const session = { signedIn: false, code: "UNAUTHENTICATED" };
  const submissions = vi.fn();
  const server = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        if (operation.operationName === "GetCurrentUser") {
          observer.next({
            data: { userProfile: session.signedIn ? profile : null },
          });
        } else if (operation.operationName === operationName) {
          submissions(operation.variables);
          observer.next({
            errors: [
              new GraphQLError("Request refused", {
                extensions: { code: session.code },
              }),
            ],
          });
        } else {
          observer.error(
            new Error(`Unexpected operation: ${operation.operationName}`),
          );
        }
        observer.complete();
      }),
  );
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
  });
  clients.push(client);
  render(<ApolloProvider client={client}>{dialog}</ApolloProvider>);
  return {
    submissions,
    session,
    async recover() {
      session.signedIn = true;
      fireEvent(window, new Event("focus"));
      await waitFor(() => expect(screen.queryByText(noticeText)).toBeNull());
    },
  };
}

function closeAccount() {
  return (
    <CloseAccountDialog
      open
      onOpenChange={vi.fn()}
      onSuccess={vi.fn()}
      ledgerId="fixture/books"
      account={{
        account: "Assets:Checking",
        entryHash: "open",
        closeEntryHash: null,
        openedAt: "2023-01-01",
        closedAt: null,
        entryCount: 0,
        referenceCount: 0,
      }}
    />
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name, exact: true }));
}

function type(label: string, value: string) {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  return field;
}

async function expectOnlySessionNotice() {
  expect(await screen.findByText(noticeText)).toBeVisible();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.queryByText(duplicateMessage)).toBeNull();
  expect(hardNavigate).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
}

describe("Draft writes after sign-out (w5/1541)", () => {
  it("keeps a picked close date and clears the only alert on return", async () => {
    const { submissions, session, recover } = renderWithSession(
      closeAccount(),
      "BulkEntries",
    );
    const pickedDate = "2023-07-15";
    const date = type("Close Date", pickedDate);

    click("Close Account");
    await expectOnlySessionNotice();
    await recover();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(date).toHaveValue(pickedDate);

    session.code = "FORBIDDEN";
    click("Close Account");
    expect(
      await screen.findByText(/permission to perform this action/),
    ).toBeVisible();
    expect(submissions).toHaveBeenCalledTimes(2);
    expect(submissions.mock.calls[0]?.[0]).toEqual(
      submissions.mock.calls[1]?.[0],
    );
  });

  it("still redirects when Close Account has no draft", async () => {
    renderWithSession(closeAccount(), "BulkEntries");
    click("Close Account");
    await waitFor(() =>
      expect(hardNavigate).toHaveBeenCalledWith(
        expect.stringMatching(/^\/auth\/login\?next=/),
      ),
    );
    expect(screen.queryByText(noticeText)).toBeNull();
  });

  it("keeps the title and public key after returning to New SSH key", async () => {
    const { recover } = renderWithSession(
      <KeyCreateDialog>
        <button>New SSH key</button>
      </KeyCreateDialog>,
      "CreatePublicKey",
    );
    click("New SSH key");
    const title = type("Key Title", "Example key");
    const key = type("Public Key", "ssh-ed25519 synthetic-public-key");

    click("Create Key");
    await expectOnlySessionNotice();
    await recover();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(title).toHaveValue("Example key");
    expect(key).toHaveValue("ssh-ed25519 synthetic-public-key");
  });

  it("keeps the token name after returning to New token", async () => {
    const { recover } = renderWithSession(
      <ApiKeyCreateDialog>
        <button>New token</button>
      </ApiKeyCreateDialog>,
      "CreateApiKey",
    );
    click("New token");
    const name = type("Token name", "Synthetic token");
    click("Create token");

    await expectOnlySessionNotice();
    await recover();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(name).toHaveValue("Synthetic token");
  });

  it.each([
    ["UpdateProfile", 0, "First Name", "Jane"],
    ["UpdateUsername", 1, "Username", "anotheruser"],
  ] as const)(
    "keeps the profile draft after %s refuses the expired session",
    async (operation, edit, field, value) => {
      const { recover } = renderWithSession(
        <UserProfileSection userData={{ userProfile: profile }} />,
        operation,
      );
      fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[edit]!);
      const input = type(field, value);
      click("Save");

      await expectOnlySessionNotice();
      await recover();
      expect(input).toHaveValue(value);
      expect(toast.error).not.toHaveBeenCalled();
    },
  );
});
