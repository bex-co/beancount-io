/**
 * w23-routine/556: Open Account, Add Budget and the budget delete waited for the
 * reads after an answered write for good when those got no answer. Runs the real
 * hooks and the real refresh on a real ApolloClient; the server, the clock and
 * React are stand-ins.
 */
import path from "path";
import {
  ApolloClient,
  ApolloLink,
  gql,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import {
  editorLockModules,
  load,
  mount,
  pass,
  react,
  reset,
  SRC,
  stub,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { invalidateLedgerData } from "../../apollo/invalidate-ledger";
import {
  createEntrySourceWrite,
  isEntrySourceUnsettled,
} from "../../entry-source-write";
import * as errorCodes from "../../graphql-error-codes";
import * as requestId from "../../request-id";
import * as singleFlight from "../../single-flight";
import { classifyStaleDelete } from "../../../screens/transaction-detail-screen/delete-transaction";

const BOOKS = "alice/books";
const LIST = gql`
  {
    getLedgerErrors
  }
`;

type Answer = { rows: string } | { error: Error };

/** Both hooks on one ledger, with its list on screen. */
async function open() {
  reset();
  const at = { here: true, ledger: BOOKS };
  const toasts: { message: string; type: string }[] = [];
  /** The writes sent, by request id. */
  const writes: string[] = [];
  /** Answers the oldest read that waits. */
  const waiting: ((answer: Answer) => void)[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      () =>
        new Observable((observer) => {
          waiting.push((answer) => {
            if ("error" in answer) return observer.error(answer.error);
            observer.next({ data: { getLedgerErrors: answer.rows } });
            observer.complete();
          });
        }),
    ),
  });
  let list = "";
  client.watchQuery({ query: LIST }).subscribe({
    next: ({ data }) => (list = data?.getLedgerErrors ?? list),
    error: () => undefined,
  });
  const answer = async (reply: Answer) => {
    waiting.shift()!(reply);
    await pass(0);
  };
  await pass(0);
  await answer({ rows: "before the write" });

  const modules: Record<string, unknown> = {
    ...editorLockModules,
    react,
    "@apollo/client": { useApolloClient: () => client },
    "@/common/apollo/invalidate-ledger": { invalidateLedgerData },
    "@/common/hooks/use-is-here": { useIsHere: () => () => at.here },
    "@/common/hooks/use-toast": {
      useToast: () => ({
        showToast: (toast: (typeof toasts)[number]) => toasts.push(toast),
      }),
    },
    "@/common/vars": { ledgerVar: () => at.ledger },
    "@/translations": { i18n: { t: (key: string) => key } },
    "@/common/single-flight": singleFlight,
    "@/common/ledger-refusal": { ledgerWriteFailureMessage: () => "refused" },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true }),
    },
    "@/common/entry-source-write": {
      isEntrySourceUnsettled,
      useEntrySourceWrite: () => react.useRef(createEntrySourceWrite()).current,
    },
    "@/screens/transaction-detail-screen/delete-transaction": {
      classifyStaleDelete,
    },
    "./graphql-error-codes": errorCodes,
    "./request-id": requestId,
  };
  const real = (file: string) =>
    load(path.join(SRC, file), modules, () => stub);
  modules["@/common/entry-write"] = real("common/entry-write.ts");
  modules["@/common/hooks/use-read-back"] = real(
    "common/hooks/use-read-back.ts",
  );

  let stale = false;
  modules["@/generated-graphql/graphql"] = {
    useBulkEntriesMutation: () => [
      async ({ variables }: any) => {
        writes.push(variables.requestId);
        return { data: { bulkEntries: { success: true } } };
      },
    ],
    useDeleteLedgerEntrySourceSliceMutation: () => [
      async ({ variables }: any) => {
        writes.push(variables.input.requestId);
        if (stale) {
          throw Object.assign(new Error("moved on"), {
            graphQLErrors: [{ extensions: { code: "CONFLICT" } }],
          });
        }
        return {};
      },
    ],
    GetLedgerEntryContextDocument: LIST,
  };
  // The read of the checksum, which comes before a delete, is answered.
  client.query = (async () => ({
    data: { getLedgerEntryContext: { sha256sum: "a" } },
  })) as unknown as typeof client.query;

  const { useSingleEntryWrite } = real(
    "common/hooks/use-single-entry-write.ts",
  );
  const { useDeleteBudgetEntry } = real(
    "screens/budget-screen/hooks/use-delete-budget-entry.ts",
  );
  const build = (entry: unknown) => entry;
  let form: any;
  let budget: any;
  mount(() => {
    form = useSingleEntryWrite(BOOKS, build);
    budget = useDeleteBudgetEntry(BOOKS);
  });
  await pass(0);

  const track = async (sent: Promise<any>) => {
    const press = { result: undefined as any };
    void sent.then((result) => (press.result = result));
    await pass(0);
    return press;
  };
  return {
    at,
    toasts,
    writes,
    answer,
    list: () => list,
    save: () => track(form.writeEntry({ account: "Assets:Wallet" })),
    remove: () => track(budget.deleteBudgetEntry("hash")),
    refuseDeletes: () => (stale = true),
    busy: () => form.loading || budget.deleting,
  };
}

