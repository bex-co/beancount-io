// @vitest-environment node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findMissingLinkedAssets } from "../check-linked-assets.mjs";

const script = path.resolve(__dirname, "../check-linked-assets.mjs");

let output: string;

function writeFile(relative: string, content: string) {
  const file = path.join(output, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// A build's .output: the server's root route links its own compile of
// src/style.css; only the client's files are under public/lgassets.
function writeBuild({
  serverStylesheet,
  clientStylesheet,
}: {
  serverStylesheet: string;
  clientStylesheet: string;
}) {
  writeFile(
    "server/_ssr/router-abc.mjs",
    `const appCss = "/lgassets/${serverStylesheet}";\nconst entry = "/lgassets/main-abc.js";\n`,
  );
  writeFile("server/index.mjs", 'export const prefix = "/lgassets/";\n');
  writeFile("public/lgassets/main-abc.js", "");
  writeFile(`public/lgassets/${clientStylesheet}`, "body{margin:0}");
}

function runCheck() {
  return spawnSync(process.execPath, [script, output], { encoding: "utf8" });
}

beforeEach(() => {
  output = fs.mkdtempSync(path.join(os.tmpdir(), "linked-assets-"));
});

afterEach(() => {
  fs.rmSync(output, { recursive: true, force: true });
});

describe("check-linked-assets (runs after vite build)", () => {
  it("passes a build whose server links the stylesheet the client emitted", () => {
    writeBuild({
      serverStylesheet: "style-Bbli7D4Y.css",
      clientStylesheet: "style-Bbli7D4Y.css",
    });

    expect(findMissingLinkedAssets(output)).toEqual({
      missing: new Map(),
      emittedStylesheets: ["style-Bbli7D4Y.css"],
    });
    const result = runCheck();
    expect(result.status).toBe(0);
  });

  it("fails the build when the server links a stylesheet the client never emitted (w5/1467)", () => {
    writeBuild({
      serverStylesheet: "style-C2WHITYJ.css",
      clientStylesheet: "style-Bbli7D4Y.css",
    });

    expect(findMissingLinkedAssets(output)).toEqual({
      missing: new Map([
        ["/lgassets/style-C2WHITYJ.css", [path.join("_ssr", "router-abc.mjs")]],
      ]),
      emittedStylesheets: ["style-Bbli7D4Y.css"],
    });
    const result = runCheck();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("/lgassets/style-C2WHITYJ.css");
    expect(result.stderr).toContain("style-Bbli7D4Y.css");
  });

  it("refuses to pass a build in which it finds no linked stylesheet", () => {
    writeFile("server/index.mjs", "export {};\n");
    writeFile("public/lgassets/main-abc.js", "");

    expect(() => findMissingLinkedAssets(output)).toThrow(
      /names no stylesheet/,
    );
    expect(runCheck().status).not.toBe(0);
  });

  it("refuses to pass when there is no build output", () => {
    expect(() => findMissingLinkedAssets(output)).toThrow(
      /No server and client build/,
    );
    expect(runCheck().status).not.toBe(0);
  });
});
