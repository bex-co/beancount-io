import {
  createServer,
  type AddressInfo,
  type Server as NetServer,
  type Socket,
} from "node:net";
import { Server, utils } from "ssh2";
import type { Connection, ServerChannel, AuthContext } from "ssh2";
import { logger } from "@/shared/logger";
import {
  checkRateLimit,
  isRateLimited,
  rateLimitCount,
} from "@/shared/rate-limiter";
import {
  rateLimitAddress,
  UNKNOWN_CLIENT_ADDRESS,
} from "@/server/client-address";
import { firstChars, RateLimitedError } from "@/shared/errors";
import {
  parseGitExecCommand,
  isWrite,
  type GitExecRequest,
} from "./ssh-command";
import type { SshAuthenticator, SshIdentity } from "./ssh-authenticator";
import { createFavaApiWithAuthorization } from "@/foundation/fava";
import { invalidateUserFeed, TTL } from "@/shared/cache";
import type { LedgerLimitsLookupDeps } from "@/features/ledger/operations/ledger-limits-lookup";
import {
  logPushObservation,
  GATE_TIMEOUT_MS,
  HookResponseScanner,
  type DirectiveLimitVerdict,
} from "@/features/gitea/policy/directive-limit-gate";
import { checkPush } from "@/features/gitea/policy/push-allowance";
import {
  advanceCommandListScan,
  disallowedRefs,
  emptyScan,
  buildRefusalReport,
  buildRejectionReport,
  // Shared with the HTTP path on purpose: two transports enforcing the same
  // policy must not be able to drift apart in what they accept.
  MAX_COMMAND_LIST_BYTES,
} from "@/features/gitea/api/git-proxy-handler";

/**
 * How much of a fetch request to buffer before giving up.
 *
 * Deliberately not `MAX_COMMAND_LIST_BYTES`. That constant is a protocol bound
 * — a receive-pack command list is a few hundred bytes and anything larger is
 * not one. A fetch is different: git sends one `want` line per ref it asks for,
 * around fifty bytes each, so a repository with a few thousand refs legitimately
 * exceeds 64 KB and reusing that cap would refuse to clone it. This is a
 * denial-of-service bound rather than a protocol one, and it is sized so that no
 * real repository reaches it.
 */
const MAX_FETCH_REQUEST_BYTES = 8 * 1024 * 1024;
import {
  stripServicePreamble,
  parseGitProtocol,
  RequestSplitter,
  type GitProtocol,
} from "./git-http-bridge";
import { ChannelInput } from "./channel-input";

const log = logger.child({ module: "ssh-proxy" });

/**
 * Sessions one connection may hold open at once. A git operation opens one,
 * and a client that runs several over one connection (OpenSSH's ControlMaster)
 * rarely has more than a few going at a time.
 */
const MAX_SESSIONS_PER_CONNECTION = 4;

/**
 * Sessions one account may hold open across all of its connections. `bea`
 * runs git one operation at a time; this leaves room for several machines or
 * terminals at once, while bounding what one account can make the process that
 * also serves GraphQL, REST and MCP hold.
 */
const MAX_SESSIONS_PER_ACCOUNT = 10;

/**
 * How long a request may take from its first byte to its last. Only a request
 * in progress is timed: before it git may be running a pre-push hook, and
 * after it the response takes as long as the transfer does. A real request is
 * a burst of a few kilobytes, so this only ends one a client stopped sending.
 */
const REQUEST_TIMEOUT_MS = TTL.MIN_1;

/**
 * How often a signed-in connection that has sent nothing is asked whether its
 * client is still there, and how many of those asks may go unanswered. Any
 * packet from the client counts as an answer, so a live transfer is never at
 * risk. A client that vanished without closing (a laptop asleep mid-fetch, a
 * dropped link, a NAT that forgot the flow) holds its sessions against its
 * account until it is noticed. ssh2 hangs up one interval after the last
 * unanswered ask, so such a client is dropped 45 seconds after it last sent
 * anything.
 */
const KEEPALIVE_INTERVAL_MS = 15_000;
const KEEPALIVE_COUNT_MAX = 2;

/**
 * What the proxy lets a connection hold before and after it signs in. ssh2
 * bounds none of it: it accepts every socket, never times out a handshake or
 * a sign-in, and keeps a signed-in connection with nothing open for as long
 * as its client answers keepalives. This process also serves GraphQL, REST
 * and MCP, so a flood on the SSH port must not be able to hold its sockets,
 * memory or event loop. Tests shorten these through `SshProxyOptions.limits`.
 */
