import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  ApolloClient,
  ApolloError,
  ApolloLink,
  InMemoryCache,
  Observable,
  gql,
} from "@apollo/client";
import { GraphQLError } from "graphql";
import {
  EntryWriteMaybeSavedError,
  fingerprint,
  isEntryWriteInProgress,
  sendEntryWrite,
} from "../entry-write";
import {
  unconfirmedWriteLink,
  unconfirmedWritesVar,
} from "../apollo/unconfirmed-writes";
import { graphQLErrorExtensions } from "../graphql-error-codes";
import { fnv1a32, newRequestId } from "../request-id";
import { ledgerWriteFailureMessage } from "../ledger-refusal";

/** Retry-safe entry writes (w3-routine/m61). */
const inProgress = () =>
  new ApolloError({
    graphQLErrors: [
      new GraphQLError(
        "Entry write conflict: A write with this requestId is still in progress",
        {
          extensions: {
            code: "CONFLICT",
            resource: "Entry write",
            requestInProgress: true,
          },
        },
      ),
    ],
  });
const otherConflict = () =>
  new ApolloError({
    graphQLErrors: [
      new GraphQLError("File conflict", {
        extensions: { code: "CONFLICT", resource: "File" },
      }),
    ],
  });

function recorder() {
  const waits: number[] = [];
  return { waits, wait: async (ms: number) => void waits.push(ms) };
}

describe("sendEntryWrite", () => {
  it("retries an in-progress write with backoff and returns its result", async () => {
    let calls = 0;
    const { waits, wait } = recorder();
    const result = await sendEntryWrite(async () => {
      calls += 1;
      if (calls < 3) throw inProgress();
      return "saved";
    }, wait);

    expect(result).toBe("saved");
    expect(calls).toBe(3);
    expect(waits).toEqual([1000, 2000]);
  });

  it("gives up after bounded retries, so the screen never spins on", async () => {
    let calls = 0;
    const { wait } = recorder();
    let caught: unknown;
    try {
      await sendEntryWrite(async () => {
        calls += 1;
        throw inProgress();
      }, wait);
    } catch (error) {
      caught = error;
    }

    expect(caught instanceof EntryWriteMaybeSavedError).toBe(true);
    expect(calls).toBe(4);
  });

  it("passes any other failure through on the first attempt", async () => {
    const refused = otherConflict();
    let calls = 0;
    let caught: unknown;
    try {
      await sendEntryWrite(async () => {
        calls += 1;
        throw refused;
      }, recorder().wait);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBe(refused);
    expect(calls).toBe(1);
    expect(isEntryWriteInProgress(refused)).toBe(false);
    expect(graphQLErrorExtensions(inProgress())[0]?.resource).toBe(
      "Entry write",
    );
  });

  it("reports a write that may have landed as unconfirmed, never as failed", () => {
    const i18n = { t: (key: string) => key };
    expect(
      ledgerWriteFailureMessage(new EntryWriteMaybeSavedError(), i18n),
    ).toBe("ledgerWriteUnconfirmed");
  });
});

describe("fingerprint", () => {
  it("is stable for the same content and differs for changed content", () => {
    const rent = { entries: [{ amount: "2000.00" }] };
    expect(fingerprint(rent)).toBe(
      fingerprint({ entries: [{ amount: "2000.00" }] }),
    );
    expect(
      fingerprint(rent) === fingerprint({ entries: [{ amount: "2100.00" }] }),
    ).toBe(false);
  });
});

/** The real hook, with React and Apollo stubbed, as use-single-entry-write.test does. */
function loadHook(refreshed: Promise<void> = Promise.resolve()) {
  const invalidations: string[] = [];
  const exports: Record<string, any> = {};
  const modules: Record<string, unknown> = {
    react: {
      useCallback: (fn: unknown) => fn,
      useRef: (initial: unknown) => ({ current: initial }),
      useMemo: (fn: () => unknown) => fn(),
    },
    "@apollo/client": { useApolloClient: () => ({}) },
    "./apollo/invalidate-ledger": {
      invalidateLedgerData: (_client: unknown, scope: string) => {
        invalidations.push(scope);
        return refreshed;
      },
    },
    "./graphql-error-codes": { graphQLErrorExtensions },
    "./request-id": { fnv1a32, newRequestId },
  };
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "..", "entry-write.ts"), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText,
    {
      exports,
      // Retries wait no real time here.
      setTimeout: (fn: () => void) => fn(),
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
        return modules[id];
      },
    },
  );
  return { hook: exports.useEntryWrite(), invalidations };
}

