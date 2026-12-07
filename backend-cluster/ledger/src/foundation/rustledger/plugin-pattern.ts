import { patternRefusal } from "./pattern-complexity";
import {
  PythonPatternError,
  translatePythonPattern,
  UnsupportedPatternError,
} from "./python-pattern";

/**
 * A pattern a plugin config gives (`onecommodity`'s accounts,
 * `check_commodity`'s contexts and currencies), as Beancount compiles it:
 * `re.compile(pattern)`, case counting, matched with `.match` from the text's
 * start. JavaScript's `RegExp` read `\Z` as the letter Z and `\w` as ASCII,
 * and refused `(?i)` and `(?P<n>…)`, so the pattern is read through
 * `python-pattern.ts` (w31-routine/317).
 */
export type PluginPattern =
  | { regex: RegExp }
  /** Python's `re` refuses it: `re.error`'s reason. */
  | { refused: string }
  /** Python compiles it and it cannot run here: a phrase after "pattern". */
  | { unrunnable: string };

export function compilePluginPattern(pattern: string): PluginPattern {
  let source: string;
  try {
    source = translatePythonPattern(pattern, { ignoreCase: false });
  } catch (error) {
    if (error instanceof PythonPatternError) return { refused: error.message };
    if (error instanceof UnsupportedPatternError) {
      return { unrunnable: error.message };
    }
    throw error;
  }
  let regex: RegExp;
  try {
    // Sticky, so it matches from the start, as `re.match`.
    regex = new RegExp(source, "uy");
  } catch {
    return { unrunnable: "cannot be matched as Python's re reads it" };
  }
  // The length limit reads the pattern as written; the rest, the one that runs.
  const refusal = patternRefusal(source, regex.flags, pattern);
  return refusal === undefined ? { regex } : { unrunnable: `is ${refusal}` };
}

/** Whether `regex`, from {@link compilePluginPattern}, matches `text`. */
export function matchesFromStart(regex: RegExp, text: string): boolean {
  regex.lastIndex = 0;
  return regex.test(text);
}
