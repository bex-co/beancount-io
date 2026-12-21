import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { typeIntoSimulator } from "./qa-simulator-typing.mjs";

const helper = fileURLToPath(new URL("./qa-login.mjs", import.meta.url));
const email = "qa-fixture@example.test";
const password = "synthetic credential for helper tests";
const token = "synthetic-session-value";
const scratchRoot = new URL("../../../../.internal/", import.meta.url);
await mkdir(scratchRoot, { recursive: true });
// The helper prefers ./.env, so tests run in an empty directory: a real ./.env
// at the repo root must never leak into assertions.
const hermeticCwd = await mkdtemp(
  fileURLToPath(new URL("qa-login-cwd-", scratchRoot)),
);
test.after(() => rm(hermeticCwd, { recursive: true, force: true }));

function start(args, credentials = true, cwd = hermeticCwd) {
  const child = spawn(process.execPath, [helper, ...args], {
    cwd,
    env: {
      ...process.env,
      QA_EMAIL: credentials ? email : "",
      QA_PASSWORD: credentials ? password : "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => {
    output.stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output.stderr += chunk;
  });
  return { child, output, closed: once(child, "close") };
}

test("missing variables and invalid targets fail without exposing values", async () => {
  for (const [args, credentials] of [
    [[], false],
    [["--server-url", "http://example.test"], true],
  ]) {
    const run = start(args, credentials);
    assert.equal((await run.closed)[0], 2);
    assert.equal(run.output.stdout, "");
    assert.ok(!run.output.stderr.includes(password));
  }
});

test("session handoff authenticates, keeps secrets out of logs and serves once", async (t) => {
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const parsed = JSON.parse(body);
    assert.equal(request.url, "/prefix/api-gateway/");
    assert.deepEqual(parsed.variables, { email, password });
    response.setHeader(
      "Set-Cookie",
      `authSess:beancount.io=${token}; Path=/; HttpOnly; SameSite=Lax`,
    );
    response.end(
      JSON.stringify({
        data: { signIn: { token, expireAt: "2099-01-01T00:00:00Z" } },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const run = start([
    "--server-url",
    `http://127.0.0.1:${server.address().port}/prefix`,
  ]);
  t.after(() => run.child.kill());
  await once(run.child.stdout, "data");
  const url = run.output.stdout.trim().replace(/^ok /, "");
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\.json$/);
  const results = await Promise.allSettled([fetch(url), fetch(url)]);
  const successful = results.filter(
    (result) => result.status === "fulfilled" && result.value.status === 200,
  );
  assert.equal(successful.length, 1);
  const response = successful[0].value;
  assert.equal(response.headers.get("cache-control"), "no-store");
  const state = await response.json();
  assert.equal(state.cookies[0].value, token);
  assert.equal(state.cookies[0].httpOnly, true);
  assert.equal(state.cookies[0].sameSite, "Lax");
  assert.equal((await run.closed)[0], 0);
  for (const secret of [email, password, token]) {
    assert.ok(!run.output.stdout.includes(secret));
    assert.ok(!run.output.stderr.includes(secret));
  }
});

test("upstream rejection never echoes a response containing credentials", async (t) => {
  const server = http.createServer((_, response) => {
    response.end(
      JSON.stringify({ errors: [{ message: `${email} ${password}` }] }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const run = start([
    "--server-url",
    `http://127.0.0.1:${server.address().port}`,
  ]);
  assert.equal((await run.closed)[0], 1);
  assert.equal(run.output.stdout, "");
  assert.ok(!run.output.stderr.includes(password));
});

test("an explicit package file selects its own account without ambient fallback", async (t) => {
  const scratch = new URL("../../../../.internal/", import.meta.url);
  await mkdir(scratch, { recursive: true });
  const directory = await mkdtemp(
    fileURLToPath(new URL("qa-env-test-", scratch)),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const envFile = `${directory}/.env`;
  const fileEmail = "mobile-fixture@example.test";
  const filePassword = "different synthetic account";
  await writeFile(
    envFile,
    `QA_EMAIL=${fileEmail}\nQA_PASSWORD="${filePassword}"\n`,
    {
      mode: 0o600,
    },
  );
  let submitted;
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    submitted = JSON.parse(body).variables;
    response.end(
      JSON.stringify({ errors: [{ message: "fixture rejection" }] }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const args = [
    "--env-file",
    envFile,
    "--server-url",
    `http://127.0.0.1:${server.address().port}`,
  ];
  const complete = start(args);
  assert.equal((await complete.closed)[0], 1);
  assert.deepEqual(submitted, { email: fileEmail, password: filePassword });
  for (const secret of [email, password, fileEmail, filePassword]) {
    assert.ok(!complete.output.stdout.includes(secret));
    assert.ok(!complete.output.stderr.includes(secret));
  }
  submitted = undefined;
  await writeFile(envFile, `QA_EMAIL=${fileEmail}\n`);
  const incomplete = start(args);
  assert.equal((await incomplete.closed)[0], 2);
  assert.equal(submitted, undefined);
  assert.equal(incomplete.output.stdout, "");
});

test("./.env wins over ambient variables and a half-supplied pair fails", async (t) => {
  const directory = await mkdtemp(
    fileURLToPath(new URL("qa-env-dotenv-", scratchRoot)),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  let submitted;
  const server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    submitted = JSON.parse(body).variables;
    response.end(
      JSON.stringify({ errors: [{ message: "fixture rejection" }] }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const fileEmail = "dotenv-fixture@example.test";
  const filePassword = "dotenv synthetic account";

  await writeFile(
    join(directory, ".env"),
    `QA_EMAIL=${fileEmail}\nQA_PASSWORD="${filePassword}"\n`,
    { mode: 0o600 },
  );
  const preferred = start(["--server-url", url], true, directory);
  assert.equal((await preferred.closed)[0], 1);
  assert.deepEqual(submitted, { email: fileEmail, password: filePassword });
  for (const secret of [fileEmail, filePassword]) {
    assert.ok(!preferred.output.stdout.includes(secret));
    assert.ok(!preferred.output.stderr.includes(secret));
  }

  submitted = undefined;
  await writeFile(join(directory, ".env"), `QA_EMAIL=${fileEmail}\n`);
  const partial = start(["--server-url", url], true, directory);
  assert.equal((await partial.closed)[0], 2);
  assert.equal(submitted, undefined);
  assert.equal(partial.output.stdout, "");

  submitted = undefined;
  await writeFile(join(directory, ".env"), "UNRELATED=1\n");
  const fallback = start(["--server-url", url], true, directory);
  assert.equal((await fallback.closed)[0], 1);
  assert.deepEqual(submitted, { email, password });
});

const deviceHub = "com.apple.dt.Devices";
const simulator = "com.apple.iphonesimulator";

// A Mac whose DeviceHub shows the device screen at `screen`. Clicking the
// canvas beside it gives the device keyboard focus; `visible` says which canvas
// points are on screen and uncovered.
function fakeMac({
  screen = { x: 100, y: 200, width: 300, height: 650 },
  focused = false,
  visible = () => true,
  front = (activated) => activated,
  simulatorRunning = false,
} = {}) {
  const calls = [];
  let activated;
  const onScreen = (x, y) =>
    screen &&
    x >= screen.x &&
    x <= screen.x + screen.width &&
    y >= screen.y &&
    y <= screen.y + screen.height;
  const mac = {
    env: (name) => (name === "QA_PASSWORD" ? password : ""),
    deviceHubScreen: () => screen,
    running: (bundle) => bundle === simulator && simulatorRunning,
    activate: (bundle) => {
      activated = bundle;
      calls.push(["activate", bundle]);
    },
    frontmost: () => front(activated),
    canvasFocused: () => focused,
    canvasAt: (x, y) => !onScreen(x, y) && visible(x, y),
    click: (x, y) => {
      calls.push(["click", x, y]);
      assert.ok(!onScreen(x, y), "a click on the device screen is a touch in iOS");
      if (visible(x, y)) focused = true;
    },
    keystroke: (value) => calls.push(["keystroke", value]),
  };
  return { mac, calls };
}

test("DeviceHub typing clicks the canvas beside the device screen, then types", () => {
  const { mac, calls } = fakeMac();
  typeIntoSimulator(mac, "QA_PASSWORD");
  assert.deepEqual(calls, [
    ["activate", deviceHub],
    ["click", 92, 224],
    ["keystroke", password],
  ]);

  // Left of the screen covered: the spot above it is used instead.
  const above = fakeMac({ visible: (x) => x > 100 });
  typeIntoSimulator(above.mac, "QA_PASSWORD");
  assert.deepEqual(above.calls[1], ["click", 250, 192]);

  // Keyboard focus already on the device: no click at all.
  const focused = fakeMac({ focused: true });
  typeIntoSimulator(focused.mac, "QA_PASSWORD");
  assert.deepEqual(focused.calls, [
    ["activate", deviceHub],
    ["keystroke", password],
  ]);
});

test("DeviceHub typing types nothing when the canvas or the front app is wrong", () => {
  for (const [options, reason] of [
    [{ visible: () => false }, /covered or off screen/],
    [
      { front: () => "com.example.terminal" },
      /DeviceHub is not the frontmost app/,
    ],
  ]) {
    const { mac, calls } = fakeMac(options);
    assert.throws(() => typeIntoSimulator(mac, "QA_PASSWORD"), reason);
    assert.ok(!calls.some(([kind]) => kind === "keystroke"));
  }
  // A click that lands but leaves the keyboard elsewhere.
  const { mac, calls } = fakeMac();
  mac.click = (x, y) => calls.push(["click", x, y]);
  assert.throws(
    () => typeIntoSimulator(mac, "QA_PASSWORD"),
    /did not give DeviceHub's device keyboard focus/,
  );
  assert.ok(!calls.some(([kind]) => kind === "keystroke"));
  assert.throws(
    () => typeIntoSimulator(fakeMac().mac, "QA_EMAIL"),
    /QA_EMAIL is empty/,
  );
});

test("without a DeviceHub device, typing goes to a running Simulator.app or nowhere", () => {
  const legacy = fakeMac({ screen: null, simulatorRunning: true });
  typeIntoSimulator(legacy.mac, "QA_PASSWORD");
  assert.deepEqual(legacy.calls, [
    ["activate", simulator],
    ["keystroke", password],
  ]);
  const none = fakeMac({ screen: null });
  assert.throws(
    () => typeIntoSimulator(none.mac, "QA_PASSWORD"),
    /no simulator is open/,
  );
  assert.deepEqual(none.calls, []);
});

test("--type-field hands osascript the variable name and DeviceHub's pid, never the value", async (t) => {
  const bin = await mkdtemp(
    fileURLToPath(new URL("qa-type-bin-", scratchRoot)),
  );
  t.after(() => rm(bin, { recursive: true, force: true }));
  const record = join(bin, "osascript.json");
  await writeFile(join(bin, "pgrep"), "#!/bin/sh\necho 4242\n", {
    mode: 0o755,
  });
  await writeFile(
    join(bin, "osascript"),
    `#!${process.execPath}
const fs = require("node:fs");
const script = fs.readFileSync(0, "utf8");
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), script, email: process.env.QA_EMAIL }));
if (process.env.FAKE_OSASCRIPT_ERROR) {
  process.stderr.write(process.env.FAKE_OSASCRIPT_ERROR);
  process.exit(1);
}
`,
    { mode: 0o755 },
  );
  const run = (extra = {}) => {
    const child = spawn(process.execPath, [helper, "--type-field", "email"], {
      cwd: hermeticCwd,
      env: {
        ...process.env,
        QA_EMAIL: email,
        QA_PASSWORD: password,
        PATH: `${bin}:${process.env.PATH}`,
        ...extra,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => (output.stdout += chunk));
    child.stderr.on("data", (chunk) => (output.stderr += chunk));
    return once(child, "close").then(([code]) => ({ code, ...output }));
  };

  const typed = await run();
  assert.equal(typed.code, 0);
  assert.equal(typed.stdout.trim(), "Typed QA email.");
  const seen = JSON.parse(await readFile(record, "utf8"));
  assert.deepEqual(seen.argv, ["-l", "JavaScript", "-", "QA_EMAIL", "4242"]);
  assert.equal(seen.email, email);
  assert.ok(!seen.script.includes(email));
  assert.ok(seen.script.includes(deviceHub));
  assert.doesNotThrow(() => new Function(seen.script));

  // The script's own reason is shown without osascript's error number;
  // any other failure text is replaced, since it may echo the value.
  const reason = "DeviceHub is not the frontmost app; nothing was typed.";
  const refused = await run({
    FAKE_OSASCRIPT_ERROR: `-: execution error: Error: QA_TYPING: ${reason} (-2700)\n`,
  });
  assert.equal(refused.code, 1);
  assert.equal(refused.stderr.trim(), reason);

  const leaked = await run({
    FAKE_OSASCRIPT_ERROR: `-: execution error: ${email} ${password} (-1002)\n`,
  });
  assert.equal(leaked.code, 1);
  for (const secret of [email, password]) assert.ok(!leaked.stderr.includes(secret));
});
