#!/usr/bin/env node
/**
 * How long ledger pages take to accept a click on a phone-class connection
 * (see docs/performance-interactive.md). Node built-ins only: it launches an
 * installed Chrome and drives it over the DevTools Protocol.
 *
 * Serves the production build in `.output` the way production does for this
 * purpose — HTTP/2 and gzip, through a local TLS proxy with a throwaway
 * self-signed certificate — with SSR and browser GraphQL answered by
 * `perf-fixture-api.mjs` in replay mode. Each run opens a route in a fresh
 * browser context under Fast 3G (562.5 ms, 180 KB/s down) and 4× CPU
 * slowdown, and records when each named control is drawn and when it can act
 * (React handler attached, readiness gate open). It prints per-control
 * medians and the gzip JavaScript downloaded before the last control could
 * act.
 *
 *   yarn perf:interactive --record      # once: record the public example ledger
 *   yarn perf:interactive [--runs 3] [--routes overview,files]
 *     [--viewport 1440x1000] [--http1] [--resources] [--trace tmp/perf/traces]
 *     [--out tmp/perf/interactive.json]
 *
 * --record fetches anonymous, read-only public-ledger responses from the
 * upstream API through the fixture; every other run talks to localhost only
 * (Chrome resolves no other host). --http1 skips the proxy and serves the
 * build directly over HTTP/1.1, uncompressed, to show what the local server's
 * six-connection queue costs.
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync, createGzip, constants as zlibConstants } from "node:zlib";
import { writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname } from "node:path";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map((arg, index, all) =>
      arg.startsWith("--")
        ? [
            arg.slice(2),
            all[index + 1] && !all[index + 1].startsWith("--")
              ? all[index + 1]
              : "true",
          ]
        : null,
    )
    .filter(Boolean),
);

const output = resolve(args.output ?? ".output");
const store = resolve(args.store ?? "tmp/perf/fixtures.json");
const runs = Number(args.runs ?? 3);
const record = args.record === "true";
const http1 = args.http1 === "true";
const baseDelayMs = Number(args["base-delay-ms"] ?? 400);
const [width, height] = String(args.viewport ?? "1440x1000")
  .split("x")
  .map(Number);
const timeoutMs = Number(args["timeout-ms"] ?? 90_000);
const traceDir = args.trace ? resolve(args.trace) : null;

// Chrome DevTools' "Fast 3G" preset and "4× slowdown".
const NETWORK = {
  offline: false,
  latency: 562.5,
  downloadThroughput: 180_000,
  uploadThroughput: 84_375,
};
const CPU_RATE = 4;

/**
 * The controls w5/1438 found ignoring clicks. `label` matches aria-label,
 * `labelSuffix` its end, `text` the element's whole text. A phone draws no
 * sidebar before hydration, and the signed-out header has none of these, so
 * `phoneControls` lists what is drawn below 768px wide.
 */
const ROUTES = {
  overview: {
    path: "/ledger/open_ledger/example",
    signedIn: false,
    phoneControls: [],
    controls: [
      { name: "Search accounts...", label: "Search accounts..." },
      // The group's disclosure; its name beside it is a link.
      { name: "Reports", label: "Reports" },
      { name: "Collapse sidebar", text: "Collapse sidebar" },
    ],
  },
  files: {
    path: "/ledger/open_ledger/example/files/tree/main",
    signedIn: true,
    phoneControls: [
      { name: "Help and support", label: "Help and support" },
      // The account menu, which becomes a Settings link once a phone hydrates.
      { name: "User menu", label: ["User menu", "Settings"] },
    ],
    controls: [
      { name: "Help and support", label: "Help and support" },
      { name: "Import", label: "Import" },
      { name: "User menu", label: "User menu" },
      { name: "Ledger switcher", labelSuffix: "— switch ledger" },
    ],
  },
};
const routeNames = String(args.routes ?? "overview,files").split(",");
for (const name of routeNames)
  if (!ROUTES[name]) throw new Error(`Unknown route ${name}`);

if (!existsSync(join(output, "server/index.mjs")))
  throw new Error(`No production build in ${output}; run yarn build first`);
if (!record && !existsSync(store))
  throw new Error(
    `No recorded fixture at ${store}; run yarn perf:interactive --record once`,
  );

const children = new Set();
const cleanups = [];
async function cleanup() {
  for (const child of children) child.kill("SIGTERM");
  for (const fn of cleanups.splice(0).reverse()) await fn();
}
process.on("SIGINT", () => cleanup().then(() => process.exit(130)));

