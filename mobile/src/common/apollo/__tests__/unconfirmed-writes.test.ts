import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  gql,
} from "@apollo/client";
import { APOLLO_DEFAULT_OPTIONS } from "../default-options";
import { refreshOnForeground } from "../refresh-on-foreground";
import {
  ledgerSettledBy,
  NEW_LEDGER,
  readUntilSettled,
  unconfirmedWriteLink,
  unconfirmedWritesVar,
} from "../unconfirmed-writes";

/**
 * w23-routine/550: a save whose answer was lost said "Check before trying
 * again", and the list the user went back to was still the one from before it.
 *
 * Runs the real link, schedule and refresh on a real ApolloClient; only the
 * server and the clock are stand-ins. Relative requires: the jest-lite runner
 * has no `@/` alias for value imports.
 */

const START = 1_000_000;
const realNow = Date.now;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
let now = START;
let timers: { at: number; run: () => void }[] = [];

beforeEach(() => {
  now = START;
  timers = [];
  unconfirmedWritesVar([]);
  Date.now = () => now;
  globalThis.setTimeout = ((run: () => void, ms: number) => {
    const timer = { at: now + ms, run };
    timers.push(timer);
    return timer;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((timer: unknown) => {
    timers = timers.filter((other) => other !== timer);
  }) as typeof clearTimeout;
});

afterEach(() => {
  Date.now = realNow;
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
});

/** Lets every promise that can settle do so. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

/** Runs the timers due in the next `ms`, each at its own time. */
async function pass(ms: number) {
  const end = now + ms;
  for (;;) {
    const due = timers
      .filter(({ at }) => at <= end)
      .sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    timers = timers.filter((timer) => timer !== due);
    now = due.at;
    due.run();
    await settle();
  }
  now = end;
}

type Answer = { data: object } | { errors: object[] } | { drop: unknown };
const coded = (code: string, more: object = {}): Answer => ({
  errors: [{ message: code, extensions: { code, ...more } }],
});
const LOST: Answer = { drop: new TypeError("Network request failed") };
const SAVED: Answer = { data: { write: true } };

const mutation = (name: string) =>
  gql(
    `mutation ${name}($ledgerId: JSON, $entry: JSON) { write(ledgerId: $ledgerId, entry: $entry) }`,
  );

/** Sends one mutation through the link, answered with `answer`. */
async function write(
  answer: Answer,
  {
    name = "addEntries",
    ledgerId = "me/books" as string | null,
    entry = "coffee",
  } = {},
) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: unconfirmedWriteLink.concat(
      new ApolloLink(
        () =>
          new Observable((observer) => {
            if ("drop" in answer) return observer.error(answer.drop);
            observer.next(answer as { data: Record<string, unknown> });
            observer.complete();
          }),
      ),
    ),
  });
  const outcome = await client
    .mutate({
      mutation: mutation(name),
      variables: { ledgerId, entry },
    })
    .then(
      () => "saved",
      () => "failed",
    );
  client.stop();
  return outcome;
}

const settledBy = (ledgerId = "me/books") =>
  ledgerSettledBy(unconfirmedWritesVar(), ledgerId);

