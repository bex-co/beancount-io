import { formatLedgerBytes, KB, type FavaApiClient } from "@/foundation/fava";
import { addToRollingWindow } from "@/foundation/redis/redis-counter";
import { CACHE_KEYS, TTL } from "@/shared/cache";
import { logger } from "@/shared/logger";
import {
  lookupLedgerOwner,
  type LedgerLimitsLookupDeps,
  type LedgerOwner,
} from "@/features/ledger/operations/ledger-limits-lookup";
import {
  describeFailure,
  directiveLimitExplanation,
  directiveLimitRefusal,
  evaluateDirectiveLimit,
  type DirectiveLimitVerdict,
} from "./directive-limit-gate";
import {
  checkPushPermission,
  type PushDenial,
  type PushPlace,
  type PushRefusalText,
} from "./push-permission";

const log = logger.child({ module: "push-allowance" });

/**
 * How many times its owner's ledger size limit one push may carry, and how
 * many times it the owner's ledgers may receive in a rolling day (ADR 001 D2,
 * amended 2026-12-26). A multiple and not the limit itself, because the size
 * limit measures only `main`'s files while a first push carries the whole
 * history: Free may push 300 MB at once and 300 MB a day.
 */
const PUSH_LIMIT_MULTIPLE = 3;

/** The day the budget covers, counted in hourly steps. */
const DAY = { windowMs: TTL.HOUR_24, slotMs: TTL.HOUR_1 };

/**
 * What a push may still carry once its owner's day is spent, as a share of
 * the size limit (Free: 1 MB). A push that deletes files or edits a few
 * entries is a few kilobytes, so it still lands; a disk is not filled 1 MB at
 * a time. It is also how often a push is charged to the day as it goes, so
 * concurrent pushes see each other, while a push that small costs the store
 * only its opening read and its closing charge.
 */
const SPARE_SHARE = 1 / 100;

/**
 * How far past the day's budget those small pushes may take it, as a share of
 * the budget. Past it, no push is accepted until earlier ones age out of the
 * day: without a bound, small pushes in a loop would have none at all.
 */
const OVERDRAFT_SHARE = 1 / 10;

/**
 * A push that names no ref is a flush packet alone, `0000`. git sends one over
 * HTTPS before a push that it streams, and OpenSSH carries one for a push with
 * nothing to send. It is not charged to the day: with four bytes of the day
 * gone, a push larger than the cap could be told to wait for tomorrow.
 */
const BARE_FLUSH_BYTES = 4;

/** Which of the owner's limits refused a push, and why. */
export interface PushRefusal extends PushRefusalText {
  /**
   * Which limit refused it: the ledger's directive limit, the push's own
   * byte cap, or the owner's day.
   */
  limit: "directives" | "push" | "day";
}

/** What a push's limits say of it, before any of it is forwarded. */
interface LimitsCheck {
  /**
   * The directive-limit verdict, logged beside what Gitea's hook then did;
   * null when the check threw or never ran.
   */
  verdict: DirectiveLimitVerdict | null;
  /** Counts the push as it is forwarded; null when nothing limits its bytes. */
  meter: PushMeter | null;
  /** Why the push is refused before a byte of it is forwarded, if it is. */
  refusal: PushRefusal | null;
}

/** What holds a push to main: whether the caller may push, then its limits. */
interface PushCheck extends Omit<LimitsCheck, "refusal"> {
  refusal: PushDenial | null;
}

/**
 * Whether the caller may push, then {@link checkPushLimits} if so. For a
 * transport that has not asked Gitea yet.
 */
export async function checkPush(
  deps: LedgerLimitsLookupDeps,
  /** Gitea, and the credential the push will be forwarded with. */
  gitea: { baseUrl: string; authorization: string },
  ledgerClient: () => FavaApiClient,
  place: PushPlace,
): Promise<PushCheck> {
  const denial = await checkPushPermission(
    gitea.baseUrl,
    gitea.authorization,
    place,
  );
  if (denial) return { verdict: null, meter: null, refusal: denial };
  return checkPushLimits(deps, ledgerClient, place);
}

/**
 * Every limit a push to main is held to, from one lookup of the ledger's
 * owner: the directive limit (refused when the ledger is already over), and
 * the push's byte limits (refused at once when the owner's day is past what
 * small pushes may take it to). Each fails open on its own; `ledgerClient` is
 * built inside the directive check, so a client that cannot be built fails
 * open with it.
 *
 * Only for a caller {@link checkPushPermission} let push: the limits are the
 * owner's, and only people with write access may spend or learn them.
 */
