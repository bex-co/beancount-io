/**
 * The one `filter` description every journal surface publishes (w23-routine/m2/t004):
 * the MCP `listLedgerEntries` tool, the REST journal reads (and the MCP
 * journal resources that twin them), and the GraphQL journal inputs.
 *
 * Every form named here is proven by the ledger evaluator's own tests
 * (`directive-filter.test.ts`, including the golden Fava-parity cases) and
 * every surface passes the string through untouched (journal-parity.test.ts).
 * Words and values are Fava's case-insensitive regular expressions, so the
 * escape a card processor's `SQ *COFFEE` needs is spelled out (w31-routine/180).
 * Only posting tests go inside `any(...)`/`all(...)`; the evaluator refuses
 * a tag, link or word there, as Fava 1.31 does (w31-routine/261).
 */
export const JOURNAL_FILTER_DESCRIPTION =
  "Fava advanced-filter expression. `#tag` and `^link` match exactly; bare or " +
  '"quoted" words match narration/payee (transactions) or comment (notes); ' +
  "`field:value` looks up `account` (posting accounts included), `tag`, `link`, " +
  "`payee`, `narration`, `date`, or entry metadata. Words and values are " +
  "case-insensitive regular expressions that match a substring: a backslash " +
  "makes `. * + ? ( ) [ ] { } | ^ $ \\` literal " +
  '(`payee:"SQ \\*COFFEE"`), and `^…$` matches the whole text. ' +
  "`field>100` compares amounts and bare `>100` posting units, both by " +
  "absolute value (`<0` matches nothing); `any(...)`/`all(...)` test " +
  "postings, so a tag, link or word, which tests the entry, goes outside " +
  "them (`#trip any(account:Food)`); `-` negates, `,` is OR, juxtaposition " +
  "is AND, parentheses group. Quote a value that starts with a digit or holds anything but " +
  'letters, digits, `_` and `-`: `account:"Assets:Bank:Checking"`, ' +
  '`"AT&T"`, `date:"2026"`. Single quotes work too; a quoted value cannot ' +
  "contain its own quote mark.";
