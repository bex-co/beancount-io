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
