import { getLedgerLimits } from "@/core/backend-v2-limits";
import { checkLedgerLimitsForFileChanges } from "@/core/ledger-limits";
import { config } from "@/config";

// w7/m10: one request to backend-v2 answers both per-ledger limits, and the
// combined check reports the same refusal whichever read finishes first.

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  countLedgerDirectives: async (files: Record<string, string>) =>
    Object.values(files)
      .join("\n")
      .split("\n")
      .filter((line) => /^\d{4}-\d{2}-\d{2} /u.test(line)).length,
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(async () => ({
    files: { "main.bean": "2024-01-01 open Assets:Cash USD\n" },
  })),
  resolveHeadShaCoalesced: jest.fn(async () => "c1"),
}));

const fetchMock = jest.fn();
const answer = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

beforeAll(() => {
  global.fetch = fetchMock as never;
  config.backendV2.adminToken = "synthetic-admin-token";
});

beforeEach(() => fetchMock.mockReset());

describe("getLedgerLimits", () => {
  it("reads both limits from one ledger-limits answer", async () => {
    answer(200, { ok: true, maxDirectives: 1000, maxRepoSizeKb: 102400 });

    await expect(getLedgerLimits("alice")).resolves.toEqual({
      maxDirectives: 1000,
      maxRepoSizeKb: 102400,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(
      /\/api\/admin\/ledger-limits\/alice$/u,
    );
  });

  it("treats a size limit an older backend-v2 does not send as unknown", async () => {
    answer(200, { ok: true, maxDirectives: -1 });

    await expect(getLedgerLimits("alice")).resolves.toEqual({
      maxDirectives: -1,
      maxRepoSizeKb: null,
    });
  });

  it("answers unknown for both on a refusal or an outage", async () => {
    answer(404, { ok: false });
    await expect(getLedgerLimits("ghost")).resolves.toEqual({
      maxDirectives: null,
      maxRepoSizeKb: null,
    });

    fetchMock.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    await expect(getLedgerLimits("alice")).resolves.toEqual({
      maxDirectives: null,
      maxRepoSizeKb: null,
    });
  });
});

describe("checkLedgerLimitsForFileChanges", () => {
  const tree = (bytes: number) => ({
    repos: {
      repoGetAllCommits: async () => ({ data: [{ sha: "c1" }] }),
      getTree: async () => ({
        data: {
          tree: [{ path: "main.bean", type: "blob", size: bytes }],
          truncated: false,
        },
      }),
    },
  });
  const growing = {
    "main.bean": Buffer.from(
      "2024-01-01 open Assets:Cash USD\n2024-01-02 open Assets:Bank USD\n".repeat(
        40,
      ),
    ).toString("base64"),
  };

  it("names the directive refusal when both limits refuse", async () => {
    answer(200, { ok: true, maxDirectives: 1, maxRepoSizeKb: 1 });

    await expect(
      checkLedgerLimitsForFileChanges(
        tree(2048) as never,
        "alice",
        "l",
        growing,
      ),
    ).rejects.toMatchObject({
      metadata: expect.objectContaining({ code: "directive_limit_exceeded" }),
    });
  });

  it("refuses for size alone when the directives are unlimited", async () => {
    answer(200, { ok: true, maxDirectives: -1, maxRepoSizeKb: 1 });

    await expect(
      checkLedgerLimitsForFileChanges(
        tree(1000) as never,
        "alice",
        "l",
        growing,
      ),
    ).rejects.toMatchObject({
      metadata: expect.objectContaining({ code: "repo_size_limit_exceeded" }),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for a write with no changes", async () => {
    await checkLedgerLimitsForFileChanges(tree(1) as never, "alice", "l", {});

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
