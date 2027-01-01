import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  gql,
} from "@apollo/client";
import { ApolloProvider, useQuery } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApolloCacheClear } from "../use-apollo-cache";
import { useRefreshFailedToast } from "../use-refresh-failed-toast";

/**
 * w31-routine/694. The views of a page share one toast, whose Try Again read
 * only the list that had failed last: the others stayed old with nothing said.
 * These cases use the real queries, Refresh and toaster.
 */

type List = "banks" | "rows";
const LISTS: List[] = ["banks", "rows"];
const LIST = gql`
  query List($name: String!) {
    list(name: $name)
  }
`;

const server = {
  revision: 1,
  failing: [] as List[],
  /** The list whose failure keeps the toast on screen. */
  staying: undefined as List | undefined,
  /** The lists that were read, in order. */
  reads: [] as List[],
};
let client: ApolloClient;
let refresh = () => {};

function View({ name }: { name: List }) {
  const { data, error, refetch } = useQuery<{ list: string }>(LIST, {
    variables: { name },
  });
  useRefreshFailedToast(
    data ? error : undefined,
    () => void refetch().catch(() => {}),
    { stay: server.staying === name },
  );
  return <p>{data?.list}</p>;
}

function Page({ lists }: { lists: List[] }) {
  const clear = useApolloCacheClear();
  refresh = () => clear({ refetchActive: true });
  return lists.map((name) => <View key={name} name={name} />);
}

const page = (lists: List[]) => (
  <ApolloProvider client={client}>
    <Page lists={lists} />
    <Toaster />
  </ApolloProvider>
);

