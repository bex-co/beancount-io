import "reflect-metadata";
import { FavaApiError } from "@/foundation/fava";
import { gitBlobSha } from "@/features/ledger/utils/unanswered-commit";
import { lock } from "@/shared/lock";
import {
  type CreateLedgerCommand,
  LedgerTemplate,
} from "../ledger-workflow.types";
import { LedgerWorkflow } from "../ledger-workflow";

// A creation whose answer never reached the server, repeated with its
// `requestId` (w23-routine/567), over a Git host kept in memory.

const NOW = Date.parse("2026-12-26T12:00:00Z");
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set<string>(),
} as const;
const envelope = (data: unknown) => ({ data: { success: true, data } });

type Files = Record<string, string>;
interface Repo {
  name: string;
  createdAt: number;
  /** The files after each commit, oldest first. */
  commits: Files[];
}

/** How the ledger service, or the way to it, treats one creation. */
type Fate =
  | "answers"
  | "makes it, answer lost"
  | "never runs, answer lost"
  | "stops before the files"
  | "never reached";

const lost = () => new FavaApiError("fetch failed");
const unreachable = () =>
  new FavaApiError(
    "fetch failed",
    undefined,
    undefined,
    false,
    undefined,
    true,
  );

function setup({ paid = true } = {}) {
  let now = NOW;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const repos = new Map<string, Repo>();
  const fates: Fate[] = [];
  const records = new Map<string, string>();
  let hostDown = false;
  let commitsDown = false;

  const make = (name: string, files?: Files, createdAt = now) =>
    repos.set(name, { name, createdAt, commits: files ? [files] : [] });
  const ledger = ({ name, createdAt, commits }: Repo) => ({
    id: 1,
    name,
    full_name: `alice/${name}`,
    description: null,
    private: true,
    empty: commits.length === 0,
    size: 0,
    // Whole seconds, in the host's own zone, as Gitea writes them.
    created_at: new Date(createdAt - 8 * 60 * MINUTE)
      .toISOString()
      .replace(/\.\d+Z$/, "-08:00"),
    updated_at: "",
    permissions: { admin: true, pull: true, push: true },
  });

  const createLedger = jest.fn(
    async ({ name, files }: { name: string; files: Files }) => {
      const fate = fates.shift() ?? "answers";
      if (fate === "never reached") throw unreachable();
      if (fate === "never runs, answer lost") throw lost();
      if (repos.has(name)) {
        const error = `A ledger with the name '${name}' already exists.`;
        throw new FavaApiError(error, 400, { success: false, error });
      }
      make(name, fate === "stops before the files" ? undefined : files);
      if (fate !== "answers") throw lost();
      return envelope({ ...ledger(repos.get(name)!), empty: true });
    },
  );
  const getLedger = jest.fn(async (_owner: string, name: string) => {
    if (hostDown) throw new FavaApiError("bad gateway", 502);
    const repo = repos.get(name);
    if (!repo) throw new FavaApiError("Not found", 404);
    return envelope(ledger(repo));
  });
  const listUserLedgers = jest.fn(async () =>
    envelope([...repos.values()].map(ledger)),
  );
  const repoGetAllCommits = jest.fn(
    async (_owner: string, name: string, q: { page: number }) => {
      if (commitsDown) throw { status: 502 };
      const all = repos.get(name)!.commits.map((_, n) => ({ sha: `${n}` }));
      return { data: all.reverse().slice((q.page - 1) * 50, q.page * 50) };
    },
  );
  const repoGetContents = jest.fn(
    async (_o: string, name: string, path: string, q: { ref: string }) => {
      const text = repos.get(name)!.commits[Number(q.ref)]![path];
      if (text === undefined) throw { status: 404 };
      return {
        data: {
          sha: gitBlobSha(text),
          content: Buffer.from(text).toString("base64"),
        },
      };
    },
  );

  const workflow = new LedgerWorkflow(
    {
      getApiContext: async () => ({
        favaApiClient: {
          ledgers: { createLedger, getLedger, listUserLedgers },
          reports: { checkLedgerFiles: async () => envelope([]) },
        },
        favaUser: { username: "alice" },
      }),
    } as never,
    {
      getUserApiClient: async () => ({
        repos: { repoGetAllCommits, repoGetContents },
      }),
    } as never,
    {} as never,
    {
      stripe: { listSubscriptions: async () => [] },
      stores: { grantedStoreTiers: async () => (paid ? ["PREMIUM"] : []) },
    } as never,
    {} as never,
    { user: { getById: async () => ({ ledger_username: "alice" }) } } as never,
    {} as never,
    { gitea: { hostname: "example.com", externalHttpPort: 443 } } as never,
    { authorizeOrThrow: async () => ({ allowed: true }) } as never,
    {
      getStrict: async (key: string) => records.get(key),
      setStrict: async (key: string, value: string) => {
        records.set(key, value);
      },
      delStrict: async (key: string) => {
        records.delete(key);
      },
    } as never,
  );
  return {
    repos,
    fates,
    make,
    createLedger,
    repoGetContents,
    wait: (ms: number) => {
      now += ms;
    },
    failHost: (down: boolean) => {
      hostDown = down;
    },
    failCommits: (down: boolean) => {
      commitsDown = down;
    },
    /** What the id is remembered as: nothing once it is free again. */
    status: () => {
      const [record] = [...records.values()];
      return record && (JSON.parse(record) as { status: string }).status;
    },
    create: (input: Partial<CreateLedgerCommand> = {}) =>
      workflow.createLedger({
        identity,
        input: { name: "book", requestId: "req", ...input },
      }),
  };
}

