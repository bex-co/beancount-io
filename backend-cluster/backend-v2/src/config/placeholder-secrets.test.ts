import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "dotenv";
import { checkPlaceholderSecrets } from "./placeholder-secrets";

const PACKAGE_ROOT = path.resolve(__dirname, "../..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../..");

function envFile(relative: string): Record<string, string> {
  return parse(readFileSync(path.join(REPO_ROOT, relative), "utf8"));
}

// Stand-ins for values an operator generated: anything without the
// placeholder text. Low-entropy labels, so they never read as credentials.
const REAL = {
  AUTH_SECRET: "operator-value-1",
  COOKIE_SECRETS: '["operator-value-2"]',
  ADMIN_TOKEN: "operator-value-3",
  METRICS_API_TOKEN: "operator-value-4",
};

/** Runs the check and reports what it did instead of exiting the test runner. */
function run(env: NodeJS.ProcessEnv) {
  const log = { warn: jest.fn(), error: jest.fn() };
  const exit = jest.fn();
  checkPlaceholderSecrets({ env, log, exit });
  const [message, meta] = (log.error.mock.calls[0] ??
    log.warn.mock.calls[0] ??
    []) as [string?, { variables?: string[] }?];
  return {
    exitCode: exit.mock.calls[0]?.[0] as number | undefined,
    errors: log.error.mock.calls.length,
    warnings: log.warn.mock.calls.length,
    message,
    variables: meta?.variables,
  };
}

const PLACEHOLDERS: Array<[string, string]> = [
  ["AUTH_SECRET", "change-me-auth-secret"],
  // Any entry of the JSON array, not only the first.
  ["COOKIE_SECRETS", '["operator-value-2","change-me-cookie-secret"]'],
  // Case-insensitive.
  ["ADMIN_TOKEN", "CHANGE-ME-admin-token"],
  ["METRICS_API_TOKEN", "change-me-metrics-token"],
];