function freePort() {
  return new Promise((done, fail) => {
    const server = net.createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

function start(command, argv, env, ready) {
  const child = spawn(command, argv, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  let log = "";
  child.stdout.on("data", (data) => (log += data));
  child.stderr.on("data", (data) => (log += data));
  child.once("exit", () => children.delete(child));
  return ready().then(
    () => child,
    (error) => {
      child.kill("SIGTERM");
      throw new Error(`${error.message}\n${log.slice(-2000)}`);
    },
  );
}

async function waitFor(check, what, ms = 30_000) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      // not yet
    }
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

const listening = (port) => () =>
  new Promise((done) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });

async function startFixture(signedIn) {
  const port = await freePort();
  const argv = [
    "scripts/perf-fixture-api.mjs",
    "--port",
    String(port),
    "--store",
    store,
    "--base-delay-ms",
    String(record ? 0 : baseDelayMs),
  ];
  if (record) argv.push("--record");
  if (signedIn) argv.push("--synthetic-owner");
  const child = await start(process.execPath, argv, {}, () =>
    waitFor(listening(port), "the fixture API"),
  );
  return { port, child };
}

async function startServer(fixturePort) {
  const port = await freePort();
  const child = await start(
    process.execPath,
    [join(output, "server/index.mjs")],
    {
      PORT: String(port),
      HOST: "127.0.0.1",
      NODE_ENV: "production",
      SSR_API_URL: `http://127.0.0.1:${fixturePort}/api-gateway/`,
    },
    () => waitFor(listening(port), "the dashboard server"),
  );
  return { port, child };
}

/** Production terminates TLS and serves HTTP/2 with compression; so does this. */
async function startProxy() {
  const dir = mkdtempSync(join(tmpdir(), "perf-interactive-cert-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
    ],
    { stdio: "ignore" },
  );
  const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const assetCache = new Map();
  const upstream = { server: 0, fixture: 0 };
  const hopByHop = [
    "connection",
    "keep-alive",
    "transfer-encoding",
    "proxy-connection",
    "upgrade",
    "http2-settings",
  ];
  const server = http2.createSecureServer(
    {
      key: readFileSync(join(dir, "key.pem")),
      cert: readFileSync(join(dir, "cert.pem")),
      allowHTTP1: true,
    },
    (req, res) => {
      const port = req.url.startsWith("/api-gateway/")
        ? upstream.fixture
        : upstream.server;
      const headers = Object.fromEntries(
        Object.entries(req.headers).filter(
          ([name]) =>
            !name.startsWith(":") &&
            name !== "accept-encoding" &&
            !hopByHop.includes(name),
        ),
      );
      headers.host = req.headers[":authority"] ?? req.headers.host;
      const forward = http.request(
        {
          host: "127.0.0.1",
          port,
          method: req.method,
          path: req.url,
          headers,
          agent,
        },
        (up) => {
          const out = { ...up.headers };
          for (const name of hopByHop) delete out[name];
          const compress =
            /gzip/.test(req.headers["accept-encoding"] ?? "") &&
            /javascript|css|html|json|svg|text\//.test(
              up.headers["content-type"] ?? "",
            ) &&
            !up.headers["content-encoding"] &&
            req.method !== "HEAD" &&
            up.statusCode === 200;
          if (!compress) {
            res.writeHead(up.statusCode, out);
            up.pipe(res);
            return;
          }
          delete out["content-length"];
          out["content-encoding"] = "gzip";
          if (req.url.startsWith("/lgassets/")) {
            // Hashed and immutable: compress once, at the level the budget uses.
            const chunks = [];
            up.on("data", (chunk) => chunks.push(chunk));
            up.on("end", () => {
              let body = assetCache.get(req.url);
              if (!body) {
                body = gzipSync(Buffer.concat(chunks), { level: 9 });
                assetCache.set(req.url, body);
              }
              out["content-length"] = String(body.length);
              res.writeHead(up.statusCode, out);
              res.end(body);
            });
            return;
          }
          // Streamed SSR HTML keeps streaming.
          res.writeHead(up.statusCode, out);
          up.pipe(
            createGzip({ level: 6, flush: zlibConstants.Z_SYNC_FLUSH }),
          ).pipe(res);
        },
      );
      forward.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(forward);
    },
  );
  const port = await freePort();
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  cleanups.push(
    () =>
      new Promise((done) => {
        agent.destroy();
        server.close(() => done());
        for (const session of sessions) session.destroy();
      }),
  );
  const sessions = new Set();
  server.on("session", (session) => {
    sessions.add(session);
    session.once("close", () => sessions.delete(session));
  });
  return { port, upstream };
}

function findChrome() {
  const candidates = [
    args.chrome,
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ...[
      "google-chrome",
      "google-chrome-stable",
      "chromium",
      "chromium-browser",
    ].flatMap((name) =>
      (process.env.PATH ?? "").split(":").map((dir) => join(dir, name)),
    ),
  ].filter(Boolean);
  const found = candidates.find((path) => existsSync(path));
  if (!found)
    throw new Error("No Chrome found; pass --chrome or set CHROME_PATH");
  return found;
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const call = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error)
          call?.fail(new Error(`${call.method}: ${message.error.message}`));
        else call?.done(message.result);
        return;
      }
      for (const listener of this.listeners) listener(message);
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((done, fail) =>
      this.pending.set(id, { done, fail, method }),
    );
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

