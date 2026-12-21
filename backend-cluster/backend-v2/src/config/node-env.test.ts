import { isNodeEnvProduction } from "./node-env";

describe("isNodeEnvProduction", () => {
  it("is true only for NODE_ENV=production exactly", () => {
    expect(isNodeEnvProduction({ NODE_ENV: "production" })).toBe(true);
  });

  it.each([undefined, "", "development", "test", "staging", "Production"])(
    "is false for NODE_ENV=%p, so an unset NODE_ENV is not production",
    (nodeEnv) => {
      expect(isNodeEnvProduction({ NODE_ENV: nodeEnv })).toBe(false);
    },
  );

  it("reads process.env by default", () => {
    const original = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      expect(isNodeEnvProduction()).toBe(true);
      delete process.env.NODE_ENV;
      expect(isNodeEnvProduction()).toBe(false);
    } finally {
      if (original === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original;
    }
  });
});
