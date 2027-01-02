import { ApolloError } from "@apollo/client";
import { GraphQLError } from "graphql";
import { createEntrySourceWrite } from "../entry-source-write";

/**
 * w23-routine/549: Delete, no answer, Delete again took the identical entry
 * beside it too. `books` is a ledger of entries with the same text, whose hash
 * always names the first one left, answered with the server's rules for a
 * `requestId`: it repeats the answer of a write that landed under the same id.
 */
type Variables = { ledgerId: string; input: Record<string, any> };
type Answer = "ok" | "lost" | "busy" | string;

const refusal = (code: string, more: object = {}) =>
  new ApolloError({
    graphQLErrors: [new GraphQLError(code, { extensions: { code, ...more } })],
  });
const offline = () =>
  new ApolloError({ networkError: new Error("Network request failed") });

function books(size: number) {
  const landed = new Map<string, string>();
  const ids: (string | undefined)[] = [];
  const state = { left: size, edits: [] as string[], ids };
  const answers: Answer[] = [];
  const send = async ({ input }: Variables) => {
    ids.push(input.requestId);
    const answer = answers.shift() ?? "ok";
    if (answer === "busy") {
      throw refusal("CONFLICT", { requestInProgress: true });
    }
    if (answer !== "ok" && answer !== "lost") throw refusal(answer);
    const key = input.requestId;
    if (key === undefined || !landed.has(key)) {
      if (input.newContent) state.edits.push(input.newContent);
      else state.left -= 1;
      if (key !== undefined) landed.set(key, `commit ${landed.size + 1}`);
    }
    if (answer === "lost") throw offline();
    return key === undefined ? "commit" : landed.get(key);
  };
  return { state, answers, send };
}

const remove: Variables = {
  ledgerId: "alice/books",
  input: { entryHash: "coffee", sha256sum: "abc" },
};
const edit = (newContent: string): Variables => ({
  ...remove,
  input: { ...remove.input, newContent },
});
const noWait = async () => undefined;
const failure = (write: Promise<unknown>) =>
  write.then(
    () => undefined,
    (error: Error) => error,
  );

describe("a delete or an edit repeated after its answer was lost", () => {
  it("deletes one of two identical entries and ends as a success", async () => {
    const { state, answers, send } = books(2);
    const write = createEntrySourceWrite(noWait);
    answers.push("lost");
    expect(Boolean(await failure(write(remove, send)))).toBe(true);
    expect(await write(remove, send)).toBe("commit 1");
    expect(state.left).toBe(1);
    expect(new Set(state.ids).size).toBe(1);
    expect((state.ids[0] ?? "").length > 0).toBe(true);
  });

  it("edits one of them", async () => {
    const { state, answers, send } = books(2);
    const write = createEntrySourceWrite(noWait);
    answers.push("lost");
    await failure(write(edit("5.50"), send));
    await write(edit("5.50"), send);
    expect(state.edits).toEqual(["5.50"]);
  });

  it("keeps the id through answers that do not say what became of it", async () => {
    const { state, answers, send } = books(2);
    const write = createEntrySourceWrite(noWait);
    answers.push(
      "lost",
      "RATE_LIMITED",
      "SERVICE_UNAVAILABLE",
      "INTERNAL_SERVER_ERROR",
      "UNAUTHENTICATED",
    );
    for (let i = 0; i < 5; i += 1) await failure(write(remove, send));
    await write(remove, send);
    expect(state.left).toBe(1);
  });

  it("keeps it when the first one is still being written after every retry", async () => {
    const { state, answers, send } = books(2);
    const write = createEntrySourceWrite(noWait);
    answers.push("lost", "busy", "busy", "busy", "busy");
    await failure(write(remove, send));
    const error = await failure(write(remove, send));
    expect(error?.name).toBe("EntryWriteMaybeSavedError");
    await write(remove, send);
    expect(state.left).toBe(1);
  });
});

describe("a new delete or edit", () => {
  it("takes the other entry too when it is asked for after the first", async () => {
    const { state, send } = books(2);
    const write = createEntrySourceWrite(noWait);
    await write(remove, send);
    await write(remove, send);
    expect(state.left).toBe(0);
  });

  it("has its own id once the text, the entry or the ledger differs", async () => {
    const { state, answers, send } = books(2);
    const write = createEntrySourceWrite(noWait);
    const all = [
      edit("5.50"),
      edit("6.00"),
      remove,
      { ...remove, input: { ...remove.input, entryHash: "tea" } },
      { ...remove, ledgerId: "alice/other" },
    ];
    for (const variables of all) {
      answers.push("lost");
      await failure(write(variables, send));
    }
    expect(new Set(state.ids).size).toBe(all.length);
  });

  it("has one after the server said that the entry changed or is gone", async () => {
    for (const code of ["CONFLICT", "NOT_FOUND"]) {
      const { state, answers, send } = books(2);
      const write = createEntrySourceWrite(noWait);
      answers.push(code);
      await failure(write(remove, send));
      await write(remove, send);
      expect(new Set(state.ids).size).toBe(2);
    }
  });
});

