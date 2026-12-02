import { stockTokenAt } from "./posting-syntax-errors";

/**
 * A line's tokens as stock's lexer reads them, walked the way its grammar
 * reads a directive's fields, a metadata value or a non-dated statement. The
 * readings in `stock-syntax-errors.ts` and `stock-statements.ts` take tokens
 * from it; where one meets a token its grammar cannot take, it says so with
 * {@link TokenWalk.expect}, and the token is stock's syntax error.
 */

/** What stock expects after a directive's or a statement's last field. */
export const END_OF_LINE = "end of file or EOL";
/** What stock expects where a number expression's operand goes. */
const OPERAND = "PLUS or MINUS or LPAREN or NUMBER";
const OPERAND_HINT = "an operator, or the start of an amount, needs a number";
const PAREN_HINT = "each ( in a number expression needs its )";

/** What starts a metadata value: a value, or an expression's first token. */
const VALUE_STARTS = [
  "STRING",
  "ACCOUNT",
  "TAG",
  "DATE",
  "BOOL",
  "NONE",
  "CURRENCY",
  "CAPITAL",
  "NUMBER",
  "PLUS",
  "MINUS",
  "LPAREN",
];

/** A token as stock's lexer reads it, by its grammar name, and where it stands on its line. */
export interface LexedToken {
  name: string;
  start: number;
  end: number;
}

/** A keyword a reading met where its currency goes, and the tokens stock expected there. */
interface KeywordAt {
  token: LexedToken;
  expecting: string | null;
  /** Whether the engine reads the keyword alone there as a currency, not only `TRUE-`. */
  bare: boolean;
}

/**
 * Where a reading met a token stock's grammar cannot take: its index in the
 * walk's tokens (their length at the line's end), the tokens stock expected
 * instead (`null`: too many to list), and what to write there.
 */
interface Unexpected {
  at: number;
  expecting: string | null;
  hint?: string;
}

/** A reader over one line's tokens, for the fields of a directive or a metadata value. */
export class TokenWalk {
  at = 0;
  keyword: KeywordAt | undefined;
  unexpected: Unexpected | undefined;

  constructor(
    readonly tokens: readonly LexedToken[],
    /** Where the tokens stop: at an invalid token, or (`end`) the line's end. */
    readonly stop?: { at: number; end: boolean },
    /** Whether the line is the file's last, with no line break after it. */
    readonly endsFile = false,
  ) {}

  /** Whether the next token is one of `names`. */
  sees(...names: string[]): boolean {
    const token = this.tokens[this.at];
    return token !== undefined && names.includes(token.name);
  }

  take(...names: string[]): boolean {
    if (!this.sees(...names)) return false;
    this.at += 1;
    return true;
  }

  /**
   * Stops the reading at the next token, the line's end when none is left:
   * stock's grammar takes none of it there, and expected `expecting` (`null`:
   * too many to list). Returns false, for the reading to return.
   */
  expect(expecting: string | null, hint?: string): false {
    this.unexpected ??= { at: this.at, expecting, hint };
    return false;
  }

  /** A currency or a lone capital; a keyword there (only `NULL`: `nullOnly`) is kept as stock's error. */
  currency(expecting: string | null, bare = false, nullOnly = false): boolean {
    if (this.take("CURRENCY", "CAPITAL")) return true;
    const token = this.tokens[this.at];
    if (token?.name === "NONE" || (token?.name === "BOOL" && !nullOnly)) {
      this.keyword = { token, expecting, bare };
    }
    return false;
  }

  /** A number expression, as stock's grammar reads one. */
  expression(): boolean {
    if (!this.product()) return false;
    while (this.take("PLUS", "MINUS")) if (!this.product()) return false;
    return true;
  }

  /**
   * A metadata value after its key and colon (`key_value_value`): one value,
   * a number expression with an optional currency, or none. A keyword where
   * the amount's currency goes is kept as stock's error.
   */
  value(): boolean {
    if (!this.sees(...VALUE_STARTS)) return true;
    if (
      this.take(
        "STRING",
        "ACCOUNT",
        "TAG",
        "DATE",
        "BOOL",
        "NONE",
        "CURRENCY",
        "CAPITAL",
      )
    ) {
      return true;
    }
    if (!this.expression()) return false;
    return this.currency(END_OF_LINE, true) || this.keyword === undefined;
  }

  private product(): boolean {
    if (!this.unary()) return false;
    while (this.take("ASTERISK", "SLASH")) if (!this.unary()) return false;
    return true;
  }

  private unary(): boolean {
    if (this.take("PLUS", "MINUS")) return this.unary();
    if (this.take("LPAREN")) {
      return (
        this.expression() &&
        (this.take("RPAREN") || this.expect(null, PAREN_HINT))
      );
    }
    return this.take("NUMBER") || this.expect(OPERAND, OPERAND_HINT);
  }
}

/** The whitespace stock's lexer skips between a line's tokens. */
export const SPACE = /[ \t\r]*/y;

/**
 * `line`'s tokens as stock's lexer reads them, up to a comment, in a walk. They
 * stop short at a string that goes on past the line, or at an invalid token,
 * which the walk's `stop` then holds, as it holds the line's end when they
 * reach it.
 */
export function stockTokens(line: string, endsFile: boolean): TokenWalk {
  const tokens: LexedToken[] = [];
  for (let at = 0; ;) {
    SPACE.lastIndex = at;
    at += SPACE.exec(line)![0].length;
    if (at >= line.length || line[at] === ";") {
      return new TokenWalk(tokens, { at, end: true }, endsFile);
    }
    const token = stockTokenAt(line, at, endsFile);
    if (token === undefined) {
      return new TokenWalk(
        tokens,
        line[at] === '"' ? undefined : { at, end: false },
        endsFile,
      );
    }
    tokens.push({ name: token.name, start: at, end: token.end });
    at = token.end;
  }
}

/** Where a reading's {@link TokenWalk.unexpected} token stands, and its name. */
export interface UnexpectedAt {
  /** The token's column from 0; 0 for an end of line, which is on the next line. */
  column: number;
  name: string;
  /** An unexpected end of the line, which stock places on the next line. */
  nextLine: boolean;
  expecting: string | null;
  hint?: string;
  /** The tokens stock's parser shifted before it, on the line. */
  shifted: number;
}

/**
 * The token a reading stopped at, as stock reports it: a token on the line,
 * the end of the line (`EOL`, which stock places on the next line) or of the
 * file. `undefined` when the reading met none, or stopped at an invalid token
 * or a string that goes on past the line, which are the lexer's.
 */
export function unexpectedAt(walk: TokenWalk): UnexpectedAt | undefined {
  const found = walk.unexpected;
  if (found === undefined) return undefined;
  const { at, expecting, hint } = found;
  const token = walk.tokens[at];
  if (token !== undefined) {
    return {
      column: token.start,
      name: token.name,
      nextLine: false,
      expecting,
      hint,
      shifted: at,
    };
  }
  if (walk.stop?.end !== true) return undefined;
  return walk.endsFile
    ? {
        column: walk.stop.at,
        name: "end of file",
        nextLine: false,
        expecting,
        hint,
        shifted: at,
      }
    : { column: 0, name: "EOL", nextLine: true, expecting, hint, shifted: at };
}
