import type { IModels } from "@/foundation/models";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { Identity } from "@/server/api/identity";
import type { ISendGrid } from "@/foundation/sendgrid";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { type AppConfig } from "@/config/config";
import { isSelfHost } from "@/config/self-host";
import {
  bannedUserMessage,
  welcomeMailLinks,
} from "@/features/auth/utils/deployment-copy";
import { z } from "zod";
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
  BadUserInputError,
  RateLimitedError,
  ServiceUnavailableError,
  UnauthenticatedError,
} from "@/shared/errors";
import { getBasicAuthHeader } from "@/features/auth/utils/auth";
import { delayRun } from "@/shared/execute";
import { generateLedgerPassword } from "@/features/auth/utils/ledger-password";
import {
  createGitHostAccount,
  type GitHostClients,
  isReservedByGitHost,
} from "@/features/auth/operations/git-host-account";
import {
  forgetSignUpPassword,
  keepSignUpPassword,
  signUpPassword,
  type SignUpPasswordStore,
} from "@/features/auth/operations/sign-up-password";
import {
  PasswordPolicyError,
  passwordPolicyViolation,
} from "@/features/auth/utils/password-policy";
import { queueAccountNotice } from "@/features/auth/operations/account-notice";
import type { IsPwnedPassword } from "@/features/auth/operations/is-pwned-password";
import {
  assertValidUsername,
  makeWithUsernameFromEmail,
  UsernameUnavailableError,
} from "@/features/auth/utils/username-rule";
import { createLedger } from "@/features/ledger/operations/create-ledger";
import type { TierDeps } from "@/features/stripe/operations/get-user-tier";
import { defaultLedgerTemplate } from "@/features/ledger/utils/ledger-template";
import { logger } from "@/shared/logger";
import { lock, LOCK_KEYS } from "@/shared/lock";
import {
  enforceSignupRequestLimits,
  consumeMailDelivery,
  enforceSignupOtpIpLimits,
  enforceSignupOtpAccountLimits,
} from "@/features/auth/operations/auth-mail-limits";
import {
  clearPasswordFailures,
  verifyPasswordWithinBudget,
} from "@/features/auth/operations/password-failure-budget";
import {
  enforcePasswordIpLimits,
  enforcePasswordRequestLimits,
} from "@/features/auth/operations/password-request-limits";
import {
  enforceMailRequestLimits,
  enforceRecoveryProofLimits,
  enforceVerifiedRecoveryAccountLimit,
} from "@/features/auth/operations/auth-mail-limits";
import { consumeSignInRecoveryProof } from "@/features/auth/operations/sign-in-recovery-proof";
import type { IAuthMailService } from "./auth-mail-service";
import { whileSessionStands } from "./session-standing";
import { verifyPasswordWithCapacity } from "@/features/auth/utils/password-verifier";
import type { User } from "@/features/auth/data/user-model/types";
import { UNKNOWN_CLIENT_ADDRESS } from "@/server/client-address";
import { secureStringEqual } from "@/features/auth/utils/secure-string-equal";
import { validateAuthReturnPath } from "@/features/auth/utils/auth-return-path";
import bcrypt from "bcryptjs";
import {
  renderWelcomeHtml,
  renderWelcomeText,
  renderSignupOtpHtml,
  renderSignupOtpText,
} from "@/shared/email-templates";
import type { MagicLinkToken } from "@/features/auth/data/magic-link-token-model";
import type { SignupOtpSession } from "@/features/auth/data/signup-otp-session-model";

const authLogger = logger.child({ module: "auth-service" });

type RegisterUserParams = {
  email: string;
  /** Already hashed. */
  password: string;
  firstName: string;
  lastName: string;
  username?: string | null;
  ip: string;
};

export type RegisterOidcUserParams = Omit<
  RegisterUserParams,
  "password" | "username"
> & { oidcIdentity: { issuer: string; sub: string } };

/** How the new account signs in: a hashed password or an OIDC provider ID. */
type AccountLogin =
  | { password: string }
  | { oidcIdentity: { issuer: string; sub: string } };

type CreateSignUpSessionParams = {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  username?: string | null;
  ip: string;
  withDefaultLedger?: boolean;
  /**
   * Mail the verification code (default). Off only for a caller that finishes
   * the session itself, so nobody is left holding a code they never receive.
   */
  sendCode?: boolean;
};

