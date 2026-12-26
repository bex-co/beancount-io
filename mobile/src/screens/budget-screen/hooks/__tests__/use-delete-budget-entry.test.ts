import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  createEntrySourceWrite,
  isEntrySourceUnsettled,
} from "../../../../common/entry-source-write";
import { waitForReadBack } from "../../../../common/settle-within";
import { classifyStaleDelete } from "../../../transaction-detail-screen/delete-transaction";

/**
 * w21/393: deleting a budget entry that changed elsewhere ended in a bare
 * "Failed to delete budget", and every retry failed the same way (its hash no
 * longer resolves). Runs the real hook with React and Apollo stubbed.
 */
const notFound = Object.assign(new Error("Ledger resource not found"), {
  graphQLErrors: [{ message: "x", extensions: { code: "NOT_FOUND" } }],
});
const unavailable = Object.assign(new Error("down"), {
  graphQLErrors: [
    { message: "x", extensions: { code: "SERVICE_UNAVAILABLE" } },
  ],
});

function load(
  query: () => Promise<unknown>,
  deleteSlice = async (_: any) => ({}),
) {
  const refreshed: string[] = [];
  const exports: Record<string, any> = {};
  const modules: Record<string, unknown> = {
    "@/translations": {
      i18n: { t: (key: string) => key },
    },
    "@/common/ledger-refusal": {
      ledgerWriteFailureMessage: () => null,
    },
    react: {
      useCallback: (fn: unknown) => fn,
      useRef: (current: unknown) => ({ current }),
      useState: (v: unknown) => [v, () => {}],
    },
    "@apollo/client": {
      useApolloClient: () => ({
        query,
      }),
    },
    "@/generated-graphql/graphql": {
      GetLedgerEntryContextDocument: {},
      useDeleteLedgerEntrySourceSliceMutation: () => [deleteSlice],
    },
    "@/common/apollo/invalidate-ledger": {
      invalidateLedgerData: async (_client: unknown, scope: string) => {
        refreshed.push(scope);
      },
    },
    "@/common/hooks/use-read-back": {
      useReadBack: () => async () => {
        refreshed.push("entries");
      },
    },
    "@/common/settle-within": { waitForReadBack },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true }),
    },
    "@/common/entry-source-write": {
      isEntrySourceUnsettled,
      useEntrySourceWrite: () => createEntrySourceWrite(),
    },
    "@/screens/transaction-detail-screen/delete-transaction": {
      classifyStaleDelete,
    },
    "@/screens/budget-screen/hooks/use-budget-groups": {},
  };
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(
        path.join(__dirname, "../use-delete-budget-entry.ts"),
        "utf8",
      ),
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
  const { deleteBudgetEntry } = exports.useDeleteBudgetEntry("alice/books");
  return { deleteBudgetEntry, refreshed };
}

function run(error: unknown) {
  const { deleteBudgetEntry, refreshed } = load(async () => {
    throw error;
  });
  return deleteBudgetEntry("hash-1").then((result: unknown) => ({
    result: JSON.parse(JSON.stringify(result)),
    refreshed,
  }));
}

describe("deleting a budget entry that changed elsewhere", () => {
  it("refreshes the history and says the entry changed", async () => {
    const { result, refreshed } = await run(notFound);
    expect(result).toEqual({ ok: false, message: "budgetDeleteChanged" });
    expect(refreshed).toEqual(["entries"]);
  });

  it("treats a conflict the same way", async () => {
    const { result, refreshed } = await run(
      new Error("sha does not match [given: a, expected: b]"),
    );
    expect(result.message).toBe("budgetDeleteChanged");
    expect(refreshed).toEqual(["entries"]);
  });

  it("leaves any other failure to the generic message, with no refresh", async () => {
    const { result, refreshed } = await run(unavailable);
    expect(result).toEqual({ ok: false, message: null });
    expect(refreshed).toEqual([]);
  });
});

describe("deleting a budget entry again after its answer was lost", () => {
  /** Reads find `texts` in turn; the answers of the first `lost` deletes are. */
  function ledger(texts: string[], lost: number, code?: string) {
    const sent: { sha256sum: string; requestId: string }[] = [];
    const { deleteBudgetEntry } = load(
      async () => {
        const sha256sum = texts.shift();
        if (!sha256sum) throw notFound;
        return { data: { getLedgerEntryContext: { sha256sum } } };
      },
      async ({ variables: { input } }) => {
        sent.push(input);
        if (sent.length <= lost) {
          throw code
            ? Object.assign(new Error(code), {
                graphQLErrors: [{ extensions: { code } }],
              })
            : new Error("Network request failed");
        }
        return {};
      },
    );
    return { sent, remove: () => deleteBudgetEntry("hash-1") };
  }

  it("sends the same delete, though the entry is no longer there to read", async () => {
    const { sent, remove } = ledger(["abc"], 1);
    expect((await remove()).ok).toBe(false);
    expect((await remove()).ok).toBe(true);
    expect(sent[1]).toEqual(sent[0]);
    expect([sent[0].sha256sum, typeof sent[0].requestId]).toEqual([
      "abc",
      "string",
    ]);
  });

  it("sends a new one once the first is settled", async () => {
    const done = ledger(["abc", "abc"], 0);
    await done.remove();
    await done.remove();
    expect(done.sent[1].requestId === done.sent[0].requestId).toBe(false);

    // Changed elsewhere: the next one is of the text it has now.
    const changed = ledger(["abc", "def"], 1, "CONFLICT");
    await changed.remove();
    await changed.remove();
    expect(changed.sent.map(({ sha256sum }) => sha256sum)).toEqual([
      "abc",
      "def",
    ]);
  });
});
