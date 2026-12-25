import { isSkippedLine, withDeclarationsRecovered } from "../parseable-files";
import { strayQuoteTokens, withStrayQuotesMasked } from "../stray-quotes";

/**
 * The list of Beancount plugins configured in a ledger — a faithful port of the
 * `getLedgerPlugins` endpoint (`reports.py`):
 *
 *   ledger = ctx.fava_client.get_ledger(...)
 *   plugins = ledger.options.get("plugin", [])
 *   return [plugin_name for plugin_name, _plugin_config in plugins]
 *
 * i.e. the ordered list of plugin *names* declared via `plugin "..."` directives,
 * with each plugin's optional config string dropped.
 *
 * WHY A SOURCE SCAN (not the directive stream / parsed options):
 * Beancount does not model `plugin` directives as first-class entries — the
 * parser consumes them into `options_map["plugin"]`, exactly as it does
 * `option` directives (see the sibling {@link deriveBeancountOptions} in
 * `beancount-options.ts`). The rustledger WASM only surfaces `title` and
 * `operating_currencies` in `getOptions()` (see `engine.ts`), and `plugin`
 * directives never appear in `getDirectives()` (verified live against the WASM:
 * a source with `plugin "..."` lines yields an empty `custom`/`plugin` directive
 * set). So the only way to recover the plugin list is to scan the raw source,
 * replicating Beancount's lexer/grammar semantics for the `plugin` directive.
 *
 * ENTRY-POINT FILE ONLY (critical parity detail):
 * Beancount collects `plugin` (and `option`, save `operating_currency`, w31-routine/182)
 * directives ONLY from the top-level entry-point file — directives of these
 * kinds in `include`d files are silently
 * ignored (verified live: `plugin "..."` in an included file does NOT appear in
 * `options_map["plugin"]`; only the main file's plugins do). Callers therefore
 * pass the entry-point file's source (`files[entryPoint]`), NOT a concatenation
 * of every file in the ledger.
 *
 * Matching Beancount's *effective* parse behaviour (verified empirically via
 * `beancount.parser.parser.parse_string`, which populates `options_map["plugin"]`
 * at parse time regardless of whether the plugin is loadable):
 *   - `plugin "name"`                         -> `["name"]`
 *   - `plugin "name" "config"`                -> `["name"]` (config dropped)
 *   - duplicates are PRESERVED, not deduped   -> `["name", "name"]`
 *   - source order is preserved
 *   - leading whitespace is tolerated (an indented `plugin` line still applies)
 *   - whitespace between the `plugin` keyword and the string literal(s) is
 *     optional (`plugin"name"` and `plugin "name""config"` both parse)
 *   - a `;`-prefixed line is a comment and is skipped
 *   - a trailing `;` comment after the directive is allowed
 *   - trailing non-comment content invalidates the directive
 *     (`plugin "name" "config" extra` is NOT applied)
 *   - both string literals are double-quoted; embedded quotes must be escaped
 *     (`\"`), and Beancount's C-lexer string escapes are decoded
 *   - either string may run over several lines (a dict config is often
 *     written one key per line), but the config starts on the line where the
 *     name closes
 *   - `plugin` text inside another string or a comment is no directive
 *   - an empty name (`plugin ""`) yields `[""]` (parse-valid; only fails later at
 *     plugin *load* time, which the endpoint's options read never reaches)
 */

/**
 * Decode Beancount's string-literal escapes as its C lexer and the engine do: the
 * recognized escapes `\n \t \r \b \f \\ \"` map to their control/literal
 * characters; any other `\<char>` sequence drops the backslash and keeps the
 * following character.
 * (The single shared copy: `beancount-options.ts`, `strip.ts` and
 * `url-include-errors.ts` all decode through this.)
 */