export type FinishSignupSessionParams = {
  sessionId: string;
  otp: string;
  ip?: string;
};

export type LoginUserParams = {
  email: string;
  password: string;
  ip?: string;
};

export type SignInRecoveryParams = {
  email: string;
  challengeId: string;
  code: string;
  password: string;
  ip?: string;
};

export type SignInWithOneTimeTokenParams = {
  token: string;
};

export type AuthResponse = {
  token: string;
  expireAt: Date;
};

/**
 * Sign-in's input cap, in characters as the GraphQL inputs state it; new
 * passwords are held to `password-policy.ts`. Counted in code points, not
 * UTF-16 units, so a pre-policy password of astral characters within the
 * cap is checked rather than refused untried.
 */
const MAX_LOGIN_PASSWORD_LENGTH = 128;

const exceedsPasswordCap = (value: string): boolean =>
  value.length > MAX_LOGIN_PASSWORD_LENGTH &&
  [...value].length > MAX_LOGIN_PASSWORD_LENGTH;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "sharklasers.com",
  "guerrillamailblock.com",
  "grr.la",
  "spam4.me",
  "yopmail.com",
  "yopmail.fr",
  "cool.fr.nf",
  "jetable.fr.nf",
  "nospam.ze.tc",
  "nomail.xl.cx",
  "mega.zik.dj",
  "speed.1s.fr",
  "courriel.fr.nf",
  "moncourrier.fr.nf",
  "monemail.fr.nf",
  "monmail.fr.nf",
  "tempmail.com",
  "temp-mail.org",
  "throwam.com",
  "throwaway.email",
  "trashmail.com",
  "trashmail.me",
  "trashmail.net",
  "dispostable.com",
  "maildrop.cc",
  "10minutemail.com",
  "10minutemail.net",
  "fakeinbox.com",
  "getairmail.com",
  "mailnull.com",
  "spamgourmet.com",
  "spamgourmet.net",
  "spamgourmet.org",
  "spamhole.com",
]);

export interface IAuthService {
  registerUser(params: RegisterUserParams): Promise<AuthResponse>;
  /** Returns the new account's id. */
  registerOidcUser(params: RegisterOidcUserParams): Promise<string>;
  loginUser(params: LoginUserParams): Promise<AuthResponse>;
  requestSignInRecovery(
    email: string,
    ip?: string,
    returnTo?: string,
  ): Promise<string>;
  signInWithEmailCode(params: SignInRecoveryParams): Promise<AuthResponse>;
  /**
   * The account an email + password names, held to the account's
   * request limits and wrong-password budget. Every password sign-in goes
   * through it (dashboard, Git basic auth), sharing both budgets. Throws
   * `BadUserInputError` for wrong credentials and `RateLimitedError` for a
   * spent budget.
   */
  verifyPasswordCredentials(
    email: string,
    password: string,
    ip?: string,
  ): Promise<User>;
  signInWithMagicLinkToken(
    params: SignInWithOneTimeTokenParams,
  ): Promise<AuthResponse>;
  refreshToken(identity: Identity, currentToken: string): Promise<AuthResponse>;
  logout(token: string): Promise<void>;
  createOneTimeToken(identity: Identity): Promise<MagicLinkToken>;
  /** `returnTo`: where the mailed link leads after the next sign-in. */
  sendForgotPasswordLink(
    email: string,
    ip?: string,
    returnTo?: string,
  ): Promise<void>;
  validateEmailToken(token: string): Promise<boolean>;
  resetPassword(token: string, newPassword: string): Promise<void>;
  createSignUpSession(params: CreateSignUpSessionParams): Promise<string>;
  /** False only on a self-hosted server that already has an account. */
  isSignUpOpen(): Promise<boolean>;
  finishSignupSession(params: FinishSignupSessionParams): Promise<AuthResponse>;
  verifySignUpOtp(params: FinishSignupSessionParams): Promise<AuthResponse>;
  getSignupOtpSession(sessionId: string): Promise<SignupOtpSession | null>;
  deleteSignupOtpSession(sessionId: string): Promise<void>;
}

