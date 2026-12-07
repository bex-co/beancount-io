import { deepExpressions } from "./deep-expressions";
import { holdsLowercaseBool } from "./lowercase-bools";
import { holdsRefusedDate } from "./refused-dates";
import {
  declarationOf,
  type DeclarationLink,
  declarationsFrom,
  type DeclarationStop,
  STATEMENT_KEYWORD_RE,
  type TagLineStop,
} from "./tag-lines";
import {
  END_OF_LINE,
  stockTokens,
  type TokenWalk,
  type UnexpectedAt,
  unexpectedAt,
} from "./stock-token-walk";

/**
 * The statements stock's grammar reads outside dated directives, read as it
 * reads them (w31-routine/243): `option` takes two strings, `plugin` one or two,
 * `include` one, `pushtag` and `poptag` a tag, `pushmeta` a key and at most
 * one value, `popmeta` a key, and nothing may follow. Anything else is
 * `syntax error, unexpected <TOKEN>, expecting <what it took>`, and stock
 * drops the statement: the option is not set, nothing is pushed or popped.
 * rustledger 0.24.0 reads past most of these (`option "title"`, `plugin`,
 * `pushmeta k: "a" "b"`, which pushed `"a"`), so they read clean.
 *
 * A token stock's lexer refuses on the line (`include "2024.bean" archived`,
 * `plugin "…" # auto`) is its `Invalid token`, and the statement is dropped
 * all the same (w31-routine/286). So is one written against the keyword: its lexer
 * reads `pushtag1 #trip`, `pushtags #trip` and `options "…" "…"` as the
 * keyword and a token after it (`STATEMENT_KEYWORD_RE`, w31-routine/294).
 *
 * `stockSyntaxErrors` reports these errors, and `parseableFiles` hands the
 * engine no `option`, `include`, `plugin` or stack statement stock refuses
 * (`withoutRefusedStatements`), so the option is not set, its file is not
 * loaded, its plugin does not run, and its tags and metadata reach no entry,
 * as in stock. Text after an option's two strings is `optionsWithTrailers`'
 * (w31-routine/184).
 */

/** A statement's fields after its keyword: what stock expects after them, `null` when another rule reads the rest, `false` where its grammar stops. */
interface StatementReading {
  read: (walk: TokenWalk) => string | null | false;
  /** What the message says to write instead. */
  hint: string;
}

const string = (walk: TokenWalk) =>
  walk.take("STRING") || walk.expect("STRING");
const tag = (walk: TokenWalk) => walk.take("TAG") || walk.expect("TAG");
const key = (walk: TokenWalk) =>
  (walk.take("KEY") || walk.expect("KEY")) && walk.take("COLON");

const STATEMENT_READINGS: Readonly<Record<string, StatementReading>> = {
  OPTION: {
    read: (walk) => string(walk) && string(walk) && null,
    hint: 'an option is two strings, its name and its value (option "title" "Household"), so this one is not set',
  },
  PLUGIN: {
    read: (walk) =>
      string(walk) &&
      (walk.take("STRING") ? END_OF_LINE : `${END_OF_LINE} or STRING`),
    hint: "a plugin is its module's name and an optional configuration, each a string, then at most a ; comment, so this one does not run",
  },
  INCLUDE: {
    read: (walk) => string(walk) && END_OF_LINE,
    hint: "an include is one quoted path, then at most a ; comment, so its file is not loaded",
  },
  PUSHTAG: {
    read: (walk) => tag(walk) && END_OF_LINE,
    hint: "a pushtag names one tag (pushtag #trip), so nothing is pushed",
  },
  POPTAG: {
    read: (walk) => tag(walk) && END_OF_LINE,
    hint: "a poptag names one tag (poptag #trip), so nothing is popped",
  },
  PUSHMETA: {
    read: (walk) => key(walk) && walk.value() && END_OF_LINE,
    hint: 'a pushmeta is one key and at most one value (pushmeta trip: "Paris"), so nothing is pushed',
  },
  POPMETA: {
    read: (walk) => key(walk) && END_OF_LINE,
    hint: "a popmeta names one key (popmeta trip:), so nothing is popped",
  },
};