async function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), "perf-interactive-chrome-"));
  const child = spawn(
    findChrome(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--ignore-certificate-errors",
      // Nothing but this machine: an unexpected request fails instead of
      // reaching the internet.
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  children.add(child);
  cleanups.push(async () => {
    child.kill("SIGTERM");
    await new Promise((done) => setTimeout(done, 300));
    rmSync(profile, { recursive: true, force: true });
  });
  const portFile = join(profile, "DevToolsActivePort");
  await waitFor(() => existsSync(portFile), "Chrome to start");
  const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  return new Cdp(socket);
}

/** Runs in the page before its own scripts. */
function probe(controls) {
  if (window.top !== window) return;
  performance.setResourceTimingBufferSize(10_000);
  const state = controls.map((control) => ({
    name: control.name,
    drawn: null,
    ready: null,
  }));
  window.__perfInteractiveState = state;
  const matches = (element, control) => {
    const label = element.getAttribute("aria-label");
    if (control.label != null) return [control.label].flat().includes(label);
    if (control.labelSuffix != null)
      return label?.endsWith(control.labelSuffix) ?? false;
    return element.textContent.trim() === control.text;
  };
  const find = (control) =>
    [
      ...document.querySelectorAll(
        'button,[role="button"],[role="combobox"],a',
      ),
    ].find((element) => matches(element, control));
  // React keeps a hydrated element's props on the node; the control can act
  // once one of them handles an event and its readiness gate has opened.
  const canAct = (element) => {
    if (element.disabled || element.getAttribute("aria-disabled") === "true")
      return false;
    for (const key of Object.keys(element)) {
      if (!key.startsWith("__reactProps$")) continue;
      return Object.entries(element[key]).some(
        ([name, value]) => name.startsWith("on") && typeof value === "function",
      );
    }
    return false;
  };
  const timer = setInterval(() => {
    const now = performance.now();
    state.forEach((entry, index) => {
      if (entry.ready != null) return;
      const element = find(controls[index]);
      if (!element) return;
      const box = element.getBoundingClientRect();
      if (entry.drawn == null && box.width > 0 && box.height > 0)
        entry.drawn = now;
      if (canAct(element)) {
        entry.ready = now;
        entry.drawn ??= now;
      }
    });
    if (state.every((entry) => entry.ready != null)) {
      clearInterval(timer);
      window.__perfInteractiveDone(JSON.stringify(state));
    }
  }, 50);
}

function collect() {
  const navigation = performance.getEntriesByType("navigation")[0];
  return JSON.stringify({
    navigation: {
      responseStart: navigation.responseStart,
      responseEnd: navigation.responseEnd,
      domInteractive: navigation.domInteractive,
      protocol: navigation.nextHopProtocol,
    },
    resources: performance.getEntriesByType("resource").map((entry) => ({
      name: entry.name,
      fetchStart: entry.fetchStart,
      responseEnd: entry.responseEnd,
      encodedBodySize: entry.encodedBodySize,
      protocol: entry.nextHopProtocol,
    })),
  });
}

async function measure(cdp, url, route, apiOrigin, appOrigin, throttle) {
  const { browserContextId } = await cdp.send("Target.createBrowserContext", {
    disposeOnDetach: true,
  });
  const { targetId } = await cdp.send("Target.createTarget", {
    url: "about:blank",
    browserContextId,
  });
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params) => cdp.send(method, params, sessionId);
  let finish;
  const finished = new Promise((done) => (finish = done));
  let lastApiAt = Date.now();
  const problems = [];
  const off = cdp.on((message) => {
    if (message.sessionId !== sessionId) return;
    if (
      message.method === "Runtime.consoleAPICalled" &&
      ["error", "warning", "assert"].includes(message.params.type)
    )
      problems.push(
        message.params.args
          .map((arg) => arg.value ?? arg.description ?? "")
          .join(" ")
          .slice(0, 500),
      );
    if (message.method === "Runtime.exceptionThrown")
      problems.push(
        (
          message.params.exceptionDetails.exception?.description ??
          message.params.exceptionDetails.text
        ).slice(0, 500),
      );
    if (
      message.method === "Runtime.bindingCalled" &&
      message.params.name === "__perfInteractiveDone"
    )
      finish(JSON.parse(message.params.payload));
    if (message.method === "Fetch.requestPaused") {
      // The build calls the API origin it was built for; answer it here.
      lastApiAt = Date.now();
      const original = new URL(message.params.request.url);
      void send("Fetch.continueRequest", {
        requestId: message.params.requestId,
        url: `${appOrigin}${original.pathname}${original.search}`,
      }).catch(() => {});
    }
  });
  try {
    await send("Page.enable");
    await send("Network.enable");
    await send("Performance.enable");
    await send("Runtime.enable");
    if (apiOrigin && apiOrigin !== appOrigin)
      await send("Fetch.enable", {
        patterns: [{ urlPattern: `${apiOrigin}/*`, requestStage: "Request" }],
      });
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
    if (throttle) {
      await send("Network.emulateNetworkConditions", NETWORK);
      await send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
    }
    await send("Runtime.addBinding", { name: "__perfInteractiveDone" });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(${probe})(${JSON.stringify(route.controls)})`,
    });
    const trace = traceDir && throttle ? [] : null;
    let traced;
    if (trace) {
      traced = new Promise((done) => {
        const stop = cdp.on((message) => {
          if (message.sessionId !== sessionId) return;
          if (message.method === "Tracing.dataCollected")
            trace.push(...message.params.value);
          if (message.method === "Tracing.tracingComplete") {
            stop();
            done();
          }
        });
      });
      await send("Tracing.start", {
        transferMode: "ReportEvents",
        traceConfig: {
          includedCategories: [
            "devtools.timeline",
            "disabled-by-default-devtools.timeline",
            "v8.execute",
            "blink.user_timing",
            "loading",
          ],
        },
      });
    }
    await send("Page.navigate", { url });
    const controls = await Promise.race([
      finished,
      new Promise((done) => setTimeout(() => done(null), timeoutMs)),
    ]);
    if (!controls) {
      const { result } = await send("Runtime.evaluate", {
        expression: "JSON.stringify(window.__perfInteractiveState)",
        returnByValue: true,
      });
      throw new Error(`Timed out on ${url}: ${result.value}`);
    }
    if (trace) {
      await send("Tracing.end");
      await traced;
      await mkdir(traceDir, { recursive: true });
      await writeFile(
        join(traceDir, `${route.name}-${Date.now()}.json`),
        JSON.stringify({ traceEvents: trace, controls }),
      );
    }
    const { metrics } = await send("Performance.getMetrics");
    const { result } = await send("Runtime.evaluate", {
      expression: `(${collect})()`,
      returnByValue: true,
    });
    if (record) {
      // Let post-hydration queries reach the recording fixture.
      await waitFor(
        () => Date.now() - lastApiAt > 3_000,
        "browser requests to settle",
        60_000,
      );
    }
    return {
      controls,
      problems,
      metrics: Object.fromEntries(
        metrics.map(({ name, value }) => [name, value]),
      ),
      ...JSON.parse(result.value),
    };
  } finally {
    off();
    await cdp
      .send("Target.disposeBrowserContext", { browserContextId })
      .catch(() => {});
  }
}

function summarize(run) {
  const ready = Math.max(...run.controls.map((control) => control.ready));
  const scripts = run.resources.filter((entry) =>
    /\.m?js$/.test(new URL(entry.name).pathname),
  );
  const before = scripts.filter((entry) => entry.responseEnd <= ready);
  return {
    controls: run.controls,
    lastReadyMs: ready,
    documentWaitMs: run.navigation.responseStart,
    documentProtocol: run.navigation.protocol,
    jsRequestsBeforeReady: before.length,
    jsGzipBytesBeforeReady: before.reduce(
      (sum, entry) => sum + entry.encodedBodySize,
      0,
    ),
    jsFirstStartMs: Math.min(...before.map((entry) => entry.fetchStart)),
    jsLastEndMs: Math.max(...before.map((entry) => entry.responseEnd)),
    problems: run.problems,
    mainThreadMs: Math.round((run.metrics.TaskDuration ?? 0) * 1000),
    scriptMs: Math.round((run.metrics.ScriptDuration ?? 0) * 1000),
    ...(args.resources === "true" && {
      resources: run.resources.map((entry) => ({
        file: new URL(entry.name).pathname,
        startMs: Math.round(entry.fetchStart),
        endMs: Math.round(entry.responseEnd),
        gzipBytes: entry.encodedBodySize,
      })),
    }),
  };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value) => Math.round(value);

/** The API origin the client build was compiled against (VITE_API_URL). */
async function builtApiOrigin() {
  const dir = join(output, "public/lgassets");
  for (const file of await readdir(dir)) {
    if (!file.endsWith(".js")) continue;
    const match = /["'`](https?:\/\/[^"'`/]+)\/api-gateway\/?["'`]/.exec(
      readFileSync(join(dir, file), "utf8"),
    );
    if (match) return match[1];
  }
  return null;
}

