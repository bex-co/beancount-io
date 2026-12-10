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
describe("OauthGrantPostgresModel.isLive", () => {
  it("reads one unexpired Grant row by its id", async () => {
    const { db, queries } = capturingDb();

    await expect(
      new OauthGrantPostgresModel().isLive(db, "grant_1"),
    ).resolves.toBe(false);

    expect(queries).toHaveLength(1);
    const [{ text, values }] = queries;
    expect(text).toMatch(/^select .* from "oauth_adapter_storage"/);
    expect(text).toMatch(
      /"oauth_adapter_storage"\."model" = \$1 and "oauth_adapter_storage"\."id" = \$2 and \("oauth_adapter_storage"\."expires_at" is null or "oauth_adapter_storage"\."expires_at" > \$3\)/,
    );
    expect(values.slice(0, 2)).toEqual(["Grant", "grant_1"]);
    expect(text).toMatch(/limit \$4$/);
  });

  it("is live when the row is there", async () => {
    const { db } = capturingDb([[{ accountId: "usr_alice" }]]);

    await expect(
      new OauthGrantPostgresModel().isLive(db, "grant_1"),
    ).resolves.toBe(true);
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
