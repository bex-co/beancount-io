import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import { defineConfig } from "eslint/config";
import { requireGraphqlAccessDecorator } from "./scripts/eslint-rules/require-graphql-access-decorator";

/** A client whose errors hold the credentials it sent. */
const CREDENTIALED_CLIENT =
  "Identifier[name=/^(plaidClient|assetStorage|s3Client)$/]";
/** A caught error written whole into a log line's meta. */
const LOGGED_ERROR =
  "CallExpression[callee.property.name=/^(debug|info|warn|error)$/] Property[value.name=/^(e|err|error|reason)$/]";
const LOG_THE_SUMMARY =
  "Log summarizeHttpError(error) from @/shared/http-error-summary, not the error: it holds the request that failed, credentials included.";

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
    // A failed Plaid or storage call's error repeats the request it sent, with
    // its credentials, and a log line writes the error's fields.
    files: ["src/**/*.ts"],
    ignores: ["**/__tests__/**/*.ts", "**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: `TryStatement:has(BlockStatement.block ${CREDENTIALED_CLIENT}) > CatchClause ${LOGGED_ERROR}`,
          message: LOG_THE_SUMMARY,
        },
        {
          selector: `CallExpression[callee.property.name="catch"]:has(MemberExpression.callee ${CREDENTIALED_CLIENT}) > :function ${LOGGED_ERROR}`,
          message: LOG_THE_SUMMARY,
        },
      ],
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
