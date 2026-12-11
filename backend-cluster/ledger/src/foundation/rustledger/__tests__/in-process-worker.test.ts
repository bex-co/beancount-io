import { Worker } from "node:worker_threads";
import type { DirectiveJson } from "@rustledger/wasm";
import {
  captureDirectiveSourceLocations,
  restoreDirectiveSourceLocations,
} from "../plugins/provenance";
import { RustledgerWorkerPool } from "../rustledger-worker-pool";

/**
 * w31-routine/467: under jest the pool answers each task on the calling
 * thread, through the handler a worker thread runs. A thread loaded that
 * handler through ts-node, outside jest's transform cache, so on a loaded
 * machine every service suite whose reads filter ran past jest's 10 s limit
 * waiting for its worker to start. `verify:rustledger` runs the thread.
 */
jest.mock("node:worker_threads", () => ({
  ...jest.requireActual("node:worker_threads"),
  Worker: jest.fn(() => {
    throw new Error("a worker thread was started");
  }),
}));

const DIRECTIVES: DirectiveJson[] = [
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:Cash",
    currencies: ["USD"],
  },
  {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration: "groceries",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "12", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-12", currency: "USD" } },
    ],
  },
];

describe("the pool's worker under jest", () => {
  let pool: RustledgerWorkerPool;
  beforeEach(() => {
    pool = new RustledgerWorkerPool({ workerCount: 1 });
  });
  afterEach(() => pool.close());

  it("answers a filter without starting a thread", async () => {
    await expect(
      pool.filter(DIRECTIVES, { account: "Expenses" }),
    ).resolves.toEqual([1]);
    expect(Worker).not.toHaveBeenCalled();
  });

  it("takes each task as a copy, as postMessage hands it to a thread", async () => {
    restoreDirectiveSourceLocations(DIRECTIVES, [
      { filename: "main.bean", lineno: 1 },
      { filename: "main.bean", lineno: 2 },
    ]);
    // A copy carries none of the identity-keyed source locations, so a
    // `filename:` filter matches nothing unless they are sent with the task.
    await expect(
      pool.filter(DIRECTIVES, { filter: "filename:main" }),
    ).resolves.toEqual([]);
    await expect(
      pool.filter(
        DIRECTIVES,
        { filter: "filename:main" },
        captureDirectiveSourceLocations(DIRECTIVES),
      ),
    ).resolves.toEqual([0, 1]);
  });
});
