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
  "Fava filter. `#tag`/`^link` match exactly. Words match " +
  "transaction narration/payee or note comments. " +
  "`field:value` searches `account` (including postings), `tag`, `link`, " +
  "`payee`, `narration`, `date`, `filename`, `lineno`, or entry metadata. " +
  "Source filenames are ledger-relative. Line numbers start at 1 and match as text. " +
  "Words and values are case-insensitive regular expressions that match a substring, and " +
  "a backslash makes `. * + ? ( ) [ ] { } | ^ $ \\` literal " +
  '(`payee:"SQ \\*COFFEE"`). Use `^…$` to match the whole text. ' +
  "`field>100` compares amounts and `>100` posting units by magnitude. " +
  '`<0` matches nothing. `any(...)`/`all(...)` test postings (`any(lineno:"^12")`). ' +
  "Put tags, links and words outside (`#trip any(account:Food)`). `-` negates, " +
  "`,` is OR, spaces are AND, parentheses group. Quote values starting with " +
  "a digit or containing anything beyond letters, digits, `_` and `-` " +
  '(`account:"Assets:Bank"`, `"AT&T"`, `date:"2026"`). Use a quote mark the value does not contain.';
