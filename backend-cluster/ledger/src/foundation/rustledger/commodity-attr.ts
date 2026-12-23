import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  MetaValueJson,
} from "@rustledger/wasm";
import { indexBlocks } from "./block-index";
import { looksLikeMetaLiteral } from "./journal-serialize";
import { beancountPluginRuns } from "./plugins/collect-plugins";
import {
  PythonSet,
  pythonStr,
  readPythonLiteral,
  type PythonValue,
} from "./python-literal";
import { SOURCE_DATE } from "./source-date";
import {
  quotedMetaInSource,
  type QuotedMetaLookup,
} from "./source-meta-quoting";
import { includeTraversalOrder } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * The engine's findings, which this check replaces: 0.24's, unlocated, and
 * 0.25's, in stock's words on the commodity's line (w6/m14), which still read
 * the config as 0.25 reads it.
 */
const ENGINE_FINDING =
  /^(?:Commodity '[^']+' (?:missing required attribute '[^']+'|attribute '[^']+' has invalid value '.*' \(allowed: .*\))|Missing attribute '.*' for Commodity directive \S+|Invalid value '.*' for attribute .*, Commodity directive \S+; valid options: .*|Invalid configuration for commodity_attr plugin; skipping\.)$/su;
const COMMODITY = new RegExp(
  String.raw`^${SOURCE_DATE}\s+commodity\s+(\S+)`,
  "u",
);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pluginError = (
  message: string,
  at?: { file: string; line: number },
): BeancountError => ({
  message,
  code: "PLUGIN",
  phase: "plugin",
  hint: null,
  file: at?.file ?? null,
  line: at?.line ?? null,
  column: at ? 1 : null,
  end_line: null,
  end_column: null,
  severity: "error",
});

/** A metadata value as Python's `str` gives it. */
function pythonText(value: Exclude<MetaValueJson, null>): string {
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "object") return `${value.number} ${value.currency}`;
  return value;
}

/**
 * A metadata value as Python holds it, or `undefined` for a date or an
 * amount, which equal nothing a literal reads as. The engine writes numbers
 * and dates as text; written bare (`quoted` is false), one is a `Decimal` or
 * a date.
 */
function asPython(
  value: Exclude<MetaValueJson, null>,
  quoted: (text: string) => boolean,
): PythonValue | undefined {
  if (typeof value === "boolean") return { type: "bool", value };
  if (typeof value === "object") return undefined;
  if (!looksLikeMetaLiteral(value) || quoted(value)) {
    return { type: "str", value };
  }
  return DATE.test(value) ? undefined : { type: "Decimal", value };
}

/** An attribute the config requires, and the values it allows (none: any). */
type Rule = { attribute: PythonValue; allowed: PythonSet };

/** What `frozenset(values)` holds: a string's characters, a dict's keys. */
function iterated(values: PythonValue): readonly PythonValue[] | undefined {
  switch (values.type) {
    case "str":
      return [...values.value].map((value) => ({ type: "str", value }));
    case "dict":
      return values.entries.map(([key]) => key);
    case "list":
    case "tuple":
    case "set":
      return values.items;
    default:
      return undefined;
  }
}

/**
 * Stock's rules for a dict config: `frozenset(values)` for each attribute
 * whose values are not `None`. `undefined` where stock raises building them,
 * on values it cannot iterate or an item it cannot hash, and checks nothing.
 */
function rulesOf(
  config: Extract<PythonValue, { type: "dict" }>,
): Rule[] | undefined {
  const rules: Rule[] = [];
  for (const [attribute, values] of config.entries) {
    const items = values.type === "None" ? [] : iterated(values);
    const allowed = items && PythonSet.of(items);
    if (allowed === undefined) return undefined;
    rules.push({ attribute, allowed });
  }
  return rules;
}

