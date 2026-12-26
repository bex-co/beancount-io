import fs from "fs";
import path from "path";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  gql,
  type FetchResult,
} from "@apollo/client";
import { Kind, parse, type OperationDefinitionNode } from "graphql";
import { isUnsupportedDocumentError } from "../../graphql-unsupported";
import { isConflictFailure } from "../../ledger-conflict";
import {
  isAuthTeardownError,
  ledgerWriteFailureMessage,
} from "../../ledger-refusal";
import {
  unconfirmedWriteLink,
  unconfirmedWritesVar,
} from "../unconfirmed-writes";
import { LONGEST_WRITE_MS, tokenInTime, writeLimitLink } from "../write-limit";

/**
 * w23-routine/552: a save whose answer never came held the form for good.
 *
 * Runs the real links on a real ApolloClient; only the server and the clock are
 * stand-ins. Relative requires: the jest-lite runner has no `@/` alias for
 * value imports.
 */

const START = 1_000_000;
const real = {
  now: Date.now,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
};
let now = START;
let intervals: { at: number; every: number; run: () => void }[] = [];

beforeEach(() => {
  now = START;
  intervals = [];
  unconfirmedWritesVar([]);
  Date.now = () => now;
  globalThis.setInterval = ((run: () => void, every: number) => {
    const interval = { at: now + every, every, run };
    intervals.push(interval);
    return interval;
  }) as unknown as typeof setInterval;
  globalThis.clearInterval = ((interval: unknown) => {
    intervals = intervals.filter((other) => other !== interval);
  }) as typeof clearInterval;
});

afterEach(() => {
  Date.now = real.now;
  globalThis.setInterval = real.setInterval;
  globalThis.clearInterval = real.clearInterval;
});

/** Lets every promise that can settle do so. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

/** Lets `seconds` pass with the app open. */
async function pass(seconds: number) {
  const end = now + seconds * 1_000;
  for (;;) {
    const due = intervals
      .filter(({ at }) => at <= end)
      .sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    now = due.at;
    due.at += due.every;
    due.run();
    await settle();
  }
  now = end;
}

/** iOS suspends the app, and runs what fell due the moment it is back. */
async function away(seconds: number) {
  now += seconds * 1_000;
  for (const due of intervals.filter(({ at }) => at <= now)) {
    due.at = now + due.every;
    due.run();
  }
  await settle();
}

const WRITE = `mutation addEntries($ledgerId: String!) { write(ledgerId: $ledgerId) }`;

/** Sends `document` to a server that answers only when told to. */
function send(document = WRITE, variables: object = { ledgerId: "me/books" }) {
  const sent = {
    outcome: "waiting",
    error: null as unknown,
    dropped: false,
    answer: async (_result: FetchResult) => undefined as void,
  };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      unconfirmedWriteLink,
      writeLimitLink,
      new ApolloLink(
        () =>
          new Observable((observer) => {
            sent.answer = async (result) => {
              observer.next(result);
              observer.complete();
              await settle();
            };
            return () => {
              sent.dropped = sent.outcome === "waiting";
            };
          }),
      ),
    ]),
  });
  const query = gql(document);
  const { operation } = query.definitions[0] as OperationDefinitionNode;
  const request: Promise<unknown> =
    operation === "mutation"
      ? client.mutate({ mutation: query, variables })
      : client.query({ query, variables });
  request.then(
    () => (sent.outcome = "saved"),
    (error: unknown) => {
      sent.outcome = "failed";
      sent.error = error;
    },
  );
  return sent;
}

const SAVED = { data: { write: true } };
const i18n = { t: (key: string) => key };

describe("a write that gets no answer", () => {
  it("ends as not confirmed, after the gateway's own limit", async () => {
    const sent = send();
    await pass(95);
    // The gateway gives its answer after 90 seconds at the latest.
    expect(sent.outcome).toBe("waiting");
    await pass(10);
    expect(sent.outcome).toBe("failed");
    expect(ledgerWriteFailureMessage(sent.error, i18n)).toBe(
      "ledgerWriteUnconfirmed",
    );
    expect(
      ledgerWriteFailureMessage(sent.error, i18n, undefined, "delete"),
    ).toBe("ledgerDeleteUnconfirmed");
    expect(unconfirmedWritesVar().map(({ ledgerId }) => ledgerId)).toEqual([
      "me/books",
    ]);
  });

  it("is not taken for a sign-out, a conflict or an older server", async () => {
    const sent = send();
    await pass(105);
    expect(isAuthTeardownError(sent.error)).toBe(false);
    expect(isConflictFailure(sent.error)).toBe(false);
    expect(isUnsupportedDocumentError(sent.error)).toBe(false);
  });

  it("takes an answer that comes after 80 seconds", async () => {
    const sent = send();
    await pass(80);
    await sent.answer(SAVED);
    expect(sent.outcome).toBe("saved");
    // Nothing is left to run out later.
    expect(intervals).toEqual([]);
    expect(unconfirmedWritesVar()).toEqual([]);
  });

  it("drops the request, so a later answer changes nothing", async () => {
    const sent = send();
    await pass(105);
    expect(sent.dropped).toBe(true);
    await sent.answer(SAVED);
    expect(sent.outcome).toBe("failed");
    expect(unconfirmedWritesVar().length).toBe(1);
    expect(intervals).toEqual([]);
  });
});

