import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * `x-directive-limit-exempt` is trusted without authentication
 * (src/server/auth.ts) only because nothing but backend-v2 reaches this
 * service: every target this repository ships runs it with no host port, on
 * a private network. Each target is read as shipped, and a missing file or a
 * missing ledger service fails rather than skips, so moving or renaming one
 * cannot switch this guard off. `scripts/check-docker-targets.py` holds the
 * same line for every Compose service on the deploy side.
 */

const PACKAGE = resolve(__dirname, "../../..");
const REPO = resolve(PACKAGE, "../..");

const COMPOSE_FILES = [
  "deploy/docker/docker-compose.yml",
  "deploy/docker-single-psql/docker-compose.yml",
  "deploy/docker-mac/docker-compose.yml",
];
const BLUEPRINT = "bex.yaml";

/** The line that opens the ledger service in a Compose file and in bex.yaml. */
const COMPOSE_LEDGER = /^ {2}ledger:$/u;
const BLUEPRINT_LEDGER = /^ {2}- name:\s*beancount-ledger$/u;

const TARGETS: Array<[string, RegExp]> = [
  ...COMPOSE_FILES.map((file): [string, RegExp] => [file, COMPOSE_LEDGER]),
  [BLUEPRINT, BLUEPRINT_LEDGER],
];

/** A line without its YAML comment. */
const code = (line: string) => line.replace(/(^|\s)#.*$/u, "").trimEnd();

/** A scalar as YAML reads it: one pair of surrounding quotes removed. */
const unquote = (raw: string) =>
  /^(["']).*\1$/u.test(raw) ? raw.slice(1, -1) : raw;

/** The comment-free lines of the `services:` entry HEADER opens in FILE. */
function serviceBody(file: string, header: RegExp): string[] {
  const text = readFileSync(resolve(REPO, file), "utf8");
  let section: string | null = null;
  let body: string[] | null = null;
  for (const line of text.split("\n").map(code)) {
    if (line.trim() === "") continue;
    const top = /^([\w.-]+):/u.exec(line);
    if (body && (top || /^ {2}\S/u.test(line))) break;
    if (top) section = top[1];
    else if (section === "services" && header.test(line)) body = [];
    else body?.push(line);
  }
  if (!body) throw new Error(`${file} defines no ledger service`);
  return body;
}

/** The service's own keys, four spaces in, each with its inline value. */
function ownKeys(body: string[]): Map<string, string> {
  const keys = new Map<string, string>();
  for (const line of body) {
    const match = /^ {4}([\w.-]+):\s*(.*)$/u.exec(line);
    if (match) keys.set(match[1], unquote(match[2]));
  }
  return keys;
}

it.each(TARGETS)(
  "%s publishes no port for the ledger service",
  (file, header) => {
    const keys = ownKeys(serviceBody(file, header));
    // `expose:` is container-to-container. `ports:` binds on the host, and so
    // does host networking: either puts these routes in reach of the internet.
    expect([...keys.keys()]).not.toContain("ports");
    expect(keys.get("network_mode")).not.toBe("host");
  },
);

it.each(COMPOSE_FILES)(
  "%s builds the ledger service from this package",
  (file) => {
    const context = serviceBody(file, COMPOSE_LEDGER)
      .map((line) => /^ {6}context:\s*(.+)$/u.exec(line)?.[1])
      .find((value) => value !== undefined);
    expect(context).toBeDefined();
    expect(resolve(REPO, dirname(file), unquote(context ?? ""))).toBe(PACKAGE);
  },
);

it("bex.yaml runs the ledger service from this package as a private service", () => {
  const keys = ownKeys(serviceBody(BLUEPRINT, BLUEPRINT_LEDGER));
  expect(resolve(REPO, keys.get("rootDir") ?? "")).toBe(PACKAGE);
  // A `pserv` answers only on the workspace's private network; a `web`
  // service gets a public address.
  expect(keys.get("type")).toBe("pserv");
});
