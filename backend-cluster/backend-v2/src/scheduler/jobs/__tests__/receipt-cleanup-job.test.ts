import http from "node:http";
import type { AddressInfo } from "node:net";
import cron from "node-cron";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import { inMemoryReceiptCleanups } from "@/features/s3/data/receipt-cleanup-model/__tests__/in-memory-receipt-cleanups";
import { startObjectStore } from "@/features/s3/__tests__/fake-object-store";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import {
  fakeClockOnly,
  shortenTimeLimits,
} from "@/shared/__tests__/helpers/fake-time";
import { logger } from "@/shared/logger";
import { JobScheduler } from "../../job-scheduler";
import { createReceiptCleanupJob } from "../receipt-cleanup-job";

/**
 * The one job that deletes receipts, permanently, over the real Gitea and S3
 * clients against loopback servers. Each test is a sequence of events; what
 * matters in each is which receipts are left.
 */
jest.mock("@/shared/logger", () => {
  const log = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: () => log,
  };
  return { logger: log };
});
/** Registers the jobs and runs none: each test runs the clean-up itself. */
jest.mock("node-cron", () => ({
  schedule: jest.fn(() => ({ stop: jest.fn() })),
}));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The first run at 04:25 finds a ledger deleted the evening before. */
const RUN = new Date("2026-12-02T04:25:00Z");
const DELETED = new Date("2026-12-01T20:00:00Z");
const CREATED = new Date("2026-06-01T09:00:00Z");
const RECEIPT = "assets/repo_42/2026-09-01-abcdefgh.pdf";
const OTHERS = [
  "assets/repo_4/2026-09-01-abcdefgh.pdf",
  "assets/repo_421/2026-09-01-abcdefgh.pdf",
];

type Answer = number | "never";