export class AuthService implements IAuthService {
  constructor(
    private readonly models: Pick<
      IModels,
      | "user"
      | "jwt"
      | "oauthGrant"
      | "magicLinkToken"
      | "emailToken"
      | "signupOtpSession"
      | "paidCustomer"
      | "oidcIdentity"
    >,
    private readonly db: DbExecutor,
    private readonly sendgrid: ISendGrid,
    private readonly tiers: TierDeps,
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly config: Pick<
      AppConfig,
      "favaApi" | "dashboard" | "gitea"
    > &
      Partial<Pick<AppConfig, "jwt" | "env" | "sendGrid">>,
    private readonly isPwnedPassword: IsPwnedPassword,
    private readonly enqueueAuthMail?: IAuthMailService["enqueue"],
    private readonly enqueuePasswordChanged?: IAuthMailService["enqueuePasswordChanged"],
    /** Finish a sign-up that an earlier attempt left half made; absent where
     * nobody signs up. */
    private readonly unfinished?: {
      gitea: GitHostClients;
      passwords: SignUpPasswordStore;
    },
  ) {}

  /** The breach lookup goes last, so a locally refused password never leaves. */
  private assertAcceptableNewPassword = async (
    password: string,
    identifiers: readonly (string | null | undefined)[],
  ): Promise<void> => {
    const violation = passwordPolicyViolation(password, identifiers);
    if (violation) throw new PasswordPolicyError(violation);
    if (await this.isPwnedPassword(password)) {
      throw new PasswordPolicyError("BREACHED");
    }
  };

  public registerUser = async (
    params: RegisterUserParams,
  ): Promise<AuthResponse> => {
    const { token, expireAt } = await this.createAccount(params, {
      password: params.password,
    });
    return { token, expireAt };
  };

  /** A new account for an OIDC identity: no password, with the default ledger. */
  public registerOidcUser = async (
    params: RegisterOidcUserParams,
  ): Promise<string> => {
    const { userId, token } = await this.createAccount(params, {
      oidcIdentity: params.oidcIdentity,
    });
    await this.createDefaultLedger(token);
    // The caller signs in through a one-time token, so this session is unused.
    await this.models.jwt.revoke(this.db, token);
    return userId;
  };

  private createAccount = async (
    params: Omit<RegisterUserParams, "password">,
    login: AccountLogin,
  ): Promise<AuthResponse & { userId: string }> => {
    const { email, firstName, lastName, username } = params;
    const password = "password" in login ? login.password : null;
    const oidcIdentity = "oidcIdentity" in login ? login.oidcIdentity : null;
    const locale = "en";
    if (username) assertValidUsername(username);
    const ip = params.ip;

    // Pre-check before transaction (read-only operation)
    const user = await this.models.user.getByMail(this.db, email);
    if (user) {
      throw new ConflictError("User", "Email already exists");
    }

    const favaAdminApiClient = this.favaClientFactory.getAdminClient();
    // Use email-specific lock to prevent concurrent registrations with same email.
    // A self-host serializes every registration instead: whether one may happen
    // at all depends on whether any account exists yet.
    const lockKey = isSelfHost()
      ? LOCK_KEYS.USER.registerOnSelfHost()
      : LOCK_KEYS.USER.register(email);
    const passwords = this.unfinished?.passwords;
    const result = await lock.acquire(lockKey, async () => {
      const ledger_password = passwords
        ? await signUpPassword(
            passwords,
            email,
            async (userId) =>
              (await this.models.user.getById(this.db, userId)) !== null,
          )
        : generateLedgerPassword();
      // A name that the Git host refuses leaves nothing behind: the next one
      // starts over.
      const make = (ledger_username: string) =>
        this.db.transaction(async (tx) => {
          // The operator's own provider vouches for an OIDC account, so the
          // closed self-host sign-up does not apply to it. The lock above holds
          // in this process; the database's holds across instances.
          if (!oidcIdentity) {
            if (isSelfHost()) await this.models.user.lockFirstAccount(tx);
            await this.assertSignUpOpen(tx);
          }
          const user = await this.models.user.create(tx, {
            email,
            password,
            locale,
            firstName,
            lastName,
            ip,
            ledger_username,
            ledger_password,
          });
          const userId = user.id;
          if (
            oidcIdentity &&
            !(await this.models.oidcIdentity.link(tx, {
              ...oidcIdentity,
              userId,
            }))
          ) {
            throw new ConflictError("User", "This sign-in is already linked");
          }

          const { token, expireAt } = await this.models.jwt.create(tx, userId);

          // Kept until the sign-up is finished: if this ends before the commit,
          // the next one for the address opens what it left on the Git host.
          if (passwords) {
            await keepSignUpPassword(passwords, email, {
              password: ledger_password,
              userId,
            });
          }
          await createGitHostAccount(
            {
              admin: favaAdminApiClient.admin,
              gitea: this.unfinished?.gitea,
            },
            { id: userId, email, ledger_username, ledger_password },
            {
              headers: getBasicAuthHeader(
                this.config.favaApi.adminUser,
                this.config.favaApi.adminPassword,
              ),
            },
          );

          const welcomeLinks = welcomeMailLinks(this.config);
          if (welcomeLinks) {
            delayRun<void>(async () => {
              const welcomeParams = { firstName, ...welcomeLinks };
              await this.sendgrid.sendMail({
                to: email,
                subject: "Welcome to Beancount.io!",
                html: renderWelcomeHtml(welcomeParams),
                text: renderWelcomeText(welcomeParams),
              });
            });
          }

          return { userId, token, expireAt };
        });
      return username
        ? make(username)
        : makeWithUsernameFromEmail(
            email,
            async (name) =>
              (await this.models.user.getUserByUsername(this.db, name)) !==
              null,
            make,
          );
    });
    if (passwords) {
      // One that stays is not used again: its row is there.
      await forgetSignUpPassword(passwords, email).catch(() =>
        authLogger.warn("The password of a finished sign-up was not forgotten"),
      );
    }
    return result;
  };

