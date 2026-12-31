/**
 * After a refresh that failed, revoking a token took away both messages that
 * the list was old, though the list had not been read again
 * (w31-routine/709). The real pages, dialogs, Apollo cache and toaster run
 * here; only the network answers are scripted.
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
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en";
import ApiKeysSettingsPage from "../api-keys";
import SshKeysSettingsPage from "../ssh-keys";

vi.mock("@/common/components/seo/page-seo", () => ({ PageSEO: () => null }));

const token = (name: string) => ({
  __typename: "ApiKeyType",
  id: `id-${name}`,
  name,
  keyPrefix: "bcio_test",
  scopes: ["ledger.read"],
  ledgerScope: null,
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null as string | null,
  createdAt: "2026-01-01T00:00:00Z",
});
const sshKey = (title: string, id: number) => ({
  __typename: "PublicKey",
  id,
  title,
  key: "ssh-ed25519 synthetic-public-key",
  fingerprint: `SHA256:${id}`,
  createdAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
});

const initialServer = () => ({
  tokens: [token("Reporting"), token("Backup")],
  sshKeys: [sshKey("Laptop", 1), sshKey("Desktop", 2)],
  /** What a read of either list gets. The changes are always answered. */
  reads: "answered" as "answered" | "lost" | "held",
  /** While reads are held, each waits here. */
  held: [] as (() => void)[],
  requests: [] as string[],
});
let server = initialServer();

function answer(name: string, variables: Record<string, unknown>) {
  const { input } = variables as { input: { name: string } };
  switch (name) {
    case "ApiKeys":
      return { apiKeys: server.tokens };
    case "RevokeApiKey": {
      const revokedAt = "2026-02-01T00:00:00Z";
      server.tokens = server.tokens.map((key) =>
        key.id === variables.id ? { ...key, revokedAt } : key,
      );
      return {
        revokeApiKey: server.tokens.find(({ id }) => id === variables.id),
      };
    }
    case "CreateApiKey":
      // The server lists the newest first.
      server.tokens = [token(input.name), ...server.tokens];
      return {
        createApiKey: {
          __typename: "MintedApiKeyType",
          key: server.tokens[0],
          plaintext: "one-time-fixture",
        },
      };
    case "ListPublicKeys":
      return { listPublicKeys: server.sshKeys };
    case "DeletePublicKey":
      server.sshKeys = server.sshKeys.filter(
        ({ id }) => id !== variables.keyId,
      );
      return {
        deletePublicKey: {
          __typename: "DeletePublicKeyResponse",
          id: variables.keyId,
        },
      };
    case "CreatePublicKey": {
      const created = sshKey(variables.title as string, 9);
      server.sshKeys = [...server.sshKeys, created];
      return { createPublicKey: created };
    }
    default:
      throw new Error(`Unexpected operation ${name}`);
  }
}

const link = new ApolloLink(
  ({ operationName = "", variables }) =>
    new Observable((observer) => {
      server.requests.push(operationName);
      const isRead = ["ApiKeys", "ListPublicKeys"].includes(operationName);
      const respond = () => {
        if (isRead && server.reads === "lost") {
          observer.error(new TypeError("Failed to fetch"));
          return;
        }
        observer.next({ data: answer(operationName, variables) });
        observer.complete();
      };
      if (isRead && server.reads === "held") server.held.push(respond);
      else setTimeout(respond);
    }),
);

let client: ApolloClient;
const user = userEvent.setup();
/** Every answer has come, and a toast that closes has left. In steps, since
 * one long act() would hold back what the toaster renders. */
