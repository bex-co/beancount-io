import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import { typingScript } from "./qa-simulator-typing.mjs";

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

const hubPid = 4242;
const simulatorPid = 77;
const element = (AXRole, props = {}, children = []) => {
  const made = { AXRole, AXChildren: children, ...props };
  for (const child of children) child.AXParent = made;
  return made;
};

// Runs the whole osascript program against a fake Mac. `focus` names the
// DeviceHub element that holds its keyboard focus, `button` whether the canvas
// has one to focus, and `onKey` runs after each posted key event.
function runTyping({
  text = "aZ!",
  target = "web",
  hub = true,
  simulator = false,
  focus = "canvas",
  button = true,
  fieldFocused = false,
  onKey = () => {},
} = {}) {
  const field = element("AXTextField", { AXFocused: fieldFocused });
  const screen = element("AXGroup", { AXSubrole: "iOSContentGroup" }, [field]);
  const home = element("AXButton");
  const canvas = element("AXGroup", {}, button ? [screen, home] : [screen]);
  const search = element("AXTextField", { AXSubrole: "AXSearchField" });
  const app = { AXWindows: [element("AXWindow", {}, [search, canvas])] };
  const mac = { app, canvas, search, keys: [], disturbed: [] };
  app.AXFocusedUIElement = mac[focus];
  const disturb = (what) => () => {
    mac.disturbed.push(what);
    return { activate() {}, keystroke() {} };
  };
  const $ = Object.assign((value) => value, {
    NSProcessInfo: {
      processInfo: { environment: { objectForKey: (name) => (name === "QA_PASSWORD" ? text : undefined) } },
    },
    AXUIElementCreateApplication: (pid) => (pid === hubPid && hub ? app : {}),
    AXUIElementCopyAttributeValue: (from, name, ref) => {
      const value = from[name];
      if (value === undefined) return -25212;
      ref[0] = Array.isArray(value)
        ? { count: value.length, objectAtIndex: (i) => value[i] }
        : value;
      return 0;
    },
    // DeviceHub answers focus on a canvas button by focusing the canvas.
    AXUIElementSetAttributeValue: (on, name, value) => {
      assert.deepEqual([on, name, value], [home, "AXFocused", true]);
      app.AXFocusedUIElement = canvas;
      return 0;
    },
    CFEqual: (one, other) => one === other,
    kCGEventSourceStatePrivate: -1,
    kCGEventFlagMaskShift: 0x20000,
    CGEventSourceCreate: (state) => state,
    CGEventCreateKeyboardEvent: (_, code, down) => ({ code, down }),
    CGEventSetFlags: (event, flags) => (event.shift = flags === 0x20000),
    CGEventPostToPid: (pid, event) => {
      mac.keys.push([pid, event.code, event.down ? "down" : "up", event.shift]);
      onKey(mac);
    },
    CGEventPost: disturb("session event"),
    CGEventCreateMouseEvent: disturb("mouse event"),
  });
  try {
    vm.runInNewContext(`${typingScript}run(argv)`, {
      $,
      ObjC: { import() {}, bindFunction() {}, unwrap: (value) => value },
      Ref: () => [],
      delay() {},
      Application: disturb("Application()"),
      argv: ["QA_PASSWORD", String(hubPid), simulator ? String(simulatorPid) : "", target],
    });
  } catch (error) {
    mac.error = String(error);
  }
  assert.deepEqual(mac.disturbed, [], "typing must leave the Mac's front app and pointer alone");
  return mac;
}

const typedKeys = (pid) => [
  [pid, 0, "down", false],
  [pid, 0, "up", false],
  [pid, 56, "down", true],
  [pid, 6, "down", true],
  [pid, 6, "up", true],
  [pid, 56, "up", false],
  [pid, 56, "down", true],
  [pid, 18, "down", true],
  [pid, 18, "up", true],
  [pid, 56, "up", false],
];

