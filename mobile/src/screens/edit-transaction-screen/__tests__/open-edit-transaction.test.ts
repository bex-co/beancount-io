import { openEditTransaction } from "../open-edit-transaction";
import type { EditTransactionParams } from "../open-edit-transaction";

const PARAMS: EditTransactionParams = {
  entryHash: "hash-xyz",
  ledgerId: "ledger-1",
};

describe("openEditTransaction", () => {
  it("calls router.push with /edit-transaction pathname and entryHash/ledgerId params", () => {
    const pushArgs: unknown[] = [];
    const router = { push: (arg: unknown) => pushArgs.push(arg) };

    openEditTransaction(router as never, PARAMS);

    expect(pushArgs.length).toBe(1);
    const call = pushArgs[0] as {
      pathname: string;
      params: EditTransactionParams;
    };
    expect(call.pathname).toBe("/edit-transaction");
    expect(call.params.entryHash).toBe(PARAMS.entryHash);
    expect(call.params.ledgerId).toBe(PARAMS.ledgerId);
    expect("originAccount" in call.params).toBe(false);
  });

  it("carries the origin account through when the detail was opened from one", () => {
    const pushArgs: unknown[] = [];
    const router = { push: (arg: unknown) => pushArgs.push(arg) };

    openEditTransaction(router as never, {
      ...PARAMS,
      originAccount: "Assets:Cash",
    });

    const call = pushArgs[0] as { params: EditTransactionParams };
    expect(call.params.originAccount).toBe("Assets:Cash");
  });

  // w23-routine/343: the editor is titled after a pad before its read returns.
  it("carries the kind of source the detail screen showed, when it has one", () => {
    const pushArgs: unknown[] = [];
    const router = { push: (arg: unknown) => pushArgs.push(arg) };

    openEditTransaction(router as never, { ...PARAMS, kind: "pad" });
    openEditTransaction(router as never, PARAMS);

    const [pad, plain] = pushArgs as { params: EditTransactionParams }[];
    expect(pad!.params.kind).toBe("pad");
    expect("kind" in plain!.params).toBe(false);
  });

  it("passes entryHash and ledgerId exactly as provided", () => {
    const params: EditTransactionParams = {
      entryHash: "different-hash",
      ledgerId: "another-ledger",
    };
    const pushArgs: unknown[] = [];
    const router = { push: (arg: unknown) => pushArgs.push(arg) };

    openEditTransaction(router as never, params);

    const call = pushArgs[0] as { params: EditTransactionParams };
    expect(call.params.entryHash).toBe("different-hash");
    expect(call.params.ledgerId).toBe("another-ledger");
  });
});