  public verifyPasswordCredentials = async (
    email: string,
    password: string,
    ip = UNKNOWN_CLIENT_ADDRESS,
  ): Promise<User> => {
    email = email.trim().toLowerCase();
    // Count every attempt, including successful and malformed credentials,
    // before any account lookup or expensive comparison work.
    await enforcePasswordRequestLimits(email, ip);
    // Reject overlong passwords before touching the database or bcrypt.
    // Use the same generic error as wrong password to avoid leaking signal.
    if (exceedsPasswordCap(password)) {
      throw new BadUserInputError("Invalid email or password");
    }
    let user: User | null = null;
    // Per account, across addresses (w0/m7). An unknown account is counted and
    // answered like a wrong password, so neither says whether it exists.
    const verified = await verifyPasswordWithinBudget(email, async () => {
      user = await this.models.user.getByMail(this.db, email);
      const account = user;
      return verifyPasswordWithCapacity(
        password,
        account?.password
          ? () => this.models.user.verifyPassword(this.db, account.id, password)
          : undefined,
      );
    });
    if (!verified || !user) {
      throw new BadUserInputError("Invalid email or password");
    }
    return user;
  };

  public loginUser = async (params: LoginUserParams): Promise<AuthResponse> => {
    const user = await this.verifyPasswordCredentials(
      params.email,
      params.password,
      params.ip,
    );
    return this.issuePasswordSession(user);
  };

  private issuePasswordSession = async (user: User): Promise<AuthResponse> => {
    // Resetting the password locks this same row before revoking sessions.
    // Keep revalidation and issuance together so a delayed old-password proof
    // cannot create a session after that reset has completed.
    return this.db.transaction(async (tx) => {
      const current = await this.models.user.getByIdForUpdate(tx, user.id);
      if (
        !current?.password ||
        !user.password ||
        !secureStringEqual(current.password, user.password)
      ) {
        throw new BadUserInputError("Invalid email or password");
      }
      if (current.isBlocked) {
        throw new ForbiddenError(bannedUserMessage());
      }
      return this.models.jwt.create(tx, current.id);
    });
  };

