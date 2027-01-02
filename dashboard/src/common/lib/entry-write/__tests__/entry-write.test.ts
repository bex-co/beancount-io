import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { CombinedGraphQLErrors, ServerError } from "@apollo/client/errors";
import { LedgerEntryType, type AddEntryInput } from "@/graphql/definitions";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { EarlierSaveError } from "../earlier-save-error";
import { EntryWriteMaybeSavedError } from "../entry-write-maybe-saved-error";
import {
  fingerprint,
  isEntryWriteInProgress,
  sendEntryWrite,
  useEntryWrite,
} from "../entry-write";

const refetchQueries = vi.fn(async () => []);
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries }),
}));

const inProgress = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message:
          "Entry write conflict: A write with this requestId is still in progress",
        extensions: {
          code: "CONFLICT",
          resource: "Entry write",
          requestInProgress: true,
        },
      },
    ],
  });
const otherConflict = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: "File conflict: changed since read",
        extensions: { code: "CONFLICT", resource: "File" },
      },
    ],
  });
const noWait = vi.fn(async () => {});

beforeEach(() => {
  noWait.mockClear();
  refetchQueries.mockClear();
});

describe("sendEntryWrite", () => {
  it("retries an in-progress write with backoff and returns its result", async () => {
    const write = vi
      .fn()
      .mockRejectedValueOnce(inProgress())
      .mockRejectedValueOnce(inProgress())
      .mockResolvedValue({ ok: true });

    await expect(sendEntryWrite(write, noWait)).resolves.toEqual({ ok: true });
    expect(write).toHaveBeenCalledTimes(3);
    expect(noWait.mock.calls).toEqual([[1000], [2000]]);
  });

  it("gives up after bounded retries with a maybe-saved error, never spinning on", async () => {
    const write = vi.fn().mockRejectedValue(inProgress());

    await expect(sendEntryWrite(write, noWait)).rejects.toBeInstanceOf(
      EntryWriteMaybeSavedError,
    );
    expect(write).toHaveBeenCalledTimes(4);
  });

  it("passes any other failure through on the first attempt", async () => {
    const refused = otherConflict();
    const write = vi.fn().mockRejectedValue(refused);

    await expect(sendEntryWrite(write, noWait)).rejects.toBe(refused);
    expect(write).toHaveBeenCalledTimes(1);
    expect(isEntryWriteInProgress(refused)).toBe(false);
  });
});

