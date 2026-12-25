import * as fs from "fs";
import * as path from "path";

// CI rebuilds the store artwork only when a path listed in `ci.yml` changed
// since the last green run. A file the scripts read and the list misses would
// let broken artwork through, so the list is compared with what they import.
const root = process.cwd();
const workflow = fs.readFileSync(
  path.join(root, "../.github/workflows/ci.yml"),
  "utf8",
);
const listed = (workflow.split("ci-full-needed.py ci.yml")[1] ?? "")
  .split("| tee")[0]
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.startsWith("mobile/"))
  .map((line) => line.slice("mobile/".length));

const isListed = (file: string): boolean =>
  listed.some((entry) => file === entry || file.startsWith(`${entry}/`));

function importsOf(file: string, seen: Set<string>): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const text = fs.readFileSync(path.join(root, file), "utf8");
  for (const [, target] of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const base = path.join(path.dirname(file), target);
    const found = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(
      (candidate) => fs.existsSync(path.join(root, candidate)),
    );
    if (!found) throw new Error(`${file} imports ${target}: no such file`);
    importsOf(found, seen);
  }
  return seen;
}

describe("store artwork inputs in ci.yml", () => {
  it("cover every module the store scripts import", () => {
    const modules = new Set<string>();
    for (const entry of [
      "build-screenshots",
      "validate-screenshots",
      "validate-store-metadata",
    ]) {
      importsOf(`src/scripts/${entry}.ts`, modules);
    }
    expect(modules.has("src/common/plural.ts")).toBe(true);
    expect([...modules].filter((file) => !isListed(file))).toEqual([]);
  });

  it("cover the pictures and manifests the store scripts read", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, "metadata/screenshots.json"), "utf8"),
    ) as { stories: Array<{ source: string }> };
    const files = [
      ...manifest.stories.map((story) => story.source),
      "src/assets/images/icon.png",
      "metadata/screenshots.json",
      "package.json",
      "app.json",
      "yarn.lock",
    ];
    expect(files.filter((file) => !isListed(file))).toEqual([]);
  });

  it("name only paths that exist", () => {
    expect(listed.length > 0).toBe(true);
    expect(
      listed.filter((entry) => !fs.existsSync(path.join(root, entry))),
    ).toEqual([]);
  });
});
