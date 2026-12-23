import { drizzle } from "drizzle-orm/node-postgres";
import { OauthGrantPostgresModel } from "../postgres-impl";

// The statement itself is the behavior: which rows of the shared provider table
// a password reset deletes (w0/m4/t002). It was also run against Postgres 16
// with grants, refresh tokens, codes, sessions, clients and interactions for
// two users whose ids share a prefix; only the target user's rows went.

function capturingDb(rows: unknown[][] = []) {
  const queries: { text: string; values: unknown[] }[] = [];
  const client = {
    query: async (config: { text: string }, values?: unknown[]) => {
      queries.push({ text: config.text, values: values ?? [] });
      return { rows, rowCount: rows.length };
    },
  };
  return { db: drizzle({ client: client as never }), queries };
}

// w31-routine/445: every OAuth request asks this, so it must read the row the
// provider wrote, and treat an expired row as gone, exactly as the provider does.
describe("OauthGrantPostgresModel.findLive", () => {
  it("reads one unexpired Grant row by its id", async () => {
    const { db, queries } = capturingDb();

    await expect(
      new OauthGrantPostgresModel().findLive(db, "grant_1"),
    ).resolves.toBeUndefined();

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^select .* from "oauth_adapter_storage"/);
    expect(text).toMatch(
      /"oauth_adapter_storage"\."model" = \$1 and "oauth_adapter_storage"\."id" = \$2 and \("oauth_adapter_storage"\."expires_at" is null or "oauth_adapter_storage"\."expires_at" > \$3\)/,
    );
    expect(values.slice(0, 2)).toEqual(["Grant", "grant_1"]);
    expect(text).toMatch(/limit \$4$/);
  });

  // w41 w1/m2/010: the same row says whom the grant was issued to, so a
  // token can be held to it without a second query.
  it("returns the account and client the row was issued to", async () => {
    const { db, queries } = capturingDb([
      [
        {
          accountId: "usr_alice:alice/main",
          clientId: "mcp_host",
          openid: { scope: "openid" },
        },
      ],
    ]);

    await expect(
      new OauthGrantPostgresModel().findLive(db, "grant_1"),
    ).resolves.toEqual({
      accountId: "usr_alice:alice/main",
      clientId: "mcp_host",
    });
    expect(queries).toHaveLength(1);
  });

  it.each([
    ["no account", { clientId: "mcp_host" }],
    ["no client", { accountId: "usr_alice" }],
  ])("is not live when the row names %s", async (_missing, payload) => {
    const { db } = capturingDb([[payload]]);

    await expect(
      new OauthGrantPostgresModel().findLive(db, "grant_1"),
    ).resolves.toBeUndefined();
  });
});

describe("OauthGrantPostgresModel.revokeAllForUser", () => {
  it("deletes the user's rows and every row issued under their grants in one statement", async () => {
    const { db, queries } = capturingDb();

    await new OauthGrantPostgresModel().revokeAllForUser(db, "usr_alice");

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^delete from "oauth_adapter_storage"/);
    // Account-wide ("usr_alice") and ledger-pinned ("usr_alice:owner/name")
    // accountIds are matched on their user segment, never by prefix.
    expect(text).toContain(
      `split_part("oauth_adapter_storage"."payload"->>'accountId', ':', 1) = $1`,
    );
    expect(text).not.toMatch(/like/i);
    // Refresh tokens and codes are reached through their grant id as well.
    expect(text).toMatch(
      /"oauth_adapter_storage"\."grant_id" in \(select "id" from "oauth_adapter_storage" where \("oauth_adapter_storage"\."model" = \$2 and split_part/,
    );
    expect(values).toEqual(["usr_alice", "Grant", "usr_alice"]);
  });
});

// w41 w1/m3/010: deleting a ledger ends the grants approved for it alone. The
// statement was also run against Postgres (revoke-pinned-to-ledger
// integration test) with grants pinned to that repository, to another one
// and to none, held by two users.
describe("OauthGrantPostgresModel.revokePinnedToLedger", () => {
  it("deletes the grants pinned to the repository or, unbound, naming the ledger, whoever holds them, and every row issued under them, in one statement", async () => {
    const { db, queries } = capturingDb();

    await new OauthGrantPostgresModel().revokePinnedToLedger(
      db,
      7,
      "Alice/Books",
    );

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^delete from "oauth_adapter_storage"/);
    // The grants a LedgerPin row names, matched on the whole stored
    // repository id, and the Grant rows no LedgerPin row names whose account
    // id's ledger segment is the ledger's name, compared without case.
    const pinnedGrants = `select "id" from "oauth_adapter_storage" where (("oauth_adapter_storage"."model" = $N and "oauth_adapter_storage"."payload"->>'ledgerRepoId' = $N) or ("oauth_adapter_storage"."model" = $N and lower(substr("oauth_adapter_storage"."payload"->>'accountId', length(split_part("oauth_adapter_storage"."payload"->>'accountId', ':', 1)) + 2)) = $N and "oauth_adapter_storage"."id" not in (select "id" from "oauth_adapter_storage" where "oauth_adapter_storage"."model" = $N)))`;
    const numbered = text.replace(/\$\d+/g, "$N");
    expect(numbered).toContain(
      `("oauth_adapter_storage"."model" = $N and "oauth_adapter_storage"."id" in (${pinnedGrants}))`,
    );
    expect(numbered).toContain(
      `"oauth_adapter_storage"."grant_id" in (${pinnedGrants})`,
    );
    // Whoever holds them: no user segment is compared, and names are matched
    // whole, never by prefix.
    expect(text).not.toMatch(/like|split_part\([^)]*\) = /i);
    const pinned = ["LedgerPin", "7", "Grant", "alice/books", "LedgerPin"];
    expect(values).toEqual(["Grant", ...pinned, ...pinned]);
  });
});

// Removing a collaborator, or their leaving, ends the grants that one user
// holds pinned to the ledger. Also run against Postgres (revoke-pinned-to-ledger
// integration test) with grants bound, unbound, elsewhere and held by others.
describe("OauthGrantPostgresModel.revokeUserPinnedToLedger", () => {
  it("deletes only the user's grants pinned to the repository or, unbound, naming the ledger, in one statement", async () => {
    const { db, queries } = capturingDb();

    await new OauthGrantPostgresModel().revokeUserPinnedToLedger(
      db,
      "usr_bob",
      7,
      "Alice/Books",
    );

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^delete from "oauth_adapter_storage"/);
    // Held by the user: matched on the account id's user segment, never by
    // prefix.
    expect(text).toContain(
      `split_part("oauth_adapter_storage"."payload"->>'accountId', ':', 1) = $`,
    );
    expect(text).not.toMatch(/like/i);
    // An unbound grant is one no LedgerPin row names.
    expect(text).toMatch(/"oauth_adapter_storage"\."id" not in \(select/);
    const pinned = [
      "usr_bob",
      "LedgerPin",
      "7",
      "Grant",
      "alice/books",
      "LedgerPin",
    ];
    expect(values).toEqual(["Grant", ...pinned, ...pinned]);
  });
});