describe("fingerprint", () => {
  it("is stable for the same content and differs for changed content", () => {
    const rent = { entries: [{ amount: "2000.00" }] };
    expect(fingerprint(rent)).toBe(
      fingerprint({ entries: [{ amount: "2000.00" }] }),
    );
    expect(fingerprint(rent)).not.toBe(
      fingerprint({ entries: [{ amount: "2100.00" }] }),
    );
    expect(fingerprint(rent)).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("useEntryWrite", () => {
  const rent = { ledgerId: "alice/books", entries: [{ amount: "2000.00" }] };

  it("names a retry of the same entry with the same id and an edit with a new one", () => {
    const { result } = renderHook(() => useEntryWrite());
    const first = result.current.withRequestId(rent).requestId;

    expect(result.current.withRequestId(rent).requestId).toBe(first);
    expect(
      result.current.withRequestId({
        ...rent,
        entries: [{ amount: "2100.00" }],
      }).requestId,
    ).not.toBe(first);
    expect(first.length).toBeLessThanOrEqual(200);
  });

  it("starts a new id after a save, so a second identical entry is its own write", async () => {
    const { result } = renderHook(() => useEntryWrite());
    const first = result.current.withRequestId(rent).requestId;

    await act(() => result.current.send(async () => ({ ok: true })));

    expect(result.current.withRequestId(rent).requestId).not.toBe(first);
  });

  it("keeps the id after a refusal, so resending the unchanged entry is a retry", async () => {
    const { result } = renderHook(() => useEntryWrite());
    const first = result.current.withRequestId(rent).requestId;

    await act(() =>
      expect(
        result.current.send(async () => {
          throw otherConflict();
        }),
      ).rejects.toBeInstanceOf(CombinedGraphQLErrors),
    );

    expect(result.current.withRequestId(rent).requestId).toBe(first);
    expect(refetchQueries).not.toHaveBeenCalled();
  });

  it.each([
    ["an answer that was lost", new TypeError("Failed to fetch")],
    [
      "an id that the server has had with another entry",
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "requestId was already used",
            extensions: { code: "VALIDATION_FAILED", field: "requestId" },
          },
        ],
      }),
    ],
  ])(
    "reads the journal again after %s, and does not wait for it",
    async (_, error) => {
      onTestFinished(() => void refetchQueries.mockReset());
      refetchQueries.mockReturnValue(new Promise(() => {}));
      const { result } = renderHook(() => useEntryWrite());
      await act(() =>
        expect(result.current.send(() => Promise.reject(error))).rejects.toBe(
          error,
        ),
      );
      expect(refetchQueries).toHaveBeenCalledWith({ include: "active" });
    },
  );

  it("keeps the id of a save that may still land, so the next attempt cannot write it twice (w23-routine/553)", async () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useEntryWrite());
      const sent: string[] = [];
      const save = (entry: typeof rent, answer: () => Promise<unknown>) =>
        result.current.send(() => {
          sent.push(result.current.withRequestId(entry).requestId);
          return answer();
        });
      const stillWriting = async () => {
        throw inProgress();
      };
      const settled = expect(save(rent, stillWriting)).rejects.toBeInstanceOf(
        EntryWriteMaybeSavedError,
      );
      await vi.runAllTimersAsync();
      await settled;
      expect(refetchQueries).toHaveBeenCalledWith({ include: "active" });
      expect(getErrorMessageKey(new EntryWriteMaybeSavedError())).toBe(
        "common.errors.entryMaybeSaved",
      );

      const edited = { ...rent, entries: [{ amount: "2100.00" }] };
      expect(sent).not.toContain(
        result.current.withRequestId(edited).requestId,
      );

      await save(rent, async () => ({ ok: true }));
      expect(sent).toHaveLength(5);
      expect(new Set(sent).size).toBe(1);
      expect(sent).not.toContain(result.current.withRequestId(rent).requestId);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("saveEntry (w31-routine/784)", () => {
  const rent = { ledgerId: "alice/books", entries: [{ amount: "2000.00" }] };
  const edited = { ...rent, entries: [{ amount: "2100.00" }] };
  const lost = () => Promise.reject(new TypeError("Failed to fetch"));
  const setup = () => {
    const { result } = renderHook(() => useEntryWrite());
    const ids: string[] = [];
    return {
      ids,
      mayBeSaved: () => result.current.mayBeSaved(),
      save: (
        entry: typeof rent,
        answer: () => Promise<unknown> = async () => {},
      ) =>
        result.current.saveEntry("2026-08-10", entry, ({ requestId }) => {
          ids.push(requestId);
          return answer();
        }),
    };
  };

  it("names an edited entry anew after a refusal, and while no save is open", async () => {
    const { ids, save, mayBeSaved } = setup();
    await expect(
      save(rent, () => Promise.reject(otherConflict())),
    ).rejects.toBeInstanceOf(CombinedGraphQLErrors);
    expect(mayBeSaved()).toBe(false);
    await save(edited);
    await save(edited);
    expect(new Set(ids).size).toBe(3);
  });

  it("names it as the save that is open, until one is answered", async () => {
    const { ids, save, mayBeSaved } = setup();
    await expect(save(rent, lost)).rejects.toThrow("Failed to fetch");
    await expect(save(edited, lost)).rejects.toThrow("Failed to fetch");
    expect(mayBeSaved()).toBe(true);
    await save(edited);
    expect(new Set(ids).size).toBe(1);
    expect(mayBeSaved()).toBe(false);
    await save(edited);
    expect(new Set(ids).size).toBe(2);
  });

  it("asks a day after the first save that is open, whatever was sent since", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const { ids, save } = setup();
    const halfADayLater = () =>
      vi.setSystemTime(Date.now() + 12 * 60 * 60 * 1000);
    await expect(save(rent, lost)).rejects.toThrow("Failed to fetch");
    halfADayLater();
    await expect(save(edited, lost)).rejects.toThrow("Failed to fetch");
    halfADayLater();
    await expect(save(edited)).rejects.toBeInstanceOf(EarlierSaveError);
    expect(ids).toHaveLength(2);
  });

  it("does not ask in one ledger about a save in another", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const { ids, save } = setup();
    await expect(save(rent, lost)).rejects.toThrow("Failed to fetch");
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    await expect(save(rent)).rejects.toMatchObject({ time: "2026-08-10" });
    await save({ ...rent, ledgerId: "alice/other" });
    expect(new Set(ids).size).toBe(2);
  });
});

