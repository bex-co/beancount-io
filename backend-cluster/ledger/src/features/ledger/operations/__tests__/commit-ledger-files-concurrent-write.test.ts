import { createHash } from "node:crypto";
import {
  commitLedgerFiles,
  LostWriteRaceError,
} from "@/features/ledger/operations/commit-ledger-files";
import { isGiteaWriteConflict } from "@/features/gitea/utils/gitea-error";
import { droppedConnection } from "@/features/gitea/utils/__tests__/fake-git-host";
import { ServiceUnavailableError } from "@/shared/errors";

/**
 * w23-routine/017. Two writers committing to one ledger at once: Gitea answers the
 * loser with a 500 carrying the git ref-lock failure, which was not treated as
 * a lost race, so the loser got SERVICE_UNAVAILABLE instead of the promised
 * re-read and retry. The message is the one Gitea 1.24.7 sends.
 */
const LOST_RACE = Object.assign(new Error("HTTP 500"), {
  status: 500,
  error: {
    message:
      "PushRejected Error: exit status 1 - remote: error: cannot lock ref 'refs/heads/main': is at 4085f06db372af62c83154b02aa901ca653899e1 but expected d3b78fe4ac8de769260553468d2d6f96093ea773\nTo /data/gitea-repositories/alice/books.git\n ! [remote rejected] HEAD -> main (failed to update ref)",
  },
});

