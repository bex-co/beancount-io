/**
 * An `ORDER BY` of many keys over a long SELECT list, on the live engine in
 * process (w31-routine/382). rustledger 0.24.0 finds each key by reading every column
 * name, lowercasing each one when the key matches none exactly, so
 * `SELECT x, x, … ORDER BY y, y, …` at the 262,144 bytes backend-v2 lets a
 * query hold took 13 s and answered no error, and uppercase or non-ASCII
 * names took about a minute. Past `MAX_ORDER_BY_LOOKUPS` the ledger service
 * refuses such a query before the engine reads it: on the request thread
 * (`bqlComplexityRefusal`), and in the worker on the text the stock ORDER BY
 * keys grow it into. Within the limit the engine answers it in milliseconds.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test). Each query is
 * run as the request path runs it: the complexity refusal, then the worker's
 * query path, and timed through `grown`. A refusal is timed against the same
 * shape at a sixteenth of its size: the engine's lookups grow with the keys
 * times the columns, 256 times over that, where the refusal reads the text
 * once. A wall-clock second did not hold: CI takes about three times as long
 * as a laptop, and a loaded machine longer still.
 */
import { ok } from "node:assert";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { grown, scaled } from "@/foundation/rustledger/__tests__/growth";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  MAX_ORDER_BY_LOOKUPS,
  orderByLookups,
} from "@/foundation/rustledger/order-by-lookups";

const CAP = 262_144;
const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };
const REFUSED = /^Query refused: ORDER BY looks up each of its/;

const list = (n: number, at: (i: number) => string, separator = ", ") =>
  Array.from({ length: n }, (_, i) => at(i)).join(separator);

/** A SELECT list of `item` and an ORDER BY list of `key`, half of `size` each. */
const halves =
  (item: string, key: string, head = "SELECT ", from = "") =>
  (size: number) =>
    `${head}${list(Math.floor(size / 2 / (Buffer.byteLength(item) + 2)), () => item)}${from} ORDER BY ${list(Math.floor(size / 2 / (Buffer.byteLength(key) + 2)), () => key)}`;

/** `make(k)` for the most keys `k` whose lookups stay within the limit. */
function atLimit(make: (keys: number) => string): string {
  const within = (k: number) => {
    const { keys, width } = orderByLookups(make(k));
    return keys * width <= MAX_ORDER_BY_LOOKUPS;
  };
  let low = 1;
  let high = 2;
  while (within(high)) high *= 2;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (within(mid)) low = mid;
    else high = mid;
  }
  return make(low);
}

/** The answer the request path gives `query`. */
async function served(query: string): Promise<string | undefined> {
  const refusal = bqlComplexityRefusal(query);
  const result =
    refusal === undefined
      ? await queryLedgerFilesResultInProcess(
          FILES,
          "main.bean",
          normalizeBqlQueryForEngine(query),
        )
      : undefined;
  return refusal ?? result?.errors[0]?.message;
}

export async function verifyOrderByLookups(): Promise<void> {
  // At the size cap: refused before the engine reads them.
  for (const [shape, sized] of [
    ["SELECT x, … ORDER BY y, …", halves("x", "y")],
    ["SELECT X, … ORDER BY Y, …", halves("X", "Y")],
    ["SELECT Ä, … ORDER BY Ö, …", halves("Ä", "Ö")],
    ["SELECT DISTINCT number, … ORDER BY y, …", halves("number", "y", "SELECT DISTINCT ")],
    ["SELECT number, … ORDER BY units(position), …", halves("number", "units(position)")],
    [
      "SELECT * FROM (SELECT x, …) ORDER BY X, …",
      halves("x", "X", "SELECT * FROM (SELECT ", ")"),
    ],
  ] as const) {
    const bytes = Buffer.byteLength(sized(CAP));
    const { value: message, ms, limit } = await scaled(CAP, (size) =>
      served(sized(size)),
    );
    ok(
      REFUSED.test(message ?? ""),
      `${shape}, ${bytes} bytes, is refused, not: ${message?.slice(0, 160)}`,
    );
    ok(
      ms < limit,
      `${shape}, ${bytes} bytes, is refused in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times the same at a sixteenth of the cap)`,
    );
  }

  // A position key runs as the dozen keys of stock's sort key: within the
  // limit as written, past it as the worker would run it. Timed against 12
  // position keys, which the engine answers.
  const positions = (keys: number) =>
    `SELECT number ORDER BY ${list(keys, () => "position")}`;
  const { value: message, ms, limit } = await grown(
    () => served(positions(12)),
    () => served(positions(200)),
  );
  ok(
    REFUSED.test(message ?? "") && ms < limit,
    `200 position keys are refused in the worker within ${limit.toFixed(0)} ms (64 times 12 keys), not: ${message?.slice(0, 160)} in ${ms.toFixed(0)} ms`,
  );

  // Just within the limit: the engine answers, in milliseconds. The slowest
  // shapes measured: single non-ASCII names that match no column exactly,
  // calls, a subquery's columns, and aggregates. Each is timed against the
  // same query with one key: a sixteenth of the keys would grow a sixteenth
  // as much whatever the limit, but one key costs what the query does
  // without its lookups, and a limit set too high grows the lookups past 64
  // times that.
  const items = 6000;
  for (const [shape, make] of [
    [
      "SELECT Ä, … ORDER BY Ö0, Ö1, …",
      (k: number) =>
        `SELECT ${list(items, () => "Ä", ",")} ORDER BY ${list(k, (i) => `Ö${i}`, ",")}`,
    ],
    [
      "SELECT x, … ORDER BY length(Ö), …",
      (k: number) =>
        `SELECT ${list(items, () => "x", ",")} ORDER BY ${list(k, () => "length(Ö)", ",")}`,
    ],
    [
      "SELECT * FROM (SELECT Ä, …, z) ORDER BY Z, …",
      (k: number) =>
        `SELECT * FROM (SELECT ${list(items, () => "Ä", ",")},z) ORDER BY ${list(k, () => "Z", ",")}`,
    ],
    [
      "SELECT sum(x) GROUP BY y ORDER BY sum(Ö), …",
      (k: number) => `SELECT sum(x) GROUP BY y ORDER BY ${list(k, () => "sum(Ö)", ",")}`,
    ],
  ] as const) {
    const query = atLimit(make);
    const { keys } = orderByLookups(query);
    const one = make(1);
    const { value: message, ms, limit } = await grown(
      () => served(one),
      () => served(query),
    );
    ok(
      message === undefined,
      `${shape} with ${keys} keys, at the limit, answers, not: ${message?.slice(0, 160)}`,
    );
    ok(
      ms < limit,
      `${shape} with ${keys} keys, at the limit, answers in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times one key)`,
    );
  }
  console.log(
    "✓ an ORDER BY of many keys over a long SELECT list is refused past the lookup limit and answered in milliseconds within it (w31-routine/382)",
  );
}
