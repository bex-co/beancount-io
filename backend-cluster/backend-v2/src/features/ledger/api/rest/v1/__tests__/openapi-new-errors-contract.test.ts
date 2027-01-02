import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import {
  toBeanCheckErrors,
  type BeanCheckError,
} from "@/features/ledger/utils/bean-check-errors";
import { generateV1OpenAPIDocument } from "@/server/rest/openapi-registry";
import {
  startV1TestServer,
  writeToken,
  type V1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { z } from "zod";
import type { beanCheckErrorSchema } from "../schemas";

/**
 * w31-routine/502 — REST v1 write previews and `allowInvalid: true` commits
 * return `newErrors[]` items carrying the engine's stable `code` field (for
 * example `"E2001"`, `"E3001"`). Because every v1 write route publishes
 * `newErrors.items` with `additionalProperties: false`, omitting `code` from
 * the schema made strict OpenAPI validators and generated typed clients reject
 * valid live responses across all 11 REST write routes. `hint` is published
 * for the same reason (w31-routine/802).
 */

// Compile-time check: if `BeanCheckError` grows a field that REST's strict
// published item schema omits, typecheck fails naming the missing key.
type ExtraKeys<Actual, Published> = Exclude<keyof Actual, keyof Published>;
type MustBeNone<T extends never> = T;
type _BeanCheckErrorMatchesPublishedRestSchema = MustBeNone<
  ExtraKeys<BeanCheckError, z.infer<typeof beanCheckErrorSchema>>
>;
const _typeCheck: _BeanCheckErrorMatchesPublishedRestSchema | undefined =
  undefined;

interface OpenApiSchema {
  $ref?: string;
  type?: string;
  nullable?: boolean;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, OpenApiSchema>;
  additionalProperties?: boolean | OpenApiSchema;
  items?: OpenApiSchema;
}

interface OpenApiDoc {
  components?: { schemas?: Record<string, OpenApiSchema> };
  paths?: Record<
    string,
    Record<
      string,
      {
        responses?: Record<
          string,
          { content?: Record<string, { schema?: OpenApiSchema }> }
        >;
      }
    >
  >;
}

function deref(doc: OpenApiDoc, schema: OpenApiSchema): OpenApiSchema {
  if (!schema.$ref) return schema;
  const prefix = "#/components/schemas/";
  if (!schema.$ref.startsWith(prefix)) {
    throw new Error(`Unsupported $ref in test validator: ${schema.$ref}`);
  }
  const name = schema.$ref.slice(prefix.length);
  const resolved = doc.components?.schemas?.[name];
  if (!resolved) {
    throw new Error(`Unresolved $ref in OpenAPI document: ${schema.$ref}`);
  }
  return deref(doc, resolved);
}

/**
 * Strict OpenAPI 3.0 validator enforcing `type`, `required`, `properties`,
 * `items`, `enum`, `$ref`, and `additionalProperties: false`. Returns a list
 * of violation strings (empty means valid).
 */
function validateAgainstOpenApiSchema(
  doc: OpenApiDoc,
  rawSchema: OpenApiSchema,
  value: unknown,
  at = "$",
): string[] {
  const schema = deref(doc, rawSchema);
  if (value === null) {
    return schema.nullable ? [] : [`${at}: unexpected null`];
  }
  if (schema.enum && !schema.enum.includes(value)) {
    return [`${at}: ${JSON.stringify(value)} not in enum`];
  }
  if (schema.type === "string") {
    return typeof value === "string"
      ? []
      : [`${at}: expected string, got ${typeof value}`];
  }
  if (schema.type === "boolean") {
    return typeof value === "boolean"
      ? []
      : [`${at}: expected boolean, got ${typeof value}`];
  }
  if (schema.type === "integer") {
    return typeof value === "number" && Number.isInteger(value)
      ? []
      : [`${at}: expected integer, got ${JSON.stringify(value)}`];
  }
  if (schema.type === "number") {
    return typeof value === "number"
      ? []
      : [`${at}: expected number, got ${typeof value}`];
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) {
      return [`${at}: expected array, got ${typeof value}`];
    }
    if (!schema.items) return [];
    return value.flatMap((item, index) =>
      validateAgainstOpenApiSchema(doc, schema.items!, item, `${at}[${index}]`),
    );
  }
  if (schema.type === "object") {
    if (typeof value !== "object" || Array.isArray(value)) {
      return [`${at}: expected object, got ${typeof value}`];
    }
    const obj = value as Record<string, unknown>;
    const violations: string[] = [];
    const props = schema.properties ?? {};
    for (const req of schema.required ?? []) {
      if (!(req in obj) || obj[req] === undefined) {
        violations.push(`${at}.${req}: missing required property`);
      }
    }
    for (const [key, propVal] of Object.entries(obj)) {
      if (key in props) {
        violations.push(
          ...validateAgainstOpenApiSchema(
            doc,
            props[key],
            propVal,
            `${at}.${key}`,
          ),
        );
      } else if (schema.additionalProperties === false) {
        violations.push(`${at}.${key}: unexpected property`);
      } else if (
        schema.additionalProperties &&
        typeof schema.additionalProperties === "object"
      ) {
        violations.push(
          ...validateAgainstOpenApiSchema(
            doc,
            schema.additionalProperties,
            propVal,
            `${at}.${key}`,
          ),
        );
      }
    }
    return violations;
  }
  return [];
}