describe("which writes are noted as unconfirmed", () => {
  it("the ones the app says were not confirmed, on every write path", async () => {
    const lost: [string, Answer][] = [
      ["a dropped connection", LOST],
      ["the ledger service not answering", coded("SERVICE_UNAVAILABLE")],
      ["a server error", coded("INTERNAL_SERVER_ERROR")],
      [
        "a gateway page",
        { drop: Object.assign(new Error("bad"), { statusCode: 502 }) },
      ],
      ["still writing", coded("CONFLICT", { requestInProgress: true })],
    ];
    for (const [, answer] of lost) {
      for (const name of [
        "addEntries",
        "BulkEntries",
        "updateLedgerEntrySourceSlice",
        "deleteLedgerEntrySourceSlice",
        "createLedgerFile",
        "updateLedgerFile",
        "deleteLedgerFile",
      ]) {
        unconfirmedWritesVar([]);
        expect(await write(answer, { name })).toBe("failed");
        expect(settledBy()).toBe(START + 90_000);
        expect(settledBy("me/other")).toBe(null);
      }
    }
  });

  it("not a saved one, a refused one, or one that never left", async () => {
    expect(await write(SAVED)).toBe("saved");
    for (const answer of [
      coded("FORBIDDEN"),
      coded("CONFLICT"),
      coded("NOT_FOUND"),
      coded("BAD_USER_INPUT"),
      coded("RATE_LIMITED"),
      { drop: new Error("OAuth refresh failed") },
    ]) {
      expect(await write(answer)).toBe("failed");
    }
    expect(unconfirmedWritesVar()).toEqual([]);
  });

  it("not a mutation that writes nothing to the ledger, or a read", async () => {
    for (const name of [
      "ParseReceipt",
      "ParseReceiptWithCurrency",
      "StarDiscoveryLedger",
      "UnstarDiscoveryLedger",
    ]) {
      await write(LOST, { name });
    }
    await write(LOST, { name: "UpdateProfile", ledgerId: null });
    expect(unconfirmedWritesVar()).toEqual([]);
  });

  // w23-routine/566: it names no ledger, and the drawer did not list the new one.
  it("a creation, for the list of ledgers and for no ledger in it", async () => {
    for (const name of [
      "CreateLedger",
      "CreateLedgerInCurrency",
      "CreateLedgerOnce",
    ]) {
      const create = { name, ledgerId: null, entry: "books" };
      await write(coded("CONFLICT"), create);
      expect(settledBy(NEW_LEDGER)).toBe(null);
      await write(LOST, create);
      expect(settledBy(NEW_LEDGER)).toBe(START + 90_000);
      expect(settledBy()).toBe(null);
      expect(ledgerSettledBy(unconfirmedWritesVar(), null)).toBe(null);
      await write(SAVED, create);
      expect(settledBy(NEW_LEDGER)).toBe(null);
    }
  });

  it("until the same write, sent again, succeeds", async () => {
    await write(LOST);
    await write(LOST, { entry: "tea" });
    now += 1_000;
    await write(LOST);
    expect(unconfirmedWritesVar().length).toBe(2);
    expect(settledBy()).toBe(START + 91_000);

    // Neither another write's success nor a refusal says where this one is.
    await write(SAVED, { entry: "bread" });
    await write(SAVED, { ledgerId: "me/other" });
    await write(coded("FORBIDDEN"));
    expect(unconfirmedWritesVar().length).toBe(2);

    await write(SAVED);
    expect(settledBy()).toBe(START + 90_000);
    await write(SAVED, { entry: "tea" });
    expect(settledBy()).toBe(null);
  });
});

describe("reading until an unconfirmed write is settled", () => {
  /** Reads for `me/books`; `answers` says how each query of a read ends. */
  function reading(answers: () => boolean[] = () => [true, true]) {
    const at: number[] = [];
    const stop = readUntilSettled({
      ledgerId: "me/books",
      settledBy: settledBy()!,
      read: async () => {
        at.push((now - START) / 1_000);
        return answers();
      },
    });
    return { at, stop };
  }

  it("reads at once, less and less often, and ends after the last moment", async () => {
    await write(LOST);
    const { at } = reading();
    await settle();
    expect(at).toEqual([0]);
    await pass(89_999);
    expect(at).toEqual([0, 5, 15, 35, 75]);
    // Each of those was answered, and the write could still land.
    expect(settledBy()).toBe(START + 90_000);
    await pass(600_000);
    expect(at).toEqual([0, 5, 15, 35, 75, 90]);
    expect(settledBy()).toBe(null);
  });

  it("reads once for a screen opened after that moment", async () => {
    await write(LOST);
    now += 3_600_000;
    const { at } = reading();
    await settle();
    await pass(600_000);
    expect(at).toEqual([3_600]);
    expect(settledBy()).toBe(null);
  });

  it("does not repeat a read that failed, and keeps the write noted", async () => {
    for (const answer of [[false, false], []]) {
      unconfirmedWritesVar([]);
      now = START;
      await write(LOST);
      const { at } = reading(() => answer);
      await settle();
      await pass(600_000);
      expect(at).toEqual([0]);
      expect(settledBy()).toBe(START + 90_000);
    }
  });

  it("only reads at the end while one of the queries fails", async () => {
    await write(LOST);
    const { at } = reading(() => [true, false]);
    await settle();
    await pass(600_000);
    expect(at).toEqual([0, 90]);
    expect(settledBy()).toBe(null);
  });

  it("keeps the write noted when the last read fails altogether", async () => {
    await write(LOST);
    now += 90_000;
    reading(() => [false, false]);
    await settle();
    expect(settledBy()).toBe(START + 90_000);
  });

  it("forgets only this ledger's writes, and none sent since", async () => {
    await write(LOST);
    await write(LOST, { ledgerId: "me/other" });
    now += 90_000;
    reading(() => {
      void write(LOST, { entry: "tea" });
      return [true];
    });
    await settle();
    expect(settledBy()).toBe(START + 180_000);
    expect(settledBy("me/other")).toBe(START + 90_000);
    expect(unconfirmedWritesVar().length).toBe(2);
  });

  it("stops when the screen or the ledger changes, also during a read", async () => {
    await write(LOST);
    const waiting = reading();
    await settle();
    waiting.stop();
    const inFlight = reading();
    inFlight.stop();
    await settle();
    await pass(600_000);
    expect(waiting.at).toEqual([0]);
    expect(inFlight.at).toEqual([0]);
  });
});