// w31-routine/808: the ledger refuses a write for an error it would add, and the
// write may be right all the same.
describe("a write that would add an error to the ledger", () => {
  /** A ledger that refuses every write without `allowInvalid`, and what it got. */
  function strict(newLedgerErrors = "Balance failed (main.bean:12)") {
    const sent: Variables["input"][] = [];
    const answers: Answer[] = [];
    const landed = new Set<string>();
    const send = async ({ input }: Variables) => {
      sent.push(input);
      if (!input.allowInvalid) {
        throw refusal("VALIDATION_FAILED", { newLedgerErrors });
      }
      const answer = answers.shift() ?? "ok";
      if (answer !== "ok" && answer !== "lost") throw refusal(answer);
      landed.add(input.requestId);
      if (answer === "lost") throw offline();
      return "commit";
    };
    return { sent, answers, landed, send };
  }
  const flags = (sent: Variables["input"][]) =>
    sent.map(({ allowInvalid = false }) => allowInvalid);

  it("is made once the user says so, and only then", async () => {
    for (const variables of [remove, edit("5.50")]) {
      const { sent, send } = strict();
      const write = createEntrySourceWrite(noWait);
      await failure(write(variables, send));
      await failure(write(variables, send));
      write.allowRefused();
      expect(await write(variables, send)).toBe("commit");
      expect(flags(sent)).toEqual([false, false, true]);
      const { requestId, allowInvalid, ...rest } = sent[2];
      expect(rest).toEqual(variables.input);
      // Another request than the refused one, which the server may hold.
      expect(requestId === sent[1].requestId).toBe(false);
    }
  });

  it("is checked again once it is another write, or was made", async () => {
    const { sent, send } = strict();
    const write = createEntrySourceWrite(noWait);
    await failure(write(edit("5.50"), send));
    write.allowRefused();
    await failure(write(edit("6.00"), send));
    await write(edit("5.50"), send);
    await failure(write(edit("5.50"), send));
    expect(flags(sent)).toEqual([false, false, true, false]);
  });

  it("is the same write again after its answer was lost", async () => {
    const { sent, answers, landed, send } = strict();
    const write = createEntrySourceWrite(noWait);
    await failure(write(remove, send));
    write.allowRefused();
    answers.push("lost", "SERVICE_UNAVAILABLE");
    await failure(write(remove, send));
    await failure(write(remove, send));
    expect(await write(remove, send)).toBe("commit");
    expect(flags(sent)).toEqual([false, true, true, true]);
    expect(landed.size).toBe(1);
  });

  it("is not made on the word given for another refusal", async () => {
    const { sent, send } = strict();
    const write = createEntrySourceWrite(noWait);
    await failure(write(remove, send));
    await failure(
      write(remove, async () => {
        throw offline();
      }),
    );
    write.allowRefused();
    await failure(write(remove, send));
    expect(flags(sent)).toEqual([false, false]);

    const unreadable = strict("parse error: unexpected input (main.bean:12)");
    const again = createEntrySourceWrite(noWait);
    await failure(again(edit("5,50"), unreadable.send));
    again.allowRefused();
    await failure(again(edit("5,50"), unreadable.send));
    expect(flags(unreadable.sent)).toEqual([false, false]);
  });
});

describe("a server older than requestId", () => {
  // GraphQL's own refusal of a field an input type does not have.
  const unknownField = () =>
    new ApolloError({
      networkError: Object.assign(new Error("Received status code 400"), {
        result: {
          errors: [
            {
              message:
                'Variable "$input" got invalid value { requestId: "w-1" }; Field "requestId" is not defined by type "DeleteSourceSliceInput".',
              extensions: { code: "BAD_USER_INPUT" },
            },
          ],
        },
      }) as never,
    });

  it("gets the write as it was sent before, once", async () => {
    const sent: Variables[] = [];
    const answer = await createEntrySourceWrite(noWait)(
      remove,
      async (variables) => {
        sent.push(variables);
        if ("requestId" in variables.input) throw unknownField();
        return "deleted";
      },
    );
    expect(answer).toBe("deleted");
    expect(sent.length).toBe(2);
    expect(sent[1]).toEqual(remove);
  });
});