const CONNECTION_LIMITS = {
  /**
   * Connections from one address ({@link rateLimitAddress}) that have not
   * signed in yet, at once. Past this, a new one is closed before ssh2 sees
   * it. A real client signs in within a second or two, so twenty leaves room
   * for a burst from many users behind one NAT, or behind Docker's userland
   * proxy on a self-hosted install, where every client shares one address.
   */
  unauthenticatedPerAddress: 20,
  /**
   * Connections from every address that have not signed in yet, at once,
   * so a flood spread over many addresses still holds a bounded number of
   * sockets and handshakes. A signed-in connection no longer counts.
   */
  unauthenticated: 500,
  /**
   * New connections one address may open per window, counted as they are
   * handed to ssh2. Past this, the next is closed before the key exchange,
   * which is what a connection costs in CPU (about 2 ms, so a few hundred a
   * second from one source would take the event loop). One git operation is
   * one connection. 120 a minute is twice either key budget below, so those
   * still decide when an address stops costing Gitea lookups, with the same
   * shared-address headroom.
   */
  connectionRate: { max: 120, windowMs: TTL.MIN_1 },
  /**
   * How long a connection has to sign in, from when it is accepted: OpenSSH's
   * `LoginGraceTime`. Keepalive starts only at sign-in, so without it a socket
   * that sends nothing, or only its version line, is held forever.
   */
  loginGraceMs: 2 * TTL.MIN_1,
  /**
   * How long a signed-in connection may go with no session open before it is
   * closed. A git operation opens its session as soon as it signs in, so only
   * a connection kept for later (OpenSSH's `ControlPersist`) waits this long,
   * and it reconnects on its next use. Never while a session is open, so no
   * transfer is cut, however long it runs.
   */
  idleMs: TTL.MIN_5,
};

export type SshConnectionLimits = typeof CONNECTION_LIMITS;

/**
 * Refused attempts one connection may make before the server hangs up. This is
 * the server's `MaxAuthTries`, which ssh2 does not provide, and the main guard
 * on SSH auth, because it works whatever address the connection appears to
 * come from. Ten rather than OpenSSH's six, so a client that tries every key in
 * its agent still reaches the right one.
 */
const MAX_REFUSALS_PER_CONNECTION = 10;

/**
 * Keys Gitea may accept on one connection that has not signed in. Past this,
 * the next new key closes the connection before its lookup, whether or not it
 * would have signed in.
 *
 * The address budget for unsigned keys does not bound one connection on its
 * own: a connection that signs in is never charged for them. A real client
 * offers each key in its agent at most once and signs with the first one the
 * agent will sign with, so only keys Gitea holds that the agent declines to
 * sign with count here. Ten, matching the refusal cap, so an agent
 * holding many of them still reaches the one it signs with. Together the two
 * caps bound the lookups one connection causes to twenty.
 */
const MAX_ACCEPTED_KEYS_PER_CONNECTION = 10;

/**
 * Refused keys one source address may present per window. Past this, further
 * keys from that address are refused before the Gitea lookup.
 *
 * Deliberately generous. Each non-matching key in a user's agent costs one
 * refusal on every git operation, so at 60 a user with six keys can still run
 * about ten operations a minute. And the proxy can see many users behind one
 * address (a NAT, Docker's userland proxy, a load balancer without PROXY
 * protocol), where a tight limit would let one client lock out the rest.
 */
const ADDRESS_REFUSAL_LIMIT = { max: 60, windowMs: TTL.MIN_1 };

/**
 * Keys one source address may have accepted without a signature, on
 * connections that closed without signing in this window or that are still
 * open and have not signed in. Past this, further keys from that address are
 * refused before the Gitea lookup.
 *
 * Telling a client that a key is acceptable costs a lookup and proves nothing,
 * since a public key is no secret; only the signature that should follow does.
 * Normal git use never reaches this budget: a connection that signs in is not
 * charged for the keys it offered first (`MAX_ACCEPTED_KEYS_PER_CONNECTION`
 * bounds those). An honest client is charged only when its agent declines to
 * sign (a hardware key left untouched, a dismissed approval prompt), at the
 * pace of a person. Generous for the same
 * shared-address reason as the refusal limit, and kept apart from it so
 * neither budget eats into the other.
 */
const ADDRESS_UNSIGNED_PROBE_LIMIT = { max: 60, windowMs: TTL.MIN_1 };

/**
 * Why a connection was closed during authentication. Only the log carries it:
 * ssh2 can send text to a client before authentication only as the fixed
 * banner that every connection gets, and a disconnect carries no description.
 */
const TOO_MANY_REFUSALS =
  "Too many SSH keys were refused. A client whose agent holds several keys " +
  "can set IdentitiesOnly yes and IdentityFile for this host in ~/.ssh/config.";

/** The same, for an address past `ADDRESS_UNSIGNED_PROBE_LIMIT`. */
const TOO_MANY_UNSIGNED_PROBES =
  "Too many SSH connections from this address had a key accepted and closed " +
  "without signing with it, which is what an agent that declines to sign does.";

/** The same, for a connection past `MAX_ACCEPTED_KEYS_PER_CONNECTION`. */
const TOO_MANY_ACCEPTED_KEYS =
  "Too many SSH keys were accepted on one connection without a signature. A " +
  "client whose agent declines to sign with several keys can set " +
  "IdentitiesOnly yes and IdentityFile for this host in ~/.ssh/config.";

/** What one connection's authentication has done so far. */
interface AuthAttempts {
  readonly remote: string | undefined;
  /** Refused requests on this connection, other than the `none` probe. */
  refusals: number;
  /** Set once the server decides to hang up; later requests are refused unread. */
  closing: boolean;
  /**
   * Accounts Gitea attributed keys to on this connection, by key blob, so the
   * signed request for a key reuses the answer to its first request. Never
   * shared between connections: a key removed in Gitea stops working at the
   * next one. Its size is what `MAX_ACCEPTED_KEYS_PER_CONNECTION` caps.
   */
  readonly identified: Map<string, SshIdentity>;
  /**
   * Keys accepted on this connection without a signature, by key blob, whose
   * signed request has not arrived. Each cost one lookup; they count against
   * the address while the connection is open and has not signed in, and are
   * charged to it if the connection closes that way.
   */
  readonly unsigned: Set<string>;
  /**
   * The account this connection acts as. Null until a signature verifies, and
   * set before that request is accepted: ssh2 opens the session synchronously
   * from `accept()`.
   */
  authenticated: SshIdentity | null;
  /** Set once the connection has closed. */
  closed: boolean;
}

