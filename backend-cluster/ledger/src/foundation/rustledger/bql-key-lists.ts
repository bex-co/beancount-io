/**
 * The `GROUP BY` / `ORDER BY` / `PIVOT BY` key lists of a query, found in one
 * pass for the guards that read their items (`ordinal-range-guard.ts`,
 * `group-by-coverage-guard.ts`, w31-routine/379).
 *
 * A list starts where its clause ends and runs to the first `)` or `;` at
 * its own paren level, or to the first word at that level that `listEnd`
 * matches, or to the end of the query; a `,` at that level ends one item.
 * Reading each list from its start costs time that grows with the square of
 * the query's length when lists repeat or nest, since each reads on through
 * the ones after it. Lists that start at one level before the same end share
 * every comma after the later one's start, so a guard that reads a list's
 * items in order can stop at a comma another list already read past.
 */
export type KeyList = {
  /** Where the list starts. */
  from: number;
  /** Where it ends: its terminator, or the end of the query. */
  end: number;
  /** The commas at the list's level; its own are those from `first` to `last`. */
  commas: readonly number[];
  first: number;
  last: number;
};

/** The list that starts at each of `starts`, which ascend. */
export function keyLists(
  text: string,
  starts: readonly number[],
  listEnd: RegExp,
): KeyList[] {
  const lists: { -readonly [K in keyof KeyList]: KeyList[K] }[] = [];
  const commasAt = new Map<number, number[]>();
  const open = new Map<number, number[]>();
  const commasOf = (level: number): number[] => {
    let commas = commasAt.get(level);
    if (commas === undefined) {
      commas = [];
      commasAt.set(level, commas);
    }
    return commas;
  };
  const close = (level: number, at: number): void => {
    const waiting = open.get(level);
    if (waiting === undefined) return;
    const last = commasOf(level).length;
    for (const index of waiting) {
      const list = lists[index] as KeyList;
      list.end = at;
      list.last = last;
    }
    open.delete(level);
  };
  let level = 0;
  let next = 0;
  for (let at = 0; ; at += 1) {
    while (next < starts.length && starts[next] === at) {
      const commas = commasOf(level);
      lists.push({
        from: at,
        end: text.length,
        commas,
        first: commas.length,
        last: commas.length,
      });
      const waiting = open.get(level);
      if (waiting === undefined) open.set(level, [next]);
      else waiting.push(next);
      next += 1;
    }
    if (at >= text.length) break;
    const ch = text[at] as string;
    if (ch === "(") {
      level += 1;
    } else if (ch === ")") {
      close(level, at);
      level -= 1;
    } else if (ch === ";") {
      close(level, at);
    } else if (ch === ",") {
      if (open.has(level)) commasOf(level).push(at);
    } else if (
      open.has(level) &&
      /\w/.test(ch) &&
      !/\w/.test(text[at - 1] ?? " ") &&
      listEnd.test(text.slice(at))
    ) {
      close(level, at);
    }
  }
  for (const waiting of [...open.keys()]) close(waiting, text.length);
  return lists;
}

/**
 * The span of each of a list's items, in order: the first, then the one
 * after each of its commas, with that comma.
 */
export function* itemSpans(
  list: KeyList,
): Generator<{ start: number; end: number; comma: number | undefined }> {
  const { commas, first, last } = list;
  yield {
    start: list.from,
    end: first < last ? (commas[first] as number) : list.end,
    comma: undefined,
  };
  for (let index = first; index < last; index += 1) {
    const comma = commas[index] as number;
    yield {
      start: comma + 1,
      end: index + 1 < last ? (commas[index + 1] as number) : list.end,
      comma,
    };
  }
}
