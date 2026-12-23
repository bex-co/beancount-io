import {
  applyEdits,
  type Edit,
  lower,
  type Own,
  selectScopes,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";
import { NOT_OPERANDS, Reader, type Scope } from "./stock-round-places";

/**
 * BQL products and remainders of a zero with the places stock gives them
 * (w31-routine/654).
 *
 * Stock beanquery 0.2.0 computes with Python's `Decimal`: a product carries
 * the places of its factors added up and a remainder the larger places of its
 * two operands, zero or not, so `0.000 * 2` reads `0.000`, `number * 2` over
 * a `0.00 USD` posting `0.00`, `0.00 * 1.5` `0.000` and `0.000 % 2` `0.000`.
 * The pinned engine answers a product or a remainder with a zero operand as a
 * bare `0`, so each of those read `0`, and so did what was computed from them
 * (`sum(number * 2)` of a group of zeros), while every other product keeps
 * its places.
 *
 * The engine adds two decimals at the larger of their places, and `x - x` is
 * a zero at the places of `x`. So each chain of `*`, `/` and `%` with a `*`
 * or a `%` in it, whose value stock types as a decimal, runs with a zero at
 * stock's places added where the engine loses them:
 *
 * - `a * b * …` runs as `(a * b * … + Z)`, where `Z` is
 *   `(a - a + 1) * (b - b + 1) * … - 1`: a product of ones at each factor's
 *   places, which is never zero, less one. A literal's places and an
 *   integer's none are counted from the text, so `0.000 * 2` runs as
 *   `(0.000 * 2 + 0.000)` and `number * 2` as
 *   `(number * 2 + (number - number))`.
 * - `a % b` runs as `(a % b + Z)`, where `Z` is the zeros of `a` and `b`
 *   added, a zero at the larger of their places.
 * - `/` keeps the engine's quotient, which gives a zero stock's places: a
 *   product before it gets its zero first, and a product after it reads the
 *   quotient's places from the quotient.
 *
 * A NULL factor keeps the value NULL. A factor is a number, a name, a call or
 * a parenthesized expression after its signs, typed as `stock-round-places.ts`
 * types the value of a `round()`. A chain with a factor this cannot type (a
 * metadata value, `CASE`, an amount, a subquery, a date), an integer chain,
 * which has no places, one inside `int()` or `round()`, which drop them, one
 * in a `FROM` filter or a `GROUP BY` or `ORDER BY` key, one that `OVER`, `.`
 * or `[` follows, and one with more than {@link MAX_PLACES} places written
 * stay as written. The sign of a zero stays the engine's: stock gives a zero
 * product the sign of its factors (`0.000 * -2` reads `-0.000`), and here it
 * reads `0.000` (the README's "BQL products of a zero"). The query path runs
 * this on the text it hands the engine and on the text it runs again when that
 * fails; the column names come from the query as written. The BQL oracle pins
 * the answers (`scripts/bql-oracle/`, `source: w31-routine/654`), and
 * `verify:rustledger` fails once the raw engine keeps the places itself: this
 * can go then.
 */
export function withStockZeroProducts(query: string): string {
  if (!PRODUCT_OR_REMAINDER.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const reader = new Reader({ scopes: selectScopes(significant), significant });
  const order = new Map(significant.map((token, at) => [token, at]));
  const budget = { chains: 0, added: 0 };
  const edits: Edit[] = [];
  try {
    for (const { own } of reader.query.scopes) {
      const rewriter = new Rewriter(
        query,
        reader,
        reader.scopeOf(own),
        order,
        budget,
      );
      rewriter.editsIn(0, own.length, 0, edits);
    }
  } catch (error) {
    if (error instanceof OverBudget) return query;
    throw error;
  }
  return applyEdits(query, edits);
}

/** A `*` or a `%` anywhere in the text: a query without one is read no further. */
const PRODUCT_OR_REMAINDER = /[*%]/;

/**
 * The clauses whose values a query answers or tests: not a `FROM` filter's
 * entries, and not a `GROUP BY` or `ORDER BY` key. A key is read by its value
 * (`stock-group-keys.ts`), where the engine keys a group by text a bare `0`
 * keeps its zeros one group as stock does, and the engine finds an `ORDER BY`
 * key of a group by its text among the `GROUP BY` keys.
 */
const ZERO_CLAUSES: ReadonlySet<string> = new Set([
  "select",
  "where",
  "having",
]);

/** Calls whose value drops the places of what they are given. */
const PLACELESS_CALLS: ReadonlySet<string> = new Set(["int", "round"]);

const MULTIPLICATIVE: ReadonlySet<string> = new Set(["*", "/", "%"]);
const SIGNS: ReadonlySet<string> = new Set(["+", "-"]);

/** Keywords that are a value: a chain may hold them, and they type as nothing. */
const LITERAL_WORDS: ReadonlySet<string> = new Set(["null", "true", "false"]);

/** Tokens after a chain that bind to its last factor or the whole: left as written. */
const BOUND_AFTER: ReadonlySet<string> = new Set([".", "[", "over"]);

/** The most places the engine's decimal holds. */
const MAX_PLACES = 28;

/** The most signs before one factor that the scan follows. */
const MAX_SIGNS = 8;

/** The most chains one text has rewritten, as `stock-round-places.ts` holds. */
const MAX_REWRITTEN = 4096;

/** The most characters the rewrites add to one text: the query size cap. */
const MAX_ADDED = 262_144;

/** How deep the scan follows parentheses. */
const MAX_DEPTH = 64;

/** A text whose rewrite would pass {@link MAX_REWRITTEN} or {@link MAX_ADDED}. */
class OverBudget extends Error {}

/** A factor: its signs from `lo`, its value from `primary`, up to `hi`. */
type Factor = { lo: number; primary: number; hi: number };

/** Factors and the `*`, `/` or `%` between each two, up to `end`. */
type Chain = { factors: Factor[]; ops: number[]; end: number };

/**
 * A one at a value's places, as the zeros `x - x` of the values it is the
 * product of and the places written in its literals: a zero at those places
 * plus one each, multiplied.
 */
type Unit = { zeros: string[]; places: number };

/** A factor's text with the chains inside it rewritten, and its value's. */
type Rendered = { text: string; primary: string };

/** One SELECT's chains, each rewritten once, inner chains first. */
class Rewriter {
  constructor(
    private readonly query: string,
    private readonly reader: Reader,
    private readonly scope: Scope,
    private readonly order: Map<Token, number>,
    private readonly budget: { chains: number; added: number },
  ) {}

  /** Adds to `edits` those of the outermost chains in `own[lo, hi)`. */
  editsIn(lo: number, hi: number, depth: number, edits: Edit[]): void {
    if (depth > MAX_DEPTH) return;
    // Whether the token before `at` ends an operand, so a sign at `at` is a
    // binary `+` or `-`.
    let operand = false;
    let at = lo;
    while (at < hi) {
      const { token } = this.own(at);
      if (!operand && this.startsChain(at, lo)) {
        const chain = this.chainAt(at, hi);
        if (chain !== undefined) {
          this.chainEdits(chain, depth, edits);
          at = chain.end;
          operand = true;
          continue;
        }
      }
      if (token.text === "(") {
        const end = this.closed(at, hi);
        if (end === undefined) return;
        if (!this.dropsPlaces(at)) {
          this.editsIn(at + 1, end - 1, depth + 1, edits);
        }
        at = end;
        operand = true;
        continue;
      }
      operand = endsOperand(token);
      at += 1;
    }
  }

  private own(at: number): Own {
    return this.scope.own[at] as Own;
  }

  private text(at: number): string {
    return this.scope.own[at]?.token.text ?? "";
  }

  /** Whether the `(` at `open` opens a call that drops its arguments' places. */
  private dropsPlaces(open: number): boolean {
    const before = this.scope.own[open - 1]?.token;
    return before?.kind === "word" && PLACELESS_CALLS.has(lower(before));
  }

  /** The offset after the `)` that closes the `(` at `open`, inside `hi`. */
  private closed(open: number, hi: number): number | undefined {
    const close = this.scope.index.after[open] as number;
    return close < hi && this.text(close) === ")" ? close + 1 : undefined;
  }

  /**
   * Whether a chain may start at `at`: not after a `*`, `/` or `%` and its
   * signs, which would make it the right operand of a chain read from its
   * left, not after a `.`, which makes it a field, and not after more signs
   * than a factor holds.
   */
  private startsChain(at: number, lo: number): boolean {
    let before = at - 1;
    while (before >= lo && SIGNS.has(this.text(before))) {
      if (at - before > MAX_SIGNS) return false;
      before -= 1;
    }
    if (before < lo) return true;
    const text = this.text(before);
    return !MULTIPLICATIVE.has(text) && text !== ".";
  }

  /** The chain of factors from `at`, if a factor starts there. */
  private chainAt(at: number, hi: number): Chain | undefined {
    const first = this.factorAt(at, hi);
    if (first === undefined) return undefined;
    const factors = [first];
    const ops: number[] = [];
    let end = first.hi;
    while (end < hi && MULTIPLICATIVE.has(this.text(end))) {
      const next = this.factorAt(end + 1, hi);
      if (next === undefined) break;
      ops.push(end);
      factors.push(next);
      end = next.hi;
    }
    return { factors, ops, end };
  }

  /** A number, a name, a call or a parenthesized expression after its signs. */
  private factorAt(at: number, hi: number): Factor | undefined {
    let primary = at;
    while (primary < hi && SIGNS.has(this.text(primary))) {
      primary += 1;
      if (primary - at > MAX_SIGNS) return undefined;
    }
    if (primary >= hi) return undefined;
    const { token } = this.own(primary);
    let end: number | undefined = primary + 1;
    if (token.text === "(") {
      end = this.closed(primary, hi);
    } else if (token.kind === "word") {
      const word = lower(token);
      if (NOT_OPERANDS.has(word) && !LITERAL_WORDS.has(word)) return undefined;
      if (end < hi && this.text(end) === "(") end = this.closed(end, hi);
    } else if (token.kind !== "string" && !/^\d/.test(token.text)) {
      return undefined;
    }
    return end === undefined ? undefined : { lo: at, primary, hi: end };
  }

  /** The chain rewritten whole, or the edits of the chains inside its factors. */
  private chainEdits(chain: Chain, depth: number, edits: Edit[]): void {
    const kinds = this.kindsOf(chain);
    if (kinds === undefined) {
      for (const factor of chain.factors) this.innerEdits(factor, depth, edits);
      return;
    }
    const first = this.own((chain.factors[0] as Factor).lo).token;
    const last = this.own(chain.end - 1).token;
    const text = this.render(chain, kinds, depth);
    this.budget.chains += 1;
    this.budget.added += text.length - (last.end - first.start);
    if (this.budget.chains > MAX_REWRITTEN || this.budget.added > MAX_ADDED) {
      throw new OverBudget();
    }
    edits.push({ start: first.start, end: last.end, text });
  }

  /**
   * Each factor's kind when the chain is one to rewrite: a `*` or `%` in it,
   * in a clause whose values the query answers or tests, every factor a
   * number, the value a decimal, nothing bound to it after, and no subquery or
   * date inside.
   */
  private kindsOf(chain: Chain): ("decimal" | "int")[] | undefined {
    const { factors, ops, end } = chain;
    if (!ops.some((op) => this.text(op) !== "/")) return undefined;
    const lo = (factors[0] as Factor).lo;
    if (!ZERO_CLAUSES.has(this.own(lo).clause)) return undefined;
    if (BOUND_AFTER.has(this.text(end).toLowerCase())) return undefined;
    // A subquery's tokens belong to its own SELECT, so a gap here holds one.
    const span =
      (this.order.get(this.own(end - 1).token) as number) -
      (this.order.get(this.own(lo).token) as number);
    if (span !== end - 1 - lo) return undefined;
    let places = 0;
    let decimal = ops.some((op) => this.text(op) === "/");
    const kinds: ("decimal" | "int")[] = [];
    for (const factor of factors) {
      if (this.isDatePart(factor)) return undefined;
      const kind = this.reader.read(this.scope, factor.lo, factor.hi, 0);
      if (kind === undefined) return undefined;
      places += this.placesWritten(factor) ?? 0;
      decimal ||= kind === "decimal";
      kinds.push(kind);
    }
    return decimal && places <= MAX_PLACES ? kinds : undefined;
  }

  /** The places of a factor written as a number, after its signs. */
  private placesWritten(factor: Factor): number | undefined {
    if (factor.hi - factor.primary !== 1) return undefined;
    const digits = /^\d+(?:\.(\d*))?$/.exec(this.text(factor.primary));
    return digits === null ? undefined : (digits[1]?.length ?? 0);
  }

  /** Whether a factor is a part of a date the tokens split: `2026-01-02`. */
  private isDatePart({ primary, hi }: Factor): boolean {
    if (hi - primary !== 1) return false;
    const touching = (at: number) =>
      at >= 0 &&
      this.scope.own[at + 1] !== undefined &&
      this.own(at).token.end === this.own(at + 1).token.start;
    const dateAt = (year: number) =>
      /^\d{4}$/.test(this.text(year)) &&
      [1, 3].every((dash) => this.text(year + dash) === "-") &&
      [2, 4].every((part) => /^\d+$/.test(this.text(year + part))) &&
      [0, 1, 2, 3].every((step) => touching(year + step));
    return [0, 2, 4].some((back) => dateAt(primary - back));
  }

  /** The chain's text with the zero at stock's places added. */
  private render(
    chain: Chain,
    kinds: ("decimal" | "int")[],
    depth: number,
  ): string {
    const { factors, ops } = chain;
    const rendered = factors.map((factor) => this.rendered(factor, depth));
    const unitOf = (at: number): Unit => {
      const factor = factors[at] as Factor;
      if (kinds[at] === "int") return { zeros: [], places: 0 };
      const places = this.placesWritten(factor);
      if (places !== undefined) return { zeros: [], places };
      const { primary } = rendered[at] as Rendered;
      return { zeros: [`${primary} - ${primary}`], places: 0 };
    };
    let text = (rendered[0] as Rendered).text;
    // Undefined after a quotient, whose places only the quotient knows.
    let unit: Unit | undefined = unitOf(0);
    // Whether `text` ends in a product the zero has not been added to.
    let pending = false;
    const settle = (held: Unit) => {
      const zero = pending ? zeroOf(held) : undefined;
      if (zero !== undefined) text = `(${text} + ${zero})`;
      pending = false;
    };
    // A quotient's places are copied with it, so a chain that alternates
    // `/` with `*` grows each time: past the budget it stays as written.
    const most =
      MAX_ADDED +
      this.own(chain.end - 1).token.end -
      this.own((factors[0] as Factor).lo).token.start;
    ops.forEach((op, at) => {
      const factor = factors[at + 1] as Factor;
      const between = this.query.slice(
        this.own((factors[at] as Factor).hi - 1).token.end,
        this.own(factor.lo).token.start,
      );
      const operator = this.text(op);
      const next = (rendered[at + 1] as Rendered).text;
      const held: Unit = unit ?? {
        zeros: [`(${text}) - (${text})`],
        places: 0,
      };
      if (operator === "*") {
        const factorUnit = unitOf(at + 1);
        text += between + next;
        held.zeros.push(...factorUnit.zeros);
        held.places += factorUnit.places;
        unit = held;
        pending = true;
      } else {
        settle(held);
        text += between + next;
        if (operator === "/") {
          unit = undefined;
        } else {
          unit = largerOf(held, unitOf(at + 1));
          const zero = zeroOf(unit);
          if (zero !== undefined) text = `(${text} + ${zero})`;
        }
      }
      if (text.length > most) throw new OverBudget();
    });
    if (unit !== undefined) settle(unit);
    if (text.length > most) throw new OverBudget();
    return text;
  }

  /** A factor's text with the chains inside it rewritten. */
  private rendered(factor: Factor, depth: number): Rendered {
    const start = this.own(factor.lo).token.start;
    const end = this.own(factor.hi - 1).token.end;
    const edits: Edit[] = [];
    this.innerEdits(factor, depth, edits);
    for (const edit of edits) {
      edit.start -= start;
      edit.end -= start;
    }
    const text = applyEdits(this.query.slice(start, end), edits);
    const primary = text.slice(this.own(factor.primary).token.start - start);
    return { text, primary };
  }

  /** Adds to `edits` those of the chains inside a factor's parentheses. */
  private innerEdits(factor: Factor, depth: number, edits: Edit[]): void {
    const open =
      this.text(factor.primary) === "(" ? factor.primary : factor.primary + 1;
    if (
      open < factor.hi &&
      this.text(open) === "(" &&
      !this.dropsPlaces(open)
    ) {
      this.editsIn(open + 1, factor.hi - 1, depth + 1, edits);
    }
  }
}

/** Whether a token ends an operand, so a `+` or `-` after it is binary. */
function endsOperand(token: Token): boolean {
  if (token.kind === "string") return true;
  if (token.kind === "word") {
    const word = token.text.toLowerCase();
    return !NOT_OPERANDS.has(word) || LITERAL_WORDS.has(word) || word === "end";
  }
  return /^\d/.test(token.text) || token.text === ")" || token.text === "]";
}

/** A zero at a unit's places, or undefined for none. */
function zeroOf({ zeros, places }: Unit): string | undefined {
  if (zeros.length === 0) {
    return places === 0 ? undefined : `0.${"0".repeat(places)}`;
  }
  if (zeros.length === 1 && places === 0) return `(${zeros[0]})`;
  const ones = zeros.map((zero) => `(${zero} + 1)`);
  if (places > 0) ones.push(`1.${"0".repeat(places)}`);
  return `(${ones.join(" * ")} - 1)`;
}

/** A unit at the larger places of two: the places of a remainder. */
function largerOf(left: Unit, right: Unit): Unit {
  const none = (unit: Unit) => unit.zeros.length === 0 && unit.places === 0;
  if (none(right)) return left;
  if (none(left)) return right;
  if (left.zeros.length === 0 && right.zeros.length === 0) {
    return { zeros: [], places: Math.max(left.places, right.places) };
  }
  return { zeros: [`${zeroOf(left)} + ${zeroOf(right)}`], places: 0 };
}
