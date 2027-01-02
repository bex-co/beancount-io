import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { expect, it } from "vitest";

/**
 * A dashboard shown in a frame has no session, so a browser request gets its
 * `credentials` from `sessionCredentials()`, which knows whether the page is
 * in one. Sending them always belongs to that helper alone.
 */
const SRC_ROOT = join(__dirname, "..");
const HELPER = "common/lib/http/framed.ts";
const ALWAYS_SENT = /\bcredentials["']?\s*[:=]\s*["'`]include["'`]/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === "__tests__" ? [] : sources(path);
    }
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

it("recognizes a request that always sends its credentials", () => {
  expect('fetch(url, { credentials: "include" })').toMatch(ALWAYS_SENT);
  expect("init.credentials = 'include';").toMatch(ALWAYS_SENT);
  expect("credentials: sessionCredentials(),").not.toMatch(ALWAYS_SENT);
});

it("leaves it to sessionCredentials() whether the session is sent", () => {
  const files = sources(SRC_ROOT);
  expect(files.length).toBeGreaterThan(500);
  const offenders = files
    .filter((file) => ALWAYS_SENT.test(readFileSync(file, "utf8")))
    .map((file) => relative(SRC_ROOT, file).split(sep).join("/"));
  expect(
    offenders,
    `Take the credentials from sessionCredentials() in src/${HELPER}.`,
  ).toEqual([]);
});