/** A connection that has not signed in yet. */
interface Pending {
  /** Its address, as {@link rateLimitAddress} spells it. */
  readonly address: string;
  /** Closes it once `limits.loginGraceMs` has passed. */
  readonly grace: NodeJS.Timeout;
  /** Its authentication, once ssh2 has read its version line. */
  attempts?: AuthAttempts;
}

/** One exec channel's git request, as each step of serving it needs it. */
interface Exchange {
  stream: ServerChannel;
  input: ChannelInput;
  request: GitExecRequest;
  /** The repository's smart-HTTP URL on Gitea. */
  base: string;
  headers: Record<string, string>;
  /** Aborted once the client closes the channel or the connection goes. */
  signal: AbortSignal;
}

export interface SshProxyOptions {
  port: number;
  /** PEM or OpenSSH host key. Presented to every client, so changing it warns them. */
  hostKeys: string[];
  /** Internal Gitea HTTP endpoint — the same one the HTTPS git path uses. */
  gitea: { host: string; port: number };
  /** ledger-v2's base URL, which the directive-limit gate asks for the count. */
  ledgerApiBaseUrl: string;
  /** Overrides of {@link CONNECTION_LIMITS}, which tests shorten. */
  limits?: Partial<SshConnectionLimits>;
}

/**
 * The SSH half of the git control plane (ADR 0004).
 *
 * Git over SSH otherwise connects to Gitea directly, so the main-only rule and
 * every application-layer check apply only to HTTP. This server takes over the
 * published port, authenticates the client against the keys Gitea holds, and
 * then speaks git-over-HTTP to Gitea on the internal network with that user's
 * own credentials — the same translation the HTTPS git path performs, so
 * authorization stays Gitea's and no key of ours is stored or registered.
 *
 * The transports carry the same pack protocol; only the framing differs, and
 * that difference lives in `git-http-bridge` where it can be tested on bytes.
 *
 * Everything above the transport lives in plain functions elsewhere in this
 * directory (`ssh-command`, `ssh-authenticator`) and is tested without ssh2.
 * This class is the adapter that feeds them.
 */
export class SshProxyServer {
  /** The ssh2 server. It never listens: `admit` hands it each socket. */
  private server: Server | null = null;
  /** The socket the port is bound to. */
  private listener: NetServer | null = null;
  private readonly limits: SshConnectionLimits;
  /** Open sessions per account, across its connections. */
  private readonly sessionsByAccount = new Map<string, number>();
  /** Connections that have not signed in, by socket and by address. */
  private readonly pending = new Map<Socket, Pending>();
  private readonly pendingByAddress = new Map<string, Set<Pending>>();
  /** When each reason for refusing a socket was last logged. */
  private readonly refusalLoggedAt = new Map<string, number>();

  constructor(
    private readonly options: SshProxyOptions,
    private readonly authenticator: SshAuthenticator,
    /** What the directive-limit gate needs to resolve an owner's allowance. */
    private readonly limitDeps: LedgerLimitsLookupDeps,
  ) {
    this.limits = { ...CONNECTION_LIMITS, ...options.limits };
  }

