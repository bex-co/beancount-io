import { config } from "@/config/config";
import { GiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import { ApiClient, FavaApiError } from "@/foundation/fava";
import { FakeGitHost, type Fate } from "../../__tests__/fake-git-host-accounts";
import {
  createGitHostAccount,
  findGitHostAccount,
  type GitHost,
  isReservedByGitHost,
  renameGitHostAccount,
  setGitHostEmail,
} from "../git-host-account";

/**
 * How a change at the Git host is settled when its answer is lost
 * (w31-routine/792), over HTTP against a stand-in. What our database makes of
 * it is in `unfinished-account-change.integration.test.ts`.
 */

const fake = new FakeGitHost();
const giteaUrl = config.gitea.internalBaseUrl;
const gitea = new GiteaClientFactory({} as never, {} as never, {
  favaApi: { baseUrl: "", adminUser: "admin", adminPassword: "fixture" },
});
const ROW = {
  id: "user_alice",
  ledger_username: "alice",
  ledger_password: "password-of-alice",
};
let host: GitHost;

beforeAll(async () => {
  await fake.start();
  config.gitea.internalBaseUrl = fake.url;
  const { admin } = new ApiClient({ baseUrl: fake.url, timeoutMs: 200 });
  host = { admin, gitea };
});
afterAll(async () => {
  config.gitea.internalBaseUrl = giteaUrl;
  await fake.stop();
});
beforeEach(() => fake.reset());

const addAlice = () =>
  fake.add("alice", ROW.ledger_password, "alice@example.com", ["books"]);
const unconfirmed = { metadata: { reasonCode: "WRITE_UNCONFIRMED" } };
const fates = (...turns: Fate[]) => {
  fake.fate = () => turns.shift() ?? "answered";
};

describe.each([
  [
    "a new name",
    () => renameGitHostAccount(host, ROW, "alicia"),
    () => fake.accounts[0]!.login === "alicia",
  ],
  [
    "a new address",
    () => setGitHostEmail(host, ROW, "new@example.com"),
    () => fake.accounts[0]!.emails[0] === "new@example.com",
  ],
  [
    "a new account",
    () =>
      createGitHostAccount(
        host,
        { ...ROW, ledger_username: "bob", email: "bob@example.com" },
        {},
      ),
    () => fake.opens("bob", ROW.ledger_password) !== undefined,
  ],
])("%s", (_what, change, isMade) => {
  beforeEach(addAlice);

  it("is sent once when it is answered", async () => {
    await change();
    expect(isMade()).toBe(true);
    expect(fake.changes).toHaveLength(1);
  });

  it.each<Fate>(["lost", "500"])(
    "is not sent again when it was made (%s)",
    async (fate) => {
      fates(fate);
      await change();
      expect(isMade()).toBe(true);
      expect(fake.changes).toHaveLength(1);
    },
  );

  it("is sent once more when it was not made, and no more", async () => {
    fates("never");
    await change();
    expect(isMade()).toBe(true);
    fake.reset();
    addAlice();
    fates("never", "never", "never");
    await expect(change()).rejects.toMatchObject(unconfirmed);
    expect(isMade()).toBe(false);
    expect(fake.changes).toHaveLength(2);
  });

  it("is not sent again when it took the whole limit", async () => {
    fates("hangs");
    await expect(change()).rejects.toMatchObject(unconfirmed);
    expect(fake.changes).toHaveLength(1);
  });

  it("is unconfirmed when nobody can be asked", async () => {
    fates("lost");
    fake.silent = true;
    await expect(change()).rejects.toMatchObject(unconfirmed);
    expect(fake.changes).toHaveLength(1);
  });

  it("is unconfirmed when it went out once and could not go out again", async () => {
    const down = new FavaApiError("down", undefined, undefined, false, 1, true);
    const gone = new FavaApiError("gone", undefined, undefined, false, 1);
    Object.assign(gone, { write: true });
    const send = jest.fn().mockRejectedValue(down).mockRejectedValueOnce(gone);
    const working = host;
    host = {
      admin: { renameUser: send, editUser: send, createUser: send },
      gitea,
    };
    await expect(change()).rejects.toMatchObject(unconfirmed);
    expect(send).toHaveBeenCalledTimes(2);
    // Never sent at all is an outage, and no more.
    send.mockReset().mockRejectedValue(down);
    await expect(change()).rejects.toMatchObject({
      category: "SERVICE_UNAVAILABLE",
      metadata: { service: "Ledger API" },
    });
    await expect(change()).rejects.not.toMatchObject(unconfirmed);
    expect(send).toHaveBeenCalledTimes(2);
    host = working;
  });
});

it.each([401, 403])(
  "a refusal of the server's own credentials does not read as the user's (%s)",
  async (status) => {
    addAlice();
    const renameUser = jest
      .fn()
      .mockRejectedValue(new FavaApiError("no", status));
    await expect(
      renameGitHostAccount(
        { admin: { ...host.admin, renameUser }, gitea },
        ROW,
        "alicia",
      ),
    ).rejects.toMatchObject({ category: "INTERNAL_SERVER_ERROR" });
  },
);

describe("whose an account is", () => {
  it("is found under the name it has now", async () => {
    const { id } = addAlice();
    await renameGitHostAccount(host, ROW, "alicia");
    await renameGitHostAccount(
      host,
      { ...ROW, ledger_username: "alicia" },
      "ally",
    );
    await expect(findGitHostAccount(gitea, ROW)).resolves.toMatchObject({
      id,
      login: "ally",
    });
  });

  it("is not told by a name alone", async () => {
    fake.add("alice", "somebody-else", "other@example.com");
    await expect(findGitHostAccount(gitea, ROW)).resolves.toBeNull();
    await expect(
      renameGitHostAccount(host, ROW, "alicia"),
    ).rejects.toMatchObject({ category: "INTERNAL_SERVER_ERROR" });
    expect(fake.changes).toEqual([]);
  });

  describe("when a name and the password lead to another ID", () => {
    /** Gitea's answers in turn, to `/user` and to `/users/{name}`. */
    const answering = (own: unknown[], called: unknown = undefined) =>
      ({
        getPasswordApiClient: () => ({
          user: {
            userGetCurrent: async () => {
              const data = own.length > 1 ? own.shift() : own[0];
              if (!data) throw Object.assign(new Error("no"), { status: 401 });
              return { data };
            },
          },
        }),
        getAdminApiClient: () => ({
          users: { userGet: async () => ({ data: called }) },
        }),
      }) as unknown as GitHost["gitea"] & object;
    const alice = { id: 7, login: "alice" };
    const other = { id: 8, login: "alicia" };

    it("does not take a change for made", async () => {
      const lost = new FavaApiError("gone", 500);
      Object.assign(lost, { write: true });
      const renameUser = jest.fn().mockRejectedValue(lost);
      await expect(
        renameGitHostAccount(
          {
            admin: { ...host.admin, renameUser },
            gitea: answering([alice, other]),
          },
          ROW,
          "alicia",
        ),
      ).rejects.toMatchObject(unconfirmed);
    });

    it("does not follow a former name", async () => {
      await expect(
        findGitHostAccount(
          answering([null, other], { ...alice, login: "alicia" }),
          ROW,
        ),
      ).resolves.toBeNull();
    });
  });

  it("is not guessed when the host does not answer", async () => {
    addAlice();
    fake.silent = true;
    await expect(findGitHostAccount(gitea, ROW)).rejects.toMatchObject({
      category: "SERVICE_UNAVAILABLE",
    });
  });
});

describe("whether a name is reserved", () => {
  beforeEach(addAlice);

  it.each([
    ["one that is", "user", true],
    ["a free one", "bob", false],
    ["a taken one", "alice", false],
  ])("is answered for %s, and no account is made", async (_case, name, is) => {
    await expect(isReservedByGitHost(gitea, name)).resolves.toBe(is);
    expect(fake.accounts.map(({ login }) => login)).toEqual(["alice"]);
    expect(fake.changes).toEqual([]);
  });

  it("is not known when the host does not answer", async () => {
    fake.silent = true;
    await expect(isReservedByGitHost(gitea, "user")).resolves.toBe(false);
  });

  it("is not asked without an address that is in use, which would make an account", async () => {
    const adminCreateUser = jest.fn();
    const without = {
      getAdminApiClient: () => ({
        user: { userGetCurrent: async () => ({ data: { login: "admin" } }) },
        admin: { adminCreateUser },
      }),
    } as unknown as NonNullable<GitHost["gitea"]>;
    await expect(isReservedByGitHost(without, "bob")).resolves.toBe(false);
    expect(adminCreateUser).not.toHaveBeenCalled();
  });
});