async function settle() {
  for (let step = 0; step < 15; step++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}
/** Answers the reads that are held, and those after them, like this. */
async function release(reads: typeof server.reads) {
  server.reads = reads;
  act(() => server.held.splice(0).forEach((respond) => respond()));
  await settle();
}

const names = () =>
  screen
    .getAllByRole("heading", { level: 2, hidden: true })
    .map((heading) => heading.textContent)
    .filter((name) => name !== en["userSettings.keyListRefreshFailed"]);
const line = () => screen.queryByText(en["userSettings.keyListRefreshFailed"]);
const refreshToasts = () =>
  [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")].filter(
    ({ textContent }) => textContent?.includes(en["common.errors.network"]),
  );
function expectOld() {
  expect(line()).toBeInTheDocument();
  expect(refreshToasts()).toHaveLength(1);
}
function expectCurrent() {
  expect(line()).toBeNull();
  expect(refreshToasts()).toEqual([]);
}

/** The page comes back with the list it had, since reading it again failed. */
async function failedRefresh(Page: () => React.ReactNode) {
  const page = (open: boolean) => (
    <ApolloProvider client={client}>
      {open ? <Page /> : <p>General settings</p>}
      <Toaster />
    </ApolloProvider>
  );
  const view = render(page(true));
  await settle();
  expectCurrent();
  view.rerender(page(false));
  server.reads = "lost";
  view.rerender(page(true));
  await settle();
  expectOld();
  server.requests = [];
}

const press = (name: string, within_: HTMLElement = document.body) =>
  user.click(within(within_).getByRole("button", { name }));

async function revokeReporting() {
  await press("Revoke token Reporting");
  await press("Revoke", await screen.findByRole("alertdialog"));
}
async function createToken(name: string) {
  await press("New token");
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Token name"), name);
  await press("Create token", dialog);
  await settle();
  expect(screen.getByDisplayValue("one-time-fixture")).toBeVisible();
}

beforeEach(() => {
  server = initialServer();
  client = new ApolloClient({ cache: new InMemoryCache(), link });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await waitFor(() =>
    expect(document.querySelector("[data-sonner-toast]")).toBeNull(),
  );
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

describe("API keys after a refresh that failed", () => {
  it.each(["the line", "the toast"])(
    "still says that the list is old once a token was revoked, until Try Again on %s has read it",
    async (place) => {
      await failedRefresh(ApiKeysSettingsPage);
      server.tokens = [token("From the CLI"), ...server.tokens];
      await revokeReporting();
      await settle();

      expect(screen.getByText("Revoked")).toBeVisible();
      expect(names()).toEqual(["Reporting", "Backup"]);
      expectOld();
      expect(server.requests).toEqual(["RevokeApiKey"]);

      server.reads = "answered";
      fireEvent.click(
        place === "the toast"
          ? within(refreshToasts()[0]).getByRole("button", {
              name: "Try Again",
            })
          : screen.getByRole("button", { name: "Try again" }),
      );
      await settle();
      expect(names()).toEqual(["From the CLI", "Reporting", "Backup"]);
      expectCurrent();
    },
  );

  it("lists a new token at once, and says that the list is old until it was read", async () => {
    await failedRefresh(ApiKeysSettingsPage);
    server.tokens = [token("From the CLI"), ...server.tokens];
    server.reads = "held";
    await createToken("Import");
    expect(names()).toEqual(expect.arrayContaining(["Import", "Reporting"]));
    expect(names()).not.toContain("From the CLI");
    expectOld();
    expect(JSON.stringify(client.cache.extract())).not.toContain(
      "one-time-fixture",
    );

    await release("lost");
    await press("Done");
    expect(names()).toEqual(["Import", "Reporting", "Backup"]);
    expectOld();

    server.reads = "answered";
    await press("Try again");
    await settle();
    expect(names()).toEqual(["Import", "From the CLI", "Reporting", "Backup"]);
    expectCurrent();
  });

  it("no longer says so once the read after a new token has worked", async () => {
    await failedRefresh(ApiKeysSettingsPage);
    server.reads = "answered";
    await createToken("Import");
    await press("Done");
    expect(names()).toEqual(["Import", "Reporting", "Backup"]);
    expectCurrent();
  });
});

describe("SSH keys after a refresh that failed", () => {
  it.each([
    {
      change: "deleted",
      make: async () => {
        await user.click(
          screen.getByRole("button", { name: /Delete SSH key.*Laptop/ }),
        );
        await press("Delete Key", await screen.findByRole("dialog"));
      },
      shown: ["Desktop"],
    },
    {
      change: "added",
      make: async () => {
        await press("New SSH key");
        const dialog = await screen.findByRole("dialog");
        await user.type(within(dialog).getByLabelText("Key Title"), "Phone");
        await user.type(
          within(dialog).getByLabelText("Public Key"),
          "ssh-ed25519 synthetic-public-key",
        );
        await press("Create Key", dialog);
      },
      shown: ["Laptop", "Desktop", "Phone"],
    },
  ])(
    "still says that the list is old once a key was $change, until it was read",
    async ({ make, shown }) => {
      await failedRefresh(SshKeysSettingsPage);
      server.reads = "held";
      await make();
      await settle();
      expect(names()).toEqual(shown);
      expectOld();
      await release("lost");
      expect(names()).toEqual(shown);
      expectOld();

      server.reads = "answered";
      await user.click(
        within(line()!.parentElement!).getByRole("button", {
          name: "Try Again",
        }),
      );
      await settle();
      expect(names()).toEqual(shown);
      expectCurrent();
    },
  );
});