  public signInWithMagicLinkToken = async (
    params: SignInWithOneTimeTokenParams,
  ): Promise<AuthResponse> => {
    const { token } = params;
    const invalid = () => new BadUserInputError("Invalid or expired token");

    // Read first only to learn whose link it is. It is spent under that user's
    // row lock, which a password reset holds while it deletes pending links:
    // a link spent first has its session ended by the reset, and one the
    // reset reached first is gone.
    const pending = await this.models.magicLinkToken.findOne(token);
    if (!pending) throw invalid();

    return this.db.transaction(async (tx) => {
      const user = await this.models.user.getByIdForUpdate(tx, pending.userId);
      const spent = await this.models.magicLinkToken.findOneAndDelete(token);
      if (spent?.userId !== pending.userId) throw invalid();
      if (!user) {
        throw new NotFoundError("User", pending.userId);
      }
      if (user.isBlocked) {
        throw new ForbiddenError(bannedUserMessage());
      }
      return this.models.jwt.create(tx, user.id);
    });
  };

  public refreshToken = async (
    identity: Identity,
    currentToken: string,
  ): Promise<AuthResponse> => {
    const { userId, expiresAt } = identity;
    // A browser session renews for its full life; a CLI sign-in is replaced by
    // another CLI sign-in that ends when it would have.
    const cli =
      expiresAt !== undefined && this.models.jwt.isCliSession(identity);
    const notAfter = cli ? new Date(expiresAt * 1000) : undefined;

    // A password reset locks this row while it ends every session. Under the
    // same lock, a token that a reset, a logout or another refresh has already
    // ended deletes nothing here, and is refused instead of replaced.
    return this.db.transaction(async (tx) => {
      const user = await this.models.user.getByIdForUpdate(tx, userId);
      if (!user) {
        throw new NotFoundError("User", userId);
      }
      if (user.isBlocked) {
        throw new ForbiddenError(bannedUserMessage());
      }
      if (!(await this.models.jwt.revoke(tx, currentToken))) {
        throw new UnauthenticatedError("This session has ended");
      }
      return this.models.jwt.create(tx, userId, { cli, notAfter });
    });
  };

  public logout = async (token: string): Promise<void> => {
    await this.models.jwt.revoke(this.db, token);
  };

  public createOneTimeToken = async (
    identity: Identity,
  ): Promise<MagicLinkToken> => {
    if (this.models.jwt.isCliSession(identity)) {
      throw new ForbiddenError(
        "A CLI sign-in cannot create a one-time sign-in token. Sign in from a browser instead.",
      );
    }
    // A password reset purges pending links, so one made here ends with the
    // session that asked for it.
    return whileSessionStands(this.db, this.models, identity, () =>
      this.models.magicLinkToken.regenerateToken(identity.userId),
    );
  };

  public sendForgotPasswordLink = async (
    email: string,
    ip?: string,
    returnTo?: string,
  ): Promise<void> => {
    await this.queueRecoveryMail(email, ip, "reset", returnTo);
  };

  public requestSignInRecovery = async (
    email: string,
    ip?: string,
    returnTo?: string,
  ): Promise<string> => {
    return this.queueRecoveryMail(email, ip, "sign-in-recovery", returnTo);
  };

  private queueRecoveryMail = async (
    email: string,
    ip: string | undefined,
    kind: "reset" | "sign-in-recovery",
    returnTo?: string,
  ): Promise<string> => {
    // Checked before the request is counted: the dashboard asks again without a
    // refused path, and that must not cost the user a second try.
    const next = validateAuthReturnPath(returnTo);
    email = email.trim().toLowerCase();
    await enforceMailRequestLimits(email, ip ?? UNKNOWN_CLIENT_ADDRESS);
    if (!z.email().max(254).safeParse(email).success)
      throw new BadUserInputError("Email is invalid");
    if (!this.enqueueAuthMail)
      throw new ServiceUnavailableError("Email delivery", 5);
    // Durable enqueue is identical for registered and unknown addresses. The
    // worker owns account lookup, delivery suppression and provider retries.
    return next === undefined
      ? this.enqueueAuthMail(email, kind)
      : this.enqueueAuthMail(email, kind, next);
  };