/** In steps, since one long act() would hold back what the toaster renders. */
async function wait(ms: number) {
  for (let step = 0; step < ms / 50; step++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
}
/** Every read was answered, and a toast that was closed has left. */
const settle = () => wait(500);
/** Not that of a toast on its way out: it is still there for 200 ms. */
const tryAgain = () =>
  screen
    .queryAllByRole("button", { name: "Try Again" })
    .filter((button) => !button.closest("[data-removed=true]"));

/** Both lists on screen, then a Refresh that loses `failing`. */
async function failedRefresh(failing: List[]) {
  const view = render(page(LISTS));
  await screen.findByText("rows 1");
  server.revision = 2;
  server.failing = failing;
  act(() => refresh());
  await waitFor(() => expect(tryAgain()).toHaveLength(1));
  await settle();
  server.reads = [];
  return view;
}

beforeEach(() => {
  Object.assign(server, {
    revision: 1,
    failing: [],
    staying: undefined,
    reads: [],
  });
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ variables }) =>
        new Observable((observer) => {
          const name = variables.name as List;
          server.reads.push(name);
          setTimeout(() => {
            if (server.failing.includes(name)) {
              observer.error(new TypeError("Failed to fetch"));
              return;
            }
            observer.next({ data: { list: `${name} ${server.revision}` } });
            observer.complete();
          });
        }),
    ),
  });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
  );
});
afterEach(async () => {
  toast.dismiss();
  await settle();
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

describe("the toast of a Refresh that failed", () => {
  it("is one for several lists, and its Try Again reads each of them", async () => {
    await failedRefresh(LISTS);
    expect(tryAgain()).toHaveLength(1);

    server.failing = [];
    fireEvent.click(tryAgain()[0]);
    await settle();

    expect(screen.getByText("banks 2")).toBeInTheDocument();
    expect(screen.getByText("rows 2")).toBeInTheDocument();
    expect([...server.reads].sort()).toEqual(LISTS);
    expect(tryAgain()).toHaveLength(0);
  });

  it.each(LISTS)(
    "comes back when %s fails again, and then reads only that list",
    async (failing) => {
      await failedRefresh(LISTS);

      server.failing = [failing];
      fireEvent.click(tryAgain()[0]);
      await settle();
      expect(tryAgain()).toHaveLength(1);

      server.failing = [];
      server.reads = [];
      fireEvent.click(tryAgain()[0]);
      await settle();
      expect(server.reads).toEqual([failing]);
      expect(screen.getByText("banks 2")).toBeInTheDocument();
      expect(screen.getByText("rows 2")).toBeInTheDocument();
      expect(tryAgain()).toHaveLength(0);
    },
  );

  it("does not read a list that has left the page", async () => {
    const { rerender } = await failedRefresh(LISTS);
    rerender(page(["banks"]));

    server.failing = [];
    fireEvent.click(tryAgain()[0]);
    await settle();
    expect(server.reads).toEqual(["banks"]);
  });

  it("does not read a list that was read since", async () => {
    await failedRefresh(LISTS);
    server.failing = [];
    await act(() =>
      client.refetchQueries({
        include: [LIST],
        onQueryUpdated: (query) => query.variables?.name === "rows",
      }),
    );
    expect(server.reads).toEqual(["rows"]);

    server.reads = [];
    fireEvent.click(tryAgain()[0]);
    await settle();
    expect(server.reads).toEqual(["banks"]);
  });

  it("stays for a list that needs it, until the lists are read again", async () => {
    server.staying = "banks";
    await failedRefresh(LISTS);
    // Longer than a toast stays by itself.
    await wait(4000);
    expect(tryAgain()).toHaveLength(1);

    server.failing = [];
    act(() => refresh());
    await settle();
    expect(screen.getByText("banks 2")).toBeInTheDocument();
    await waitFor(() => expect(tryAgain()).toHaveLength(0));
  });

  it("comes back when the next Refresh fails too", async () => {
    server.staying = "banks";
    await failedRefresh(LISTS);
    act(() => refresh());
    await settle();
    expect(tryAgain()).toHaveLength(1);
  });

  it.each(["Refresh", "Try Again"])(
    "comes back when %s fails and the browser is slow to close the last one",
    async (how) => {
      server.staying = "banks";
      await failedRefresh(LISTS);
      // sonner takes two frames to start, then 200 ms.
      vi.stubGlobal("requestAnimationFrame", (frame: () => void) =>
        setTimeout(frame, 250),
      );
      if (how === "Refresh") act(() => refresh());
      else fireEvent.click(tryAgain()[0]);
      await wait(1200);
      expect(tryAgain()).toHaveLength(1);
    },
  );

  // The header's Refresh says "Refreshing ledger…", and offline a read fails as
  // soon as that. sonner does not hear of a toast while it puts up another.
  it("shows when a view fails in the render that shows another toast", async () => {
    let fail = () => {};
    // It keeps what it has read itself, as the Query page does.
    function OwnView() {
      const [error, setError] = useState<Error>();
      fail = () => setError(new TypeError("Failed to fetch"));
      useRefreshFailedToast(error, () => {});
      return null;
    }
    render(
      <>
        <OwnView />
        <Toaster />
      </>,
    );
    await act(async () => {
      toast.info("Refreshing ledger…");
      fail();
      await screen.findByText("Refreshing ledger…");
    });
    await settle();
    expect(tryAgain()).toHaveLength(1);
  });

  // w31-routine/699. sonner keeps the options of a toast that has closed for
  // the next one raised under its id, and loses one raised while it closes.
  it("closes by itself for a list that does not need it, also after one that did", async () => {
    server.staying = "banks";
    await failedRefresh(["banks"]);
    server.failing = ["rows"];
    act(() => refresh());
    await settle();
    expect(tryAgain()).toHaveLength(1);
    await wait(4000);
    expect(tryAgain()).toHaveLength(0);
  });

  it("shows for the next page when a list there fails at once", async () => {
    server.staying = "banks";
    const { rerender } = await failedRefresh(["banks"]);
    server.failing = ["rows"];
    rerender(page(["rows"]));
    act(() => refresh());
    await settle();
    expect(tryAgain()).toHaveLength(1);
  });
});
