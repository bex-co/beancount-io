/**
 * Argument spans of every call to one BQL function, for the guards that judge
 * a function's arity or literal arguments (w23-routine/184, w23-routine/186).
 *
 * The scan blanks string-literal contents first (offsets kept), so a function
 * name or comma inside a literal never parses, and refuses a name preceded by
 * a word character or `.` (`revalue(`, `t.value(`). Spans index the original
 * query text; a call with an unclosed paren is skipped.
 */
export type ArgSpan = { start: number; end: number };

/** One call: where its name starts, and its argument spans. */
export type CallSpan = { start: number; args: ArgSpan[] };

export function callArgSpans(query: string, name: string): ArgSpan[][] {
  return callSpans(query, name).map((call) => call.args);
}

/** Every call to `name`, with the offset of its name (w31-routine/210's rewrite). */
export function callSpans(query: string, name: string): CallSpan[] {
  const blanked = query.replace(
    /'[^']*'|"[^"]*"/g,
    (m) => m[0] + " ".repeat(m.length - 2) + m[0],
  );
  const call = new RegExp(`(?<![\\w.$])${name}\\s*\\(`, "gi");
  const calls: CallSpan[] = [];
  let groups: Map<number, ArgSpan[]> | undefined;
  for (const match of blanked.matchAll(call)) {
    const start = match.index as number;
    groups ??= parenGroups(blanked);
    const args = groups.get(start + match[0].length - 1);
    if (args !== undefined) calls.push({ start, args: [...args] });
  }
  return calls;
}

/**
 * The top-level argument spans inside each `(` that closes, keyed by the
 * offset of the `(`, read in one pass: reading each call's parentheses from
 * its own `(` reads a nest once for each call in it (w31-routine/379). A `)` with no
 * open `(` before it is skipped, as a call's own scan never reaches it.
 */
function parenGroups(text: string): Map<number, ArgSpan[]> {
  const groups = new Map<number, ArgSpan[]>();
  const open: { at: number; start: number; spans: ArgSpan[] }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") {
      open.push({ at: i, start: i + 1, spans: [] });
    } else if (ch === ")") {
      const group = open.pop();
      if (group === undefined) continue;
      group.spans.push({ start: group.start, end: i });
      groups.set(group.at, group.spans);
    } else if (ch === ",") {
      const group = open[open.length - 1];
      if (group === undefined) continue;
      group.spans.push({ start: group.start, end: i });
      group.start = i + 1;
    }
  }
  return groups;
}
