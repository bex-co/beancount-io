import { ApolloLink, Observable } from "@apollo/client";
import { GraphQLError, type SelectionSetNode } from "graphql";

/** The scripted server behind {@link createLedgerServer}. */
export interface LedgerServer {
  /** Whose session the browser holds, if any. */
  session: "alice" | "bob" | null;
  /** Nothing is answered, or only not who is signed in. */
  down: boolean;
  userDown: boolean;
  /** These operations are not answered either. */
  lost: string[];
  /** What the caller gets in place of an answer. */
  failure: () => Error;
  /** How long an answer takes, in ms. */
  delay: number;
  /** Whether strangers may read alice/books. */
  public: boolean;
  /** Whether alice, who owns the ledger, may still write to it. */
  writable: boolean;
  /** The ledger's newest commit. */
  head: string;
  /** What else is answered, by operation. */
  answers: Record<string, Record<string, unknown>>;
  /** Every request, in order. */
  requests: string[];
}

function answer(server: LedgerServer, name: string) {
  const mine = server.session === "alice" && server.writable;
  switch (name) {
    case "GetCurrentUser":
      return {
        userProfile: server.session && {
          id: `${server.session}-id`,
          username: server.session,
          email: `${server.session}@example.test`,
          locale: "en",
          tier: "FREE",
          hasEverSubscribed: false,
          limits: {
            ledgersUsed: 1,
            ledgersMax: 3,
            collaboratorsPerLedgerMax: 3,
            maxDirectives: 1000,
          },
        },
      };
    case "GetLedger":
      return {
        getLedger: {
          id: "alice/books",
          name: "books",
          fullName: "alice/books",
          private: !server.public,
          // A stranger is told nothing of permissions.
          permissions: server.session && {
            admin: mine,
            pull: true,
            push: mine,
          },
          options: { title: "Books", operatingCurrency: ["USD"] },
          favaOptions: {
            collapsePattern: [],
            conversionCurrencies: [],
            fiscalYearEnd: { month: 12, day: 31 },
          },
          bcioOptions: {},
        },
      };
    case "GetLedgerJournal":
      return { getLedgerJournal: { total: 0, is_empty: true, data: [] } };
    case "GetLatestLedgerCommit":
      return { getLatestLedgerCommit: { sha: server.head } };
    case "GetLedgerSize":
      return { getLedgerSize: { bytes: 1024 } };
    case "Logout":
      return { logout: { success: true } };
    default:
      return server.answers[name] ?? {};
  }
}

/** `values`, with null for each other field that a query selects. */
function fill(
  selected: SelectionSetNode,
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    selected.selections.flatMap((field) => {
      if (field.kind !== "Field") return [];
      const name = (field.alias ?? field.name).value;
      const value = values[name] ?? null;
      const inner = field.selectionSet;
      if (!inner || !value) return [[name, value]];
      const one = (item: unknown) =>
        fill(inner, item as Record<string, unknown>);
      return [[name, Array.isArray(value) ? value.map(one) : one(value)]];
    }),
  );
}

/**
 * The API for a test that renders the real routes at `/ledger/alice/books`.
 * As in the real one, anyone may ask who is signed in, a private ledger
 * refuses a caller without a session, and nobody writes to one or lists their
 * ledgers without a session.
 */
export function createLedgerServer(): {
  server: LedgerServer;
  link: ApolloLink;
} {
  const server: LedgerServer = {
    session: "alice",
    down: false,
    userDown: false,
    lost: [],
    failure: () => new TypeError("Failed to fetch"),
    delay: 0,
    public: true,
    writable: true,
    head: "one",
    answers: {},
    requests: [],
  };
  const link = new ApolloLink(
    ({ operationName = "", query }) =>
      new Observable((observer) => {
        const [definition] = query.definitions;
        if (definition.kind !== "OperationDefinition") return;
        server.requests.push(operationName);
        const isUser = operationName === "GetCurrentUser";
        // The state when it was sent, as an answer is late in a real browser.
        const lost =
          server.down ||
          (isUser && server.userDown) ||
          server.lost.includes(operationName);
        const forMembers =
          !server.public ||
          definition.operation === "mutation" ||
          operationName === "ListLedgers";
        const refused = !server.session && !isUser && forMembers;
        const data = fill(
          definition.selectionSet,
          answer(server, operationName),
        );
        const timer = setTimeout(() => {
          if (lost) {
            observer.error(server.failure());
            return;
          }
          observer.next(
            refused
              ? {
                  errors: [
                    new GraphQLError("Sign in required", {
                      extensions: { code: "UNAUTHENTICATED" },
                    }),
                  ],
                }
              : { data },
          );
          observer.complete();
        }, server.delay);
        return () => clearTimeout(timer);
      }),
  );
  return { server, link };
}
