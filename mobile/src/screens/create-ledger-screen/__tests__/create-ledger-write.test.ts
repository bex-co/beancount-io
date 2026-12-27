import { ApolloError } from "@apollo/client";
import { GraphQLError } from "graphql";
import { createLedgerWrite } from "../create-ledger-write";

/**
 * w23-routine/566: Create, no answer, Create again said that the name already
 * exists, about the ledger the first one had made. `account` holds ledgers and
 * answers with the server's rules for a `requestId`: an id that made a ledger
 * gives that ledger again, and one name is one ledger.
 */
type Ledger = {
  name: string;
  private: boolean;
  description?: string;
  template?: string;
  currency?: string;
};
type Answer = "ok" | "lost" | "busy" | string;

const refusal = (code: string, more: object = {}) =>
  new ApolloError({
    graphQLErrors: [new GraphQLError(code, { extensions: { code, ...more } })],
  });
const unknownArgument = (name: string) =>
  new ApolloError({
    graphQLErrors: [
      new GraphQLError(
        `Unknown argument "${name}" on field "Mutation.createLedger".`,
        { extensions: { code: "GRAPHQL_VALIDATION_FAILED" } },
      ),
    ],
  });

function account({ here = true, taken = [] as string[] } = {}) {
  const made = new Map<string, string>();
  const names = [...taken];
  const ids: (string | undefined)[] = [];
  const answers: Answer[] = [];
  const write = createLedgerWrite(
    () => here,
    async () => undefined,
  );
  const create = (ledger: Ledger) =>
    write(ledger, async (requestId) => {
      ids.push(requestId);
      const answer = answers.shift() ?? "ok";
      if (answer === "busy") {
        throw refusal("CONFLICT", { requestInProgress: true });
      }
      if (answer !== "ok" && answer !== "lost") throw refusal(answer);
      const key = `${requestId}`;
      if (!made.has(key)) {
        if (names.includes(ledger.name)) {
          throw refusal("CONFLICT", {
            reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
            field: "name",
          });
        }
        names.push(ledger.name);
        made.set(key, ledger.name);
      }
      if (answer === "lost") {
        throw new ApolloError({ networkError: new Error("dropped") });
      }
      return made.get(key);
    });
  return { answers, ids, names, create };
}

const book: Ledger = { name: "books", private: true };
const failure = (create: Promise<unknown>) =>
  create.then(
    () => undefined,
    (error: ApolloError) => error,
  );
const reason = (error?: ApolloError) =>
  error?.graphQLErrors[0]?.extensions?.reasonCode;

describe("a create repeated after its answer was lost", () => {
  it("gives the ledger the first one made", async () => {
    const { answers, ids, names, create } = account();
    answers.push("lost");
    expect(Boolean(await failure(create(book)))).toBe(true);
    expect(await create({ ...book })).toBe("books");
    expect(names).toEqual(["books"]);
    expect(new Set(ids).size).toBe(1);
  });

  it("keeps the id through answers that do not say what became of it", async () => {
    const { answers, names, create } = account();
    answers.push(
      "lost",
      "RATE_LIMITED",
      "SERVICE_UNAVAILABLE",
      "INTERNAL_SERVER_ERROR",
      "UNAUTHENTICATED",
    );
    for (let i = 0; i < 5; i += 1) await failure(create(book));
    expect(await create(book)).toBe("books");
    expect(names).toEqual(["books"]);
  });

  it("keeps it when the first one still runs after every retry", async () => {
    const { answers, ids, create } = account();
    answers.push("lost", "busy", "busy", "busy", "busy");
    await failure(create(book));
    expect((await failure(create(book)))?.name).toBe(
      "EntryWriteMaybeSavedError",
    );
    expect(await create(book)).toBe("books");
    expect(new Set(ids).size).toBe(1);
  });

  it("still finds it after another ledger was tried in between", async () => {
    const { answers, names, create } = account();
    answers.push("lost", "lost");
    await failure(create(book));
    await failure(create({ ...book, name: "other" }));
    expect(await create(book)).toBe("books");
    expect(names).toEqual(["books", "other"]);
  });
});

describe("a new create", () => {
  it("has its own id once any field differs", async () => {
    const { answers, ids, create } = account();
    const all: Ledger[] = [
      book,
      { ...book, name: "other" },
      { ...book, description: "home" },
      { ...book, private: false },
      { ...book, template: "SAMPLE" },
      { ...book, currency: "EUR" },
    ];
    for (const ledger of all) {
      answers.push("SERVICE_UNAVAILABLE");
      await failure(create(ledger));
    }
    expect(new Set(ids).size).toBe(all.length);
  });

  it("has one after the server refused the last", async () => {
    for (const code of ["VALIDATION_FAILED", "RESOURCE_LIMIT_REACHED"]) {
      const { answers, ids, create } = account();
      answers.push(code);
      await failure(create(book));
      await create(book);
      expect(new Set(ids).size).toBe(2);
    }
  });

  it("is told that the name exists when another ledger has it", async () => {
    const { ids, create } = account({ taken: ["books"] });
    for (let i = 0; i < 2; i += 1) {
      expect(reason(await failure(create(book)))).toBe(
        "LEDGER_NAME_ALREADY_EXISTS",
      );
    }
    expect(new Set(ids).size).toBe(2);
  });
});

// The next request would carry another account's session, or go to another
// server.
describe("a create whose form a sign-out took away", () => {
  const leaving = async (first: () => Error) => {
    let here = true;
    let sent = 0;
    const write = createLedgerWrite(
      () => here,
      async () => undefined,
    );
    const error = await failure(
      write(book, async () => {
        sent += 1;
        here = false;
        throw first();
      }),
    );
    return { sent, name: error?.name };
  };
  const once = { sent: 1, name: "EntryWriteMaybeSavedError" };

  it("is not repeated while the first attempt runs", async () => {
    expect(
      await leaving(() => refusal("CONFLICT", { requestInProgress: true })),
    ).toEqual(once);
  });

  it("is not sent again without its id", async () => {
    expect(await leaving(() => unknownArgument("requestId"))).toEqual(once);
  });

  it("is still sent the first time, as the tap asked", async () => {
    const { create, names } = account({ here: false });
    await create(book);
    expect(names).toEqual(["books"]);
  });
});
