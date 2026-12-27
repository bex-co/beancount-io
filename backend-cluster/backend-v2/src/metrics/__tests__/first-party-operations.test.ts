import { Kind } from "graphql";
import {
  CLIENT_SOURCE_DIRS,
  clientDefinitions,
} from "@/server/graphql/__tests__/helpers/client-documents";
import { FIRST_PARTY_OPERATION_NAMES } from "../first-party-operations";

/**
 * Every operation the dashboard and mobile app define is a first-party name,
 * so its traffic is recorded under that name rather than its root field.
 * When this fails, add the operation to `CURRENT_OPERATIONS` in
 * `src/metrics/first-party-operations.ts`.
 */

/** Each named operation the client documents define, with one file defining it. */
function clientOperations(client: string): Map<string, string> {
  const operations = new Map<string, string>();
  for (const { file, definition } of clientDefinitions(client)) {
    if (definition.kind === Kind.OPERATION_DEFINITION && definition.name) {
      operations.set(definition.name.value, file);
    }
  }
  return operations;
}

describe("first-party operation names", () => {
  it.each(CLIENT_SOURCE_DIRS)(
    "include every operation %s defines",
    (client) => {
      const operations = clientOperations(client);
      // A moved client directory must fail here, not pass with nothing to check.
      expect(operations.size).toBeGreaterThan(20);

      const missing = [...operations]
        .filter(([name]) => !FIRST_PARTY_OPERATION_NAMES.has(name))
        .map(([name, file]) => `${name} (${file})`);
      expect(missing).toEqual([]);
    },
  );
});
