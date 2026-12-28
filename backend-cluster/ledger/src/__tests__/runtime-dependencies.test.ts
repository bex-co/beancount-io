import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The image installs `dependencies` alone: a package they lack stops the
 * service, and one nothing uses is downloaded for nothing. This runs the real
 * `yarn lint:deps`, with this package's knip.jsonc, on a small package that
 * has every name in the wrong place.
 */
const PACKAGE_ROOT = path.resolve(__dirname, "../..");
const read = (name: string) =>
  readFileSync(path.join(PACKAGE_ROOT, name), "utf8");
const { scripts } = JSON.parse(read("package.json"));
const FILES = {
  "package.json": JSON.stringify({
    name: "fixture",
    scripts: { start: scripts.start },
    dependencies: { "unused-lib": "1.0.0" },
    devDependencies: {
      "runtime-lib": "1.0.0",
      "worker-lib": "1.0.0",
      "ts-node": "1.0.0",
      "types-lib": "1.0.0",
      "test-lib": "1.0.0",
    },
  }),
  "knip.jsonc": read("knip.jsonc"),
  "server.ts": 'import "./src/app";\n',
  "src/app.ts":
    'import "runtime-lib";\nimport type { T } from "types-lib";\nexport type U = T;\n',
  // Started by a computed path: only knip.jsonc says the service runs it.
  "src/foundation/rustledger/rustledger-worker.ts": 'import "worker-lib";\n',
  "src/__tests__/app.test.ts": 'import "../app";\nimport "test-lib";\n',
};

it("yarn lint:deps names each misplaced runtime package and the fix, not types or tests", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lint-deps-"));
  try {
    for (const [name, text] of Object.entries(FILES)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    // Knip itself, and the ts-node it matches the start script's command to.
    symlinkSync(
      path.join(PACKAGE_ROOT, "node_modules"),
      path.join(dir, "node_modules"),
    );
    const run = spawnSync(scripts["lint:deps"], {
      shell: true,
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `node_modules/.bin:${process.env.PATH}` },
    });
    const output = run.stdout + run.stderr;

    expect(run.status).toBe(1);
    expect(output).toMatch(/runtime-lib +src\/app\.ts/);
    expect(output).toMatch(/worker-lib +src\/foundation\//);
    expect(output).toMatch(/ts-node +package\.json/);
    expect(output).toMatch(/unused-lib +package\.json/);
    expect(output).toContain("add each unlisted package above to dependencies");
    expect(output).not.toMatch(/types-lib|test-lib/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
