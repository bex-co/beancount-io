import http from "node:http";
import type { AddressInfo } from "node:net";
import { ApiClient } from "../api-client";
import { unwrapFavaResponse } from "../unwrap-response";

/**
 * w23-routine/548: a write that failed without an answer may have committed,
 * unless no connection was made. Real sockets, since what `fetch` throws is
 * what tells the two apart.
 */
describe("a ledger request that fails without an answer", () => {
  const servers: http.Server[] = [];
  const listen = async (handler: http.RequestListener) => {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    return (server.address() as AddressInfo).port;
  };
  afterEach(() =>
    Promise.all(
      servers
        .splice(0)
        .map((server) => new Promise((resolve) => server.close(resolve))),
    ),
  );
  const post = (baseUrl: string) =>
    unwrapFavaResponse(
      new ApiClient({ baseUrl }).ledgers.changeLedgerFiles("alice", "books", {
        files: [],
      }),
      "commit",
    );

  it("was not sent when nothing listens there, on one address or two", async () => {
    const port = await listen(() => undefined);
    await new Promise((resolve) => servers.pop()!.close(resolve));
    for (const host of ["127.0.0.1", "localhost"]) {
      await expect(post(`http://${host}:${port}`)).rejects.toMatchObject({
        category: "SERVICE_UNAVAILABLE",
        notSent: true,
      });
    }
  });

  it("was not sent when the host has no address", async () => {
    await expect(post("http://ledger.invalid")).rejects.toMatchObject({
      category: "SERVICE_UNAVAILABLE",
      notSent: true,
    });
  });

  it("may have been acted on when the connection drops, or a proxy answers", async () => {
    const dropped = await listen((request) => request.socket.destroy());
    const proxy = await listen((_request, response) => {
      response.writeHead(502);
      response.end("<html>");
    });
    for (const port of [dropped, proxy]) {
      await expect(post(`http://127.0.0.1:${port}`)).rejects.toMatchObject({
        category: "SERVICE_UNAVAILABLE",
        notSent: false,
      });
    }
  });
});