/** Stock's syntax error on a statement line, and where it stands. */
export interface StatementSyntaxError {
  /** Its column from 0; 0 for an end of line, which is on the next line. */
  column: number;
  /** An unexpected end of the line, which stock places on the next line. */
  nextLine: boolean;
  message: string;
  /**
   * The tokens stock's parser shifted on the line before it: after another
   * error it reports none until it has shifted three.
   */
  shifted: number;
}

/**
 * The syntax error stock's grammar meets in a statement's first line (see the
 * module comment), or `undefined` when it reads clean, is no statement, or
 * stops at an invalid token or a string that goes on past the line, which are
 * the lexer's. `endsFile` says whether the line is the file's last, with no
 * line break after it.
 */
export function statementSyntaxError(
  line: string,
  endsFile: boolean,
): StatementSyntaxError | undefined {
  const keyword = STATEMENT_KEYWORD_RE.exec(line)?.[0].toUpperCase();
  if (keyword === undefined) return undefined;
  const reading = STATEMENT_READINGS[keyword]!;
  const walk = stockTokens(line, endsFile);
  if (!walk.take(keyword)) return undefined;
  const expecting = reading.read(walk);
  if (typeof expecting === "string" && walk.at < walk.tokens.length) {
    walk.expect(expecting);
  }
  // A keyword where a metadata value's currency goes (`pushmeta k: 1 TRUE`).
  const found: UnexpectedAt | undefined =
    expecting === false && walk.keyword !== undefined
      ? {
          column: walk.keyword.token.start,
          name: walk.keyword.token.name,
          nextLine: false,
          expecting: walk.keyword.expecting,
          shifted: walk.at,
        }
      : expecting === null
        ? undefined
        : unexpectedAt(walk);
  if (found === undefined) return undefined;
  return {
    column: found.column,
    nextLine: found.nextLine,
    message: `syntax error, unexpected ${found.name}${found.expecting === null ? "" : `, expecting ${found.expecting}`}: ${reading.hint}`,
    shifted: found.shifted,
  };
}

/** What to write instead of the statement on `line`, or `undefined` for no statement. */
export function statementHint(line: string): string | undefined {
  const keyword = STATEMENT_KEYWORD_RE.exec(line)?.[0].toUpperCase();
  return keyword === undefined ? undefined : STATEMENT_READINGS[keyword]!.hint;
}

/**
 * Whether stock refuses the statement on `line`, so it sets, loads, runs,
 * pushes and pops nothing: its grammar, or its lexer at any token it cannot
 * read (`include "2024.bean" archived`, `1,00`, w31-routine/286), among them a bool
 * spelled `true`, `True`, `false` or `False` (`pushmeta reviewed: true`,
 * w31-routine/248) and a date that is no calendar day (`pushmeta due: 2026-02-30`,
 * w31-routine/259). One that holds a number expression nested past the engine's
 * stack (w31-routine/293) is handed to it blank, so it pushes nothing either.
 */
export function stockRefusesStatement(line: string): boolean {
  return (
    statementSyntaxError(line, false) !== undefined ||
    stockTokens(line, false).stop?.end === false ||
    holdsLowercaseBool(line) ||
    holdsRefusedDate(line) ||
    deepExpressions(line).length > 0
  );
}

/** A declaration stock's parser reads past an error on its line (w31-routine/285). */
export interface DeclarationRead {
  /** Where the parser starts reading it. */
  stop: DeclarationStop;
  /** The line with what it reads written first (`declarationsFrom`). */
  line: string;
  /** The column what it reads starts at: past `stop` where that one is refused in turn. */
  at: number;
  /** Whether it is a dated directive, not a statement. */
  dated: boolean;
  /** Each declaration read in turn from `stop`, this one last. */
  links: readonly DeclarationLink[];
}

/**
 * What stock's parser reads on `line` past its error there, from `stop` (see
 * `tag-lines.ts`), or `undefined` where `stop` starts no declaration, or
 * starts a statement stock refuses in turn (`// include "x" junk`, `#a
 * pushtag`), which it drops as it drops one written alone.
 */
export function declarationRead(
  line: string,
  stop: TagLineStop | undefined,
): DeclarationRead | undefined {
  const first = declarationOf(stop);
  if (first === undefined) return undefined;
  const links = declarationsFrom(line, first);
  const last = links[links.length - 1]!;
  if (last.dated) return { stop: first, ...last, links };
  return stockRefusesStatement(last.line)
    ? undefined
    : { stop: first, ...last, links };
}