async function main() {
  await mkdir(dirname(store), { recursive: true });
  const apiOrigin = await builtApiOrigin();
  const cdp = await launchChrome();
  const proxy = http1 ? null : await startProxy();
  const report = {
    build: output,
    settings: {
      network: "Fast 3G (562.5 ms, 180,000 B/s down, 84,375 B/s up)",
      cpuSlowdown: CPU_RATE,
      viewport: `${width}x${height}`,
      fixtureDelayMs: baseDelayMs,
      transport: http1 ? "HTTP/1.1, uncompressed" : "HTTP/2, gzip",
      runs,
    },
    routes: {},
  };
  for (const name of routeNames) {
    const route = {
      name,
      ...ROUTES[name],
      controls:
        width < 768 ? ROUTES[name].phoneControls : ROUTES[name].controls,
    };
    if (!route.controls.length) continue;
    const fixture = await startFixture(route.signedIn);
    const server = await startServer(fixture.port);
    let appOrigin = `http://localhost:${server.port}`;
    if (proxy) {
      proxy.upstream.server = server.port;
      proxy.upstream.fixture = fixture.port;
      appOrigin = `https://localhost:${proxy.port}`;
    }
    const url = `${appOrigin}${route.path}`;
    const apiTarget = http1 ? `http://localhost:${fixture.port}` : appOrigin;
    const go = (throttle) =>
      measure(cdp, url, route, apiOrigin, apiTarget, throttle);
    try {
      // One unthrottled load warms the server (and, with --record, records).
      await go(false);
      if (record) continue;
      const results = [];
      for (let index = 0; index < runs; index++)
        results.push(summarize(await go(true)));
      const controls = route.controls.map(({ name: control }, index) => {
        const drawn = results.map((run) => run.controls[index].drawn);
        const ready = results.map((run) => run.controls[index].ready);
        return {
          control,
          drawnMs: round(median(drawn)),
          readyMs: round(median(ready)),
          readyRangeMs: [round(Math.min(...ready)), round(Math.max(...ready))],
        };
      });
      const pick = (key) => round(median(results.map((run) => run[key])));
      report.routes[name] = {
        path: route.path,
        signedIn: route.signedIn,
        controls,
        lastReadyMs: pick("lastReadyMs"),
        jsGzipBytesBeforeReady: pick("jsGzipBytesBeforeReady"),
        jsRequestsBeforeReady: pick("jsRequestsBeforeReady"),
        documentWaitMs: pick("documentWaitMs"),
        jsFirstStartMs: pick("jsFirstStartMs"),
        jsLastEndMs: pick("jsLastEndMs"),
        mainThreadMs: pick("mainThreadMs"),
        scriptMs: pick("scriptMs"),
        runs: results.map(({ controls: _controls, ...run }) => ({
          ...run,
          controls: Object.fromEntries(
            _controls.map((control) => [
              control.name,
              { drawnMs: round(control.drawn), readyMs: round(control.ready) },
            ]),
          ),
          lastReadyMs: round(run.lastReadyMs),
          documentWaitMs: round(run.documentWaitMs),
          jsFirstStartMs: round(run.jsFirstStartMs),
          jsLastEndMs: round(run.jsLastEndMs),
        })),
      };
    } finally {
      fixture.child.kill("SIGTERM");
      server.child.kill("SIGTERM");
    }
  }
  const text = JSON.stringify(record ? { recorded: store } : report, null, 2);
  if (args.out) {
    await mkdir(dirname(resolve(args.out)), { recursive: true });
    await writeFile(resolve(args.out), `${text}\n`);
  }
  console.log(text);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await cleanup();
}
