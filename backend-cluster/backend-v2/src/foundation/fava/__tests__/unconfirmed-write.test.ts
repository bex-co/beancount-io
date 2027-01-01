import http from "node:http";
import type { AddressInfo } from "node:net";
import { envelopeFromThrown } from "@/features/ai-agent/api/mcp-errors";
import { DomainError } from "@/shared/errors";
import { ApiClient } from "../api-client";
import { rethrowFavaError } from "../unwrap-response";

/**
 * w31-routine/791: a write whose answer is lost may have been made, and says
 * so; a read, and a write that never went out, are an outage to retry. Real
 * sockets, since how an answer goes missing is what is told apart.
 */
const servers: http.Server[] = [];
async function listen(answer: http.RequestListener): Promise<number> {
  // The request arrives whole before its answer goes missing.
  const server = http.createServer((request, response) => {
    request.resume().on("end", () => answer(request, response));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

const answers =
  (status: number, body = "", type = "text/html"): http.RequestListener =>
  (_request, response) => {
    response.writeHead(status, { "content-type": type });
    response.end(body);
  };
const json = (status: number, body: object) =>
  answers(status, JSON.stringify(body), "application/json");

const LOST: Record<string, http.RequestListener> = {
  "no answer before the deadline": () => undefined,
  "a connection that drops": (request) => request.socket.destroy(),
  "a 502 from a proxy": answers(502, "<html>"),
  "a 503 from a proxy": answers(503),
  "a 504 from a proxy": answers(504, "<html>"),
  "a 503 of the ledger service, which does not know": json(503, {
    success: false,
    error: "Gitea is temporarily unavailable",
  }),
  "a 500 of the ledger service": json(500, {
    success: false,
    error: "Internal server error",
  }),
  "a success that breaks off": (request, response) => {
    response.writeHead(200, { "content-length": "500" });
    response.write('{"success":true,');
    setTimeout(() => request.socket.destroy(), 5);
  },
  "a success that stalls": (_request, response) => {
    response.writeHead(200, { "content-length": "500" });
    response.write('{"success":true,');
  },
};

type Call = (client: ApiClient) => Promise<unknown>;
const ENTRY = { entry_hash: "h", sha256sum: "s" };
const WRITES: Record<string, Call> = {
  "a commit of files": (c) =>
    c.ledgers.changeLedgerFiles("alice", "books", { files: [] }),
  "a new file": (c) =>
    c.ledgers.createLedgerFile("alice", "books", { path: "a", content: "" }),
  "a new version of a file": (c) =>
    c.ledgers.updateLedgerFile("alice", "books", {
      path: "a",
      content: "",
      sha: "s",
    }),
  "a deleted file": (c) =>
    c.ledgers.deleteLedgerFile("alice", "books", { path: "a", sha: "s" }),
  "new entries": (c) =>
    c.entries.addBulkEntries("alice", "books", { entries: [] }),
  "an edited entry": (c) =>
    c.journal.updateSourceSlice("alice", "books", {
      ...ENTRY,
      new_content: "",
    }),
  "a deleted entry": (c) =>
    c.journal.deleteSourceSlice("alice", "books", ENTRY),
  "a new ledger": (c) => c.ledgers.createLedger({ name: "books", files: {} }),
  "a deleted ledger": (c) => c.ledgers.deleteLedger("alice", "books"),
  "a collaborator": (c) =>
    c.collaborators.addOrUpdateLedgerCollaborator("alice", "books", "bob", {
      permission: "read",
    }),
};
const READS: Record<string, Call> = {
  "a file": (c) => c.ledgers.getLedgerFile("alice", "books", { path: "a" }),
  "several files": (c) =>
    c.ledgers.getLedgerFilesContent("alice", "books", { files: ["a"] }),
  "a check of a change": (c) =>
    c.reports.checkProjectedErrors("alice", "books", { files: [] }),
  "a BQL query": (c) =>
    c.shell.queryShell("alice", "books", { query: "SELECT account" }),
  "a preview of new entries": (c) =>
    c.entries.addBulkEntries("alice", "books", { entries: [], dryRun: true }),
};

async function failure(port: number, call: Call): Promise<DomainError> {
  const client = new ApiClient({
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 150,
  });
  return call(client).then(
    () => Promise.reject(new Error("the call should have failed")),
    (error: unknown) => {
      try {
        return rethrowFavaError("call the ledger")(error);
      } catch (translated) {
        return translated as DomainError;
      }
    },
  );
}

const MAY_BE_MADE = {
  category: "SERVICE_UNAVAILABLE",
  message: expect.stringContaining("may have been made"),
  metadata: {
    service: "Ledger API",
    reasonCode: "WRITE_UNCONFIRMED",
    hint: expect.stringContaining("before sending it again"),
  },
};

describe("a ledger request whose answer is lost", () => {
  it.each(Object.entries(LOST))(
    "says of a write that it may have been made, after %s",
    async (_name, answer) => {
      const error = await failure(
        await listen(answer),
        WRITES["a commit of files"]!,
      );
      expect(error).toMatchObject(MAY_BE_MADE);
    },
  );

  it.each(Object.entries(WRITES))("says so of %s", async (_name, call) => {
    expect(
      await failure(await listen(LOST["a 502 from a proxy"]!), call),
    ).toMatchObject(MAY_BE_MADE);
  });

  it.each(Object.entries(LOST))(
    "keeps a read an outage to retry, after %s",
    async (name, answer) => {
      const late = /deadline|stalls/.test(name);
      for (const call of Object.values(READS)) {
        const error = await failure(await listen(answer), call);
        expect(error.category).toBe("SERVICE_UNAVAILABLE");
        expect(error.metadata).not.toHaveProperty("reasonCode");
        expect(envelopeFromThrown(error).hint).toMatch(
          late ? /^The ledger did not answer/ : /^A dependency is down\. Retry/,
        );
      }
    },
  );

  it("keeps a write that never went out an outage to retry", async () => {
    const port = await listen(() => undefined);
    await new Promise((done) => servers.pop()!.close(done));
    for (const call of Object.values(WRITES)) {
      const error = await failure(port, call);
      expect(error).toMatchObject({ notSent: true });
      expect(error.metadata).toEqual({ service: "Ledger API" });
      expect(envelopeFromThrown(error).hint).toMatch(/^A dependency is down/);
    }
  });

  it.each([400, 403, 404, 409, 413, 422, 429])(
    "takes a %i for the refusal it is",
    async (status) => {
      const error = await failure(
        await listen(json(status, { success: false, error: "no" })),
        WRITES["a commit of files"]!,
      );
      expect(error.category).not.toBe("SERVICE_UNAVAILABLE");
      expect(error.metadata ?? {}).not.toHaveProperty("reasonCode");
    },
  );
});
