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
 * answered or refused within `BOUND_MS`, as the request path runs it: the
 * complexity refusal, then the worker's query path.
 */
import { ok } from "node:assert";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  MAX_ORDER_BY_LOOKUPS,
  orderByLookups,
} from "@/foundation/rustledger/order-by-lookups";

const CAP = 262_144;
const BOUND_MS = 1000;
const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };
const REFUSED = /^Query refused: ORDER BY looks up each of its/;

const list = (n: number, at: (i: number) => string, separator = ", ") =>
  Array.from({ length: n }, (_, i) => at(i)).join(separator);

/** A SELECT list of `item` and an ORDER BY list of `key`, half the cap each. */
const halves = (item: string, key: string, head = "SELECT ", from = "") =>
  `${head}${list(Math.floor(CAP / 2 / (Buffer.byteLength(item) + 2)), () => item)}${from} ORDER BY ${list(Math.floor(CAP / 2 / (Buffer.byteLength(key) + 2)), () => key)}`;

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

/** The answer the request path gives `query`, and how long it took. */
async function served(
  query: string,
): Promise<{ message: string | undefined; ms: number }> {
  const started = performance.now();
  const refusal = bqlComplexityRefusal(query);
  const result =
    refusal === undefined
      ? await queryLedgerFilesResultInProcess(
          FILES,
          "main.bean",
          normalizeBqlQueryForEngine(query),
        )
      : undefined;
  return {
    message: refusal ?? result?.errors[0]?.message,
    ms: performance.now() - started,
  };
}

export async function verifyOrderByLookups(): Promise<void> {
  // At the size cap: refused before the engine reads them.
  for (const [shape, query] of [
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
    const { message, ms } = await served(query);
    ok(
      REFUSED.test(message ?? ""),
      `${shape}, ${Buffer.byteLength(query)} bytes, is refused, not: ${message?.slice(0, 160)}`,
    );
    ok(
      ms < BOUND_MS,
      `${shape}, ${Buffer.byteLength(query)} bytes, is refused in ${ms.toFixed(0)} ms, under ${BOUND_MS} ms`,
    );
  }

  // A position key runs as the dozen keys of stock's sort key: within the
  // limit as written, past it as the worker would run it.
  const positions = `SELECT number ORDER BY ${list(200, () => "position")}`;
  const grown = await served(positions);
  ok(
    REFUSED.test(grown.message ?? "") && grown.ms < BOUND_MS,
    `200 position keys are refused in the worker within ${BOUND_MS} ms, not: ${grown.message?.slice(0, 160)} in ${grown.ms.toFixed(0)} ms`,
  );

  // Just within the limit: the engine answers, in milliseconds. The slowest
  // shapes measured: single non-ASCII names that match no column exactly,
  // calls, a subquery's columns, and aggregates.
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
    const { message, ms } = await served(query);
    ok(
      message === undefined,
      `${shape} with ${keys} keys, at the limit, answers, not: ${message?.slice(0, 160)}`,
    );
    ok(
      ms < BOUND_MS,
      `${shape} with ${keys} keys, at the limit, answers in ${ms.toFixed(0)} ms, under ${BOUND_MS} ms`,
    );
  }
  console.log(
    "✓ an ORDER BY of many keys over a long SELECT list is refused past the lookup limit and answered in milliseconds within it (w31-routine/382)",
  );
}
