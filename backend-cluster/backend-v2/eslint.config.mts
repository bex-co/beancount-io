import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import { defineConfig } from "eslint/config";
import { requireGraphqlAccessDecorator } from "./scripts/eslint-rules/require-graphql-access-decorator";

export default defineConfig([
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts}"],
    plugins: { js },
    extends: ["js/recommended"],
    languageOptions: { globals: globals.browser },
  },
  tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/ban-ts-comment": "off",
      // Warn on explicit 'any' usage to encourage better typing
      "@typescript-eslint/no-explicit-any": "warn",
      // Allow underscore-prefixed parameters to be unused (common pattern for extensible methods)
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "beancount-io/require-graphql-access-decorator": "error",
    },
    plugins: {
      "beancount-io": {
        rules: {
          "require-graphql-access-decorator": requireGraphqlAccessDecorator,
        },
      },
    },
  },
  {
    // A test server binds the address its requests use. With no host, Node
    // binds the IPv6 wildcard, and on macOS that listen can be handed a port
    // another test server already holds on 127.0.0.1, which then answers the
    // requests with its own 404.
    files: ["**/__tests__/**/*.ts", "**/__test__/**/*.ts", "**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'CallExpression[callee.property.name="listen"]:not([arguments.0.type="ObjectExpression"]):not([arguments.1.value=type(string)])',
          message:
            'Bind a test server to the host its requests use: listen(0, "127.0.0.1", callback). A listen without a host can share a port with another server on 127.0.0.1.',
        },
        {
          selector:
            'CallExpression[callee.property.name="listen"] > ObjectExpression.arguments:first-child:not(:has(> Property[key.name="host"]))',
          message:
            'Bind a test server to the host its requests use: listen({ port: 0, host: "127.0.0.1" }). A listen without a host can share a port with another server on 127.0.0.1.',
        },
      ],
    },
  },
  {
    // Ignore auto-generated files
    ignores: ["src/foundation/fava/Api.ts"],
  },
]);