describe("checkPlaceholderSecrets", () => {
  describe("under NODE_ENV=production", () => {
    it.each(PLACEHOLDERS)(
      "refuses to start when %s holds a placeholder, and names it",
      (name, value) => {
        const result = run({ ...REAL, NODE_ENV: "production", [name]: value });

        expect(result.exitCode).toBe(1);
        expect(result.errors).toBe(1);
        expect(result.warnings).toBe(0);
        expect(result.variables).toEqual([name]);
        expect(result.message).toContain(name);
        expect(result.message).toContain("openssl rand -hex 32");
      },
    );

    it.each(["deploy/docker", "deploy/docker-single-psql"])(
      "refuses %s/.env.example as shipped, naming all four secrets",
      (target) => {
        const result = run({
          ...envFile(`${target}/.env.example`),
          NODE_ENV: "production",
        });

        expect(result.exitCode).toBe(1);
        expect(result.variables).toEqual([
          "AUTH_SECRET",
          "COOKIE_SECRETS",
          "ADMIN_TOKEN",
          "METRICS_API_TOKEN",
        ]);
        for (const name of result.variables ?? []) {
          expect(result.message).toContain(name);
        }
      },
    );

    it("says what replacing AUTH_SECRET costs only when AUTH_SECRET is named", () => {
      const auth = run({
        ...REAL,
        NODE_ENV: "production",
        AUTH_SECRET: "change-me",
      });
      const admin = run({
        ...REAL,
        NODE_ENV: "production",
        ADMIN_TOKEN: "change-me",
      });

      expect(auth.message).toMatch(/signs every user out/);
      expect(admin.message).not.toMatch(/signs every user out/);
      // The server is stopped, so nothing can be disconnected before the change.
      expect(auth.message).toMatch(
        /Plaid bank links, if configured, must be disconnected and connected again afterwards/,
      );
      expect(admin.message).not.toMatch(/Plaid/);
    });

    it("starts silently with real values", () => {
      expect(run({ ...REAL, NODE_ENV: "production" })).toEqual({
        exitCode: undefined,
        errors: 0,
        warnings: 0,
        message: undefined,
        variables: undefined,
      });
    });

    it.each([
      ["empty", ""],
      ["whitespace", " \t\n"],
      ["unset", undefined],
    ])("refuses to start when AUTH_SECRET is %s", (_label, value) => {
      const result = run({
        ...REAL,
        NODE_ENV: "production",
        AUTH_SECRET: value,
      });

      expect(result.exitCode).toBe(1);
      expect(result.errors).toBe(1);
      expect(result.warnings).toBe(0);
      expect(result.variables).toEqual(["AUTH_SECRET"]);
      expect(result.message).toContain("openssl rand -hex 32");
    });

    it("reports a blank AUTH_SECRET and a placeholder together, then exits once", () => {
      const log = { warn: jest.fn(), error: jest.fn() };
      const exit = jest.fn();
      checkPlaceholderSecrets({
        env: {
          ...REAL,
          NODE_ENV: "production",
          AUTH_SECRET: "",
          ADMIN_TOKEN: "change-me",
        },
        log,
        exit,
      });

      expect(log.error.mock.calls.map(([, meta]) => meta.variables)).toEqual([
        ["AUTH_SECRET"],
        ["ADMIN_TOKEN"],
      ]);
      expect(exit.mock.calls).toEqual([[1]]);
    });

    it.each([
      ["empty", ""],
      ["unset", undefined],
    ])(
      "starts silently when every secret but AUTH_SECRET is %s",
      (_label, value) => {
        const env: NodeJS.ProcessEnv = {};
        for (const name of Object.keys(REAL)) env[name] = value;
        const result = run({
          ...env,
          NODE_ENV: "production",
          AUTH_SECRET: REAL.AUTH_SECRET,
        });

        expect(result.exitCode).toBeUndefined();
        expect(result.errors + result.warnings).toBe(0);
      },
    );

    it("ignores placeholders in other variables", () => {
      const result = run({
        ...REAL,
        NODE_ENV: "production",
        FAVA_API_ADMIN_PASSWORD: "change-me",
      });

      expect(result.exitCode).toBeUndefined();
      expect(result.errors + result.warnings).toBe(0);
    });
  });

  describe("outside NODE_ENV=production", () => {
    it.each(["development", "test", undefined])(
      "warns and starts under NODE_ENV=%p, naming each placeholder",
      (nodeEnv) => {
        const env: NodeJS.ProcessEnv = { NODE_ENV: nodeEnv };
        for (const [name, value] of PLACEHOLDERS) env[name] = value;
        const result = run(env);

        expect(result.exitCode).toBeUndefined();
        expect(result.errors).toBe(0);
        expect(result.warnings).toBe(1);
        expect(result.variables).toEqual(PLACEHOLDERS.map(([name]) => name));
        expect(result.message).toContain("openssl rand -hex 32");
      },
    );

    it.each([
      ["development", ""],
      ["development", undefined],
      [undefined, ""],
      [undefined, undefined],
    ])(
      "starts silently under NODE_ENV=%p with AUTH_SECRET=%p",
      (nodeEnv, value) => {
        const result = run({ NODE_ENV: nodeEnv, AUTH_SECRET: value });

        expect(result.exitCode).toBeUndefined();
        expect(result.errors + result.warnings).toBe(0);
      },
    );

    it("lets local `yarn start` with the unchanged .env.example start, with a warning", () => {
      // `yarn start` sets no NODE_ENV, and the template sets none either.
      const env = envFile("backend-cluster/backend-v2/.env.example");
      expect(env.NODE_ENV).toBeUndefined();

      const result = run(env);

      expect(result.exitCode).toBeUndefined();
      expect(result.warnings).toBe(1);
      expect(result.variables).toEqual(["AUTH_SECRET"]);
    });

    it("lets deploy/docker-mac with its .env.example start, with a warning", () => {
      const compose = readFileSync(
        path.join(REPO_ROOT, "deploy/docker-mac/docker-compose.yml"),
        "utf8",
      );
      const nodeEnv = /^\s*NODE_ENV:\s*(\S+)\s*$/m.exec(compose)?.[1];
      expect(nodeEnv).toBe("development");

      const result = run({
        ...envFile("deploy/docker-mac/.env.example"),
        NODE_ENV: nodeEnv,
      });

      expect(result.exitCode).toBeUndefined();
      expect(result.errors).toBe(0);
      expect(result.warnings).toBe(1);
    });
  });
});
