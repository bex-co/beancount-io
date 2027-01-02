import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const runner = path.join(process.cwd(), "scripts/jest-lite-runner.js");

/** Runs the test runner over one file, in a project of its own. */
function runFile(
  source: string,
  env: Record<string, string> = {},
  args: string[] = [],
) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "jest-lite-"));
  try {
    fs.mkdirSync(path.join(project, "src"));
    fs.writeFileSync(path.join(project, "src/sample.test.ts"), source);
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
    // This test runs in a worker; the runner it starts must not be one.
    delete childEnv.JEST_LITE_WORKER;
    delete childEnv.JEST_LITE_TARGET;
    const result = spawnSync(process.execPath, [runner, ...args], {
      cwd: project,
      env: childEnv,
      encoding: "utf8",
      timeout: 60_000,
    });
    return { status: result.status, output: result.stdout + result.stderr };
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
}

function expectOutput(output: string, ...parts: string[]) {
  expect(parts.filter((part) => !output.includes(part))).toEqual([]);
}

describe("the test runner", () => {
  it("passes a file whose tests all finish", () => {
    const { status, output } = runFile(`
      it("sync", () => {});
      it("async", () => new Promise((resolve) => setTimeout(resolve, 20)));
    `);
    expectOutput(output, "Test Summary: 2 passed\n");
    expect(status).toBe(0);
  });

  it("fails each test that never settles, and still runs the others", () => {
    const { status, output } = runFile(`
      describe("suite", () => {
        it("before", () => {});
        it("hangs", () => new Promise(() => {}));
        it("hangs too", () => new Promise(() => {}));
        it("after", () => {});
      });
    `);
    expectOutput(
      output,
      "✗ suite › hangs\n",
      "✗ suite › hangs too\n",
      "nothing was left to run (src/sample.test.ts)",
      "✓ suite › after\n",
      "Test Summary: 2 passed, 2 failed\n",
    );
    expect(status).toBe(1);
  });

  it("fails a hook that never settles", () => {
    const { status, output } = runFile(`
      describe("suite", () => {
        beforeAll(() => new Promise(() => {}));
        it("after", () => {});
      });
    `);
    expectOutput(
      output,
      "✗ suite › beforeAll hook\n",
      "nothing was left to run (src/sample.test.ts)",
    );
    expect(status).toBe(1);
  });

  it("fails a test that never settles while a timer keeps running", () => {
    const { status, output } = runFile(
      `
      it("hangs", () => {
        setInterval(() => {}, 1000);
        return new Promise(() => {});
      });
    `,
      { JEST_LITE_TEST_TIMEOUT_MS: "500" },
    );
    expectOutput(
      output,
      "✗ hangs\n",
      "still waiting after 0.5s (src/sample.test.ts)",
    );
    expect(status).toBe(1);
  });

  it("fails a file that exits before its tests finish", () => {
    const { status, output } = runFile(`
      it("exits", () => process.exit(0));
    `);
    expectOutput(output, "✗ src/sample.test.ts stopped before");
    expect(status).toBe(1);
  });

  it("runs the directories and files it is given, each test file once", () => {
    for (const args of [
      ["src"],
      ["src/sample.test.ts"],
      ["src", "./src/sample.test.ts"],
    ]) {
      const { status, output } = runFile(`it("one", () => {});`, {}, args);
      expectOutput(output, "Test Summary: 1 passed\n");
      expect(status).toBe(0);
    }
  });

  it("fails when a path it is given names no test", () => {
    for (const wrong of ["src/smaple.test.ts", "scr", "src/sample"]) {
      for (const args of [[wrong], ["src", wrong]]) {
        const { status, output } = runFile(`it("one", () => {});`, {}, args);
        expectOutput(output, `No test files found in ${wrong}.`);
        expect(status).toBe(1);
      }
    }
  });
});
