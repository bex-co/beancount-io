import { spawnSync } from "child_process";
import path from "path";

/**
 * Each report that matches `account` in this process gives up on a pattern
 * that takes too long and answers bad input. Nothing in the process can
 * interrupt a match that has no time budget, so the reads run in a child.
 */
test("holdings, register and capital gains refuse a filter that outlasts its budget", () => {
  const result = spawnSync(
    process.execPath,
    [
      "-r",
      "ts-node/register/transpile-only",
      "-r",
      "tsconfig-paths/register",
      path.join(__dirname, "helpers", "account-match-budget-harness.ts"),
    ],
    {
      cwd: path.join(__dirname, "../../../../.."),
      encoding: "utf8",
      timeout: 60_000,
      killSignal: "SIGKILL",
    },
  );

  const answers = result.stdout
    .split("\n")
    .filter((line) => line.startsWith('{"read"'))
    .map((line) => JSON.parse(line) as unknown);
  const refusal = {
    refused: true,
    field: "account",
    withinHalfASecondOfCpu: true,
  };
  expect({ answers, stderr: result.stderr }).toMatchObject({
    answers: [
      { read: "holdings", ...refusal },
      { read: "register", ...refusal },
      { read: "capitalGains", ...refusal },
    ],
  });
  expect(result.status).toBe(0);
}, 90_000);
