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
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FormattedExecutionResult } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import ApiKeysSettingsPage from "../api-keys";
import SshKeysSettingsPage from "../ssh-keys";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");
vi.mock("@/common/components/seo/page-seo", () => ({ PageSEO: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const sshKey = {
  __typename: "PublicKey",
  id: 1,
  title: "Work laptop",
  key: "ssh-ed25519 synthetic-public-key",
  fingerprint: "SHA256:synthetic",
  createdAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
};
const newSshKey = { ...sshKey, id: 2, title: "Home computer" };
const token = {
  __typename: "ApiKeyType",
  id: "token-1",
  name: "Monthly reporting",
  keyPrefix: "token-prefix",
  scopes: ["ledger.read"],
  ledgerScope: null,
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
};

const ssh = {
  Page: SshKeysSettingsPage,
  query: "ListPublicKeys",
  data: { listPublicKeys: [sshKey] },
  name: sshKey.title,
};
const api = {
  Page: ApiKeysSettingsPage,
  query: "ApiKeys",
  data: { apiKeys: [token] },
  name: token.name,
};
const pages = [ssh, api];

type Request = {
  name: string;
  respond: (
    data: NonNullable<FormattedExecutionResult["data"]>,
  ) => Promise<void>;
  fail: () => Promise<void>;
};
let client: ApolloClient;
afterEach(() => {
  cleanup();
  client?.stop();
});

async function setup({ Page, query }: (typeof pages)[number]) {
  const requests: Request[] = [];
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          requests.push({
            name: operationName,
            respond: (data) =>
              act(async () => {
                observer.next({ data });
                observer.complete();
              }),
            fail: () =>
              act(async () => observer.error(new TypeError("Failed to fetch"))),
          });
        }),
    ),
  });
  const localization = createLocalization();
  await localization.changeLanguage("en");
  const user = userEvent.setup();
  const page = (visible: boolean) => (
    <LocalizationProvider localization={localization}>
      <ApolloProvider client={client}>
        {visible ? <Page /> : <p>General settings</p>}
      </ApolloProvider>
    </LocalizationProvider>
  );
  const view = render(page(true));

  async function nextRequest(name = query) {
    await waitFor(() => expect(requests[0]?.name).toBe(name));
    return requests.shift()!;
  }

  return {
    user,
    nextRequest,
    showPage: (visible: boolean) => view.rerender(page(visible)),
  };
}

