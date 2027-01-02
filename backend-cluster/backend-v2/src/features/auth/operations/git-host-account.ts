import type { User } from "@/features/auth/data/user-model/types";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  FavaApiError,
  favaApiErrorToDomainError,
  type FavaApiClient,
} from "@/foundation/fava";
import { generateLedgerPassword } from "@/features/auth/utils/ledger-password";
import { UsernameUnavailableError } from "@/features/auth/utils/username-rule";
import {
  InternalServerError,
  ServiceUnavailableError,
  UnconfirmedWriteError,
} from "@/shared/errors";
import { logger } from "@/shared/logger";

const log = logger.child({ module: "git-host-account" });

/**
 * A user's account on the Git host, which owns their ledgers under its name.
 *
 * No transaction spans that host and our database, so they agree like this:
 *
 * - The host goes first. Our row takes a name or an address when the host is
 *   known to have it: inside the transaction, just before it commits.
 * - An account is told by its ID there and by the password that only our row
 *   holds. A name alone says nothing: names change hands.
 * - A change that gets no answer is asked about, sent once more if the host
 *   does not have it, and asked about again. Each says what to have, not what
 *   to add, so a second one changes nothing.
 * - What can be left is a host that is ahead of our row: it cannot be asked
 *   either, it makes the change after we stopped asking, or the commit fails.
 *   The next change finds the account where it is. For a name, which every
 *   ledger hangs on, so does the next read of the profile (`AccountService`);
 *   for a sign-up, the next one for the address (`sign-up-password`).
 */
export type GitHost = {
  /** The ledger service, which makes the changes. */
  admin: Pick<FavaApiClient["admin"], "createUser" | "renameUser" | "editUser">;
  /** Says whose an account is. Without it a lost answer stays unknown. */
  gitea?: GitHostClients;
};

export type GitHostClients = Pick<
  IGiteaClientFactory,
  "getAdminApiClient" | "getPasswordApiClient"
>;

type GitHostAccount = { id: number; login: string; email: string };

/** Our row's half: the name we think it has, and its password. */
type AccountRow = Pick<User, "id" | "ledger_username" | "ledger_password">;

const ASK_WITHIN_MS = 10_000;

/** @returns null when the host answers `noneStatus`; throws without an answer */
async function ask(
  response: Promise<{ data: Partial<GitHostAccount> | null }>,
  noneStatus: number,
): Promise<GitHostAccount | null> {
  try {
    const { id, login, email } = (await response).data ?? {};
    if (id && login) return { id, login, email: email ?? "" };
  } catch (error) {
    if ((error as { status?: unknown } | null)?.status === noneStatus)
      return null;
  }
  throw new ServiceUnavailableError("Git host");
}

const askParams = () => ({
  format: "json" as const,
  signal: AbortSignal.timeout(ASK_WITHIN_MS),
});

/** The account that `password` opens under `login`, a name or an address. */
function signedInAs(
  gitea: GitHostClients,
  login: string,
  password: string,
): Promise<GitHostAccount | null> {
  return ask(
    gitea
      .getPasswordApiClient(login, password)
      .user.userGetCurrent(askParams()),
    401,
  );
}

/**
 * The user's account as the host has it now, under its old name or a new one.
 * The host remembers whose a former name was; the password, and the same ID,
 * say that it is this user's. Null when none can be shown to be.
 */
export async function findGitHostAccount(
  gitea: GitHostClients,
  { ledger_username: name, ledger_password: password }: AccountRow,
): Promise<GitHostAccount | null> {
  const here = await signedInAs(gitea, name, password);
  if (here) return here;
  const now = await ask(
    gitea.getAdminApiClient().users.userGet(name, askParams()),
    404,
  );
  if (!now || now.login.toLowerCase() === name.toLowerCase()) return null;
  const moved = await signedInAs(gitea, now.login, password);
  return moved?.id === now.id ? moved : null;
}

/**
 * The account a change is about to be sent for, or undefined when the host
 * cannot be asked: the change then goes out under the name we have, and the
 * host answers it or nothing does. Never sent when that name is not the user's.
 */
async function accountToChange(
  { gitea }: GitHost,
  row: AccountRow,
): Promise<GitHostAccount | undefined> {
  if (!gitea) return undefined;
  const account = await findGitHostAccount(gitea, row).catch(() => undefined);
  if (account === null) {
    reportInDoubt(row.id);
    throw new InternalServerError("The account on the Git host is in doubt");
  }
  return account;
}

/** Names and addresses stay out: the user's ID finds them. */
export function reportInDoubt(userId: string): void {
  log.error(
    "No account on the Git host can be shown to be this user's; nothing was changed",
    { userId },
  );
}

/**
 * Send a change until the host is known to have it. `made` is asked after any
 * failure but one of connecting, a refusal too: an earlier attempt may have
 * made the change that this one is refused for.
 * @returns what `made` found, or null when the change itself was answered
 * @throws the refusal; or `UnconfirmedWriteError` when it cannot be told
 */