const inProgress = {
  category: "CONFLICT",
  metadata: { requestInProgress: true, reasonCode: "REQUEST_IN_PROGRESS" },
};
const nameTaken = {
  category: "CONFLICT",
  metadata: { reasonCode: "LEDGER_NAME_ALREADY_EXISTS" },
};
const noAnswer = { category: "SERVICE_UNAVAILABLE" };

afterEach(() => jest.restoreAllMocks());

describe("createLedger repeated after its answer was lost", () => {
  it.each([
    ["a starter ledger", {}],
    ["the sample ledger", { template: LedgerTemplate.SAMPLE }],
    ["a setup", { setup: { preset: "personal@1" as const } }],
  ])("returns %s that the first attempt made", async (_what, input) => {
    const f = setup();
    f.fates.push("makes it, answer lost");
    await expect(f.create(input)).rejects.toMatchObject(noAnswer);
    expect(f.status()).toBe("unanswered");

    const ledger = await f.create(input);
    expect(ledger).toMatchObject({
      id: "alice/book",
      permissions: { admin: true },
    });
    expect(f.createLedger).toHaveBeenCalledTimes(1);
    // From here on it is an ordinary replay.
    f.repos.clear();
    await expect(f.create(input)).resolves.toEqual(ledger);
  });

  it("returns it on a plan whose limit it has reached", async () => {
    const f = setup({ paid: false });
    f.fates.push("makes it, answer lost");
    await expect(f.create()).rejects.toMatchObject(noAnswer);
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
    // Without the id the same call is a second creation, as before.
    await expect(f.create({ requestId: undefined })).rejects.toMatchObject({
      category: "RESOURCE_LIMIT_REACHED",
    });
  });

  it("returns it whatever was written to it since, reading one commit", async () => {
    const f = setup();
    f.fates.push("makes it, answer lost");
    await expect(f.create()).rejects.toMatchObject(noAnswer);
    const { commits } = f.repos.get("book")!;
    for (let n = 0; n < 60; n += 1) {
      commits.push({ ...commits[0], "main.bean": `; ${n}`, "new.bean": "" });
    }
    f.wait(23 * 60 * MINUTE);
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
    expect(f.repoGetContents).toHaveBeenCalledTimes(1);
  });

  it("knows its files on a later day, when the same request makes others", async () => {
    const f = setup();
    const input = { setup: { preset: "personal@1" as const } };
    f.fates.push("makes it, answer lost");
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
    try {
      await expect(f.create(input)).rejects.toMatchObject(noAnswer);
      jest.setSystemTime(NOW + 13 * 60 * MINUTE);
      await expect(f.create(input)).resolves.toMatchObject({
        id: "alice/book",
      });
      expect(f.createLedger).toHaveBeenCalledTimes(1);
      await f.create({ ...input, name: "later", requestId: "later" });
      const [[first], [later]] = f.createLedger.mock.calls;
      expect(later.files).not.toEqual(first.files);
    } finally {
      jest.useRealTimers();
    }
  });

  it("knows a ledger the first of two attempts made, across midnight", async () => {
    const f = setup();
    const input = { setup: { preset: "personal@1" as const } };
    const midnight = Date.parse("2026-12-27T00:00:00Z");
    f.fates.push("never runs, answer lost", "never runs, answer lost");
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      for (const time of [midnight - 5 * SECOND, midnight + 5 * SECOND]) {
        jest.setSystemTime(time);
        await expect(f.create(input)).rejects.toMatchObject(noAnswer);
      }
      const [[first], [second]] = f.createLedger.mock.calls;
      expect(second.files).not.toEqual(first.files);
      f.make("book", first.files, midnight + 6 * SECOND);
      await expect(f.create(input)).resolves.toMatchObject({
        id: "alice/book",
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it("creates the ledger when the attempts made none, and finds the one a later attempt made", async () => {
    const f = setup();
    f.fates.push(
      "never runs, answer lost",
      "never runs, answer lost",
      "makes it, answer lost",
    );
    for (let n = 0; n < 3; n += 1) {
      await expect(f.create()).rejects.toMatchObject(noAnswer);
      f.wait(10 * MINUTE);
    }
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
    expect(f.createLedger).toHaveBeenCalledTimes(3);
  });

  it("frees the id when the request never went out", async () => {
    const f = setup();
    f.fates.push("never reached");
    await expect(f.create()).rejects.toMatchObject(noAnswer);
    expect(f.status()).toBeUndefined();
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
  });

  it.each([
    ["other files", { "main.bean": "; mine\n" }, 0],
    ["its files, from before the attempt", undefined, -MINUTE],
    ["its files, from long after it", undefined, 10 * MINUTE],
  ])(
    "never returns another ledger of that name: %s",
    async (_what, files, age) => {
      const f = setup();
      f.fates.push("never runs, answer lost");
      await expect(f.create()).rejects.toMatchObject(noAnswer);
      const [[sent]] = f.createLedger.mock.calls;
      f.make("book", files ?? sent.files, NOW + age);
      // Holding the same files later on does not make it the attempt's.
      f.repos.get("book")!.commits.push(sent.files);
      f.wait(Math.max(age, 0) + MINUTE);

      await expect(f.create()).rejects.toMatchObject(nameTaken);
      // The attempt is still unanswered: with the name free, the id works.
      f.repos.clear();
      await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
    },
  );

  it("allows for a Git host whose clock is a little behind", async () => {
    const f = setup();
    f.fates.push("makes it, answer lost");
    await expect(f.create()).rejects.toMatchObject(noAnswer);
    f.repos.get("book")!.createdAt -= 5 * SECOND;
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
  });

  it("answers in progress while the ledger has no files yet, but not for good", async () => {
    const f = setup();
    f.fates.push("stops before the files");
    await expect(f.create()).rejects.toMatchObject(noAnswer);
    const repo = f.repos.get("book")!;
    await expect(f.create()).rejects.toMatchObject(inProgress);
    // The server itself waits 90 seconds for the service.
    f.wait(2 * MINUTE);
    await expect(f.create()).rejects.toMatchObject(inProgress);
    expect(f.createLedger).toHaveBeenCalledTimes(1);

    // The service died there: the name is taken by a ledger without files.
    f.wait(2 * MINUTE);
    await expect(f.create()).rejects.toMatchObject(nameTaken);
    expect(f.repos.get("book")).toBe(repo);
    f.repos.clear();
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
  });

  it.each([
    ["taken", true, inProgress],
    ["counted by the plan", false, inProgress],
  ])(
    "looks again when a late first attempt got the name %s first",
    async (_what, paid, answer) => {
      const f = setup({ paid });
      f.fates.push("never runs, answer lost");
      await expect(f.create()).rejects.toMatchObject(noAnswer);
      const files = f.createLedger.mock.calls[0]![0].files;
      // It creates the repository just after the repeat has looked for it.
      jest.spyOn(f.repos, "get").mockImplementationOnce(() => {
        f.make("book");
        return undefined;
      });
      await expect(f.create()).rejects.toMatchObject(answer);
      f.repos.get("book")!.commits.push(files);
      await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
    },
  );

  it.each(["failHost", "failCommits"] as const)(
    "neither creates nor forgets while it cannot look (%s)",
    async (fail) => {
      const f = setup();
      f.fates.push("makes it, answer lost");
      await expect(f.create()).rejects.toMatchObject(noAnswer);
      f[fail](true);
      await expect(f.create()).rejects.toMatchObject(noAnswer);
      expect(f.status()).toBe("unanswered");
      expect(f.createLedger).toHaveBeenCalledTimes(1);
      f[fail](false);
      await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
    },
  );

  it("still refuses the id for a different request", async () => {
    const f = setup();
    f.fates.push("makes it, answer lost");
    await expect(f.create()).rejects.toMatchObject(noAnswer);
    await expect(f.create({ name: "other" })).rejects.toMatchObject({
      category: "VALIDATION_FAILED",
      metadata: { field: "requestId" },
    });
    await expect(f.create()).resolves.toMatchObject({ id: "alice/book" });
  });

  it("answers in progress when the first attempt outlasts the wait for the lock", async () => {
    const f = setup();
    const acquire = lock.acquire.bind(lock) as (
      key: string,
      run: () => unknown,
      options: { timeout: number },
    ) => Promise<unknown>;
    jest
      .spyOn(lock, "acquire")
      .mockImplementation(((key: string, run: () => unknown) =>
        acquire(key, run, { timeout: 20 })) as never);
    let answer = () => {};
    f.createLedger.mockImplementationOnce(async ({ name, files }) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      f.make(name, files);
      return envelope({ name, full_name: `alice/${name}` });
    });
    const first = f.create();
    await expect(f.create()).rejects.toMatchObject(inProgress);
    const plain = f.create({ requestId: undefined });
    await expect(plain).rejects.toThrow("async-lock timed out");
    answer();
    const ledger = await first;
    await expect(f.create()).resolves.toEqual(ledger);
  });
});