describe("what the ledger refused for the errors it would add (w31-routine/807)", () => {
  const food = { ledgerId: "alice/books", entries: [{ amount: "62.10" }] };
  const edited = { ...food, entries: [{ amount: "62.00" }] };
  const addsError = () =>
    Promise.reject(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "Validation failed for entries",
            extensions: {
              code: "VALIDATION_FAILED",
              newLedgerErrors: "Balance failed (main.bean:12)",
            },
          },
        ],
      }),
    );
  const lost = () => Promise.reject(new TypeError("Failed to fetch"));
  const setup = () => {
    const { result } = renderHook(() => useEntryWrite());
    const sent: { requestId: string; allowInvalid?: true }[] = [];
    return {
      sent,
      allowed: () => sent.map(({ allowInvalid }) => allowInvalid ?? false),
      allow: () => result.current.allowRefused(),
      save: (
        entry: typeof food,
        answer: () => Promise<unknown> = async () => {},
      ) =>
        result.current
          .saveEntry("2026-08-20", entry, (variables) => {
            sent.push(variables);
            return answer();
          })
          .catch(() => {}),
    };
  };

  it("goes out with allowInvalid once the user says so, and not before", async () => {
    const { save, allow, allowed, sent } = setup();
    await save(food, addsError);
    await save(food, addsError);
    allow();
    await save(food);
    expect(allowed()).toEqual([false, false, true]);
    // To the server it is another request, and so has an id of its own.
    expect(sent[2]!.requestId).not.toBe(sent[1]!.requestId);
    // The word was for that save: the same entry again is checked again.
    await save(food);
    expect(allowed()).toEqual([false, false, true, false]);
  });

  it("is checked again once it is changed", async () => {
    const { save, allow, allowed } = setup();
    await save(food, addsError);
    allow();
    await save(edited, addsError);
    allow();
    await save(edited);
    expect(allowed()).toEqual([false, false, true]);
  });

  it("is the same request again after an answer that was lost", async () => {
    const { save, allow, sent } = setup();
    await save(food, addsError);
    allow();
    await save(food, lost);
    await save(food);
    expect(sent[1]!.allowInvalid).toBe(true);
    expect(sent[2]).toEqual(sent[1]);
  });

  it("is not what was refused for another reason", async () => {
    const { save, allow, allowed } = setup();
    await save(food, addsError);
    await save(food, () => Promise.reject(otherConflict()));
    allow();
    await save(food);
    expect(allowed()).toEqual([false, false, false]);
  });
});

describe("useEntryWrite keeps the opens of a save that may have landed (w23-routine/557)", () => {
  const books = { ledgerId: "alice/books", entries: [{ amount: "20.00" }] };
  const opens: AddEntryInput[] = [
    {
      type: LedgerEntryType.Open,
      open: { date: "2026-01-01", account: "Expenses:Books", currencies: [] },
    },
  ];
  const refusal = (code: string) =>
    new CombinedGraphQLErrors({
      errors: [{ message: code, extensions: { code } }],
    });
  const lost = () => new TypeError("Failed to fetch");
  const setup = () => {
    const { result, rerender } = renderHook(({ open }) => useEntryWrite(open), {
      initialProps: { open: true },
    });
    return {
      /** Sends `rest`; the opens it went out with. */
      save: async (
        rest: object,
        missing: readonly AddEntryInput[],
        error?: Error,
      ) => {
        const sent = result.current.keepOpens(rest, missing);
        await result.current
          .send(async () => {
            if (error) throw error;
          })
          .catch(() => {});
        return sent;
      },
      setOpen: (open: boolean) => rerender({ open }),
    };
  };

  it.each([
    ["a lost connection", lost()],
    [
      "a 504",
      new ServerError("", {
        response: new Response(null, { status: 504 }),
        bodyText: "",
      }),
    ],
    ["a ledger service that did not answer", refusal("SERVICE_UNAVAILABLE")],
  ])("after %s, until the save is answered", async (_, error) => {
    const { save } = setup();
    await save(books, opens, error);
    expect(await save(books, [], error)).toEqual(opens);
    expect(await save(books, [])).toEqual(opens);
    expect(await save(books, [])).toEqual([]);
  });

  it.each(["VALIDATION_FAILED", "UNBALANCED", "CONFLICT", "BAD_USER_INPUT"])(
    "until a repeat is refused as %s, which settles the first try too",
    async (code) => {
      const { save } = setup();
      await save(books, opens, lost());
      expect(await save(books, [], refusal(code))).toEqual(opens);
      expect(await save(books, [])).toEqual([]);
    },
  );

  it.each([
    ["a rate limit", refusal("RATE_LIMITED")],
    ["an ended session", refusal("UNAUTHENTICATED")],
    [
      "a proxy's 403",
      new ServerError("", {
        response: new Response(null, { status: 403 }),
        bodyText: "",
      }),
    ],
  ])("through %s, which says nothing about the first try", async (_, error) => {
    const { save } = setup();
    await save(books, opens, lost());
    expect(await save(books, [], error)).toEqual(opens);
    expect(await save(books, [])).toEqual(opens);
    // On a first try the same answer means that nothing was written.
    await save(books, opens, error);
    expect(await save(books, [])).toEqual([]);
  });

  it("for that entry only, also after another one was tried", async () => {
    const { save } = setup();
    const edited = { ...books, entries: [{ amount: "21.00" }] };
    await save(books, opens, lost());
    expect(await save(edited, [], refusal("VALIDATION_FAILED"))).toEqual([]);
    expect(await save(books, [])).toEqual(opens);
  });

  it("but takes an open the user chose after a save that had none", async () => {
    const { save } = setup();
    await save(books, [], lost());
    expect(await save(books, opens)).toEqual(opens);
  });

  it("and forgets them when the dialog closes", async () => {
    const { save, setOpen } = setup();
    await save(books, opens, lost());
    setOpen(false);
    setOpen(true);
    expect(await save(books, [])).toEqual([]);
  });
});
