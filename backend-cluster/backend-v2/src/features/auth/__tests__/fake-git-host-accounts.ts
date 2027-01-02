import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * The Git host's accounts and the ledger service before them, on one socket.
 * The answers were recorded from the ledger service and Gitea 1.24.7: a former
 * name leads to its account until another takes it, a former address still
 * signs in, and a refusal names what it refuses.
 */
export type Account = {
  id: number;
  login: string;
  password: string;
  /** The address in use first, then the former ones. */
  emails: string[];
  ledgers: string[];
};

/**
 * What becomes of one call to the ledger service: `lost` and `500` are made
 * without an answer, `never` is not made, `late` is made once {@link
 * FakeGitHost.land} is called, and `hangs` is not answered at all.
 */
export type Fate = "answered" | "lost" | "500" | "never" | "late" | "hangs";

const RESERVED = ["api", "new", "user"];
/** The host's own admin, as whom backend-v2 asks. Nobody else's name or address. */
const ADMIN = { id: 0, login: "admin", email: "admin@git.example.com" };
/** Gitea's `IsValidUsername`, asked before anything else about a name. */
export const nameFits = (name: string) =>
  /^[a-z\d][-.\w]*$/i.test(name) && !/[-._]{2,}|[-._]$/.test(name);
const json = (status: number, body: unknown, location?: string) => ({
  status,
  body: JSON.stringify(body),
  ...(location ? { location } : {}),
});
type Answer = ReturnType<typeof json>;
const ok = (data: unknown = null) => json(200, { success: true, data });
const refuse = (status: number, error: string) =>
  json(status, { success: false, error });