  public signInWithEmailCode = async (
    params: SignInRecoveryParams,
  ): Promise<AuthResponse> => {
    const email = params.email.trim().toLowerCase();
    const ip = params.ip ?? UNKNOWN_CLIENT_ADDRESS;
    await enforcePasswordIpLimits(ip);
    await enforceRecoveryProofLimits(params.challengeId, ip);
    const invalid = () =>
      new BadUserInputError("Invalid email, verification code or password");
    if (
      exceedsPasswordCap(params.password) ||
      params.challengeId.length > 128 ||
      !/^\d{6}$/.test(params.code)
    )
      throw invalid();
    // Spend before bcrypt: each ownership proof authorizes exactly one password
    // attempt, including a wrong password. It never resets request-volume keys.
    const userId = await consumeSignInRecoveryProof(
      email,
      params.challengeId,
      params.code,
      this.config.jwt?.secret ?? "",
    );
    if (!userId) throw invalid();
    await enforceVerifiedRecoveryAccountLimit(email);
    const user = await this.models.user.getByMail(this.db, email);
    const verified = await verifyPasswordWithCapacity(
      params.password,
      user?.id === userId && user.password
        ? () =>
            this.models.user.verifyPassword(this.db, user.id, params.password)
        : undefined,
    );
    if (!verified || !user || user.id !== userId) throw invalid();
    const session = await this.issuePasswordSession(user);
    await clearPasswordFailures(email);
    return session;
  };

  public validateEmailToken = async (token: string): Promise<boolean> => {
    const emailToken = await this.models.emailToken.findOne(token);
    if (!emailToken) {
      return false;
    }
    const user = await this.models.user.getById(this.db, emailToken.userId);
    if (!user) {
      return false;
    }
    return true;
  };

  public resetPassword = async (
    token: string,
    newPassword: string,
  ): Promise<void> => {
    const emailToken = await this.models.emailToken.findOne(token);
    if (!emailToken) {
      throw new BadUserInputError("Invalid or expired token");
    }

    const user = await this.models.user.getById(this.db, emailToken.userId);
    if (!user) {
      throw new NotFoundError("User", emailToken.userId);
    }
    // Before the token is spent, so a refused password can be retried.
    await this.assertAcceptableNewPassword(newPassword, [
      user.email,
      user.ledger_username,
    ]);

    // Consume the token FIRST to prevent reuse (security: if password update fails, token is already consumed)
    const consumed = await this.models.emailToken.findOneAndDelete(token);
    if (!consumed || consumed.userId !== emailToken.userId) {
      throw new BadUserInputError("Invalid or expired token");
    }

    // A reset ends every session and OAuth grant the old password issued, this
    // browser's included: the user may be resetting because someone else holds
    // one. All or nothing, so a reset never reports success with a grant left.
    await this.db.transaction(async (tx) => {
      await this.models.user.updatePassword(tx, emailToken.userId, newPassword);
      await this.models.jwt.deleteByUserId(tx, emailToken.userId);
      await this.models.oauthGrant.revokeAllForUser(tx, emailToken.userId);
      // Other delivered links must not survive a completed password change.
      // Failure aborts the password/session transaction; a fresh link can retry.
      await this.models.emailToken.deleteByUserId(emailToken.userId);
      // Nor may a pending one-time sign-in link mint a session after it.
      await this.models.magicLinkToken.deleteByUserId(emailToken.userId);
    });
    this.notifyPasswordChanged(user, new Date());
    // Whoever reset the password holds the account's email; let them sign in.
    await clearPasswordFailures(user.email);
  };

  /**
   * Queue the password-changed notice once the reset has committed. The
   * auth-mail worker lists what survives the reset, sends the mail and retries
   * a failed send.
   */
  private notifyPasswordChanged = (user: User, changedAt: Date): void => {
    const enqueue = this.enqueuePasswordChanged;
    if (!enqueue) return;
    queueAccountNotice(
      this.config,
      () => enqueue({ id: user.id, email: user.email }, changedAt),
      () =>
        authLogger.warn("Password-changed notice not queued", {
          userId: user.id,
        }),
    );
  };

  /**
   * Whether a new account may be created here: always, except on a self-hosted
   * server (`SELF_HOST`) that already has one. That server has no email
   * verification and no plan limits, so the first account is its operator's and
   * the door shuts behind it; otherwise anyone who finds the address could use
   * the operator's disk and model key.
   */
  public isSignUpOpen = async (db: DbExecutor = this.db): Promise<boolean> =>
    !isSelfHost() || (await this.models.user.countUsers(db)) === 0;

  private assertSignUpOpen = async (db: DbExecutor): Promise<void> => {
    if (await this.isSignUpOpen(db)) return;
    throw new ForbiddenError(
      "Sign-up is closed on this server: it already has an account.",
      "signUp",
      "Sign in with the existing account, or ask whoever runs this server.",
    );
  };

