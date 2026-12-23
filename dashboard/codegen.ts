import { CodegenConfig } from "@graphql-codegen/cli";
import { config as dotenvConfig } from "dotenv";
import { resolve } from "path";

// Load environment variables from .env file
dotenvConfig({ path: resolve(__dirname, ".env") });

// Use VITE_API_URL from .env, fallback to localhost
const apiUrl = process.env.VITE_API_URL || "http://localhost:4104/api-gateway/";
const schemaUrl = `${apiUrl}`;

// Override: load the schema from a local SDL file instead of introspecting
// the live gateway. Needed when the schema has queries the running backend
// does not serve yet, and what CI uses: `api-gateway.graphql`, printed from
// backend-v2 source by its `yarn schema:print`. File loading needs no
// directive sanitizing — the DIRECTIVE_DEFINITION issue only comes from
// gateway introspection.
const schemaFile = process.env.CODEGEN_SCHEMA_FILE;

const config: CodegenConfig = {
  overwrite: true,
  // Custom loader: the gateway's introspection reports a non-standard
  // DIRECTIVE_DEFINITION location on @deprecated, which graphql-js cannot
  // re-parse; the loader strips unknown directive locations. See the loader
  // file for details.
  schema: schemaFile
    ? {
        [schemaFile]: {
          loader: "./scripts/codegen-schema-file-loader.cjs",
        },
      }
    : {
        [schemaUrl]: {
          loader: "./scripts/codegen-schema-loader.cjs",
        },
      },
  // This assumes that all your source files are in a top-level `src/` directory - you might need to adjust this to your file structure
  documents: ["src/**/*.graphql"],
  // Don't exit with non-zero status when there are no documents
  ignoreNoDocuments: true,
  generates: {
    // Use a path that works the best for the structure of your application
    "./src/graphql/definitions.ts": {
      plugins: ["typescript", "typescript-operations", "typed-document-node"],
      config: {
        avoidOptionals: {
          // Use `null` for nullable fields instead of optionals
          field: true,
          // Allow nullable input fields to remain unspecified
          inputValue: false,
        },
        // Use `unknown` instead of `any` for unconfigured scalars
        defaultScalarType: "unknown",
        // Map DateTimeISO to string type
        scalars: {
          DateTimeISO: "string",
          JSONObject: "Record<string, unknown>",
        },
        // Apollo Client always includes `__typename` fields
        nonOptionalTypename: true,
        // Apollo Client doesn't add the `__typename` field to root types so
        // don't generate a type for the `__typename` for root operation types.
        skipTypeNameForRoot: true,
        useTypeImports: true,
      },
    },
  },
};

export default config;
