import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "@/config";
import { asyncContext } from "@/shared/async-context";
import { resolveManagedPriceFeed } from "../managed-price-cache";
import { feedDeps, feedResponse, feedText } from "./test-support";

/**
 * Every self-hosted target in this repository runs the ledger with the
 * credential relay off (ADR 016 §7). A credential issued by a self-hosted
 * stack is valid on that stack alone, so presenting it to beancount.io's
 * login-gated price pages can never sign anyone in; it only sends the
 * credential somewhere it does not belong.
 *
 * Each target's ledger environment is read as shipped (Compose files with
 * their `.env.example`, and the bex Blueprint), so this fails if a target
 * drops the setting, as `scripts/check-docker-targets.py` does on the deploy
 * side. A file this cannot parse leaves the hosted default in place, which
 * relays, so a parsing miss fails rather than passes.
 */

const REPO = resolve(__dirname, "../../../../../..");
const FEED_URL = "https://beancount.io/prices/BTC-USD";
const ALIAS = "BTC-USD";
const TEXT = feedText([["2026-09-15", "76000", "2026-09-15T08:25:00Z"]]);
const TOKEN = "tok-self-host";

/** A line without its YAML or dotenv comment. */
const code = (line: string) => line.replace(/(^|\s)#.*$/u, "").trimEnd();

/** A scalar as YAML reads it: one pair of surrounding quotes removed. */
const unquote = (raw: string) =>
  /^(["']).*\1$/u.test(raw) ? raw.slice(1, -1) : raw;

/** The uncommented `KEY=value` lines of an `.env` file. */
function dotenvValues(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/u.exec(raw.trim());
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
}

/** Compose's `${NAME}`, `${NAME-default}` and `${NAME:-default}`, from DOTENV. */
function interpolate(value: string, dotenv: Record<string, string>): string {
  return value.replace(
    /\$\{(\w+)(?:(:?)-([^}]*))?\}/gu,
    (_all, name: string, colon: string | undefined, fallback?: string) => {
      const set = dotenv[name];
      if (fallback === undefined) return set ?? "";
      const missing = set === undefined || (colon === ":" && set === "");
      return missing ? fallback : set;
    },
  );
}

/** The `ledger` service's managed price variables in deploy/<TARGET>. */
function composeLedgerEnv(target: string): NodeJS.ProcessEnv {
  const dir = resolve(REPO, "deploy", target);
  const dotenv = dotenvValues(
    readFileSync(resolve(dir, ".env.example"), "utf8"),
  );
  const compose = readFileSync(resolve(dir, "docker-compose.yml"), "utf8");
  const env: NodeJS.ProcessEnv = {};
  let service: string | null = null;
  let inEnvironment = false;
  for (const raw of compose.split("\n")) {
    const line = code(raw);
    if (line.trim() === "") continue;
    const header = /^ {2}([\w.-]+):$/u.exec(line);
    if (header) {
      service = header[1];
      inEnvironment = false;
    } else if (service === "ledger" && /^ {4}environment:$/u.test(line)) {
      inEnvironment = true;
    } else if (/^ {0,4}\S/u.test(line)) {
      inEnvironment = false;
    } else if (service === "ledger" && inEnvironment) {
      const entry = /^ {6}(MANAGED_PRICE_\w+):\s*(.*)$/u.exec(line);
      // `KEY:` with no value leaves the variable unset in the container.
      if (entry && entry[2] !== "") {
        env[entry[1]] = interpolate(unquote(entry[2]), dotenv);
      }
    }
  }
  return env;
}

/** The `beancount-ledger` service's literal `envVars` in bex.yaml. */
function blueprintLedgerEnv(): NodeJS.ProcessEnv {
  const blueprint = readFileSync(resolve(REPO, "bex.yaml"), "utf8");
  const env: NodeJS.ProcessEnv = {};
  let inLedger = false;
  let key: string | null = null;
  for (const raw of blueprint.split("\n")) {
    const line = code(raw);
    if (line.trim() === "") continue;
    const resource = /^ {2}- name:\s*(\S+)$/u.exec(line);
    if (resource || /^\S/u.test(line)) {
      inLedger = resource?.[1] === "beancount-ledger";
      key = null;
      continue;
    }
    if (!inLedger) continue;
    const keyLine = /^\s+- key:\s*(\S+)$/u.exec(line);
    const valueLine = /^\s+value:\s*(.*)$/u.exec(line);
    if (keyLine) key = keyLine[1];
    else if (key && valueLine && valueLine[1] !== "") {
      env[key] = unquote(valueLine[1]);
    }
  }
  return env;
}

const TARGETS: Array<[string, () => NodeJS.ProcessEnv]> = [
  ["deploy/docker", () => composeLedgerEnv("docker")],
  ["deploy/docker-single-psql", () => composeLedgerEnv("docker-single-psql")],
  ["deploy/docker-mac", () => composeLedgerEnv("docker-mac")],
  ["bex.yaml", blueprintLedgerEnv],
];

/**
 * Resolve the beancount.io feed once under ENV, as a signed-in caller or, with
 * a null token, as a visitor reading a public ledger.
 */
async function fetchAsCaller(
  env: NodeJS.ProcessEnv,
  sessionToken: string | null = TOKEN,
) {
  const { deps, calls } = feedDeps([feedResponse(TEXT)]);
  const config = loadConfig(env).managedPrices;
  await asyncContext.run(
    { requestId: "req-self-host", sessionToken: sessionToken ?? undefined },
    () => resolveManagedPriceFeed(FEED_URL, ALIAS, { ...deps, config }),
  );
  return calls;
}

describe("managed price fetches under each self-hosted target's ledger environment", () => {
  it("relays the caller's credential under the code defaults, which the hosted service keeps", async () => {
    const calls = await fetchAsCaller({});
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers).toMatchObject({
      cookie: `authSess:beancount.io=${TOKEN}`,
    });
  });

  it.each(TARGETS)(
    "%s fetches the beancount.io feed with no Cookie header",
    async (_target, ledgerEnv) => {
      const calls = await fetchAsCaller(ledgerEnv());
      // Still fetched: the relay is off, managed prices are not.
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(FEED_URL);
      expect(calls[0].init.headers).not.toHaveProperty("cookie");
    },
  );

  it("fetches nothing for a caller with no credential under the code defaults", async () => {
    // The hosted gate would only redirect such a fetch to its login page.
    await expect(fetchAsCaller({}, null)).resolves.toHaveLength(0);
  });

  it.each(TARGETS)(
    "%s still fetches the beancount.io feed for a caller with no credential",
    async (_target, ledgerEnv) => {
      // With the relay off nothing is gated, so a public ledger's visitor
      // loads the feed exactly as before.
      const calls = await fetchAsCaller(ledgerEnv(), null);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(FEED_URL);
    },
  );
});
