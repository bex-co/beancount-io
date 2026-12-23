import { runChecks } from "../run-checks";

declare const WebAssembly: { RuntimeError: ErrorConstructor };

const healthy = async () => true;

describe("runChecks", () => {
  let printed: string;
  let ran: string[];

  async function passes() {
    ran.push("passes");
  }
  async function breaksFirst() {
    ran.push("breaksFirst");
    throw new Error("first reason");
  }
  async function breaksSecond() {
    ran.push("breaksSecond");
    throw new Error("second reason");
  }

  beforeEach(() => {
    printed = "";
    ran = [];
    jest.spyOn(console, "error").mockImplementation((...args) => {
      printed += `${args.map(String).join(" ")}\n`;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it("passes a clean run without printing a failure", async () => {
    expect(await runChecks([passes, passes], healthy)).toBe(true);
    expect(printed).toBe("");
  });

  it("runs past a failure and names every failed check at the end", async () => {
    expect(
      await runChecks([breaksFirst, passes, breaksSecond, passes], healthy),
    ).toBe(false);
    expect(ran).toEqual(["breaksFirst", "passes", "breaksSecond", "passes"]);
    const summary = printed.slice(printed.indexOf("2 of 4 checks failed"));
    expect(summary).toContain("✗ breaksFirst: Error: first reason");
    expect(summary).toContain("✗ breaksSecond: Error: second reason");
    expect(summary).not.toContain("did not run");
  });

  it.each([
    ["a WASM trap", new WebAssembly.RuntimeError("unreachable")],
    ["a stack overflow", new RangeError("Maximum call stack size exceeded")],
    [
      "a wrapped trap",
      new Error("query failed", {
        cause: new WebAssembly.RuntimeError("unreachable"),
      }),
    ],
  ])("stops after %s and counts what did not run", async (_name, error) => {
    async function traps() {
      throw error;
    }
    expect(
      await runChecks([breaksFirst, traps, passes, passes], healthy),
    ).toBe(false);
    expect(ran).toEqual(["breaksFirst"]);
    expect(printed).toContain("2 of 2 checks failed");
    expect(printed).toContain("2 checks did not run");
  });

  it("stops when a failed check hid a trap that broke the engine", async () => {
    expect(await runChecks([breaksFirst, passes], async () => false)).toBe(
      false,
    );
    expect(ran).toEqual(["breaksFirst"]);
    expect(printed).toContain("1 checks did not run");
  });
});