async function confirm(
  send: () => Promise<unknown>,
  made: (() => Promise<GitHostAccount | null>) | undefined,
): Promise<GitHostAccount | null> {
  for (let sentBefore = false; ; sentBefore = true) {
    try {
      await send();
      return null;
    } catch (error) {
      if (!(error instanceof FavaApiError)) throw error;
      if (error.notSent && !sentBefore) throw error;
      const refused = !error.notSent && !error.mayHaveLanded;
      if (!made) throw refused ? error : unconfirmed();
      const account = await made().catch((unasked: unknown) => {
        throw refused ? unasked : unconfirmed();
      });
      if (account) return account;
      if (refused) throw error;
      // One that took the whole limit would take it again.
      if (sentBefore || error.timedOut) throw unconfirmed();
    }
  }
}

const unconfirmed = () =>
  new UnconfirmedWriteError(
    "Ledger API",
    "No answer came back, so this change may have been made, or may still be made. Send the same change again: it finishes what was begun.",
  );

/** Gitea's words for a name that it will not give, and for an address. */
const NAME_TAKEN = /^user already exists\b/i;
const NAME_RESERVED = /^name (?:is reserved|pattern is not allowed)\b/i;
const ADDRESS_TAKEN = /^e-mail already in use\b/i;

/**
 * Whether the host keeps `username` for itself, for a sign-up to know before
 * it mails a code. The host has no such question, so it is asked for a second
 * account at its own admin's address: it judges a name before it looks for the
 * address, and gives an address only one account, so none is made.
 *
 * False also when it gives no answer, and for a name that is taken there: that
 * account can be the one an earlier sign-up for the address left, which
 * `createGitHostAccount` takes up. Creating the account tells in both cases.
 */
export async function isReservedByGitHost(
  gitea: GitHostClients,
  username: string,
): Promise<boolean> {
  const { user, admin } = gitea.getAdminApiClient();
  const params = askParams();
  try {
    const { email } = (await user.userGetCurrent(params)).data;
    if (!email) return false;
    const password = generateLedgerPassword();
    await admin.adminCreateUser({ username, email, password }, params);
    return false;
  } catch (error) {
    const said = (error as { error?: { message?: unknown } } | null)?.error;
    return (
      typeof said?.message === "string" && NAME_RESERVED.test(said.message)
    );
  }
}

/** What a failure says to a client; of a refused `username`, in our words. */
function forClient(error: unknown, operation: string, username?: string) {
  if (!(error instanceof FavaApiError)) return error;
  if (username !== undefined && NAME_TAKEN.test(error.message))
    return new UsernameUnavailableError(username);
  if (username !== undefined && NAME_RESERVED.test(error.message))
    return new UsernameUnavailableError(username, "RESERVED");
  // It is the server that was turned away, not the user, whom a client would
  // sign out.
  if (error.status === 401 || error.status === 403)
    return new InternalServerError(`Failed to ${operation}`, error);
  return favaApiErrorToDomainError(error, operation);
}

/** Change the user's account, until it `has` the change. */
async function change(
  host: GitHost,
  row: AccountRow,
  has: (account: GitHostAccount) => boolean,
  send: (name: string) => Promise<unknown>,
): Promise<void> {
  const account = await accountToChange(host, row);
  const name = account?.login ?? row.ledger_username;
  const { gitea } = host;
  await confirm(
    () => send(name),
    gitea &&
      (async () => {
        const now = await findGitHostAccount(gitea, {
          ...row,
          ledger_username: name,
        });
        return now && now.id === (account ?? now).id && has(now) ? now : null;
      }),
  );
}

/** Give the user's account the name `username`, and with it every ledger. */
export async function renameGitHostAccount(
  host: GitHost,
  row: AccountRow,
  username: string,
): Promise<void> {
  await change(
    host,
    row,
    ({ login }) => login === username,
    (name) => host.admin.renameUser(name, { new_username: username }),
  ).catch((error: unknown) => {
    throw forClient(error, "rename the account", username);
  });
}

/** Give the user's account the address `email`, in lower case. */
export async function setGitHostEmail(
  host: GitHost,
  row: AccountRow,
  email: string,
): Promise<void> {
  await change(
    host,
    row,
    (account) => account.email.toLowerCase() === email,
    (name) =>
      host.admin.editUser(name, { login_name: name, source_id: 0, email }),
  ).catch((error: unknown) => {
    throw forClient(error, "update the account's email");
  });
}

/**
 * Create the account of a new user. An earlier sign-up for the address can
 * have left one that no row here has. The password that `sign-up-password`
 * kept opens it, and it becomes this user's, under the name they ask for now.
 * One that the password does not open is somebody's, and is left alone.
 */
export async function createGitHostAccount(
  host: GitHost,
  row: AccountRow & Pick<User, "email">,
  params: Parameters<GitHost["admin"]["createUser"]>[1],
): Promise<void> {
  const { email, ledger_username: username, ledger_password: password } = row;
  const { gitea } = host;
  const left = await confirm(
    () => host.admin.createUser({ username, password, email }, params),
    gitea && (() => signedInAs(gitea, email, password)),
  ).catch((error: unknown) => {
    if (error instanceof FavaApiError && ADDRESS_TAKEN.test(error.message)) {
      // Whether an address has an account is not for the client to learn.
      log.error(
        "The Git host has an account at the address of a new sign-up that no account here can open; nothing was changed",
      );
      throw new InternalServerError("Could not create the account");
    }
    throw forClient(error, "create the account", username);
  });
  if (left && left.login !== username)
    await renameGitHostAccount(
      host,
      { ...row, ledger_username: left.login },
      username,
    );
}
