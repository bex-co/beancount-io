// This file runs BEFORE the test framework is installed
// Used to mock modules that have ESM issues

jest.mock("nanoid", () => {
  // Also oidc-provider's own alphabet (lib/helpers/nanoid.js imports this same
  // named export from "nanoid") — oidc-provider and this app's own nanoid usage
  // both resolve to this one mocked module, so both must be satisfied here.
  const urlAlphabet =
    "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";

  function customAlphabet(alphabet, size) {
    return function () {
      let id = "";
      for (let i = 0; i < size; i++) {
        id += alphabet[Math.floor(Math.random() * alphabet.length)];
      }
      return id;
    };
  }

  function nanoid(size = 21) {
    let id = "";
    for (let i = 0; i < size; i++) {
      id += urlAlphabet[Math.floor(Math.random() * urlAlphabet.length)];
    }
    return id;
  }

  return {
    customAlphabet,
    nanoid,
    urlAlphabet,
  };
});

// Unit tests run as if an LLM provider were configured (ADR 0011: services
// guard on config.anthropic.apiKey / config.openai.apiKey, which
// src/config/config.ts reads from ANTHROPIC_API_KEY / OPENAI_API_KEY when it
// loads, after this file). Tests that assert the unconfigured path blank the
// config keys for their own scope and restore them.
process.env.ANTHROPIC_API_KEY ??= "test-anthropic-key";