export async function checkPushLimits(
  deps: LedgerLimitsLookupDeps,
  ledgerClient: () => FavaApiClient,
  place: PushPlace,
): Promise<LimitsCheck> {
  const owner = lookupLedgerOwner(deps, place.owner);
  const [verdict, meter] = await Promise.all([
    Promise.resolve()
      .then(() =>
        evaluateDirectiveLimit(
          { ...deps, ledgerClient: ledgerClient() },
          place.owner,
          place.repo,
          owner.then((o) => o.limits),
        ),
      )
      .catch((err: Error) => {
        // A gate that throws must not stop a push: an over-limit user's only
        // way back under is the app write path, and refusing on our own bug
        // would take that away too.
        log.warn("directive limit: check threw", {
          ...place,
          err: err.message,
        });
        return null;
      }),
    PushMeter.open(owner, place),
  ]);

  if (verdict?.decision === "over") {
    log.info("directive limit: refused a push", {
      ...place,
      count: verdict.count,
      limit: verdict.limit,
    });
    const refusal: PushRefusal = {
      limit: "directives",
      reason: directiveLimitRefusal(verdict.count, verdict.limit),
      explanation: directiveLimitExplanation(verdict.count, verdict.limit),
    };
    return { verdict, meter, refusal };
  }
  return { verdict, meter, refusal: meter?.refusal ?? null };
}

/**
 * Counts the bytes of one push through a git proxy, and says when it must
 * stop: once the push passes {@link PUSH_LIMIT_MULTIPLE} times its owner's
 * size limit, or would take what the owner's ledgers received over the last
 * 24 hours past that same amount. The day is shared by both transports and
 * every instance through Redis, and keyed by the ledger owner, whose plan
 * sets the limit, so a collaborator's pushes spend it too.
 *
 * A push the meter stops is cut before the chunk that crosses the line is
 * passed on, so it never lands (git discards a partial pack), and what it was
 * charged is taken back: only what reached Gitea whole counts.
 *
 * A store failure fails open, as the directive-limit gate beside it does on
 * every failure: the per-push cap needs no store and still holds, so an
 * outage loosens only the daily bound, and no push is refused because our own
 * store is down.
 */
export class PushMeter {
  /** Bytes of this push so far. */
  private bytes = 0;
  /** Of those, what is charged to the owner's day. */
  private charged = 0;
  /**
   * What the owner's day holds besides this push, as the store last said;
   * null once it could not say, which ends counting the day for this push.
   */
  private others: number | null = 0;
  /** The day's slot this push is charged to, so a refund finds it. */
  private slot: number | undefined;
  private closed = false;
  /** Store calls, one at a time, so a close cannot race a charge. */
  private queue: Promise<unknown> = Promise.resolve();
  private stopped: PushRefusal | null = null;

  /** One push's cap, which is also the day's budget. */
  private readonly cap: number;
  private readonly spare: number;
  private readonly ceiling: number;
  private readonly key: string;

  private constructor(
    ownerId: string,
    /** The owner's ledger size limit, in bytes. */
    private readonly limitBytes: number,
    private readonly place: PushPlace,
  ) {
    this.cap = PUSH_LIMIT_MULTIPLE * limitBytes;
    this.spare = Math.max(1, Math.floor(limitBytes * SPARE_SHARE));
    this.ceiling = Math.floor(this.cap * (1 + OVERDRAFT_SHARE));
    this.key = CACHE_KEYS.git.pushedBytesByOwner(ownerId);
  }

  /**
   * The meter for a push to a ledger of `owner`'s, with the owner's day read;
   * null when nothing limits it: an unlimited plan, or a lookup that failed
   * (which fails open, like the directive-limit gate).
   */
  static async open(
    owner: Promise<LedgerOwner>,
    place: PushPlace,
  ): Promise<PushMeter | null> {
    let found: LedgerOwner;
    try {
      found = await owner;
    } catch (err) {
      log.warn("push allowance: no limit, push not counted", {
        ...place,
        reason: describeFailure(err),
      });
      return null;
    }
    const limitKb = found.limits.maxRepoSizeKb;
    if (limitKb < 0) return null;
    const meter = new PushMeter(found.ownerId, limitKb * KB, place);
    await meter.readDay();
    return meter;
  }

  /**
   * Why the meter stopped this push, once it has. Set when it opens if the
   * owner's day is already past what small pushes may take it to, so the
   * push is refused before any of it is forwarded.
   */
  get refusal(): PushRefusal | null {
    return this.stopped;
  }