const SAVED = { message: "savedListUpdating", type: "success", duration: 4000 };

for (const [name, write] of [
  ["a budget or an account saved", "save"],
  ["a budget entry deleted", "remove"],
] as const) {
  describe(`${name}, and the reads after it get no answer`, () => {
    it("ends the wait at the limit and says that it is saved", async () => {
      const app = await open();
      const press = await app[write]();
      expect(app.writes.length).toBe(1);
      await pass(9_900);
      expect([press.result, app.busy()]).toEqual([undefined, true]);
      expect(app.toasts).toEqual([]);

      await pass(200);
      expect(press.result).toEqual({ ok: true });
      expect(app.busy()).toBe(false);
      expect(app.toasts).toEqual([SAVED]);
      expect(app.list()).toBe("before the write");
    });

    it("shows what a late read brings", async () => {
      const app = await open();
      await app[write]();
      await pass(20_000);
      await app.answer({ rows: "after the write" });
      expect(app.list()).toBe("after the write");
    });

    it("says nothing over another screen or another ledger", async () => {
      for (const elsewhere of [{ here: false }, { ledger: "alice/other" }]) {
        const app = await open();
        const press = await app[write]();
        Object.assign(app.at, elsewhere);
        await pass(10_100);
        expect(press.result).toEqual({ ok: true });
        expect(app.toasts).toEqual([]);
      }
    });
  });

  describe(`${name}, and the reads after it end`, () => {
    for (const [how, reply] of [
      ["with an answer", { rows: "after the write" }],
      ["in a failure", { error: new Error("offline") }],
    ] as [string, Answer][]) {
      it(`goes on at once ${how}, with no message`, async () => {
        const app = await open();
        const press = await app[write]();
        await pass(4_000);
        expect(press.result).toBe(undefined);
        await app.answer(reply);
        expect(press.result).toEqual({ ok: true });
        await pass(20_000);
        expect(app.toasts).toEqual([]);
      });
    }
  });
}

describe("a second press", () => {
  it("writes nothing during the wait, and is a new save after it", async () => {
    const app = await open();
    await app.save();
    await pass(5_000);
    expect((await app.save()).result).toBe(null);
    expect(app.writes.length).toBe(1);

    await pass(5_100);
    await app.save();
    expect(app.writes.length).toBe(2);
    expect(app.writes[0] === app.writes[1]).toBe(false);
  });
});

describe("a budget delete refused because the entry changed elsewhere", () => {
  it("says so at the limit, when the refresh gets no answer", async () => {
    const app = await open();
    app.refuseDeletes();
    const press = await app.remove();
    await pass(9_900);
    expect(press.result).toBe(undefined);
    await pass(200);
    expect(press.result).toEqual({ ok: false, message: "budgetDeleteChanged" });
    expect(app.busy()).toBe(false);
    expect(app.toasts).toEqual([]);
  });
});
