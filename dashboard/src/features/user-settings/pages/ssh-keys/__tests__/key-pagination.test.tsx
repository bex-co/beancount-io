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
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListPublicKeysQuery } from "@/graphql/definitions";
import KeysSettingsPage from "../index";

vi.mock("@/common/components/seo/page-seo", () => ({ PageSEO: () => null }));

type Key = ListPublicKeysQuery["listPublicKeys"][number];

function key(id: number): Key {
  return {
    __typename: "PublicKey",
    id,
    title: `Synthetic key ${id}`,
    key: "synthetic-public-key",
    fingerprint: `SHA256:fixture-${id}`,
    createdAt: "2026-12-01T12:00:00Z",
    lastUsedAt: null,
  };
}

type Read = {
  limit: number;
  page: number;
  resolve: () => void;
  reject: () => void;
};

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
});

function setup(count: number) {
  let keys = Array.from({ length: count }, (_, index) => key(index + 1));
  const reads: Read[] = [];
  const deleted: number[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          function respond(data: Record<string, unknown>) {
            observer.next({ data });
            observer.complete();
          }
          switch (operation.operationName) {
            case "ListPublicKeys": {
              const limit = operation.variables.limit ?? 30;
              const page = operation.variables.page ?? 1;
              reads.push({
                limit,
                page,
                resolve: () => {
                  const first = (page - 1) * limit;
                  respond({ listPublicKeys: keys.slice(first, first + limit) });
                },
                reject: () => observer.error(new TypeError("List page failed")),
              });
              break;
            }
            case "CreatePublicKey": {
              const created = {
                ...key(keys.length + 1),
                title: operation.variables.title,
              };
              keys.push(created);
              respond({ createPublicKey: created });
              break;
            }
            case "DeletePublicKey": {
              const id = operation.variables.keyId;
              deleted.push(id);
              keys = keys.filter((item) => item.id !== id);
              respond({
                deletePublicKey: { __typename: "DeletePublicKeyResponse", id },
              });
              break;
            }
            default:
              observer.error(new Error(operation.operationName));
          }
        }),
    ),
  });
  clients.push(client);
  render(
    <ApolloProvider client={client}>
      <KeysSettingsPage />
    </ApolloProvider>,
  );
  async function read(index: number): Promise<Read> {
    await waitFor(() => expect(reads[index]).toBeDefined());
    return reads[index];
  }
  return { user: userEvent.setup(), read, deleted };
}

describe("SSH key pagination", () => {
  it("publishes the full list only after loading the second page", async () => {
    const { read } = setup(51);
    const first = await read(0);
    expect(first).toMatchObject({ limit: 50, page: 1 });
    await act(async () => first.resolve());

    expect(screen.queryByText("Synthetic key 1")).not.toBeInTheDocument();
    const second = await read(1);
    expect(second).toMatchObject({ limit: 50, page: 2 });
    await act(async () => second.resolve());

    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(51);
    expect(
      screen.getByRole("button", { name: /delete.*Synthetic key 51/i }),
    ).toBeEnabled();
  });

  it("keeps the thirty-first key after refreshing the list", async () => {
    const { user, read } = setup(30);
    const first = await read(0);
    await act(async () => first.resolve());
    await user.click(screen.getByRole("button", { name: "New SSH key" }));
    await user.type(screen.getByLabelText("Key Title"), "New synthetic key");
    await user.type(
      screen.getByLabelText("Public Key"),
      "synthetic-public-key",
    );
    await user.click(screen.getByRole("button", { name: "Create Key" }));

    expect(
      await screen.findByRole("heading", { name: "New synthetic key" }),
    ).toBeVisible();
    const refresh = await read(1);
    await act(async () => refresh.resolve());

    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(31);
    expect(
      screen.getByRole("heading", { name: "New synthetic key" }),
    ).toBeVisible();
  });

  it("keeps a deletion from page two when its refresh fails and retries from page one", async () => {
    const { user, read, deleted } = setup(51);
    const first = await read(0);
    await act(async () => first.resolve());
    const second = await read(1);
    await act(async () => second.resolve());
    await user.click(
      screen.getByRole("button", { name: /delete.*Synthetic key 51/i }),
    );
    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Delete Key" }),
    );
    expect(deleted).toEqual([51]);
    await waitFor(() =>
      expect(screen.queryByText("Synthetic key 51")).not.toBeInTheDocument(),
    );

    const refreshFirst = await read(2);
    await act(async () => refreshFirst.resolve());
    const refreshSecond = await read(3);
    await act(async () => refreshSecond.reject());

    expect(
      screen.getByRole("heading", { name: "Synthetic key 50" }),
    ).toBeVisible();
    const alert = screen.getByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Try Again" }));
    const retryFirst = await read(4);
    expect(retryFirst).toMatchObject({ limit: 50, page: 1 });
    await act(async () => retryFirst.resolve());
    const retrySecond = await read(5);
    expect(retrySecond).toMatchObject({ limit: 50, page: 2 });
    await act(async () => retrySecond.resolve());

    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(50);
    expect(screen.queryByText("Synthetic key 51")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Try Again" }),
    ).not.toBeInTheDocument();
  });
});