describe("the list after a save whose answer was lost", () => {
  const JOURNAL = gql`
    query Journal($ledgerId: JSON) {
      journal(ledgerId: $ledgerId)
    }
  `;

  /** The list on screen, over a server that is written to by hand. */
  async function openList() {
    const server = { entries: ["lunch"], online: true, reads: 0 };
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      defaultOptions: APOLLO_DEFAULT_OPTIONS,
      link: new ApolloLink(
        () =>
          new Observable((observer) => {
            server.reads += 1;
            if (!server.online) {
              observer.error(new TypeError("Network request failed"));
              return;
            }
            observer.next({ data: { journal: [...server.entries] } });
            observer.complete();
          }),
      ),
    });
    const seen: unknown[] = [];
    const list = client.watchQuery({
      query: JOURNAL,
      variables: { ledgerId: "me/books" },
    });
    // A failed read ends a subscription; `useQuery` starts another.
    const show = (): unknown =>
      list.subscribe({
        next: ({ data }) => seen.push(data?.journal),
        error: () => {
          list.resetLastResults();
          show();
        },
      });
    show();
    await settle();
    const back = () =>
      readUntilSettled({
        ledgerId: "me/books",
        settledBy: settledBy()!,
        read: () => refreshOnForeground(client, () => undefined),
      });
    const cached = () =>
      client.readQuery({
        query: JOURNAL,
        variables: { ledgerId: "me/books" },
      })?.journal;
    const tabRefresh = () => refreshOnForeground(client, () => undefined);
    return { server, seen, back, cached, tabRefresh };
  }

  it("shows an entry the server had saved with the first read", async () => {
    const { server, seen, back } = await openList();
    server.entries.push("coffee");
    await write(LOST);
    back();
    await settle();
    expect(seen[seen.length - 1]).toEqual(["lunch", "coffee"]);
  });

  it("shows one that lands only after the user is back", async () => {
    const { server, seen, back } = await openList();
    await write(LOST);
    back();
    await settle();
    expect(seen[seen.length - 1]).toEqual(["lunch"]);
    await pass(60_000);
    server.entries.push("coffee");
    await pass(30_000);
    expect(seen[seen.length - 1]).toEqual(["lunch", "coffee"]);
    const { reads } = server;
    await pass(600_000);
    expect(server.reads).toBe(reads);
  });

  it("shares the refresh a tab sends as it gets focus", async () => {
    const { server, back, tabRefresh } = await openList();
    await write(LOST);
    const { reads } = server;
    void tabRefresh();
    back();
    await settle();
    expect(server.reads).toBe(reads + 1);
  });

  it("keeps its rows offline, and reads again on the next screen", async () => {
    const { server, back, cached } = await openList();
    server.entries.push("coffee");
    server.online = false;
    await write(LOST);
    const leave = back();
    await settle();
    await pass(30_000);
    expect(cached()).toEqual(["lunch"]);
    expect(server.reads).toBe(2);
    leave();
    server.online = true;
    back();
    await settle();
    expect(cached()).toEqual(["lunch", "coffee"]);
  });
});