  public createSignUpSession = async (
    params: CreateSignUpSessionParams,
  ): Promise<string> => {
    // Before any budget is spent or session stored. `registerUser` checks again
    // under the self-host lock, which is what settles a race.
    await this.assertSignUpOpen(this.db);

    const { email, password, firstName, lastName, username, ip } = params;

    const normalizedEmail = email.toLowerCase().trim();
    const [, domainPart] = normalizedEmail.split("@");

    // Gmail dot/plus aliasing (p.an@gmail.com === pan@gmail.com) is
    // intentionally NOT normalized here. Silently rewriting the address to
    // its canonical form breaks login for the address the user actually
    // typed and receives mail at, with no indication anything changed — the
    // admin fix-user-email endpoint exists to manually reconcile mismatches
    // that predate this decision. If canonicalization is enforced again in
    // the future, prefer explicitly rejecting the signup (BadUserInputError
    // asking the user to use their canonical address) over silently
    // rewriting it.
    //
    // Example of the confusion the dot-stripping logic below used to cause:
    //   1. User signs up with "p.an@gmail.com" (this is the address they
    //      type, and where they receive the verification email).
    //   2. The logic below rewrites normalizedEmail to "pan@gmail.com"
    //      before the account is created, so that's what gets stored.
    //   3. The user later tries to log in with "p.an@gmail.com" (the address
    //      they've always used) — getByMail("p.an@gmail.com") finds nothing,
    //      since the stored record is "pan@gmail.com". Login fails, or a
    //      "forgot password" flow silently creates confusion, with no signal
    //      to the user that their email was ever altered.
    //
    // Previous normalization logic, kept for reference:
    //
    // let normalizedEmail = email.toLowerCase().trim();
    // const [localPart, domainPart] = normalizedEmail.split("@");
    // if (domainPart === "gmail.com" || domainPart === "googlemail.com") {
    //   normalizedEmail = `${localPart.replace(/\./g, "")}@${domainPart}`;
    // }

    if (!z.email().safeParse(normalizedEmail).success) {
      throw new BadUserInputError("Email is invalid");
    }

    await enforceSignupRequestLimits(normalizedEmail, ip);

    // Block disposable / throwaway email domains
    if (domainPart && DISPOSABLE_EMAIL_DOMAINS.has(domainPart)) {
      throw new BadUserInputError(
        "Disposable email addresses are not allowed. Please use a permanent email address.",
      );
    }

    if (!firstName || firstName.trim().length === 0) {
      throw new BadUserInputError("First name is required");
    }
    if (!lastName || lastName.trim().length === 0) {
      throw new BadUserInputError("Last name is required");
    }

    const existingUser = await this.models.user.getByMail(
      this.db,
      normalizedEmail,
    );
    if (existingUser) {
      throw new ConflictError("Email", normalizedEmail);
    }
    const usernameToUse = username?.trim() || null;
    if (usernameToUse) {
      // Sign-up's own rule, which only the dashboard form used to check
      // (w0/046); renames are held to it too (w0/036).
      assertValidUsername(usernameToUse);
      const existingUser = await this.models.user.getUserByUsername(
        this.db,
        usernameToUse,
      );
      if (existingUser) {
        throw new UsernameUnavailableError(usernameToUse);
      }
      const gitea = this.unfinished?.gitea;
      if (gitea && (await isReservedByGitHost(gitea, usernameToUse))) {
        throw new UsernameUnavailableError(usernameToUse, "RESERVED");
      }
    }

    // After the cheap checks, so a sign-up refused for them never looks it up.
    await this.assertAcceptableNewPassword(password, [
      normalizedEmail,
      usernameToUse,
    ]);

    // A suppressed resend must leave the existing code and its chosen signup
    // credentials intact. Returning that session for a new submission could
    // bind its verification to a different person's password or profile.
    if (!(await consumeMailDelivery(normalizedEmail))) {
      throw new RateLimitedError(
        60,
        "Please wait before requesting another verification email.",
      );
    }

    // Hash before storing in Redis so plaintext password never leaves the service layer
    const hashedPassword = await bcrypt.hash(password, 10);

    const session = await this.models.signupOtpSession.createSession(
      {
        email: normalizedEmail,
        password: hashedPassword,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        username: usernameToUse,
        ip,
        withDefaultLedger: params.withDefaultLedger ?? false,
      },
      10, // 10 minutes expiration
    );

    // The caller finishes the session itself (self-hosted sign-up): no code is
    // mailed, so the address is not verified. Never log the session id: it
    // completes the sign-up.
    if (params.sendCode === false) return session.id;

    const preSignupParams = { otp: session.otp };
    await this.sendgrid.sendMail({
      to: normalizedEmail,
      subject: "Verify Your Email - Beancount.io",
      html: renderSignupOtpHtml(preSignupParams),
      text: renderSignupOtpText(preSignupParams),
    });

    return session.id;
  };