describe("useEntryWrite", () => {
  const rent = { ledgerId: "alice/books", entries: [{ amount: "2000.00" }] };

  it("names a resend of the same entry with the same id and an edit with a new one", () => {
    const { hook } = loadHook();
    const first = hook.withRequestId(rent).requestId;

    expect(hook.withRequestId(rent).requestId).toBe(first);
    expect(
      hook.withRequestId({ ...rent, entries: [{ amount: "2100.00" }] })
        .requestId === first,
    ).toBe(false);
    expect(first.length <= 200).toBe(true);
  });

  it("starts a new id after a save, so a second identical entry is its own write", async () => {
    const { hook } = loadHook();
    const first = hook.withRequestId(rent).requestId;

    await hook.send(async () => "saved");

    expect(hook.withRequestId(rent).requestId === first).toBe(false);
  });

  it("keeps the id after a refusal, so resending the unchanged entry is a retry", async () => {
    const { hook, invalidations } = loadHook();
    const first = hook.withRequestId(rent).requestId;

    try {
      await hook.send(async () => {
        throw otherConflict();
      });
    } catch {
      // Refused; the screen shows it.
    }

    expect(hook.withRequestId(rent).requestId).toBe(first);
    expect(invalidations).toEqual([]);
  });

  it("refreshes the ledger's data and reports maybe-saved when the write never finishes", async () => {
    // Without waiting for the refresh, whose reads may get no answer either.
    const { hook, invalidations } = loadHook(new Promise(() => {}));
    let calls = 0;
    let caught: unknown;
    try {
      await hook.send(async () => {
        calls += 1;
        throw inProgress();
      });
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).name).toBe("EntryWriteMaybeSavedError");
    expect(calls).toBe(4);
    expect(invalidations).toEqual(["entries"]);
  });

  it("keeps the id of a save that may still land, so the next Done cannot write it twice (w23-routine/553)", async () => {
    const { hook } = loadHook();
    const sent: string[] = [];
    const save = (answer: () => Promise<unknown>) =>
      hook.send(() => {
        sent.push(hook.withRequestId(rent).requestId);
        return answer();
      });
    try {
      await save(async () => {
        throw inProgress();
      });
    } catch {
      // Still being written after every retry; the screen says so.
    }

    // Under an id of its own, the edited entry was written beside this one
    // (w31-routine/785).
    const edited = { ...rent, entries: [{ amount: "2100.00" }] };
    expect(sent.includes(hook.withRequestId(edited).requestId)).toBe(true);

    await save(async () => "saved");
    expect(sent.length).toBe(5);
    expect(new Set(sent).size).toBe(1);
    expect(sent.includes(hook.withRequestId(rent).requestId)).toBe(false);
  });

  it("says that an earlier save may be there when the server has the id with other content (w31-routine/785)", async () => {
    const { hook, invalidations } = loadHook();
    let caught: unknown;
    try {
      await hook.send(async () => {
        throw new ApolloError({
          graphQLErrors: [
            new GraphQLError("requestId was already used", {
              extensions: { code: "VALIDATION_FAILED", field: "requestId" },
            }),
          ],
        });
      });
    } catch (error) {
      caught = error;
    }

    expect((caught as Error).name).toBe("EarlierSaveError");
    // The list may still be the one from before that save.
    expect(invalidations).toEqual(["entries"]);
  });

  it("ends the reads for an unconfirmed save once a later Done saves it (w23-routine/550)", async () => {
    const { hook } = loadHook();
    const answers = [...Array(4).fill({ errors: inProgress().graphQLErrors })];
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: unconfirmedWriteLink.concat(
        new ApolloLink(() =>
          Observable.of(answers.shift() ?? { data: { addEntries: true } }),
        ),
      ),
    });
    const done = () =>
      hook.send(() =>
        client.mutate({
          mutation: gql`
            mutation addEntries($ledgerId: JSON, $requestId: String) {
              addEntries(ledgerId: $ledgerId, requestId: $requestId)
            }
          `,
          variables: hook.withRequestId({ ledgerId: "alice/books" }),
        }),
      );
    unconfirmedWritesVar([]);
    try {
      await done();
    } catch {
      // Still being written after every retry.
    }
    expect(unconfirmedWritesVar().length).toBe(1);

    await done();
    expect(unconfirmedWritesVar()).toEqual([]);
    client.stop();
  });
});