describe("a write while the app is in the background", () => {
  it("takes the answer that comes in as the app is back", async () => {
    const sent = send();
    await pass(10);
    await away(600);
    expect(sent.outcome).toBe("waiting");
    await pass(1);
    await sent.answer(SAVED);
    expect(sent.outcome).toBe("saved");
  });

  it("ends a few seconds after the return without one", async () => {
    const sent = send();
    await pass(10);
    await away(600);
    await pass(5);
    expect(sent.outcome).toBe("failed");
  });

  it("leaves those seconds also when the limit passes right after", async () => {
    const sent = send();
    await pass(10);
    await away(89);
    await pass(4);
    expect(sent.outcome).toBe("waiting");
    await pass(1);
    expect(sent.outcome).toBe("failed");
  });

  it("counts the time away", async () => {
    const sent = send();
    await pass(10);
    await away(40);
    await pass(45);
    expect(sent.outcome).toBe("waiting");
    await pass(10);
    expect(sent.outcome).toBe("failed");
  });
});

describe("which operations have a limit", () => {
  const queries = path.join(__dirname, "..", "..", "graphql", "queries");
  const operations = fs
    .readdirSync(queries)
    .filter((file) => file.endsWith(".graphql"))
    .flatMap(
      (file) =>
        parse(fs.readFileSync(path.join(queries, file), "utf8")).definitions,
    )
    .filter(
      (definition): definition is OperationDefinitionNode =>
        definition.kind === Kind.OPERATION_DEFINITION,
    );

  /** Whether the app stops waiting for `operation` within an hour. */
  async function ends(operation: OperationDefinitionNode) {
    const name = operation.name!.value;
    const named = (operation.variableDefinitions ?? []).some(
      ({ variable }) => variable.name.value === "ledgerId",
    );
    const sent = send(
      named
        ? `${operation.operation} ${name}($ledgerId: String!) { x(ledgerId: $ledgerId) }`
        : `${operation.operation} ${name} { x }`,
      named ? { ledgerId: "me/books" } : {},
    );
    await pass(3_600);
    return sent.outcome === "failed";
  }

  // A new mutation has to be put in one of the two lists: does a form wait for
  // it, and is "not confirmed" the right word when it takes this long?
  it("every ledger write, and the two other forms that hold Back", async () => {
    const limited: string[] = [];
    const unlimited: string[] = [];
    for (const operation of operations) {
      if (operation.operation !== "mutation") continue;
      const list = (await ends(operation)) ? limited : unlimited;
      list.push(operation.name!.value);
    }
    expect(limited.sort()).toEqual([
      "BulkEntries",
      "CreateLedger",
      "CreateLedgerInCurrency",
      "UpdateProfile",
      "UpdateUsername",
      "addEntries",
      "createLedgerFile",
      "deleteLedgerEntrySourceSlice",
      "deleteLedgerFile",
      "updateLedgerEntrySourceSlice",
      "updateLedgerFile",
    ]);
    expect(unlimited.sort()).toEqual([
      "ConfirmStorePurchase",
      "GenerateTempAssetUploadUrl",
      "Logout",
      "ParseReceipt",
      "ParseReceiptWithCurrency",
      "StarDiscoveryLedger",
      "UnstarDiscoveryLedger",
      "deleteAccount",
    ]);
  });

  it("no read", async () => {
    const reads = operations.filter(({ operation }) => operation === "query");
    expect(reads.length > 10).toBe(true);
    for (const read of reads) expect(await ends(read)).toBe(false);
  });
});

describe("a write that waits for a new token", () => {
  const request = { query: gql(WRITE), variables: { ledgerId: "me/books" } };

  it("stops waiting, and says that nothing was saved", async () => {
    let error: unknown = null;
    tokenInTime(request, new Promise(() => {})).catch((caught: unknown) => {
      error = caught;
    });
    await pass(25);
    expect(error).toBe(null);
    await pass(10);
    expect(ledgerWriteFailureMessage(error, i18n)).toBe("ledgerWriteOffline");
    expect(isAuthTeardownError(error)).toBe(false);
    expect(intervals).toEqual([]);
  });

  it("takes a slow one, and passes a refusal on", async () => {
    let arrive: (token: string) => void = () => undefined;
    const slow = tokenInTime(
      request,
      new Promise<string>((resolve) => (arrive = resolve)),
    );
    await pass(25);
    arrive("token");
    expect(await slow).toBe("token");
    const refused = new Error("refused");
    expect(
      await tokenInTime(request, Promise.reject(refused)).catch(
        (error: unknown) => error,
      ),
    ).toBe(refused);
    await settle();
    expect(intervals).toEqual([]);
  });

  it("takes no longer with the write than LONGEST_WRITE_MS", async () => {
    // A token, and another after the server refused that one.
    for (let i = 0; i < 2; i += 1) {
      let refreshing = true;
      tokenInTime(request, new Promise(() => {})).catch(() => {
        refreshing = false;
      });
      while (refreshing) await pass(1);
    }
    const sent = send();
    while (sent.outcome === "waiting") await pass(1);
    expect(now - START <= LONGEST_WRITE_MS).toBe(true);
  });

  it("a read waits as before", async () => {
    let settled = false;
    const read = {
      query: gql`
        query GetLedger {
          x
        }
      `,
      variables: {},
    };
    void tokenInTime(read, new Promise(() => {})).finally(() => {
      settled = true;
    });
    await pass(3_600);
    expect(settled).toBe(false);
  });
});