/**
 * Beancount's `commodity_attr`, which `eval`s its config: a `commodity`
 * directive missing an attribute the config names, or written with no value
 * (`name:`, which is `None`), is refused, as is a value outside a non-empty
 * collection of allowed values, compared with Python's `==`. Each sits on the
 * directive's line: "Missing attribute 'name' for Commodity directive QAX",
 * "Invalid value 'Energy' for attribute sector, Commodity directive QAX;
 * valid options: Tech". A config that is not a dict is reported, with no
 * location (`<commodity_attr>:0`).
 *
 * The engine reported its findings unlocated and in other words (w31-routine/156),
 * and reads the config itself: it dropped a tuple or a set of values, read an
 * empty value as set, split a value at its commas and compared a number by
 * its debug text (w31-routine/238). So its findings give way to stock's check, run
 * over the booked stream (`directives`) with the config read as Python reads
 * it. A run with no config, or one stock raises on, checks nothing here.
 */
export function reconcileCommodityAttrErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const runs = beancountPluginRuns(files[entryPoint], "commodity_attr");
  if (runs.length === 0) return [...errors];
  let places:
    Map<string, { file: string; line: number; text: string }[]> | undefined;
  const lines = () => {
    if (places !== undefined) return places;
    places = new Map();
    const index = indexBlocks(files);
    for (const file of includeTraversalOrder(files, entryPoint)) {
      for (const block of index.blocks(file)) {
        const currency = COMMODITY.exec(block.text)?.[1];
        if (currency === undefined) continue;
        const list = places.get(currency) ?? [];
        list.push({ file, line: block.startLine + 1, text: block.text });
        places.set(currency, list);
      }
    }
    return places;
  };
  let lookup: QuotedMetaLookup | undefined | null = null;
  /**
   * Whether a value is written as text, in quotes or as a tag (w31-routine/414): on
   * its key's line in the directive, else where the source writes it
   * (`pushmeta`).
   */
  const quoted = (
    written: string | undefined,
    date: string,
    key: string,
    value: string,
  ) => {
    const escaped = key.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&");
    const line = withStockLines(
      new RegExp(String.raw`^[ \t]+${escaped}:[ \t]*(.)?`, "mu"),
    );
    const first = written === undefined ? null : line.exec(written);
    if (first !== null) return first[1] === '"' || first[1] === "#";
    if (lookup === null) lookup = quotedMetaInSource(files, entryPoint);
    return lookup?.(date, key, value) === true;
  };

  const check = (rules: readonly Rule[]) => {
    // A currency written twice is checked twice: its nth directive in the
    // stream is its nth in the source.
    const seen = new Map<string, number>();
    return directives.flatMap((directive) => {
      if (directive.type !== "commodity") return [];
      const { currency, date, meta = {} } = directive;
      const nth = seen.get(currency) ?? 0;
      seen.set(currency, nth + 1);
      const at = () => lines().get(currency)?.[nth];
      return rules.flatMap(({ attribute, allowed }) => {
        const name = pythonStr(attribute);
        // Metadata keys are strings; any other attribute is missing.
        const key = attribute.type === "str" ? attribute.value : "";
        const value = Object.hasOwn(meta, key) ? (meta[key] ?? null) : null;
        let message = `Missing attribute '${name}' for Commodity directive ${currency}`;
        if (value !== null) {
          if (allowed.items.length === 0) return [];
          const held = asPython(value, (text) =>
            quoted(at()?.text, date, key, text),
          );
          if (held !== undefined && allowed.indexOf(held) !== -1) return [];
          message = `Invalid value '${pythonText(value)}' for attribute ${name}, Commodity directive ${currency}; valid options: ${allowed.items.map(pythonStr).join(", ")}`;
        }
        return [pluginError(message, at())];
      });
    });
  };

  return [
    ...errors.filter(
      (error) => error.code !== "PLUGIN" || !ENGINE_FINDING.test(error.message),
    ),
    ...runs.flatMap((config) => {
      // Stock's plugin needs a config, and raises without one.
      if (config === null) return [];
      const read = readPythonLiteral(config);
      if (read?.type !== "dict") {
        return [
          pluginError(
            "Invalid configuration for commodity_attr plugin; skipping.",
          ),
        ];
      }
      return check(rulesOf(read) ?? []);
    }),
  ];
}