/** Gitea's two reads the job makes, as its 1.24 answers them. */
async function startGitea() {
  const gitea = {
    /** The repositories that exist. */
    repos: new Set<number>(),
    /** Whether the job's account still is an administrator. */
    administrator: true as boolean | undefined,
    /** What `GET /user` answers instead of the account. */
    user: undefined as Answer | undefined,
    /** What a repository read answers instead of what is there. */
    repo: undefined as Answer | undefined,
    /** When it says the ledgers that exist were created. */
    createdAt: undefined as Date | undefined,
    onRepoRead: () => {},
    requests: [] as string[],
  };
  const server = http.createServer((request, response) => {
    const path = request.url ?? "";
    gitea.requests.push(path);
    const send = (status: number, body: unknown) =>
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(body));
    const isUser = path === "/api/v1/user";
    if (!isUser) gitea.onRepoRead();
    const instead = isUser ? gitea.user : gitea.repo;
    if (instead === "never") return;
    if (instead !== undefined) return send(instead, { message: "refused" });
    if (isUser) {
      return send(200, { login: "admin", is_admin: gitea.administrator });
    }
    const id = Number(path.slice("/api/v1/repositories/".length));
    // Every ledger here is private: only an administrator is told of it.
    return gitea.administrator && gitea.repos.has(id)
      ? send(200, { id, full_name: "ada/books", created_at: gitea.createdAt })
      : send(404, { message: "The target couldn't be found." });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    gitea,
    client: new GiteaApi({ baseUrl: `http://127.0.0.1:${port}/api/v1` }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

let closing: (() => Promise<void>)[] = [];

async function setup({ bucket = "fixture", receiptDeletion = true } = {}) {
  const store = await startObjectStore();
  const { gitea, client, close } = await startGitea();
  closing.push(store.close, close);
  const cleanups = inMemoryReceiptCleanups();
  const storage = new AssetStorageService(
    {
      region: "us-east-1",
      bucket,
      accessKeyId: "x",
      secretAccessKey: "x",
      endpoint: store.endpoint,
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
    },
    {} as never,
    { tempAssetMaxBytes: 1024 },
  );
  const getAdminApiClient = jest.fn(() => client);
  const layers = {
    database: { db: cleanups.db, models: { receiptCleanup: cleanups.model } },
    clients: { giteaClientFactory: { getAdminApiClient } },
    services: { assetStorage: storage },
  } as unknown as AppLayers;
  const config = { receiptDeletion } as AppConfig;
  const job = createReceiptCleanupJob(layers, config);
  for (const key of [RECEIPT, ...OTHERS])
    store.put(key, Buffer.from(key), new Date("2026-09-01T00:00:00Z"));
  gitea.repos.add(4).add(421);

  return {
    store,
    gitea,
    cleanups,
    config,
    getAdminApiClient,
    receipts: () => store.keys("assets/repo_42/"),
    /** Records ledger 42's deletion, as the deletion itself does. */
    record: (recordedAt = DELETED, ledgerCreatedAt = CREATED) =>
      cleanups.model.record(cleanups.db, {
        ledgerRepoId: 42,
        ledgerCreatedAt,
        recordedAt,
      }),
    /** A new process with the switch as given; its start-up work is done. */
    restart: async (receiptDeletion: boolean) => {
      config.receiptDeletion = receiptDeletion;
      new JobScheduler(layers, config).start();
      await new Promise(setImmediate);
    },
    /** The daily run, `day` days after the first. */
    runOnDay: async (day: number) => {
      jest.setSystemTime(RUN.getTime() + day * DAY);
      await job.task();
    },
  };
}

/** The run's one summary line. */
const summary = () => jest.mocked(logger.info).mock.calls.at(-1)?.[1];

beforeEach(() => {
  jest.clearAllMocks();
  fakeClockOnly(RUN);
});
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  await Promise.all(closing.map((close) => close()));
  closing = [];
});

describe("a deleted ledger's receipts", () => {
  it("are all there on day 6 and all gone on day 7, and nothing else is", async () => {
    const f = await setup();
    await f.record();

    for (let day = 0; day <= 6; day++) {
      await f.runOnDay(day);
      expect(f.receipts()).toEqual([RECEIPT]);
      expect(summary()).toMatchObject({ waiting: 1, cleaned: 0 });
    }
    expect(f.store.requests).toEqual([]);

    await f.runOnDay(7);
    expect(f.store.keys("").sort()).toEqual(OTHERS);
    expect(f.cleanups.rows()).toEqual([]);
    expect(summary()).toMatchObject({ cleaned: 1, receiptsDeleted: 1 });
  });

  it("wait a week from the run that found the ledger gone, not from the deletion", async () => {
    const f = await setup();
    await f.record();

    await f.runOnDay(30);
    expect(f.receipts()).toEqual([RECEIPT]);
    await f.runOnDay(37);
    expect(f.receipts()).toEqual([]);
  });

  it.each([
    ["is down", { list: 500 }],
    ["fails a delete", { delete: 500 }],
    ["refuses to list", { list: 403 }],
    ["refuses to delete", { delete: 403 }],
  ])("are retried by the next run when the store %s", async (_why, answers) => {
    const f = await setup();
    await f.record();
    await f.runOnDay(0);

    Object.assign(f.store.answers, answers);
    await f.runOnDay(7);
    expect(f.receipts()).toEqual([RECEIPT]);
    expect(f.cleanups.rows()).toHaveLength(1);
    const refused = Object.values(answers)[0] === 403;
    expect(summary()).toMatchObject({
      cleaned: 0,
      refused: refused ? 1 : 0,
      failed: refused ? 0 : 1,
    });
    // Operators read what to grant in the log.
    const [line] = jest.mocked(logger.info).mock.calls.at(-1)!;
    expect(line.includes("s3:DeleteObject")).toBe(refused);

    Object.assign(f.store.answers, { list: undefined, delete: undefined });
    await f.runOnDay(8);
    expect(f.receipts()).toEqual([]);
    expect(f.cleanups.rows()).toEqual([]);
  });

  it("go for one ledger when another's fail", async () => {
    const f = await setup();
    await f.cleanups.model.record(f.cleanups.db, {
      ledgerRepoId: 41,
      ledgerCreatedAt: new Date(NaN),
      recordedAt: DELETED,
    });
    await f.record();
    await f.runOnDay(0);
    await f.runOnDay(7);

    expect(f.receipts()).toEqual([]);
    expect(f.cleanups.rows()).toMatchObject([{ ledgerRepoId: 41 }]);
    expect(summary()).toMatchObject({ cleaned: 1, failed: 1 });
  });
});

describe("a ledger that is there keeps every receipt, and is forgotten", () => {
  it("after a deletion that was refused", async () => {
    const f = await setup();
    f.gitea.repos.add(42);
    await f.record();

    await f.runOnDay(0);
    expect(f.cleanups.rows()).toEqual([]);
    expect(summary()).toMatchObject({ exist: 1, waiting: 0 });
    await f.runOnDay(8);
    expect(f.receipts()).toEqual([RECEIPT]);
  });

  it.each([
    ["before day 7", 3, 4],
    // The runs between were missed, so the first to look is past the week.
    ["after day 7 of a missed run", 6, 9],
  ])("when a restored Gitea brought it back %s", async (_when, back, run) => {
    const f = await setup();
    await f.record();
    await f.runOnDay(0);

    jest.setSystemTime(RUN.getTime() + back * DAY);
    f.gitea.repos.add(42);
    await f.runOnDay(run);
    expect(f.cleanups.rows()).toEqual([]);

    // Deleted again, but unrecorded: nothing left over deletes its receipts.
    f.gitea.repos.delete(42);
    await f.runOnDay(run + 30);
    expect(f.receipts()).toEqual([RECEIPT]);
  });

  it("but not within an hour: its deletion may be under way", async () => {
    const f = await setup();
    f.gitea.repos.add(42);
    await f.record(new Date(RUN.getTime() - 60_000));

    await f.runOnDay(0);
    expect(f.cleanups.rows()).toHaveLength(1);
    expect(summary()).toMatchObject({ exist: 0, waiting: 1 });
  });

  it("unless it was deleted again while the run looked", async () => {
    const f = await setup();
    f.gitea.repos.add(42);
    await f.record();
    const again = new Date(RUN.getTime() + 1000);
    f.gitea.onRepoRead = () => void f.record(again);

    await f.runOnDay(0);
    expect(f.cleanups.rows()).toMatchObject([{ recordedAt: again }]);
  });
});

it("starts a new week for a ledger deleted a second time", async () => {
  const f = await setup();
  await f.record();
  await f.runOnDay(0);
  await f.record(new Date(RUN.getTime() + 5 * DAY));

  await f.runOnDay(7);
  expect(f.receipts()).toEqual([RECEIPT]);
  await f.runOnDay(14);
  expect(f.receipts()).toEqual([]);
});

it("keeps the receipts of a new ledger that got the ID of a deleted one", async () => {
  const f = await setup();
  await f.record();
  await f.runOnDay(0);
  const written = new Date(RUN.getTime() + 7 * DAY);
  const newer = "assets/repo_42/2026-12-09-ijklmnop.pdf";
  // Created between the run's look at Gitea and its look at the store.
  f.gitea.onRepoRead = () => {
    f.gitea.onRepoRead = () => {};
    setImmediate(() => {
      f.gitea.repos.add(42);
      f.store.put(newer, Buffer.from("new"), written);
    });
  };

  await f.runOnDay(7);
  expect(f.receipts()).toEqual([newer]);
});

describe("a ledger found gone is looked up again right before its receipts go", () => {
  /** On day 7, with `change` made once Gitea has said the ledger is gone. */
  async function changedDuringRun(
    change: (f: Awaited<ReturnType<typeof setup>>) => void,
  ) {
    const f = await setup();
    await f.record();
    await f.runOnDay(0);
    f.gitea.onRepoRead = () => {
      f.gitea.onRepoRead = () => {};
      setImmediate(() => change(f));
    };
    await f.runOnDay(7);
    return f;
  }

  it.each([
    ["is back", CREATED],
    ["is there, created an hour after the deletion", new Date(+DELETED + HOUR)],
  ])("and keeps them when it %s", async (_why, createdAt) => {
    const f = await changedDuringRun(({ gitea }) => {
      gitea.repos.add(42);
      gitea.createdAt = createdAt;
    });
    expect(f.receipts()).toEqual([RECEIPT]);
    expect(f.cleanups.rows()).toEqual([]);
    expect(summary()).toMatchObject({ exist: 1, cleaned: 0 });

    // Forgotten: only another recorded deletion can take them.
    f.gitea.repos.delete(42);
    await f.runOnDay(37);
    expect(f.receipts()).toEqual([RECEIPT]);
  });

  it("and keeps them when something other than a ledger is answered", async () => {
    const f = await changedDuringRun(({ gitea }) => (gitea.repo = 200));
    expect(f.receipts()).toEqual([RECEIPT]);
  });

  it.each([401, 403, 429, 500, 503])(
    "and keeps them until the next run when that answers %i",
    async (status) => {
      const f = await changedDuringRun(({ gitea }) => (gitea.repo = status));
      expect(f.receipts()).toEqual([RECEIPT]);
      expect(f.cleanups.rows()).toHaveLength(1);
      expect(summary()).toMatchObject({ failed: 1, cleaned: 0 });

      f.gitea.repo = undefined;
      await f.runOnDay(8);
      expect(f.receipts()).toEqual([]);
    },
  );

  it("and only they go when a ledger created during the run got its ID", async () => {
    const newer = "assets/repo_42/2026-12-09-ijklmnop.pdf";
    const f = await changedDuringRun(({ gitea, store }) => {
      gitea.repos.add(42);
      gitea.createdAt = new Date(RUN.getTime() + 7 * DAY + 1000);
      store.put(newer, Buffer.from("new"), gitea.createdAt);
    });
    expect(f.receipts()).toEqual([newer]);
  });
});

describe("when Gitea cannot be believed, nothing is deleted", () => {
  /** On day 7, with everything else ready for the deletion. */
  async function dueFixture() {
    const f = await setup();
    await f.record();
    await f.runOnDay(0);
    jest.clearAllMocks();
    f.gitea.requests.length = 0;
    return f;
  }

  it.each([
    ["is no longer an administrator", { administrator: false }],
    ["leaves out whether it is one", { administrator: undefined }],
    ["is refused with 401", { user: 401 }],
    ["is refused with 403", { user: 403 }],
    // Gitea waiting to be installed, or another server at its address.
    ["is answered 404 like everything else", { user: 404, repo: 404 }],
    ["meets a failing Gitea", { user: 500 }],
  ])("as the job's account %s", async (_why, answers) => {
    const f = await dueFixture();
    Object.assign(f.gitea, answers);

    await f.runOnDay(7);
    expect(f.receipts()).toEqual([RECEIPT]);
    expect(f.cleanups.rows()).toHaveLength(1);
    // Said once, and the run stops there.
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(f.gitea.requests).toEqual(["/api/v1/user"]);
  });

  it("as the account loses its administrator rights during the run", async () => {
    const f = await dueFixture();
    f.gitea.onRepoRead = () => {
      f.gitea.administrator = false;
    };

    await f.runOnDay(7);
    expect(f.receipts()).toEqual([RECEIPT]);
    expect(f.cleanups.rows()).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 429, 500, 503])(
    "as the ledger's lookup answers %i",
    async (status) => {
      const f = await dueFixture();
      f.gitea.repo = status;

      await f.runOnDay(7);
      expect(f.receipts()).toEqual([RECEIPT]);
      expect(f.cleanups.rows()).toHaveLength(1);
      expect(summary()).toMatchObject({ failed: 1, cleaned: 0 });
    },
  );

  it.each(["user", "repo"] as const)(
    "as its %s read is never answered",
    async (read) => {
      const f = await dueFixture();
      f.gitea[read] = "never";
      shortenTimeLimits(50);

      await f.runOnDay(7);
      expect(f.receipts()).toEqual([RECEIPT]);
      expect(f.cleanups.rows()).toHaveLength(1);
    },
  );

  it("and a lookup that failed does not count as gone", async () => {
    const f = await setup();
    await f.record();
    f.gitea.repo = 500;
    await f.runOnDay(0);
    f.gitea.repo = undefined;
    await f.runOnDay(7);
    expect(f.receipts()).toEqual([RECEIPT]);
  });
});

describe("with RECEIPT_DELETION off", () => {
  it("deletes nothing, asks Gitea nothing, and says in one line how many ledgers wait", async () => {
    const f = await setup({ receiptDeletion: false });
    await f.record();

    for (const day of [0, 7, 30]) {
      jest.clearAllMocks();
      await f.runOnDay(day);
      expect(jest.mocked(logger.info).mock.calls).toEqual([
        [expect.stringContaining("RECEIPT_DELETION is off"), { ledgers: 1 }],
      ]);
    }
    expect(f.receipts()).toEqual([RECEIPT]);
    expect(f.cleanups.rows()).toHaveLength(1);
    expect(f.gitea.requests).toEqual([]);
    expect(f.store.requests).toEqual([]);
  });

  it("starts a new week each time it is turned on", async () => {
    const f = await setup();
    await f.record();
    await f.runOnDay(0);
    f.config.receiptDeletion = false;
    await f.runOnDay(1);
    f.config.receiptDeletion = true;

    for (const day of [30, 36]) {
      await f.runOnDay(day);
      expect(f.receipts()).toEqual([RECEIPT]);
    }
    await f.runOnDay(37);
    expect(f.receipts()).toEqual([]);
  });

  it("starts a new week when it is turned off and on again between two runs", async () => {
    const f = await setup();
    await f.record();
    await f.runOnDay(0);

    jest.setSystemTime(RUN.getTime() + 6.9 * DAY);
    await f.restart(false);
    await f.restart(true);
    for (const day of [7, 13]) {
      await f.runOnDay(day);
      expect(f.receipts()).toEqual([RECEIPT]);
    }
    await f.runOnDay(14);
    expect(f.receipts()).toEqual([]);
  });
});

it("does not start a new week when a server starts with the switch on", async () => {
  const f = await setup();
  await f.record();
  for (let day = 0; day < 7; day++) {
    await f.runOnDay(day);
    await f.restart(true);
  }
  await f.runOnDay(7);
  expect(f.receipts()).toEqual([]);
});

describe("a server that starts with the switch off", () => {
  it("goes on without the table, and says that no new week began", async () => {
    const f = await setup();
    f.cleanups.table.missing = true;

    await f.restart(false);
    expect(cron.schedule).toHaveBeenCalled();
    expect(jest.mocked(logger.error).mock.calls).toEqual([
      [expect.stringContaining("were not restarted"), expect.anything()],
    ]);
  });

  it("does not wait for a database that never answers", async () => {
    const f = await setup();
    const clearing = jest
      .spyOn(f.cleanups.model, "clearMissing")
      .mockReturnValue(new Promise(() => {}));

    await f.restart(false);
    expect(clearing).toHaveBeenCalledTimes(1);
    expect(cron.schedule).toHaveBeenCalled();
  });
});

it.each([true, false])(
  "does nothing, and says nothing, without a bucket (switch on: %s)",
  async (receiptDeletion) => {
    const f = await setup({ bucket: "", receiptDeletion });
    await f.record();
    for (const day of [0, 7, 14]) await f.runOnDay(day);

    expect(f.cleanups.rows()).toHaveLength(1);
    expect(f.getAdminApiClient).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  },
);

it("does nothing, and says nothing, without a deleted ledger", async () => {
  const f = await setup();
  await f.runOnDay(0);
  expect(f.getAdminApiClient).not.toHaveBeenCalled();
  expect(f.store.requests).toEqual([]);
  expect(logger.info).not.toHaveBeenCalled();
});