export class FakeGitHost {
  readonly accounts: Account[] = [];
  /** Every change sent to the ledger service, as `METHOD path`. */
  readonly changes: string[] = [];
  /** Every question asked of Gitea, as `who path`. */
  readonly questions: string[] = [];
  fate: (change: string) => Fate = () => "answered";
  /** Gitea does not answer questions, though the ledger service works. */
  silent = false;
  private readonly formerNames = new Map<string, Account>();
  private readonly pending: (() => unknown)[] = [];
  private nextId = 1;
  private readonly server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString();
      this.receive(req, body ? JSON.parse(body) : {}, res);
    });
  });
  url = "";

  async start(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  reset(): void {
    this.accounts.length = 0;
    this.changes.length = 0;
    this.questions.length = 0;
    this.pending.length = 0;
    this.formerNames.clear();
    this.fate = () => "answered";
    this.silent = false;
  }

  /** The late changes arrive. */
  land(): void {
    for (const make of this.pending.splice(0)) make();
  }

  add(login: string, password: string, email: string, ledgers: string[] = []) {
    const account = { id: this.nextId++, login, password, emails: [email] };
    this.accounts.push({ ...account, ledgers });
    this.formerNames.delete(login.toLowerCase());
    return this.accounts.at(-1)!;
  }

  called = (name: string) =>
    this.accounts.find(
      ({ login }) => login.toLowerCase() === name.toLowerCase(),
    );

  /** What `password` opens under a name or an address. */
  opens = (login: string, password: string): Account | undefined => {
    const account = login.includes("@")
      ? this.withEmail(login)
      : this.called(login);
    return account?.password === password ? account : undefined;
  };

  private withEmail = (email: string) =>
    this.accounts.find(({ emails }) => emails.includes(email.toLowerCase()));

  private receive(
    req: http.IncomingMessage,
    body: Record<string, string>,
    res: http.ServerResponse,
  ): void {
    const [, login = "", password = ""] =
      /^([^:]*):(.*)$/.exec(
        Buffer.from(
          (req.headers.authorization ?? "").replace(/^Basic /, ""),
          "base64",
        ).toString(),
      ) ?? [];
    const path = decodeURIComponent((req.url ?? "").split("?")[0]!);
    const answer = ({ status, body: text, location }: Answer) => {
      res.writeHead(status, {
        "content-type": "application/json",
        ...(location ? { location } : {}),
      });
      res.end(text);
    };
    if (path.startsWith("/api/v1")) {
      this.questions.push(`${login} ${path.slice("/api/v1".length)}`);
      if (this.silent) res.destroy();
      else
        answer(this.ask(path.slice("/api/v1".length), login, password, body));
      return;
    }
    if (req.method === "GET") {
      answer(this.list(path, login, password));
      return;
    }
    const change = `${req.method} ${path}`;
    this.changes.push(change);
    const make = () => this.change(req.method!, path, body);
    switch (this.fate(change)) {
      case "answered":
        answer(make());
        return;
      case "500":
        make();
        res.writeHead(500).end();
        return;
      case "lost":
        make();
        break;
      case "late":
        this.pending.push(make);
        break;
      case "hangs":
        return;
      case "never":
    }
    res.destroy();
  }

  /** Gitea's own API. */
  private ask(
    path: string,
    login: string,
    password: string,
    body: Record<string, string>,
  ): Answer {
    if (path === "/admin/users") {
      const [status, message] = this.refusal(body) ?? [201, "made"];
      if (status === 201) this.add(body.username!, body.password!, body.email!);
      return json(status, { message });
    }
    if (path === "/user" && login === ADMIN.login) return json(200, ADMIN);
    const view = ({ id, login, emails }: Account) => ({
      id,
      login,
      email: emails[0],
    });
    if (path === "/user") {
      const account = this.opens(login, password);
      return account ? json(200, view(account)) : json(401, { message: "no" });
    }
    const name = path.slice("/users/".length);
    const account = this.called(name);
    if (account) return json(200, view(account));
    const moved = this.formerNames.get(name.toLowerCase());
    return moved
      ? json(307, "", `/api/v1/users/${moved.login}`)
      : json(404, { message: "user redirect does not exist" });
  }

  /** The ledger service's list of a user's ledgers. */
  private list(path: string, login: string, password: string): Answer {
    const name = path.slice("/ledgers/users/".length);
    const account = this.opens(login, password);
    if (!account) return refuse(401, "user does not exist");
    return ok(
      (this.called(name) ?? account).ledgers.map((ledger, index) => ({
        id: account.id * 100 + index,
        full_name: `${account.login}/${ledger}`,
        created_at: "2026-06-01T09:00:00Z",
      })),
    );
  }

  /** Why a new account cannot be made, in the order that Gitea looks. */
  private refusal({
    username = "",
    email = "",
  }: Record<string, string>): [status: number, error: string] | null {
    if (!nameFits(username)) return [422, "[Username]: invalid username"];
    if (RESERVED.includes(username))
      return [422, `name is reserved [name: ${username}]`];
    if (this.called(username))
      return [409, `user already exists [name: ${username}]`];
    if (email === ADMIN.email || this.withEmail(email))
      return [422, `e-mail already in use [email: ${email}]`];
    return null;
  }

  private change(
    method: string,
    path: string,
    body: Record<string, string>,
  ): Answer {
    if (path === "/admin/users") {
      const refusal = this.refusal(body);
      if (refusal) return refuse(...refusal);
      const made = this.add(body.username!, body.password!, body.email!);
      return ok({ id: made.id, login: made.login });
    }
    const [name, verb] = path.slice("/admin/users/".length).split("/");
    const account =
      this.called(name!) ?? this.formerNames.get(name!.toLowerCase());
    if (!account) return refuse(404, "user redirect does not exist");
    if (method === "PATCH") {
      const holder = this.withEmail(body.email!);
      if (holder && holder !== account)
        return refuse(400, `e-mail already in use [email: ${body.email}]`);
      account.emails = [
        body.email!,
        ...account.emails.filter((email) => email !== body.email),
      ];
      return ok({ id: account.id, login: account.login });
    }
    if (verb !== "rename") throw new Error(`no such change: ${path}`);
    const next = body.new_username!;
    if (next === account.login) return ok();
    if (!nameFits(next)) return refuse(422, `name is invalid [${next}]`);
    const holder = this.called(next);
    if (holder && holder !== account)
      return refuse(409, `user already exists [name: ${next}]`);
    if (RESERVED.includes(next))
      return refuse(422, `name is reserved [name: ${next}]`);
    this.formerNames.set(account.login.toLowerCase(), account);
    this.formerNames.delete(next.toLowerCase());
    account.login = next;
    return ok();
  }
}