  /**
   * Holds a push that declared its length up front to all of it, so one
   * already past a limit is refused before a byte is forwarded.
   */
  declare(total: number): PushRefusal | null {
    return this.stop(this.refusalAt(total));
  }

  /**
   * Counts `n` more bytes, before they are passed on: a refusal means they
   * must not be.
   */
  async count(n: number): Promise<PushRefusal | null> {
    if (this.stopped || this.closed) return this.stopped;
    this.bytes += n;
    let refusal = this.refusalAt(this.bytes);
    if (
      !refusal &&
      this.others !== null &&
      this.bytes - this.charged >= this.spare
    ) {
      await this.serially(() => this.charge());
      // Other pushes' charges arrived with the answer.
      refusal = this.refusalAt(this.bytes);
    }
    return this.stop(refusal);
  }

  /**
   * The push is over, however it ended: charges what is not charged yet, or,
   * for a push the meter stopped, takes back what it was charged. Only the
   * first call does anything.
   */
  close(): Promise<void> {
    return this.serially(async () => {
      if (this.closed) return;
      this.closed = true;
      if (this.stopped) {
        if (this.charged > 0) await this.add(-this.charged);
        return;
      }
      if (this.bytes <= BARE_FLUSH_BYTES) return;
      if (this.others !== null) await this.charge();
    });
  }

  private async readDay(): Promise<void> {
    const day = await this.add(0);
    if (!day) return;
    this.slot = day.slot;
    this.others = day.total;
    if (this.others >= this.ceiling) this.stop(this.dayRefusal(this.others));
  }

  private async charge(): Promise<void> {
    const by = this.bytes - this.charged;
    if (by <= 0) return;
    const day = await this.add(by);
    if (!day) return;
    this.charged += by;
    this.others = day.total - this.charged;
  }

  /** One addition to the owner's day; a failed one stops counting it. */
  private async add(by: number) {
    const day = await addToRollingWindow(
      this.key,
      by,
      DAY.windowMs,
      DAY.slotMs,
      this.slot,
    );
    if (!day && this.others !== null) {
      this.others = null;
      log.warn(
        "push allowance: daily budget unavailable, push held to its own cap only",
        this.place,
      );
    }
    return day;
  }

  private serially<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Which limit a push of `total` bytes is past, if any. */
  private refusalAt(total: number): PushRefusal | null {
    if (total > this.cap) return this.pushRefusal();
    if (this.others === null) return null;
    const day = this.others + total;
    if (day > this.ceiling || (day > this.cap && total > this.spare)) {
      return this.dayRefusal(this.others);
    }
    return null;
  }

  private stop(refusal: PushRefusal | null): PushRefusal | null {
    if (refusal && !this.stopped) {
      this.stopped = refusal;
      log.info("push allowance: refused a push", {
        ...this.place,
        limit: refusal.limit,
        bytes: this.bytes,
        limitBytes: this.limitBytes,
      });
    }
    return this.stopped;
  }

  private pushRefusal(): PushRefusal {
    const cap = formatLedgerBytes(this.cap);
    return {
      limit: "push",
      reason: `larger than the ${cap} one push may carry`,
      explanation: [
        `This push is larger than ${cap}: one push to this ledger may carry at most`,
        `${PUSH_LIMIT_MULTIPLE} times its owner's ${formatLedgerBytes(this.limitBytes)} ledger size limit.`,
        "Push the history in parts, oldest first (git push origin <commit>:main),",
        "or leave large files out of it.",
        "A higher plan on the ledger owner's account raises the limit.",
      ].join("\n"),
    };
  }

  /** `others`: what the owner's day holds besides this push. */
  private dayRefusal(others: number): PushRefusal {
    const budget = formatLedgerBytes(this.cap);
    const smallStillFits = others + this.spare <= this.ceiling;
    return {
      limit: "day",
      reason: `over the ${budget} that may be pushed in a day`,
      explanation: [
        "Pushes to this ledger owner's ledgers have reached the most a day allows:",
        `${budget} in 24 hours, ${PUSH_LIMIT_MULTIPLE} times their ${formatLedgerBytes(this.limitBytes)} ledger size limit.`,
        ...(smallStillFits
          ? [
              `Larger pushes, of up to ${budget} each, are accepted again as earlier ones age past 24 hours;`,
              `a push of up to ${formatLedgerBytes(this.spare)}, such as one that only deletes files, still is.`,
            ]
          : [
              `Pushes of up to ${budget} each are accepted again as earlier ones age past 24 hours.`,
              "Deleting files or entries in the dashboard still works.",
            ]),
        "A higher plan on the ledger owner's account raises the limit.",
      ].join("\n"),
    };
  }
}