describe("Credential list refreshes", () => {
  it.each(pages)("retries an initial $query failure in place", async (page) => {
    const { user, nextRequest } = await setup(page);
    await (await nextRequest()).fail();
    const retry = await screen.findByRole("button", { name: /try again/i });
    retry.focus();
    await user.keyboard("{Enter}");
    const failedRetry = await nextRequest();
    expect(retry).toBeVisible();
    expect(retry).toHaveAttribute("aria-busy", "true");
    await failedRetry.fail();
    expect(retry).toHaveFocus();
    expect(retry).toBeEnabled();
    await user.keyboard("{Enter}");
    await (await nextRequest()).respond(page.data);
    expect(
      await screen.findByRole("heading", { name: page.name }),
    ).toBeVisible();
    expect(retry).not.toBeInTheDocument();
  });

  it.each(pages)(
    "shows cached $query entries while remounting and retrying a failed refresh",
    async (page) => {
      const { user, nextRequest, showPage } = await setup(page);
      await (await nextRequest()).respond(page.data);
      expect(screen.getByRole("heading", { name: page.name })).toBeVisible();
      showPage(false);
      showPage(true);
      const refresh = await nextRequest();
      expect(screen.getByRole("heading", { name: page.name })).toBeVisible();
      await refresh.fail();
      const retry = await screen.findByRole("button", { name: /try again/i });
      expect(screen.getByRole("heading", { name: page.name })).toBeVisible();
      await user.click(retry);
      const retryRead = await nextRequest();
      expect(retry).toHaveAttribute("aria-busy", "true");
      expect(screen.getByRole("heading", { name: page.name })).toBeVisible();
      await retryRead.respond(page.data);
      expect(retry).not.toBeInTheDocument();
    },
  );

  it.each([
    { keys: [], triggerName: "Create New Key", refreshFails: false },
    { keys: [sshKey], triggerName: "New SSH key", refreshFails: true },
  ])(
    "returns focus to New SSH key after saving from $triggerName",
    async ({ keys, triggerName, refreshFails }) => {
      const { user, nextRequest } = await setup(ssh);
      await (await nextRequest()).respond({ listPublicKeys: keys });
      const headerTrigger = screen.getByRole("button", {
        name: "New SSH key",
        exact: true,
      });
      screen.getByRole("button", { name: triggerName, exact: true }).focus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog");
      await user.type(
        within(dialog).getByLabelText("Key Title"),
        newSshKey.title,
      );
      await user.type(
        within(dialog).getByLabelText("Public Key"),
        newSshKey.key,
      );
      within(dialog)
        .getByRole("button", { name: "Create Key", exact: true })
        .focus();
      await user.keyboard("{Enter}");
      await (
        await nextRequest("CreatePublicKey")
      ).respond({ createPublicKey: newSshKey });
      const refresh = await nextRequest();
      await waitFor(() => expect(headerTrigger).toHaveFocus());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      const created = screen.getByRole("heading", { name: newSshKey.title });
      if (refreshFails) {
        const existing = screen.getByRole("heading", { name: sshKey.title });
        await refresh.fail();
        expect(existing).toBeVisible();
        expect(created).toBeVisible();
        expect(
          screen.getByRole("button", { name: /try again/i }),
        ).toBeVisible();
      } else {
        await refresh.respond({ listPublicKeys: [...keys, newSshKey] });
        expect(
          screen.getAllByRole("heading", { name: newSshKey.title }),
        ).toHaveLength(1);
        expect(headerTrigger).toHaveFocus();
      }
    },
  );

  it("keeps the stored SSH keys while a deletion refreshes the list", async () => {
    const { user, nextRequest } = await setup(ssh);
    await (
      await nextRequest()
    ).respond({ listPublicKeys: [sshKey, newSshKey] });
    await user.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Delete Key",
      }),
    );
    await (
      await nextRequest("DeletePublicKey")
    ).respond({
      deletePublicKey: { __typename: "DeletePublicKeyResponse", id: sshKey.id },
    });
    const refresh = await nextRequest();
    expect(
      screen.getByRole("heading", { name: newSshKey.title }),
    ).toBeVisible();
    await refresh.respond({ listPublicKeys: [newSshKey] });
    expect(
      screen.queryByRole("heading", { name: sshKey.title }),
    ).not.toBeInTheDocument();
  });

  it("keeps the one-time token open during a failed refresh and shows a list retry after Done", async () => {
    const { user, nextRequest } = await setup(api);
    await (await nextRequest()).respond(api.data);
    await user.click(screen.getByRole("button", { name: "New token" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Token name"), "Backup job");
    await user.click(
      within(dialog).getByRole("button", { name: "Create token" }),
    );
    await (
      await nextRequest("CreateApiKey")
    ).respond({
      createApiKey: {
        __typename: "MintedApiKeyType",
        key: { ...token, id: "token-2", name: "Backup job" },
        plaintext: "one-time-fixture",
      },
    });
    const refresh = await nextRequest();
    await refresh.fail();
    expect(within(dialog).getByLabelText("Personal access token")).toHaveValue(
      "one-time-fixture",
    );
    expect(JSON.stringify(client.cache.extract())).not.toContain(
      "one-time-fixture",
    );
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.getByRole("heading", { name: token.name })).toBeVisible();
    expect(screen.getByRole("button", { name: /try again/i })).toBeVisible();
    expect(
      screen.queryByDisplayValue("one-time-fixture"),
    ).not.toBeInTheDocument();
  });
});