  /** Binds the port, and resolves to it: what a port of 0 was given. */
  async listen(): Promise<number> {
    const server = new Server(
      {
        hostKeys: this.options.hostKeys,
        keepaliveInterval: KEEPALIVE_INTERVAL_MS,
        keepaliveCountMax: KEEPALIVE_COUNT_MAX,
      },
      (client, info) => this.onClient(client, info.ip),
    );
    // ssh2 offers no hook between accepting a socket and starting its
    // handshake, so the port is ours and ssh2 gets only what `admit` passes.
    const listener = createServer((socket) => this.admit(socket));
    this.server = server;
    this.listener = listener;

    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(this.options.port, "0.0.0.0", () => {
        listener.removeListener("error", reject);
        resolve();
      });
    });
    // A failed accept (out of file descriptors, say) is emitted here, and
    // unheard it would end the process and every API it serves.
    listener.on("error", (err) => {
      log.error("ssh proxy could not accept a connection", {
        err: err.message,
      });
    });
    const { port } = listener.address() as AddressInfo;
    log.info("ssh proxy listening", { port });
    return port;
  }

  async close(): Promise<void> {
    const listener = this.listener;
    if (!listener) return;
    this.listener = null;
    this.server = null;
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }

  /**
   * Hands a new socket to ssh2, or closes it at once: when its address opened
   * too many this minute, or when it or everyone already holds as many
   * connections that have not signed in as `limits` allows. A refused socket
   * costs an accept and a close; ssh2 never sends it a byte.
   */
  private admit(socket: Socket): void {
    const ssh = this.server;
    if (!ssh) {
      socket.destroy();
      return;
    }
    const address = rateLimitAddress(
      socket.remoteAddress ?? UNKNOWN_CLIENT_ADDRESS,
    );
    const here = this.pendingByAddress.get(address) ?? new Set<Pending>();
    const rateKey = `ssh-connect:${address}`;
    const { connectionRate } = this.limits;
    const refusal =
      this.pending.size >= this.limits.unauthenticated
        ? "too many connections have not signed in"
        : here.size >= this.limits.unauthenticatedPerAddress
          ? "address holds too many connections that have not signed in"
          : isRateLimited(rateKey, connectionRate)
            ? "address over its connection rate"
            : null;
    if (refusal) {
      socket.destroy();
      this.logRefusal(refusal, address);
      return;
    }
    // Under the limit, as just checked, so this only counts.
    checkRateLimit(rateKey, connectionRate);

    const pending: Pending = {
      address,
      grace: setTimeout(() => {
        log.debug("closed an ssh connection that did not sign in in time", {
          remote: address,
        });
        socket.destroy();
      }, this.limits.loginGraceMs),
    };
    this.pending.set(socket, pending);
    this.pendingByAddress.set(address, here.add(pending));
    // Before ssh2's own listener, so a connection that closes has left the
    // count of keys on open connections by the time ssh2 reports the close
    // and its keys are charged.
    socket.once("close", () => this.settle(socket));
    ssh.injectSocket(socket);
  }

  /** Stops holding a connection to the limits on those that have not signed in. */
  private settle(socket: Socket): void {
    const pending = this.pending.get(socket);
    if (!pending) return;
    this.pending.delete(socket);
    clearTimeout(pending.grace);
    const here = this.pendingByAddress.get(pending.address);
    here?.delete(pending);
    if (here?.size === 0) this.pendingByAddress.delete(pending.address);
  }

  /**
   * Logs a refused socket, at most once a minute for each reason: refusing a
   * flood is the point, and a line per socket would pass it on to the log.
   */
  private logRefusal(why: string, remote: string): void {
    const now = Date.now();
    if (now < (this.refusalLoggedAt.get(why) ?? -Infinity) + TTL.MIN_1) return;
    this.refusalLoggedAt.set(why, now);
    log.warn("refused ssh connections", { why, remote });
  }

  private onClient(client: Connection, remote: string | undefined): void {
    const attempts: AuthAttempts = {
      remote,
      refusals: 0,
      closing: false,
      identified: new Map(),
      unsigned: new Set(),
      authenticated: null,
      closed: false,
    };
    const socket = socketOf(client);
    const pending = socket && this.pending.get(socket);
    if (pending) pending.attempts = attempts;

    client.on("authentication", (ctx: AuthContext) => {
      // Every path must answer the context. An unanswered auth request leaves
      // the client waiting forever, which is worse than a refusal and looks
      // like a hung server — so a thrown lookup (an unreachable database, a
      // missing migration) is caught here and refused.
      void this.authenticate(ctx, client, attempts).catch((err) => {
        log.error("ssh authentication failed unexpectedly", {
          err: (err as Error).message,
        });
        try {
          ctx.reject();
        } catch {
          // Already answered; nothing to do.
        }
      });
    });

    // This connection's open sessions, each by the function that frees its
    // slot.
    const sessions = new Set<() => void>();
    let refusedSession = false;

    // Closes a signed-in connection once `limits.idleMs` has passed with no
    // session open. Armed at sign-in and again when the last session closes;
    // firing while one is open does nothing.
    let idle: NodeJS.Timeout | undefined;

    client.on("close", () => {
      // By the time a connection closes it has either signed in or never will,
      // so this is where its keys accepted without a signature are charged.
      attempts.closed = true;
      this.chargeUnsignedProbes(attempts);
      // ssh2 tells no session that the connection under it went away.
      for (const release of [...sessions]) release();
      clearTimeout(idle);
    });

    client.on("ready", () => {
      // Signed in: past the limits on connections that have not, and never
      // charged for the keys it offered first.
      if (socket) this.settle(socket);
      idle = setTimeout(() => {
        if (sessions.size > 0) return;
        log.info("closed an ssh connection that held no session", {
          remote,
          userId: attempts.authenticated?.userId,
        });
        destroySocket(client);
      }, this.limits.idleMs);

      client.on("session", (accept, reject) => {
        const identity = attempts.authenticated;
        // ssh2 opens no session before sign-in. Refusing one anyway means
        // every session counts against an account.
        if (!identity) return reject();
        const held = this.sessionsByAccount.get(identity.userId) ?? 0;
        const limit =
          sessions.size >= MAX_SESSIONS_PER_CONNECTION
            ? "connection"
            : held >= MAX_SESSIONS_PER_ACCOUNT
              ? "account"
              : null;
        if (limit) {
          // Once per connection, so a client that opens channels in a loop
          // cannot flood the log.
          if (!refusedSession) {
            refusedSession = true;
            log.warn("refused an ssh session past its limit", {
              remote,
              userId: identity.userId,
              limit,
            });
          }
          return reject();
        }

        // The slot is held until the client closes the channel, as SSH
        // requires it to once the server has, or the connection goes.
        this.sessionsByAccount.set(identity.userId, held + 1);
        const closed = new AbortController();
        const release = () => {
          if (!sessions.delete(release)) return;
          closed.abort();
          const left = (this.sessionsByAccount.get(identity.userId) ?? 1) - 1;
          if (left > 0) this.sessionsByAccount.set(identity.userId, left);
          else this.sessionsByAccount.delete(identity.userId);
          if (sessions.size === 0) idle?.refresh();
        };
        sessions.add(release);
        const session = accept();
        session.on("close", release);

        // Gitea refuses interactive access over git SSH and so do we: a shell
        // or PTY here would be a foothold on the proxy itself.
        session.on("pty", (_a, reject) => reject?.());
        session.on("shell", (_a, reject) => reject?.());
        session.on("subsystem", (_a, reject) => reject?.());

        // git announces the protocol version it wants through GIT_PROTOCOL,
        // sent before the exec request. It decides whether an incremental
        // fetch can be carried over HTTP at all, so it is the one environment
        // variable worth reading; everything else is ignored rather than
        // forwarded, since a client should not be able to set the server's
        // environment.
        let protocol: GitProtocol = "v0";
        session.on("env", (accept, _reject, info) => {
          if (info.key === "GIT_PROTOCOL")
            protocol = parseGitProtocol(info.val);
          (accept as (() => void) | undefined)?.();
        });

        session.on("exec", (accept, reject, info) => {
          const request = parseGitExecCommand(info.command);
          if (!request) {
            log.warn("refused an exec request", {
              command: firstChars(info.command, 120),
            });
            reject?.();
            return;
          }
          void this.serve(
            accept(),
            request,
            identity,
            protocol,
            closed.signal,
            () => client.end(),
          );
        });
      });
    });

    client.on("error", (err: Error & { level?: string }) => {
      if (err.level === "client-timeout") {
        // ssh2's keepalive gave up. It only half-closes the socket and waits
        // for the client to close its side, which a vanished client never
        // does, so `close` would not fire and the sessions would stay held.
        log.info("dropped an ssh client that stopped answering", {
          remote,
          userId: attempts.authenticated?.userId,
        });
        destroySocket(client);
        return;
      }
      // A client hanging up mid-transfer is ordinary, not an incident.
      log.debug("client connection error", { err: err.message });
    });
  }

  private async authenticate(
    ctx: AuthContext,
    client: Connection,
    attempts: AuthAttempts,
  ): Promise<void> {
    // ssh2 queues requests that arrive while one is pending and hands the next
    // one over as soon as the current one is refused, so requests can still
    // arrive after the decision to hang up. They are answered unread.
    if (attempts.closing) {
      ctx.reject();
      return;
    }

    if (ctx.method !== "publickey") {
      // Gitea's git SSH is publickey-only; offering anything else would just be
      // a surface with no way to succeed. `none` is how a client asks which
      // methods exist, so it is not an attempt; any other method counts
      // towards this connection's cap. Neither costs a lookup, so neither is
      // charged to the address.
      if (ctx.method !== "none") attempts.refusals += 1;
      if (attempts.refusals >= MAX_REFUSALS_PER_CONNECTION)
        return this.hangUp(ctx, client, attempts, "too many refusals");
      ctx.reject(["publickey"]);
      return;
    }

    // This and the unsigned-probe budget below are checked before the lookup,
    // so an address past either stops costing Gitea an admin API call per
    // key. The edge cannot help here (Cloudflare
    // does not carry this port), and the per-connection cap does not limit a
    // client that opens a new connection for every key.
    if (isRateLimited(addressBucket(attempts.remote), ADDRESS_REFUSAL_LIMIT)) {
      return this.hangUp(ctx, client, attempts, "address over its limit");
    }

    // ssh2 asks twice: once to check the key is acceptable, then again with a
    // signature to prove the client holds the private half. The second request
    // reuses the first one's lookup; only the signature is new.
    const keyBlob = Buffer.from(ctx.key.data);
    const keyId = keyBlob.toString("base64");
    // Only a new key costs a lookup, so only a new key meets these two: the
    // signed request for a key already accepted is always answered.
    if (!attempts.identified.has(keyId)) {
      if (
        this.unsignedProbes(attempts.remote) >= ADDRESS_UNSIGNED_PROBE_LIMIT.max
      ) {
        return this.hangUp(
          ctx,
          client,
          attempts,
          "address over its unsigned-probe limit",
          TOO_MANY_UNSIGNED_PROBES,
        );
      }
      if (attempts.identified.size >= MAX_ACCEPTED_KEYS_PER_CONNECTION) {
        return this.hangUp(
          ctx,
          client,
          attempts,
          "too many accepted keys",
          TOO_MANY_ACCEPTED_KEYS,
        );
      }
    }
    const identity =
      attempts.identified.get(keyId) ??
      (await this.authenticator.identify(keyBlob));
    if (!identity)
      return this.refuse(ctx, client, attempts, "gitea does not have this key");
    attempts.identified.set(keyId, identity);

    if (!ctx.signature) {
      // Free if this connection goes on to sign in; charged to the address if
      // it closes first.
      attempts.unsigned.add(keyId);
      // A lookup still running when the connection closed ends here, after
      // the close has settled the connection's other keys.
      this.chargeUnsignedProbes(attempts);
      ctx.accept();
      return;
    }

    // A signed request settles its key either way: it signs the connection
    // in, or it is refused and charged as a refusal.
    attempts.unsigned.delete(keyId);

    // Accepting the first round without verifying the second would
    // authenticate anyone who knows a public key. The signature is checked
    // with the key Gitea attributed to this user, parsed from the same bytes
    // that were looked up, and with nothing else: the algorithm the client
    // names must be that key's own type (ssh2 has already mapped
    // rsa-sha2-256/512 to ssh-rsa and set `hashAlgo`).
    const key = utils.parseKey(keyBlob);
    if (
      key instanceof Error ||
      Array.isArray(key) ||
      !key.getPublicSSH().equals(keyBlob)
    )
      return this.refuse(ctx, client, attempts, "unparseable key");
    if (ctx.key.algo !== key.type)
      return this.refuse(ctx, client, attempts, "algorithm is not the key's");
    // `verify` hands back an Error, not false, when the check itself throws,
    // so only `true` signs in.
    const verified: unknown = key.verify(
      ctx.blob as Buffer,
      ctx.signature,
      ctx.hashAlgo,
    );
    if (verified !== true)
      return this.refuse(ctx, client, attempts, "bad signature");

    attempts.authenticated = identity;
    ctx.accept();
  }

  /** What `ADDRESS_UNSIGNED_PROBE_LIMIT` counts for this address. */
  private unsignedProbes(remote: string | undefined): number {
    const address = rateLimitAddress(remote ?? UNKNOWN_CLIENT_ADDRESS);
    let open = 0;
    for (const pending of this.pendingByAddress.get(address) ?? [])
      open += pending.attempts?.unsigned.size ?? 0;
    return (
      rateLimitCount(
        unsignedProbeBucket(remote),
        ADDRESS_UNSIGNED_PROBE_LIMIT,
      ) + open
    );
  }

  /**
   * Charges the address once for each key this connection had accepted
   * without a signature and never signed with, once the connection has closed
   * without signing in. Runs at the close, and again when a lookup still
   * running at the close finishes; each key is charged once.
   */
  private chargeUnsignedProbes(attempts: AuthAttempts): void {
    if (
      !attempts.closed ||
      attempts.authenticated ||
      attempts.unsigned.size === 0
    )
      return;
    const probes = attempts.unsigned.size;
    attempts.unsigned.clear();
    log.info("an ssh connection closed without signing with an accepted key", {
      remote: attempts.remote,
      probes,
    });
    try {
      for (let i = 0; i < probes; i++) {
        checkRateLimit(unsignedProbeBucket(attempts.remote), {
          ...ADDRESS_UNSIGNED_PROBE_LIMIT,
          message: TOO_MANY_UNSIGNED_PROBES,
        });
      }
    } catch (err) {
      if (!(err instanceof RateLimitedError)) throw err;
      // This connection is already gone; the address's next ones are refused
      // before their lookup until the window passes.
      log.info("an ssh address went over its unsigned-probe limit", {
        remote: attempts.remote,
        hint: TOO_MANY_UNSIGNED_PROBES,
      });
    }
  }

  /**
   * Refuses a key, and hangs up once this connection or its address has had
   * enough.
   *
   * Only refusals are charged to the address. ssh2 asks twice per accepted key
   * (once to check the key is acceptable, then again with a signature), so
   * charging every request would charge legitimate pushes too. Someone
   * guessing keys fails every time and still reaches the limit. A key that is
   * accepted but never signed with is charged to a separate budget when its
   * connection closes (`chargeUnsignedProbes`).
   */
  private refuse(
    ctx: AuthContext,
    client: Connection,
    attempts: AuthAttempts,
    reason: string,
  ): void {
    attempts.refusals += 1;
    let addressOverLimit = false;
    try {
      checkRateLimit(addressBucket(attempts.remote), {
        ...ADDRESS_REFUSAL_LIMIT,
        message: TOO_MANY_REFUSALS,
      });
    } catch (err) {
      if (!(err instanceof RateLimitedError)) throw err;
      // Several connections from one address were looking keys up at once,
      // and this refusal took it past the limit.
      addressOverLimit = true;
    }
    log.info("refused an ssh key", { remote: attempts.remote, reason });

    if (addressOverLimit)
      return this.hangUp(ctx, client, attempts, "address over its limit");
    if (attempts.refusals >= MAX_REFUSALS_PER_CONNECTION)
      return this.hangUp(ctx, client, attempts, "too many refusals");
    ctx.reject();
  }

  /**
   * Refuses this request and closes the connection, as OpenSSH does past
   * `MaxAuthTries`.
   */
  private hangUp(
    ctx: AuthContext,
    client: Connection,
    attempts: AuthAttempts,
    why: string,
    hint: string = TOO_MANY_REFUSALS,
  ): void {
    // Set before rejecting: the rejection can hand ssh2's next queued request
    // to the handler synchronously.
    attempts.closing = true;
    log.info("closed an ssh connection during authentication", {
      remote: attempts.remote,
      why,
      refusals: attempts.refusals,
      accepted: attempts.identified.size,
      hint,
    });
    ctx.reject();
    client.end();
  }

  /**
   * Serve one git request by translating it to git-over-HTTP against Gitea.
   *
   * The advertisement comes from `GET /info/refs`, minus HTTP's `# service=`
   * preamble which SSH does not use. After that, each complete request the
   * client sends becomes one POST. Protocol v2 makes that exact: every v2
   * command is self-contained, so one command is one POST with nothing carried
   * between them.
   */
  private async serve(
    stream: ServerChannel,
    request: GitExecRequest,
    identity: SshIdentity,
    protocol: GitProtocol,
    /**
     * Aborted once the client closes the channel or the connection goes, so a
     * cancelled push or fetch leaves no request in flight against Gitea with
     * nobody to receive it. The stream's own `close` is no substitute: ssh2
     * emits it only after the input is read to its end.
     */
    signal: AbortSignal,
    endConnection: () => void,
  ): Promise<void> {
    // Before anything is awaited, so what the client sends while the
    // advertisement is fetched is held back too.
    const input = new ChannelInput(stream, () => {
      log.warn("closed an ssh connection that sent past its window", {
        userId: identity.userId,
      });
      endConnection();
    });
    const headers: Record<string, string> = {
      Authorization: `Basic ${identity.giteaAuth}`,
    };
    if (protocol === "v2") headers["Git-Protocol"] = "version=2";
    const exchange: Exchange = {
      stream,
      input,
      request,
      base: `${this.giteaUrl}/${request.owner}/${request.repo}.git`,
      headers,
      signal,
    };

    try {
      const advert = await fetch(
        `${exchange.base}/info/refs?service=${request.service}`,
        { headers, signal },
      );
      if (!advert.ok) {
        // Gitea's answer on whether this user may read this repository, which
        // we deliberately did not reimplement. It says nothing about writing:
        // a push gets a 200 here too, and `forwardPush` asks.
        this.fail(stream, refusedByGitea(advert.status));
        return;
      }
      stream.write(
        stripServicePreamble(Buffer.from(await advert.arrayBuffer())),
      );

      await this.pumpRequests(exchange, protocol);
      // A push is a commit: Latest Updates must show it at once.
      if (request.service === "git-receive-pack") {
        void invalidateUserFeed(this.limitDeps.cacheHelper, identity.userId);
      }
      stream.exit(0);
      stream.end();
    } catch (err) {
      if (signal.aborted) return;
      log.error("failed to serve an ssh git request", {
        userId: identity.userId,
        err: (err as Error).message,
      });
      this.fail(stream, "Could not reach the git backend.");
    } finally {
      input.close();
    }
  }

  /**
   * Answers a push with a refusal in the protocol, which git prints beside
   * each ref, and ends the channel.
   */
  private rejectPush(stream: ServerChannel, report: Buffer): void {
    stream.write(report);
    stream.exit(0);
    stream.end();
  }

  /** Where Gitea answers HTTP, for both git and its API. */
  private get giteaUrl(): string {
    return `http://${this.options.gitea.host}:${this.options.gitea.port}`;
  }

  /** Ends the channel with a failure. */
  private fail(stream: ServerChannel, message: string): void {
    stream.stderr.write(`${message}\n`);
    stream.exit(1);
    stream.end();
  }

  /**
   * Read complete requests off the channel and POST each one, writing the
   * response back, until the client stops asking.
   *
   * The ref policy is applied here rather than after the fact: a push is only
   * forwarded once its command list has been read and found to touch nothing
   * but `main`, so a rejected push never reaches Gitea at all.
   */
  private async pumpRequests(
    exchange: Exchange,
    protocol: GitProtocol,
  ): Promise<void> {
    const { stream, input } = exchange;
    const write = isWrite(exchange.request);
    const splitter = new RequestSplitter(
      protocol,
      write,
      write ? MAX_COMMAND_LIST_BYTES : MAX_FETCH_REQUEST_BYTES,
    );
    // Armed by a request's first bytes and cleared once it is complete.
    let deadline: NodeJS.Timeout | undefined;
    let timedOut = false;
    // What the last chunk carried past the request it completed.
    let carried: Buffer | null = null;

    try {
      for (;;) {
        const chunk = carried ?? (await input.next());
        carried = null;
        if (chunk === null) {
          // Client finished mid-request, or dropped the connection: nothing
          // more to send, and the channel is already closing.
          if (timedOut) {
            this.fail(stream, "Gave up waiting for the rest of this request.");
          }
          return;
        }

        const split = splitter.push(chunk);
        if (split.kind === "unreadable") {
          return this.fail(stream, "Could not read this request.");
        }
        if (split.kind === "too-large") {
          return this.fail(
            stream,
            write
              ? "Could not read the ref updates in this push."
              : "This request is larger than this server will read.",
          );
        }
        if (split.kind === "partial") {
          // Closing the input wakes the read above with nothing, and lets the
          // stream drop what it held; the splitter goes with this call.
          deadline ??= setTimeout(() => {
            timedOut = true;
            input.close();
          }, REQUEST_TIMEOUT_MS);
          continue;
        }
        clearTimeout(deadline);
        deadline = undefined;
        if (split.rest.length > 0) carried = split.rest;

        if (split.needsNegotiation) {
          // A v0 client that closed a round of `have` lines and is waiting for
          // an ACK before saying more. Over SSH the server would answer on the
          // same connection; over HTTP there is no conversation to continue,
          // so refusing is the only honest answer — forwarding half a
          // negotiation would corrupt the transfer, which is far worse than a
          // readable error.
          //
          // Fresh clones do not reach here — they have no `have` lines. What
          // does is an incremental fetch under protocol.version=0, which git
          // defaulted away from in 2.26.
          return this.fail(
            stream,
            "An incremental fetch needs protocol v2 here; retry with " +
              "-c protocol.version=2, or set protocol.version=2 in your git " +
              "config.",
          );
        }

        // The push is one request; the channel still needs its exit-status.
        if (write) return this.forwardPush(exchange, split.body, carried);
        await this.forward(exchange, split.body, null);
      }
    } finally {
      clearTimeout(deadline);
    }
  }

  /**
   * Apply the push rules to a complete command list and forward the push,
   * starting its pack with `packStart`, whatever of it came with the list.
   */
  private async forwardPush(
    exchange: Exchange,
    commands: Buffer,
    packStart: Buffer | null,
  ): Promise<void> {
    const { stream, input, request } = exchange;
    const scan = emptyScan();
    advanceCommandListScan(commands, scan);
    if (!scan.complete || scan.malformed) {
      return this.fail(stream, "Could not read the ref updates in this push.");
    }
    const rejected = disallowedRefs(scan.refs);
    if (rejected.length > 0) {
      // Answered in the protocol so git prints the reason beside each ref,
      // identically to the HTTP path — the wording is shared code.
      return this.rejectPush(
        stream,
        buildRejectionReport(rejected, scan.capabilities),
      );
    }

    // After the ref policy, before forwarding — the same position the HTTP
    // path checks from, so a push that breaks both rules is reported
    // identically on either transport. (Over HTTP, a Gitea password push asks
    // Gitea first, as only Gitea can check the password.) The client sends its pack straight
    // after the command list without waiting; nothing reads the input while
    // these checks run, so the stream holds it back at its high-water mark.
    // Asking Gitea who may push takes at most 30 s, and each limit after it
    // at most `GATE_TIMEOUT_MS`.
    const { verdict, meter, refusal } = await checkPush(
      this.limitDeps,
      {
        baseUrl: this.giteaUrl,
        authorization: exchange.headers.Authorization,
      },
      () =>
        createFavaApiWithAuthorization(
          this.options.ledgerApiBaseUrl,
          exchange.headers.Authorization,
          GATE_TIMEOUT_MS,
        ),
      { owner: request.owner, repo: request.repo, transport: "ssh" },
    );

    // Refused before forwarding, so the push never reaches Gitea and the
    // hook never sees it — which is why the user reads our wording. Same
    // position as the HTTP path, using the same report builder.
    if (refusal) {
      return "status" in refusal
        ? this.fail(stream, refusedByGitea(refusal.status))
        : this.rejectPush(stream, buildRefusalReport(scan, refusal));
    }

    // A push carries its pack after the command list, so the rest of the
    // channel is the body. It is read only as the request to Gitea takes it,
    // so a slow upstream holds the client back instead of filling memory; it
    // ends when ssh2 ends the input, including when the client goes away.
    // Each chunk is counted before it is passed on, so the one that takes the
    // push past its limit never reaches Gitea: erroring the body aborts the
    // request, and git discards the partial pack.
    const queued = packStart ? [commands, packStart] : [commands];
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const chunk = queued.shift() ?? (await input.next());
        if (chunk === null) {
          await meter?.close();
          controller.close();
          return;
        }
        const cut = await meter?.count(chunk.length);
        if (cut) controller.error(new Error(cut.reason));
        else controller.enqueue(chunk);
      },
    });
    try {
      await this.forward(exchange, body, verdict);
    } catch (err) {
      if (!meter?.refusal) throw err;
      // Mid-pack the client is still sending and not reading a report, so
      // the refusal goes where git prints it at once: the channel's stderr.
      this.fail(stream, meter.refusal.explanation);
    } finally {
      await meter?.close();
    }
  }

  /** POST one request body and stream Gitea's response back to the client. */
  private async forward(
    { stream, request, base, headers, signal }: Exchange,
    body: Buffer | ReadableStream<Uint8Array>,
    /** Non-null only for a push, which is the only request a hook rules on. */
    verdict: DirectiveLimitVerdict | null,
  ): Promise<void> {
    const response = await fetch(`${base}/${request.service}`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": `application/x-${request.service}-request`,
      },
      body: body as BodyInit,
      signal,
      // Required by Node whenever the body is a stream.
      ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
    } as RequestInit);

    if (!response.ok || !response.body) {
      this.fail(stream, refusedByGitea(response.status));
      return;
    }

    // The hook lives inside Gitea, past this proxy, so its verdict is only
    // visible in the bytes coming back. They are read on their way past rather
    // than held, so the observation costs the push nothing.
    const scanner = verdict ? new HookResponseScanner() : null;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      scanner?.observe(chunk);
      if (!stream.write(chunk)) {
        await new Promise<void>((resolve) => stream.once("drain", resolve));
      }
    }
    if (verdict && scanner) {
      logPushObservation(verdict, scanner.signal(), {
        owner: request.owner,
        repo: request.repo,
        transport: "ssh",
      });
    }
  }
}

/** What a client is told when Gitea answers with an error status. */
function refusedByGitea(status: number): string {
  return `Git backend refused the request (${status}).`;
}

/** The rate-limit key for refusals from one source ({@link rateLimitAddress}). */
function addressBucket(remote: string | undefined): string {
  return `ssh-auth:${rateLimitAddress(remote ?? UNKNOWN_CLIENT_ADDRESS)}`;
}

/** The rate-limit key for keys from one source never signed with. */
function unsignedProbeBucket(remote: string | undefined): string {
  return `ssh-unsigned:${rateLimitAddress(remote ?? UNKNOWN_CLIENT_ADDRESS)}`;
}

/**
 * The socket under an ssh2 connection, which ssh2 keeps private. The
 * keepalive and connection-limit tests prove this still reaches it.
 */
function socketOf(client: Connection): Socket | undefined {
  return (client as unknown as { _sock?: Socket })._sock;
}

/**
 * Closes a connection at once, without waiting for the client. ssh2 offers
 * only `end()`, which waits for the client to close too.
 */
function destroySocket(client: Connection): void {
  socketOf(client)?.destroy();
}
