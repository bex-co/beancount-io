import fs from "fs";
import path from "path";
import {
  type FragmentDefinitionNode,
  Kind,
  parse,
  type SelectionSetNode,
} from "graphql";
import {
  ACCOUNT_CLOSE_DATE_QUERIES,
  LEDGER_ERROR_QUERIES,
  PLAN_QUERIES,
  refetchNamedQueries,
} from "../refresh-named-queries";

// w21/839: a pull on Accounts, Transactions, Reports or Files left the bell's
// ledger errors, and Accounts' close dates, as they were.
describe("refetchNamedQueries", () => {
  it("refetches the queries by operation name", async () => {
    const seen: string[][] = [];
    await refetchNamedQueries(
      {
        refetchQueries: async ({ include }) => {
          seen.push(include);
        },
      },
      [...LEDGER_ERROR_QUERIES, ...ACCOUNT_CLOSE_DATE_QUERIES],
    );
    expect(seen).toEqual([
      ["getLedgerErrors", "getLedgerErrorsBasic", "LedgerAccountCloseDates"],
    ]);
  });

  it("never rejects, so a pull offline keeps what is shown", async () => {
    await refetchNamedQueries(
      {
        refetchQueries: async () => {
          throw new Error("offline");
        },
      },
      LEDGER_ERROR_QUERIES,
    );
  });
});

describe("the tabs' pull handlers", () => {
  const read = (...parts: string[]) =>
    fs
      .readFileSync(path.join(__dirname, "..", "..", "..", ...parts), "utf8")
      .replace(/\s+/g, "");

  it("reach the ledger errors behind the bell", () => {
    for (const file of [
      ["screens", "accounts-screen", "accounts-screen.tsx"],
      ["screens", "transactions-screen", "transactions-screen.tsx"],
      ["screens", "reports-screen", "reports-screen.tsx"],
      ["screens", "ledger-file-browser-screen", "index.tsx"],
    ]) {
      expect(read(...file).includes("LEDGER_ERROR_QUERIES")).toBe(true);
    }
  });

  it("has Accounts reach its close dates too", () => {
    expect(
      read("screens", "accounts-screen", "accounts-screen.tsx").includes(
        "...ACCOUNT_CLOSE_DATE_QUERIES",
      ),
    ).toBe(true);
  });

  it("names operations that exist", () => {
    const generated = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "..",
        "generated-graphql",
        "graphql.tsx",
      ),
      "utf8",
    );
    for (const name of [
      ...LEDGER_ERROR_QUERIES,
      ...ACCOUNT_CLOSE_DATE_QUERIES,
    ]) {
      expect(generated.includes(`query ${name}(`)).toBe(true);
    }
  });
});

/**
 * w7/011: a granted purchase refetches `PLAN_QUERIES` alone, so they must be
 * every query that selects what a purchase moves: the tier, the subscription
 * status or the tiers' quotas. The ones read fresh each time need no refetch.
 */
describe("the plan documents a purchase refetches", () => {
  const READ_FRESH: Record<string, string> = {
    PlanOffer: "each limit refusal reads it with no-cache (use-plan-offer.ts)",
    AccountDeletionBilling:
      "Delete Account reads it network-only each time (main-content.tsx)",
    PlanSizeLimits:
      "the plan screen reads it with no-cache, and a purchase moves no plan's size limit (plan-screen.tsx)",
  };
  const PLAN_FIELDS = new Set(["tier", "subscriptionStatus", "allTierQuotas"]);

  const queriesDir = path.join(__dirname, "..", "..", "graphql", "queries");
  const documents = fs
    .readdirSync(queriesDir)
    .filter((file) => file.endsWith(".graphql"))
    .map((file) => parse(fs.readFileSync(path.join(queriesDir, file), "utf8")));
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const document of documents) {
    for (const definition of document.definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) {
        fragments.set(definition.name.value, definition);
      }
    }
  }
  const selectsPlan = (set: SelectionSetNode | undefined): boolean =>
    (set?.selections ?? []).some((selection) => {
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        return selectsPlan(fragments.get(selection.name.value)?.selectionSet);
      }
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        return selectsPlan(selection.selectionSet);
      }
      return (
        PLAN_FIELDS.has(selection.name.value) ||
        selectsPlan(selection.selectionSet)
      );
    });
  const planQueries = documents
    .flatMap((document) => document.definitions)
    .filter(
      (definition) =>
        definition.kind === Kind.OPERATION_DEFINITION &&
        definition.operation === "query" &&
        selectsPlan(definition.selectionSet),
    )
    .map((definition) =>
      definition.kind === Kind.OPERATION_DEFINITION
        ? (definition.name?.value ?? "")
        : "",
    );

  it("finds the plan documents it guards", () => {
    // If the scan stops seeing the known documents, it is no longer looking.
    expect(planQueries.includes("PlanScreen")).toBe(true);
    expect(planQueries.includes("PlanOffer")).toBe(true);
  });

  it("are every watched query that shows the plan", () => {
    expect(planQueries.filter((name) => !(name in READ_FRESH)).sort()).toEqual(
      [...PLAN_QUERIES].sort(),
    );
  });
});
