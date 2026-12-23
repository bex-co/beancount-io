import * as fs from "fs";
import * as path from "path";

const root = process.cwd();
const packageMetadata = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
) as {
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
};

describe("TypeScript script launchers", () => {
  it("locks tsx to one exact version", () => {
    const version = packageMetadata.devDependencies.tsx ?? "";
    expect(/^\d+\.\d+\.\d+$/.test(version)).toBe(true);
  });

  it("runs the installed tsx, not npx", () => {
    // build-screenshots.sh is hashed into the staging receipt
    // (`storeInputDigest`), so editing it would invalidate the current one.
    const shellScripts = fs
      .readdirSync(path.join(root, "scripts"))
      .filter((file) => file.endsWith(".sh") && file !== "build-screenshots.sh")
      .map((file) => [
        `scripts/${file}`,
        fs.readFileSync(path.join(root, "scripts", file), "utf8"),
      ]);
    const launchers = [
      ...Object.entries(packageMetadata.scripts),
      ...shellScripts,
    ].filter(([, command]) => /\btsx \.\//.test(command));

    expect(launchers.length > 0).toBe(true);
    expect(
      launchers
        .filter(([, command]) => /\bnpx\b.*\btsx\b/.test(command))
        .map(([name]) => name),
    ).toEqual([]);
  });
});

describe("Release scripts", () => {
  const releasePaths = [
    "deploy.sh",
    "../.github/workflows/deploy.yml",
    "../.github/workflows/mobile-hotfix.yml",
  ].map((file) => [file, fs.readFileSync(path.join(root, file), "utf8")]);

  it("locks eas-cli to one exact version", () => {
    const version = packageMetadata.devDependencies["eas-cli"] ?? "";
    expect(/^\d+\.\d+\.\d+$/.test(version)).toBe(true);
  });

  it("runs the installed eas-cli, not a downloaded one", () => {
    for (const [file, source] of releasePaths) {
      const commands = source
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      const launchers = [
        ...commands.matchAll(/^\s*(.*\S)\s+(?:update|build)(?::[\w-]+)? --/gm),
      ].map(([, launcher]) => `${file}: ${launcher}`);

      expect(launchers.length > 0).toBe(true);
      expect(
        launchers.filter(
          (launcher) => launcher !== `${file}: ./node_modules/.bin/eas`,
        ),
      ).toEqual([]);
      expect(/\beas-cli\b/.test(commands)).toBe(false);
    }
  });

  it("installs from the lockfile before releasing", () => {
    for (const [, source] of releasePaths) {
      const install = source.search(/^.*\byarn install --frozen-lockfile$/m);
      expect(install >= 0).toBe(true);
      expect(install < source.indexOf("./node_modules/.bin/eas")).toBe(true);
    }
  });
});