test("typing posts keys to DeviceHub's process and disturbs nothing else on the Mac", () => {
  for (const focus of ["canvas", "search"]) {
    const mac = runTyping({ focus });
    assert.equal(mac.error, undefined);
    assert.deepEqual(mac.keys, typedKeys(hubPid));
  }
  // A US keyboard row by row, with the key codes macOS gives those keys.
  const codes = [
    50, 18, 19, 20, 21, 23, 22, 26, 28, 25, 29, 27, 24, 12, 13, 14, 15, 17, 16, 32, 34, 31, 35, 33,
    30, 42, 0, 1, 2, 3, 5, 4, 38, 40, 37, 41, 39, 6, 7, 8, 9, 11, 45, 46, 43, 47, 44, 49,
  ];
  for (const [text, shift] of [
    ["`1234567890-=qwertyuiop[]\\asdfghjkl;'zxcvbnm,./ ", false],
    ['~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"ZXCVBNM<>?', true],
  ]) {
    const presses = runTyping({ text }).keys.filter(([, code, way]) => way === "down" && code !== 56);
    assert.deepEqual(
      presses,
      codes.slice(0, text.length).map((code) => [hubPid, code, "down", shift]),
    );
  }
});

test("typing refuses, without a key or the value, when the keys would miss the device", () => {
  for (const [options, reason] of [
    [{ hub: false }, /no simulator is open/],
    [{ focus: "search", button: false }, /keyboard focus is outside the device/],
    [{ target: "native" }, /no field in the app has keyboard focus/],
    [{ text: "" }, /QA_PASSWORD is empty/],
    [{ text: "caf\u00e9" }, /not on a US keyboard/],
  ]) {
    const mac = runTyping(options);
    assert.match(mac.error, reason);
    assert.deepEqual(mac.keys, []);
    if (options.text) assert.ok(!mac.error.includes(options.text));
  }
  assert.equal(runTyping({ target: "native", fieldFocused: true }).error, undefined);
});

test("typing stops when DeviceHub's keyboard focus leaves the device part-way", () => {
  const mac = runTyping({
    onKey: ({ app, search, keys }) => {
      if (keys.length === 2) app.AXFocusedUIElement = search;
    },
  });
  assert.match(mac.error, /stopped part-way/);
  assert.deepEqual(mac.keys, typedKeys(hubPid).slice(0, 2));
});

test("without a DeviceHub device, keys go to a running Simulator.app's process", () => {
  const mac = runTyping({ hub: false, simulator: true });
  assert.equal(mac.error, undefined);
  assert.deepEqual(mac.keys, typedKeys(simulatorPid));
});

test("--type-field and --type-text hand osascript a variable name and pids, never the value", async (t) => {
  const bin = await mkdtemp(
    fileURLToPath(new URL("qa-type-bin-", scratchRoot)),
  );
  t.after(() => rm(bin, { recursive: true, force: true }));
  const record = join(bin, "osascript.json");
  await writeFile(join(bin, "pgrep"), `#!/bin/sh\n[ "$2" = DeviceHub ] && echo ${hubPid}\n`, {
    mode: 0o755,
  });
  await writeFile(
    join(bin, "osascript"),
    `#!${process.execPath}
const fs = require("node:fs");
const script = fs.readFileSync(0, "utf8");
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), script, email: process.env.QA_EMAIL, text: process.env.QA_TEXT }));
if (process.env.FAKE_OSASCRIPT_ERROR) {
  process.stderr.write(process.env.FAKE_OSASCRIPT_ERROR);
  process.exit(1);
}
`,
    { mode: 0o755 },
  );
  const run = (extra = {}, args = ["--type-field", "email"]) => {
    const child = spawn(process.execPath, [helper, ...args], {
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
  assert.deepEqual(seen.argv, ["-l", "JavaScript", "-", "QA_EMAIL", String(hubPid), "", "web"]);
  assert.equal(seen.email, email);
  assert.ok(!seen.script.includes(email));
  assert.equal(seen.script, typingScript);

  // Ordinary text needs no account, and must land in a focused field of the app.
  const ordinary = await run({ QA_EMAIL: "", QA_PASSWORD: "" }, ["--type-text", "sushi 40"]);
  assert.equal(ordinary.code, 0);
  const text = JSON.parse(await readFile(record, "utf8"));
  assert.deepEqual(text.argv, ["-l", "JavaScript", "-", "QA_TEXT", String(hubPid), "", "native"]);
  assert.equal(text.text, "sushi 40");

  // The script's own reason is shown without osascript's error number;
  // any other failure text is replaced, since it may echo the value.
  const reason = "no simulator is open; nothing was typed.";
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