  /**
   * The signup-completion prologue both verification paths share: rate
   * limits, session lookup, OTP comparison, then registration. One copy so
   * a later check cannot land on one path and miss the other.
   */
  private registerFromVerifiedSignupSession = async (
    params: FinishSignupSessionParams,
  ): Promise<{ result: AuthResponse; session: SignupOtpSession }> => {
    const { sessionId, otp } = params;
    await enforceSignupOtpIpLimits(params.ip || UNKNOWN_CLIENT_ADDRESS);

    const session =
      await this.models.signupOtpSession.getSessionById(sessionId);
    if (!session) {
      throw new BadUserInputError("Invalid or expired session");
    }

    await enforceSignupOtpAccountLimits(session.email, sessionId);

    if (!secureStringEqual(session.otp, otp)) {
      throw new BadUserInputError("Invalid OTP code");
    }

    const result = await this.registerUser({
      email: session.email,
      password: session.password,
      firstName: session.firstName,
      lastName: session.lastName,
      username: session.username ?? null,
      ip: session.ip,
    });

    return { result, session };
  };

  public finishSignupSession = async (
    params: FinishSignupSessionParams,
  ): Promise<AuthResponse> => {
    const { sessionId } = params;
    const { result } = await this.registerFromVerifiedSignupSession(params);

    // Delete session ONLY after successful registration so user can retry on failure
    await this.models.signupOtpSession.deleteSessionById(sessionId);

    return result;
  };

  public getSignupOtpSession = async (
    sessionId: string,
  ): Promise<SignupOtpSession | null> => {
    return this.models.signupOtpSession.getSessionById(sessionId);
  };

  public deleteSignupOtpSession = async (sessionId: string): Promise<void> => {
    await this.models.signupOtpSession.deleteSessionById(sessionId);
  };

  /**
   * Verifies the signup OTP, registers the user, optionally creates a default
   * ledger, and deletes the session. Owns the full signup-completion
   * orchestration that used to live in the resolver (rate limiting, OTP check,
   * cross-service default-ledger creation).
   */
  public verifySignUpOtp = async (
    params: FinishSignupSessionParams,
  ): Promise<AuthResponse> => {
    const { sessionId } = params;
    const { result, session } =
      await this.registerFromVerifiedSignupSession(params);

    if (session.withDefaultLedger) {
      await this.createDefaultLedger(result.token);
    }

    // Delete session after successful registration.
    // If registerUser or ledger creation throws, session remains for retry.
    await this.deleteSignupOtpSession(sessionId);

    return result;
  };

  /**
   * Best-effort creation of a default ledger for a freshly registered user.
   * Derives the user id from the issued JWT (no request context needed) and
   * delegates to the shared ledger-creation operation. Failures are logged but
   * never block signup.
   */
  private createDefaultLedger = async (token: string): Promise<void> => {
    try {
      const session = await this.models.jwt.verify(this.db, token);
      if (!session) {
        return;
      }
      const { userId } = session;
      const { favaApiClient } =
        await this.favaClientFactory.getApiContext(userId);
      await createLedger({
        favaApiClient,
        models: this.models,
        postgresDb: this.db,
        ...this.tiers,
        config: this.config,
        ledgerCreate: {
          name: "Default",
          description: "Default ledger for the user",
          private: true,
          files: defaultLedgerTemplate,
        },
        userId,
      });
    } catch (error) {
      logger.error("Failed to create default ledger", { error });
    }
  };
}
