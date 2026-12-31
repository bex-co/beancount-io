import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportJournalButton } from "../export-journal-button";

// A real ApolloClient: the other export tests mock useLazyQuery, so they
// cannot see what the cache answers (w5/1292).

function createJournalServer(initial: string) {
  const server = { content: initial, requests: 0 };
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        if (operation.operationName === "GetLedgerPlaintextJournal") {
          server.requests += 1;
        }
        observer.next({
          data: {
            getLedgerPlaintextJournal: {
              __typename: "PlaintextJournalResponse",
              content: server.content,
            },
          },
        });
        observer.complete();
      }),
  );
  const client = new ApolloClient({ link, cache: new InMemoryCache() });
  return { server, client };
}

let savedBlobs: Blob[] = [];
let savedFilenames: string[] = [];

// jsdom's Blob has no text().
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  savedBlobs = [];
  savedFilenames = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    savedBlobs.push(blob as Blob);
    return "blob:journal";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  // jsdom does not navigate on an anchor click.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    savedFilenames.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function exportOnce(expectedFiles: number) {
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  const dialog = await screen.findByRole("dialog");
  const confirm = Array.from(dialog.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === "Export",
  ) as HTMLElement;
  fireEvent.click(confirm);
  await waitFor(() => expect(savedBlobs).toHaveLength(expectedFiles));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
}

describe("ExportJournalButton reads the ledger on every export (w5/1292)", () => {
  it("saves the ledger as it is now on a second export after an outside change", async () => {
    const { server, client } = createJournalServer("12 entries\n");
    render(
      <ApolloProvider client={client}>
        <ExportJournalButton ledgerId="owner/ledger" time="2026" />
      </ApolloProvider>,
    );

    await exportOnce(1);
    expect(server.requests).toBe(1);
    expect(await readBlob(savedBlobs[0])).toBe("12 entries\n");

    // Another client adds an entry; the page's cache does not know.
    server.content = "13 entries\n";
    await exportOnce(2);

    expect(server.requests).toBe(2);
    expect(await readBlob(savedBlobs[1])).toBe("13 entries\n");
  });

  it("does not download the journal again when the cache is cleared after an export", async () => {
    const { server, client } = createJournalServer("12 entries\n");
    render(
      <ApolloProvider client={client}>
        <ExportJournalButton ledgerId="owner/ledger" />
      </ApolloProvider>,
    );

    await exportOnce(1);
    expect(server.requests).toBe(1);

    // Out of date → Refresh and every dashboard write clear the cache
    // (useApolloCacheClear) while the Journal, and this button, stay mounted.
    act(() => {
      client.cache.evict({ id: "ROOT_QUERY" });
      client.cache.gc();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(server.requests).toBe(1);
  });

  it("does not download the journal again on a Refresh (w31-routine/717)", async () => {
    const { server, client } = createJournalServer("12 entries\n");
    render(
      <ApolloProvider client={client}>
        <ExportJournalButton ledgerId="owner/ledger" />
      </ApolloProvider>,
    );

    await exportOnce(1);
    // As Out of date → Refresh does.
    await act(() => client.refetchQueries({ include: "active" }));

    expect(server.requests).toBe(1);
  });
});

it.each([
  ["America/Los_Angeles", "2026-12-01T18-30-00-000"],
  ["Asia/Tokyo", "2026-12-02T11-30-00-000"],
])(
  "names the generated Journal file with the local clock in %s",
  async (zone, timestamp) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-02T02:30:00Z"),
    });
    const { client } = createJournalServer("2026-12-01 open Assets:Cash\n");
    const view = render(
      <ApolloProvider client={client}>
        <ExportJournalButton ledgerId="owner/ledger" />
      </ApolloProvider>,
    );

    try {
      await exportOnce(1);
      expect(savedFilenames).toEqual([`journal_${timestamp}.beancount`]);
    } finally {
      view.unmount();
      client.stop();
    }
  },
);
