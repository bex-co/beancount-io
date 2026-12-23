import * as fs from "fs";
import * as path from "path";

const read = (file: string): string =>
  fs.readFileSync(path.join(process.cwd(), file), "utf8");

const hotfix = read("../.github/workflows/mobile-hotfix.yml");

describe("Over-the-air updates", () => {
  it("gives production builds the channel hotfixes publish to", () => {
    const { build } = JSON.parse(read("eas.json")) as {
      build: { production: { channel?: string } };
    };
    expect(build.production.channel).toBe("production");

    const channels = [...hotfix.matchAll(/--channel (\S+)/g)].map(
      ([, channel]) => channel,
    );
    expect(channels).toEqual(["production", "production"]);
  });

  it("publishes only from the reviewed hotfix workflow", () => {
    for (const file of ["deploy.sh", "../.github/workflows/deploy.yml"]) {
      expect(/\beas update\b/.test(read(file))).toBe(false);
    }
    expect(/^ {4}environment: production$/m.test(hotfix)).toBe(true);
  });

  it("checks native inputs and runs the tests before publishing", () => {
    const steps = [
      "name: Require unchanged native inputs",
      "yarn test",
      "/eas update ",
    ].map((step) => hotfix.indexOf(step));
    expect(steps.every((index) => index >= 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it("passes dispatch inputs to scripts only through env", () => {
    const uses = hotfix
      .split("\n")
      .filter((line) => /\$\{\{.*\binputs\./.test(line));
    expect(uses.length > 0).toBe(true);
    expect(
      uses.filter(
        (line) => !/^ {10}[A-Z_]+: \$\{\{ inputs\.\w+ \}\}$/.test(line),
      ),
    ).toEqual([]);
  });
});