describe("where the app reads for an unconfirmed write", () => {
  const file = (...parts: string[]) =>
    fs.readFileSync(path.join(__dirname, "..", "..", "..", "..", ...parts), {
      encoding: "utf8",
    });

  /** Renders the real component once and runs its effects. */
  function render({
    ledgerId = "me/books" as string | null,
    pathname = "/transactions",
    draft = false,
    // Whether the read of the ledgers fails, with none to show in its place.
    listFails = false,
  } = {}) {
    const effects: { run: () => unknown; deps: unknown[] }[] = [];
    const calls = { refreshes: 0, revision: 0 };
    const lists: number[] = [];
    const directory = {
      revalidate: async () => {
        lists.push((now - START) / 1_000);
        if (listFails) throw new Error("offline");
        return true;
      },
    };
    const client = {};
    const ledgerVar = () => ledgerId;
    const ledgerRevisionVar = (next?: number) =>
      next === undefined ? calls.revision : (calls.revision = next);
    const modules: Record<string, unknown> = {
      react: {
        useEffect: (run: () => unknown, deps: unknown[]) => {
          effects.push({ run, deps });
        },
      },
      "@apollo/client": {
        useApolloClient: () => client,
        useReactiveVar: (read: () => unknown) => read(),
      },
      "expo-router": { usePathname: () => pathname },
      "@/common/apollo/invalidate-ledger": { ledgerRevisionVar },
      "@/common/apollo/refresh-on-foreground": {
        refreshOnForeground: async (used: unknown, bump: () => void) => {
          expect(used).toBe(client);
          calls.refreshes += 1;
          bump();
          return [true];
        },
      },
      "@/common/apollo/unconfirmed-writes": {
        ledgerSettledBy,
        NEW_LEDGER,
        readUntilSettled,
        unconfirmedWritesVar,
      },
      "@/common/ledger-directory/ledger-directory-provider": {
        useOptionalLedgerDirectory: () => directory,
      },
      "@/common/unsaved-edits-guard": { hasUnsavedEdits: () => draft },
      "@/common/vars/ledger": { ledgerVar },
    };
    const exports: Record<string, any> = {};
    vm.runInNewContext(
      ts.transpileModule(
        file("src", "common", "apollo", "unconfirmed-write-refresh.tsx"),
        { compilerOptions: { module: ts.ModuleKind.CommonJS } },
      ).outputText,
      {
        exports,
        require: (id: string) => {
          if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
          return modules[id];
        },
      },
    );
    expect(exports.UnconfirmedWriteRefresh()).toBe(null);
    const [stop] = effects.map(({ run }) => run());
    const [deps, listDeps] = effects.map((effect) => effect.deps);
    return { calls, deps, stop, lists, listDeps };
  }

  it("the selected ledger's screens, and the readers of its revision", async () => {
    await write(LOST);
    const { calls } = render();
    await settle();
    expect(calls).toEqual({ refreshes: 1, revision: 1 });
  });

  it("nowhere without one, on another ledger, or signed out", async () => {
    const none = render();
    await write(LOST);
    const other = render({ ledgerId: "me/other" });
    const signedOut = render({ ledgerId: null });
    await settle();
    await pass(600_000);
    for (const { calls } of [none, other, signedOut]) {
      expect(calls.refreshes).toBe(0);
    }
  });

  it("not under a form that still holds its draft", async () => {
    await write(LOST);
    const { calls } = render({ draft: true });
    await settle();
    expect(calls.refreshes).toBe(0);
    expect(settledBy()).toBe(START + 90_000);
  });

  it("afresh on each screen, ledger and unconfirmed write", async () => {
    await write(LOST);
    const list = render();
    const home = render({ pathname: "/" });
    now += 1_000;
    await write(LOST, { entry: "tea" });
    const again = render();
    const same = render();
    expect(list.deps.length).toBe(4);
    const changed = (a: unknown[], b: unknown[]) =>
      a.filter((value, i) => i > 0 && value !== b[i]).length;
    expect(changed(list.deps, home.deps)).toBe(1);
    expect(changed(list.deps, again.deps)).toBe(1);
    expect(changed(again.deps, same.deps)).toBe(0);
    expect(typeof list.stop).toBe("function");
  });

  const lostCreate = () =>
    write(LOST, { name: "CreateLedgerOnce", ledgerId: null, entry: "books" });

  it("the list of ledgers for a creation, also under its own form", async () => {
    await lostCreate();
    const { calls, lists } = render({ draft: true });
    await settle();
    expect(lists).toEqual([0]);
    await pass(600_000);
    expect(lists).toEqual([0, 5, 15, 35, 75, 90]);
    expect(settledBy(NEW_LEDGER)).toBe(null);
    expect(calls.refreshes).toBe(0);
  });

  it("that list again on the next screen, after one read offline", async () => {
    await lostCreate();
    const form = render({ listFails: true });
    await pass(600_000);
    expect(form.lists).toEqual([0]);
    const home = render({ pathname: "/" });
    await settle();
    expect(home.lists).toEqual([600]);
    expect(home.listDeps[2]).not.toBe(form.listDeps[2]);
  });

  it("not that list for a write to a ledger in it", async () => {
    await write(LOST);
    const { lists } = render();
    await pass(600_000);
    expect(lists).toEqual([]);
  });

  it("is mounted beside the stack, and starts clean for the next session", () => {
    const flat = (source: string) => source.replace(/\s+/g, "");
    expect(
      flat(file("app", "(app)", "_layout.tsx")).includes(
        "<UnconfirmedWriteRefresh/><Stack",
      ),
    ).toBe(true);
    expect(
      flat(file("src", "common", "server-url-actions.ts")).includes(
        "unconfirmedWritesVar([]);awaitteardownSessionCaches(",
      ),
    ).toBe(true);
  });
});