export function decodeStringLiteral(raw: string): string {
  let out = "";
  let escaped = false;
  for (const ch of raw) {
    if (escaped) {
      if (ch === "n") out += "\n";
      else if (ch === "t") out += "\t";
      else if (ch === "r") out += "\r";
      else if (ch === "b") out += "\b";
      else if (ch === "f") out += "\f";
      else out += ch;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else {
      out += ch;
    }
  }
  return out;
}

/** One string token as Beancount's lexer reads it, its text captured. */
const STRING = String.raw`"((?:[^"\\]|\\[^\n])*)"`;

/**
 * What may end a directive: space, an optional `;` comment (which runs over
 * U+2028, U+2029, and any lone `\r` not ending a CRLF break, w31-routine/403),
 * then the line break (or EOF).
 */
const DIRECTIVE_END = String.raw`[ \t]*(?:;(?:[^\r\n]|\r(?=[^\n]))*)?(?=\r?(?:\n|$))`;

/**
 * A `plugin` directive from the start of a line: the keyword, the name
 * string, an optional config string starting on the line where the name
 * closes, then only space and a comment. A string may run over several
 * lines; a backslash before a line break is no escape Beancount's lexer
 * reads, so a string holding one is no string.
 *
 * - Leading whitespace is tolerated (an indented directive still applies).
 * - The space between the keyword and each string is optional.
 * - Any other content after the last string invalidates the directive.
 */
const PLUGIN_DIRECTIVE_RE = new RegExp(
  String.raw`[ \t]*plugin[ \t]*${STRING}(?:[ \t]*${STRING})?${DIRECTIVE_END}`,
  "y",
);

/** An `option` directive from the start of a line, read the same way. */
const OPTION_DIRECTIVE_RE = new RegExp(
  String.raw`[ \t]*option[ \t]*${STRING}[ \t]*${STRING}${DIRECTIVE_END}`,
  "y",
);

const STRING_RE = new RegExp(STRING, "y");
/** Text that opens no string or comment and ends no line. */
const PLAIN_RE = /[^"\r\n;]+/y;
/** Stock's invalid token: a quote with no string, through the next space. */
const INVALID_TOKEN_RE = /[^ \t\r\n]*/y;
const REST_OF_LINE_RE = /[^\n]*/y;
const LINE_BREAK_RE = /\r?\n/gu;

const lineBreaks = (text: string) => text.match(LINE_BREAK_RE)?.length ?? 0;

/** A `plugin` directive as Beancount reads it, with the lines it covers. */
interface PluginDirective {
  name: string;
  /** What Beancount passes the plugin as `config`; `null` without one. */
  config: string | null;
  /** The config literal as written, between its quotes. */
  rawConfig: string | undefined;
  /** 1-based line of the `plugin` keyword. */
  line: number;
  /** 1-based line the directive ends on, past `line` when a string spans lines. */
  endLine: number;
  /** The directive as written, from the start of its first line. */
  text: string;
}

/** An `option` directive as Beancount reads it, its strings decoded. */
interface OptionDirective {
  name: string;
  value: string;
  /** 1-based line of the `option` keyword. */
  line: number;
  /** 1-based line the directive ends on, past `line` when a string spans lines. */
  endLine: number;
}

interface DirectiveScan {
  plugins: PluginDirective[];
  options: OptionDirective[];
  /** The lines of every `option` and `plugin` directive, in source order. */
  ranges: { line: number; endLine: number }[];
  /** Whether a quote opens a string that never closes. */
  unclosedQuote: boolean;
}

let lastScan: { source: string; scan: DirectiveScan } | undefined;

/**
 * Every `option` and `plugin` directive in `source`, read as Beancount's
 * lexer reads them. Strings and `;` comments are tokens, so directive text
 * inside either is none; a line Beancount skips whole opens no string
 * (w31-routine/099); and a directive's strings may run over several lines (w31-routine/237).
 * A quote stock's lexer reads inside an invalid token opens none, nor does a
 * quote whose string never closes, and a string a tag line opens holds no
 * directive (`withStrayQuotesMasked`, w31-routine/266, w31-routine/269). A directive stock's
 * parser reads past an error on its line is one (`// plugin "…"`, `#off
 * plugin "…"`), and one it refuses for a declaration after its fields
 * (`plugin "…" include "x"`) is none (`withDeclarationsRecovered`, w31-routine/285).
 * Lines count
 * `\n` breaks, a CRLF's `\r` with its `\n`, as stock's lexer counts them
 * and every caller splits the source: any other `\r` is a space (w31-routine/347).
 *
 * Every rule that settles a plugin reads its directives here, so a config
 * written over several lines is the same directive to all of them. The last
 * source's scan is kept: one parse asks about the same entry point often.
 */
export function scanDirectives(source: string): DirectiveScan {
  if (lastScan?.source === source) return lastScan.scan;
  const body = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const scan: DirectiveScan = {
    plugins: [],
    options: [],
    ranges: [],
    unclosedQuote: strayQuoteTokens(body).some(
      ({ start, runaway }) => runaway !== true && body[start] === '"',
    ),
  };
  // Every offset is one in `body`: masking moves nothing, and nor does
  // reading a declaration stock's parser reads past an error (w31-routine/285).
  const read = withDeclarationsRecovered(withStrayQuotesMasked(body));
  let at = 0;
  let line = 1;
  let lineStart = true;
  // Every token skipped holds at least the character it starts on.
  const skip = (re: RegExp) => {
    re.lastIndex = at;
    at = re.test(read) ? Math.max(re.lastIndex, at + 1) : at + 1;
  };
  while (at < read.length) {
    if (lineStart) {
      lineStart = false;
      if (isSkippedLine(read.slice(at, at + 2))) {
        skip(REST_OF_LINE_RE);
        continue;
      }
      PLUGIN_DIRECTIVE_RE.lastIndex = at;
      const plugin = PLUGIN_DIRECTIVE_RE.exec(read);
      OPTION_DIRECTIVE_RE.lastIndex = at;
      const option = plugin === null ? OPTION_DIRECTIVE_RE.exec(read) : null;
      const directive = plugin ?? option;
      if (directive !== null) {
        const range = { line, endLine: line + lineBreaks(directive[0]) };
        scan.ranges.push(range);
        if (plugin !== null) {
          scan.plugins.push({
            name: decodeStringLiteral(plugin[1]!),
            config:
              plugin[2] === undefined ? null : decodeStringLiteral(plugin[2]),
            rawConfig: plugin[2],
            ...range,
            text: body.slice(at, at + plugin[0].length),
          });
        } else if (option !== null) {
          scan.options.push({
            name: decodeStringLiteral(option[1]!),
            value: decodeStringLiteral(option[2]!),
            ...range,
          });
        }
        at += directive[0].length;
        line = range.endLine;
        continue;
      }
    }
    const char = read[at];
    if (char === "\n" || (char === "\r" && read[at + 1] === "\n")) {
      at += char === "\r" ? 2 : 1;
      line += 1;
      lineStart = true;
    } else if (char === ";") {
      skip(REST_OF_LINE_RE);
    } else if (char === '"') {
      STRING_RE.lastIndex = at;
      const string = STRING_RE.exec(read);
      if (string === null) {
        skip(INVALID_TOKEN_RE);
      } else {
        line += lineBreaks(string[0]);
        at += string[0].length;
      }
    } else {
      skip(PLAIN_RE);
    }
  }
  lastScan = { source, scan };
  return scan;
}

/**
 * The ordered list of Beancount plugin names declared in the entry-point source,
 * matching `getLedgerPlugins` byte-for-byte.
 *
 * @param entryPointSource - The raw text of the ledger's entry-point file
 *   (`files[entryPoint]`). Plugin directives in `include`d files are ignored by
 *   Beancount, so only this file's source is scanned. `undefined`/empty yields
 *   `[]` (matching an empty or absent `options_map["plugin"]`).
 *
 * Config strings are dropped; duplicates and source order are preserved.
 */
export function collectLedgerPlugins(
  entryPointSource: string | undefined,
): string[] {
  return collectLedgerPluginDeclarations(entryPointSource).map(
    (plugin) => plugin.name,
  );
}

/**
 * {@link collectLedgerPlugins} with each plugin's config string, `null` when
 * the directive gives none: what Beancount passes the plugin as `config`.
 */
export function collectLedgerPluginDeclarations(
  entryPointSource: string | undefined,
): { name: string; config: string | null }[] {
  if (!entryPointSource) return [];
  return scanDirectives(entryPointSource).plugins.map(({ name, config }) => ({
    name,
    config,
  }));
}

/** The plugins each of Beancount's bundles runs, in its order (`combine_plugins`). */
const BUNDLES = new Map([
  ["beancount.plugins.auto", new Set(["auto_accounts", "implicit_prices"])],
  [
    "beancount.plugins.pedantic",
    new Set([
      "check_commodity",
      "coherent_cost",
      "leafonly",
      "noduplicates",
      "nounused",
      "onecommodity",
      "sellgains",
      "unique_prices",
      "check_drained",
    ]),
  ],
]);

/**
 * Every plugin the entry point runs, in the order stock runs them: a bundle
 * (`auto` or `pedantic`) as the plugins it combines, in its own order and
 * with no config.
 */
export function beancountPluginSteps(
  entryPointSource: string | undefined,
): { name: string; config: string | null }[] {
  return collectLedgerPluginDeclarations(entryPointSource).flatMap((plugin) => {
    const bundle = BUNDLES.get(plugin.name);
    return bundle === undefined
      ? [plugin]
      : [...bundle].map((member) => ({
          name: `beancount.plugins.${member}`,
          config: null,
        }));
  });
}

/**
 * The config of each run of Beancount's `beancount.plugins.<name>` the entry
 * point declares (`null` without one): its own declarations, and one with no
 * config per bundle that runs it (`auto` or `pedantic`).
 */
export function beancountPluginRuns(
  entryPointSource: string | undefined,
  name: string,
): (string | null)[] {
  return beancountPluginSteps(entryPointSource)
    .filter((step) => step.name === `beancount.plugins.${name}`)
    .map((step) => step.config);
}
