/**
 * Column-0 lines, each with whether stock Beancount 3.2.3's lexer refuses the
 * token it starts with (w31-routine/270, w31-routine/271), so that its parser drops the dated
 * directive straight above the line. Read off `bean-check` 3.2.3 with each
 * line typed straight under a transaction and a blank line after it: `true`
 * where the transaction is dropped. `X\r` is a capital alone on a CRLF line;
 * `'multi` is a `"` no later one closes, as its stray quote is masked.
 *
 * Two packages restate the rule and share no code: the ledger service, which
 * drops such a directive as stock does (`refusesLineStart` in
 * `backend-cluster/ledger/src/foundation/rustledger/parse-refused-directives.ts`),
 * and backend-v2, whose `appendLedgerText` places no new directive straight
 * above such a line (`refusesLineStart` in
 * `backend-cluster/backend-v2/src/features/ledger/utils/refused-line-start.ts`).
 * Each package's tests keep an identical copy of this table and run it
 * through their own copy of the rule: a line added to one belongs in the
 * other.
 */
export const REFUSED_LINE_STARTS: ReadonlyArray<
  readonly [line: string, refused: boolean]
> = [
  // An invalid token, a number whose commas stock refuses, a date that is
  // no calendar day.
  ["remember to ask for a receipt", true],
  ["Paid", true],
  ["Amex card", true],
  ["café receipt", true],
  ["Émile", true],
  ["$4.50 paid", true],
  ["= x", true],
  ["1,00 coffee", true],
  ["1,000,0 x", true],
  // Stock checks no comma among a number's first three characters (w31-routine/321).
  ["12,,345 x", true],
  ['2026-13-45 * "x"', true],
  ['2026-02-30 * "x"', true],
  ["0000-01-01 x", true],
  ["10000-01-01 x", true],
  ["2026-08-301 x", true],
  ["true story", true],
  [".50 paid", true],
  ["^", true],
  ["^ x", true],
  ["remember ; this", true],
  ["'quoted'", true],
  ["[x]", true],
  ["<x>", true],
  ["_x", true],
  ["\\x", true],
  ["a", true],
  ["todo", true],
  ["Xy", true],
  ["x:", true],
  ["'multi", true],
  ["X\r", true],
  // A token stock's lexer reads, a comment, a skipped line, a blank one.
  ["TODO check this", false],
  ["PAID with amex", false],
  ["12 coffees", false],
  ["1,000 coffees", false],
  ["1,,234 x", false],
  ["1.5 x", false],
  ["- reimbursable", false],
  ["(reimbursable)", false],
  ["https://example.com", false],
  ["Assets:Cash", false],
  ["Émile:Cash", false],
  ["TRUE", false],
  ["NULL x", false],
  ["open Assets:Cash", false],
  ['"quoted" text', false],
  ["@ home", false],
  ["{ x }", false],
  [", x", false],
  ["| x", false],
  ["~ x", false],
  ["^link more", false],
  ["#tag", false],
  ["notes about x", false],
  ["optional text", false],
  ["includes tip", false],
  ["balances x", false],
  ["padding", false],
  ["ab: x", false],
  ["X", false],
  ["X y", false],
  ["X1 y", false],
  ["2026-08-30x y", false],
  ["2026/8/30 x", false],
  ["/ES x", false],
  ["+ x", false],
  ["; comment", false],
  ["* Section", false],
  [": x", false],
  ["! x", false],
  ["% x", false],
  ["", false],
];