describe("a commit that loses the race for the branch ref", () => {
  it("is recognized as a lost race", () => {
    expect(isGiteaWriteConflict(LOST_RACE)).toBe(true);
    expect(
      isGiteaWriteConflict(
        Object.assign(new Error("HTTP 500"), {
          status: 500,
          error: { message: "PushOutOfDate Error: exit status 1" },
        }),
      ),
    ).toBe(true);
  });

  it("does not retry a push a hook declined, or an unrelated failure", () => {
    for (const message of [
      "PushRejected Error: exit status 1 - remote: pre-receive hook declined",
      "internal error",
    ])
      expect(
        isGiteaWriteConflict(
          Object.assign(new Error("HTTP 500"), {
            status: 500,
            error: { message },
          }),
        ),
      ).toBe(false);
  });

  it("re-reads and lands its edit beside the concurrent one", async () => {
    let remote = "; a\n; b\n";
    let attempts = 0;
    const client = {
      repos: {
        repoGetContents: jest.fn(async () => ({
          data: {
            content: Buffer.from(remote).toString("base64"),
            encoding: "base64",
            sha: `blob-${remote}`,
          },
        })),
        repoChangeFiles: jest.fn(
          async (
            _o: string,
            _r: string,
            body: { files: Array<{ content: string }> },
          ) => {
            attempts += 1;
            if (attempts === 1) {
              // The other writer's edit lands first; this commit loses.
              remote = remote.replace("; a\n", "; 0\n");
              throw LOST_RACE;
            }
            remote = Buffer.from(body.files[0]!.content, "base64").toString(
              "utf8",
            );
          },
        ),
      },
    };

    await commitLedgerFiles(
      client as never,
      "alice",
      "books",
      new Map([
        [
          "race.bean",
          (content: string | null) => (content ?? "").replace("; b\n", "; 1\n"),
        ],
      ]),
      "edit 1",
      { ledgerLimits: { exempt: true } },
    );

    expect(attempts).toBe(2);
    expect(remote).toBe("; 0\n; 1\n");
  });

  // w23-routine/m42: the commit that landed is the one the git host reports, so an
  // agent can undo it; the attempt that lost the race named none.
  it("returns the sha of the commit that landed, not of a lost attempt", async () => {
    let attempts = 0;
    const client = {
      repos: {
        repoGetContents: jest.fn(async () => ({
          data: {
            content: Buffer.from("; a\n").toString("base64"),
            encoding: "base64",
            sha: "blob-a",
          },
        })),
        repoChangeFiles: jest.fn(async () => {
          attempts += 1;
          if (attempts === 1) throw LOST_RACE;
          return { data: { commit: { sha: "c0mm1t5ha" } } };
        }),
      },
    };

    await expect(
      commitLedgerFiles(
        client as never,
        "alice",
        "books",
        new Map([["race.bean", (content: string | null) => `${content}; b\n`]]),
        "edit",
        { ledgerLimits: { exempt: true } },
      ),
    ).resolves.toEqual({ commit: "c0mm1t5ha" });
    expect(attempts).toBe(2);
  });

  it("names no commit when the host answers without one", async () => {
    const client = {
      repos: {
        repoGetContents: jest.fn(async () => ({
          data: { content: "", encoding: "base64", sha: "blob-a" },
        })),
        repoChangeFiles: jest.fn(async () => ({ data: {} })),
      },
    };
    await expect(
      commitLedgerFiles(
        client as never,
        "alice",
        "books",
        new Map([["race.bean", () => "; x\n"]]),
        "edit",
        { ledgerLimits: { exempt: true } },
      ),
    ).resolves.toEqual({});
  });

  // w23-routine/m1: the production lost-race 500 (w23-routine/072) matches no conflict rule,
  // so no retry fires — but the failure must read retryable, never
  // "not allowed" for an authorized credential.
  it("reports an unrecognized commit 500 as retryable without retrying", async () => {
    let attempts = 0;
    const client = {
      repos: {
        repoGetContents: jest.fn(async () => ({
          data: {
            content: Buffer.from("; a\n").toString("base64"),
            encoding: "base64",
            sha: "blob-a",
          },
        })),
        repoChangeFiles: jest.fn(async () => {
          attempts += 1;
          throw Object.assign(new Error("HTTP 500"), {
            status: 500,
            error: { message: "internal error" },
          });
        }),
      },
    };

    await expect(
      commitLedgerFiles(
        client as never,
        "alice",
        "books",
        new Map([
          ["race.bean", (content: string | null) => `${content ?? ""}; b\n`],
        ]),
        "edit",
        { ledgerLimits: { exempt: true } },
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(attempts).toBe(1);
  });

  // w23-routine/072: production's loser answers with a status or text no rule knows.
  // The file's content tells what happened, whatever the failure says.
  describe("a commit that fails with a signature nothing recognizes", () => {
    const UNKNOWN = Object.assign(new Error("HTTP 500"), {
      status: 500,
      error: { message: "" },
    });

    function remoteWith(
      initial: string,
      onCommit: (call: number, body: string) => string | void,
    ) {
      let calls = 0;
      // What each commit left, the first one's text being `initial`.
      const history = [initial];
      const head = () => history.at(-1)!;
      const shaOf = (text: string) =>
        createHash("sha1")
          .update(`blob ${Buffer.byteLength(text)}\0${text}`)
          .digest("hex");
      const client = {
        repos: {
          repoGetContents: jest.fn(
            async (
              _o: string,
              _r: string,
              _path: string,
              query?: { ref?: string },
            ) => {
              const text = query?.ref ? history[Number(query.ref)]! : head();
              return {
                data: {
                  content: Buffer.from(text).toString("base64"),
                  encoding: "base64",
                  sha: shaOf(text),
                },
              };
            },
          ),
          repoGetAllCommits: jest.fn(async () => ({
            data: history.map((_text, at) => ({ sha: `${at}` })).reverse(),
          })),
          repoChangeFiles: jest.fn(
            async (
              _o: string,
              _r: string,
              body: { files: Array<{ content: string }> },
            ) => {
              calls += 1;
              const sent = Buffer.from(
                body.files[0]!.content,
                "base64",
              ).toString("utf8");
              const next = onCommit(calls, sent);
              history.push(next ?? sent);
              return undefined;
            },
          ),
        },
      };
      return {
        client,
        calls: () => calls,
        remote: head,
        setRemote: (text: string) => {
          history.push(text);
        },
      };
    }

    const append = (text: string) => (content: string | null) =>
      `${content ?? ""}${text}`;
    const run = (client: unknown, text: string) =>
      commitLedgerFiles(
        client as never,
        "alice",
        "books",
        new Map([["race.bean", append(text)]]),
        "edit",
        { ledgerLimits: { exempt: true } },
      );

    it("retries when another commit changed the file under it", async () => {
      const fixture = remoteWith("; a\n", (call, sent) => {
        if (call === 1) {
          // The other writer's commit wins; this one is refused unexplained.
          fixture.setRemote("; a\n; theirs\n");
          throw UNKNOWN;
        }
        return sent;
      });
      await run(fixture.client, "; mine\n");
      expect(fixture.calls()).toBe(2);
      expect(fixture.remote()).toBe("; a\n; theirs\n; mine\n");
    });

    it("does not write again when the commit had landed and only its answer was lost", async () => {
      const fixture = remoteWith("; a\n", (_call, sent) => {
        fixture.setRemote(sent);
        throw UNKNOWN;
      });
      await run(fixture.client, "; mine\n");
      expect(fixture.calls()).toBe(1);
      expect(fixture.remote()).toBe("; a\n; mine\n");
    });

    // w23-routine/548: no answer at all, unlike a status, came from no one.
    describe("because the connection dropped", () => {
      it("does not write again when the commit had landed", async () => {
        const fixture = remoteWith("; a\n", (_call, sent) => {
          fixture.setRemote(sent);
          throw droppedConnection();
        });
        await run(fixture.client, "; mine\n");
        expect(fixture.calls()).toBe(1);
        expect(fixture.remote()).toBe("; a\n; mine\n");
      });

      it("says that the outcome is unknown when the file is as it was", async () => {
        const fixture = remoteWith("; a\n", () => {
          throw droppedConnection();
        });
        await expect(run(fixture.client, "; mine\n")).rejects.toBeInstanceOf(
          ServiceUnavailableError,
        );
        expect(fixture.calls()).toBe(1);
      });
    });

    // w23-routine/549: the retry deleted the other one of two identical entries.
    describe.each([
      ["an unknown 500", () => UNKNOWN],
      ["a dropped connection", droppedConnection],
    ])("after %s, on a file that moved on", (_name, failure) => {
      it("finds its own commit under the other client's", async () => {
        const fixture = remoteWith("; a\n", (_call, sent) => {
          fixture.setRemote(sent);
          fixture.setRemote(`${sent}; theirs\n`);
          throw failure();
        });
        await expect(run(fixture.client, "; mine\n")).resolves.toEqual({
          commit: "1",
        });
        expect(fixture.calls()).toBe(1);
        expect(fixture.remote()).toBe("; a\n; mine\n; theirs\n");
      });

      it("retries when only the other client's commit is there", async () => {
        const fixture = remoteWith("; a\n", (call, sent) => {
          if (call > 1) return sent;
          fixture.setRemote("; a\n; theirs\n");
          throw failure();
        });
        await run(fixture.client, "; mine\n");
        expect(fixture.remote()).toBe("; a\n; theirs\n; mine\n");
      });

      it("says that the outcome is unknown when it cannot read the history", async () => {
        const fixture = remoteWith("; a\n", (_call, sent) => {
          fixture.setRemote(`${sent}; theirs\n`);
          throw failure();
        });
        fixture.client.repos.repoGetAllCommits.mockRejectedValue(UNKNOWN);
        await expect(run(fixture.client, "; mine\n")).rejects.toBeInstanceOf(
          ServiceUnavailableError,
        );
        expect(fixture.calls()).toBe(1);
      });
    });

    it("still reports a failure that left the file alone as retryable, once", async () => {
      const fixture = remoteWith("; a\n", () => {
        throw UNKNOWN;
      });
      await expect(run(fixture.client, "; mine\n")).rejects.toBeInstanceOf(
        ServiceUnavailableError,
      );
      expect(fixture.calls()).toBe(1);
    });
  });
});

/**
 * w31-routine/131. A caller that checked its write against the files it loaded passes
 * that content as `checked`, and the commit lands only on exactly that content.
 * Re-applying the transform to whatever another write left committed a change
 * the caller's check never saw.
 */
describe("a commit held to the content its caller checked", () => {
  function remoteHolding(initial: Record<string, string>) {
    const remote = new Map(Object.entries(initial));
    let attempts = 0;
    const client = {
      repos: {
        repoGetContents: jest.fn(
          async (_o: string, _r: string, path: string) => {
            const text = remote.get(path);
            if (text === undefined)
              throw Object.assign(new Error("HTTP 404"), { status: 404 });
            return {
              data: {
                content: Buffer.from(text).toString("base64"),
                encoding: "base64",
                sha: `blob-${text}`,
              },
            };
          },
        ),
        repoChangeFiles: jest.fn(
          async (
            _o: string,
            _r: string,
            body: { files: Array<{ path: string; content: string }> },
          ) => {
            attempts += 1;
            for (const file of body.files)
              remote.set(
                file.path,
                Buffer.from(file.content, "base64").toString("utf8"),
              );
            return { data: { commit: { sha: `c${attempts}` } } };
          },
        ),
      },
    };
    return { client, remote, attempts: () => attempts };
  }
  const commit = (
    client: unknown,
    transforms: Map<string, (content: string | null) => string>,
    checked: Map<string, string | null>,
  ) =>
    commitLedgerFiles(client as never, "alice", "books", transforms, "edit", {
      ledgerLimits: { exempt: true },
      checked,
    });

  it("commits when every file still holds what was checked", async () => {
    const f = remoteHolding({ "main.bean": "; a\n" });
    await expect(
      commit(
        f.client,
        new Map([
          ["main.bean", (content) => `${content}; mine\n`],
          ["new.bean", (content) => `${content ?? ""}; created\n`],
        ]),
        new Map([
          ["main.bean", "; a\n"],
          ["new.bean", null],
        ]),
      ),
    ).resolves.toEqual({ commit: "c1" });
    expect(f.remote.get("main.bean")).toBe("; a\n; mine\n");
    expect(f.remote.get("new.bean")).toBe("; created\n");
  });

  it("refuses a file another write changed, applying and committing nothing", async () => {
    const f = remoteHolding({ "main.bean": "; a\n; theirs\n" });
    const transform = jest.fn((content: string | null) => `${content}; mine\n`);
    const outcome = commit(
      f.client,
      new Map([["main.bean", transform]]),
      new Map([["main.bean", "; a\n"]]),
    );
    await expect(outcome).rejects.toBeInstanceOf(LostWriteRaceError);
    await expect(outcome).rejects.toThrow(
      "another write changed main.bean after this write was checked",
    );
    expect(transform).not.toHaveBeenCalled();
    expect(f.client.repos.repoChangeFiles).not.toHaveBeenCalled();
    expect(f.remote.get("main.bean")).toBe("; a\n; theirs\n");
  });

  it("refuses a file another write created where the check saw none", async () => {
    const f = remoteHolding({ "new.bean": "; theirs\n" });
    await expect(
      commit(
        f.client,
        new Map([["new.bean", () => "; mine\n"]]),
        new Map([["new.bean", null]]),
      ),
    ).rejects.toBeInstanceOf(LostWriteRaceError);
    expect(f.client.repos.repoChangeFiles).not.toHaveBeenCalled();
  });

  it("re-reads after a lost ref race and refuses what the winner changed", async () => {
    const f = remoteHolding({ "main.bean": "; a\n" });
    f.client.repos.repoChangeFiles.mockImplementationOnce(async () => {
      f.remote.set("main.bean", "; a\n; theirs\n");
      throw LOST_RACE;
    });
    await expect(
      commit(
        f.client,
        new Map([["main.bean", (content) => `${content}; mine\n`]]),
        new Map([["main.bean", "; a\n"]]),
      ),
    ).rejects.toBeInstanceOf(LostWriteRaceError);
    expect(f.remote.get("main.bean")).toBe("; a\n; theirs\n");
  });

  it("commits again after a lost ref race that left its files as checked", async () => {
    const f = remoteHolding({ "main.bean": "; a\n" });
    // The winner wrote another file; the branch moved, this file did not.
    f.client.repos.repoChangeFiles.mockImplementationOnce(async () => {
      throw LOST_RACE;
    });
    await commit(
      f.client,
      new Map([["main.bean", (content) => `${content}; mine\n`]]),
      new Map([["main.bean", "; a\n"]]),
    );
    expect(f.client.repos.repoChangeFiles).toHaveBeenCalledTimes(2);
    expect(f.remote.get("main.bean")).toBe("; a\n; mine\n");
  });
});