const EXPECTED_WRITE_ROUTES = [
  "DELETE /api-gateway/v1/ledgers/{owner}/{name}/files/{path}",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/directives/text",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/entries",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/entries/move",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/entry-source/delete",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/entry-source/delete-many",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/rename-account",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/rename-file",
  "POST /api-gateway/v1/ledgers/{owner}/{name}/revert-commit",
  "PUT /api-gateway/v1/ledgers/{owner}/{name}/entry-source",
  "PUT /api-gateway/v1/ledgers/{owner}/{name}/files/{path}",
];

const RAW_ENGINE_ERRORS = [
  {
    message:
      "Balance failed for Assets:Cash: expected 49.75 USD, got 44.75 USD (5.00 too little)",
    source: { filename: "main.bean", lineno: 87 },
    code: "E2001",
    hint: "For a closing balance, use the next day's date",
  },
  {
    message: "Transaction does not balance: residual 5.00 USD",
    source: { filename: "main.bean", lineno: 113 },
    code: "E3001",
  },
];

const LIVE_SHAPED_ERRORS = toBeanCheckErrors(RAW_ENGINE_ERRORS);

describe("REST v1 OpenAPI newErrors[].code contract (w31-routine/502)", () => {
  let server: V1TestServer;
  let doc: OpenApiDoc;

  beforeAll(async () => {
    const layers = {
      database: { db: undefined, models: {} },
      clients: {},
      services: {
        ledgerData: {
          getErrors: jest.fn(async () => []),
        },
        ledgerEntry: {
          addBulkEntries: jest.fn(async () => ({
            success: true,
            dryRun: true,
            preview: [
              {
                path: "main.bean",
                text: '2026-12-13 * "Unbalanced"\n  Assets:Cash  -5.00 USD\n  Expenses:Food  10.00 USD\n',
              },
            ],
            entryHashes: [],
            validation: {
              errorsBefore: 0,
              errorsAfter: LIVE_SHAPED_ERRORS.length,
              newErrors: LIVE_SHAPED_ERRORS,
              valid: false,
            },
          })),
        },
        ledgerRepo: {
          changeFiles: jest.fn(async () => ({})),
          getFilesContent: jest.fn(async () => []),
          checkProjectedFiles: jest.fn(async () => RAW_ENGINE_ERRORS),
          getProjectedSourceFiles: jest.fn(async () => ["main.bean"]),
        },
      },
      workflows: {},
    } as unknown as AppLayers;

    const config = {
      env: "test",
      api: { scopeEnforcement: "shadow" },
      jwt: { secret: "test-secret" },
      favaApi: { baseUrl: "http://ledger.invalid" },
    } as unknown as AppConfig;

    server = await startV1TestServer(layers, config, {
      ledger: true,
      apiKeys: false,
      configuration: false,
      accountReads: false,
      social: false,
    });
    server.setIdentity(writeToken);
    doc = generateV1OpenAPIDocument() as unknown as OpenApiDoc;
  });

  afterAll(async () => {
    await server.close();
  });

  it("keeps the compile-time BeanCheckError key check referenced", () => {
    expect(_typeCheck).toBeUndefined();
  });

  it("declares optional string `code` on newErrors.items across all 11 write routes and FileCommitAck", () => {
    const routesWithNewErrors: {
      route: string;
      itemSchema: OpenApiSchema;
    }[] = [];

    for (const [routePath, methods] of Object.entries(doc.paths ?? {})) {
      for (const [method, operation] of Object.entries(methods)) {
        const responseSchema =
          operation.responses?.["200"]?.content?.["application/json"]?.schema;
        if (!responseSchema) continue;
        const resolved = deref(doc, responseSchema);
        const newErrors = resolved.properties?.newErrors;
        if (!newErrors?.items) continue;
        routesWithNewErrors.push({
          route: `${method.toUpperCase()} ${routePath}`,
          itemSchema: deref(doc, newErrors.items),
        });
      }
    }

    expect(routesWithNewErrors.map((entry) => entry.route).sort()).toEqual(
      EXPECTED_WRITE_ROUTES,
    );

    const fileCommitAck = doc.components?.schemas?.FileCommitAck;
    expect(fileCommitAck).toBeDefined();
    expect(fileCommitAck?.properties?.newErrors?.items).toEqual({
      type: "object",
      properties: {
        message: { type: "string" },
        source: { type: "string" },
        code: { type: "string" },
        hint: { type: "string", description: expect.any(String) },
      },
      required: ["message"],
      additionalProperties: false,
    });

    for (const { route, itemSchema } of routesWithNewErrors) {
      expect({ route, itemSchema }).toEqual({
        route,
        itemSchema: {
          type: "object",
          properties: {
            message: { type: "string" },
            source: { type: "string" },
            code: { type: "string" },
            hint: { type: "string", description: expect.any(String) },
          },
          required: ["message"],
          additionalProperties: false,
        },
      });

      // Accepts a live error carrying message, source, and engine code.
      expect(
        validateAgainstOpenApiSchema(doc, itemSchema, LIVE_SHAPED_ERRORS[0]),
      ).toEqual([]);
      // Accepts an error carrying only required `message`.
      expect(
        validateAgainstOpenApiSchema(doc, itemSchema, {
          message: "Parse error",
        }),
      ).toEqual([]);
      // Still rejects an undeclared property because additionalProperties is false.
      expect(
        validateAgainstOpenApiSchema(doc, itemSchema, {
          message: "Parse error",
          unexpected: true,
        }),
      ).toEqual(["$.unexpected: unexpected property"]);
    }
  });

  it("validates a live-shaped POST /entries dryRun response with newErrors[].code against its OpenAPI schema", async () => {
    const response = await fetch(
      `${server.url}/api-gateway/v1/ledgers/alice/main/entries`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          entries: [
            {
              type: "transaction",
              entry: {
                date: "2026-12-13",
                flag: "*",
                narration: "Unbalanced",
                postings: [
                  {
                    account: "Assets:Cash",
                    units: { number: "-5.00", currency: "USD" },
                  },
                  {
                    account: "Expenses:Food",
                    units: { number: "10.00", currency: "USD" },
                  },
                ],
              },
            },
          ],
        }),
      },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      valid: boolean;
      newErrors: BeanCheckError[];
    };
    expect(body.valid).toBe(false);
    expect(body.newErrors).toEqual(LIVE_SHAPED_ERRORS);

    const schema =
      doc.paths?.["/api-gateway/v1/ledgers/{owner}/{name}/entries"]?.post
        ?.responses?.["200"]?.content?.["application/json"]?.schema;
    expect(schema).toBeDefined();
    expect(validateAgainstOpenApiSchema(doc, schema!, body)).toEqual([]);
  });

  it.each([
    [
      "PUT",
      { content: '2026-12-13 * "x"\n  Assets:Cash  -5.00 USD\n', dryRun: true },
    ],
    ["DELETE", { dryRun: true }],
  ] as const)(
    "validates a live-shaped %s /files/{path} dryRun response with newErrors[].code against FileCommitAck",
    async (method, payload) => {
      const response = await fetch(
        `${server.url}/api-gateway/v1/ledgers/alice/main/files/main.bean`,
        {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        valid: boolean;
        newErrors: BeanCheckError[];
      };
      expect(body.valid).toBe(false);
      expect(body.newErrors).toEqual(LIVE_SHAPED_ERRORS);

      const schema =
        doc.paths?.["/api-gateway/v1/ledgers/{owner}/{name}/files/{path}"]?.[
          method.toLowerCase()
        ]?.responses?.["200"]?.content?.["application/json"]?.schema;
      expect(schema).toBeDefined();
      expect(validateAgainstOpenApiSchema(doc, schema!, body)).toEqual([]);
    },
  );
});
