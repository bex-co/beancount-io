import fs from "fs";
import path from "path";
import { buildSchema, Kind, parse, validate } from "graphql";
import {
  appStoreKeepsBilling,
  appStoreWarningActions,
  checkDeletionBilling,
  type DeletionBilling,
  runAccountDeletion,
} from "../delete-account";
import { BillingSource } from "../../../generated-graphql/types";

describe("runAccountDeletion", () => {
  it("signs out only after the server confirms the deletion", async () => {
    const calls: string[] = [];
    const outcome = await runAccountDeletion({
      deleteAccount: async () => {
        calls.push("delete");
        return true;
      },
      signOut: async () => {
        calls.push("signOut");
      },
    });
    expect(outcome).toBe("deleted");
    expect(calls).toEqual(["delete", "signOut"]);
  });

  it("reports a refused deletion as failed and keeps the session", async () => {
    let signedOut = false;
    const outcome = await runAccountDeletion({
      deleteAccount: async () => false,
      signOut: async () => {
        signedOut = true;
      },
    });
    expect(outcome).toBe("failed");
    expect(signedOut).toBe(false);
  });

  it("reports a failed request as failed and keeps the session", async () => {
    let signedOut = false;
    const outcome = await runAccountDeletion({
      deleteAccount: async () => {
        throw new Error("Network request failed");
      },
      signOut: async () => {
        signedOut = true;
      },
    });
    expect(outcome).toBe("failed");
    expect(signedOut).toBe(false);
  });
});

/**
 * Static guardrail over Settings, which the unit runner cannot render: the
 * deletion's messages are translated, and a failure is reported through a
 * native alert rather than only a toast.
 */
describe("Settings delete-account wiring", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "main-content.tsx"),
    "utf8",
  );

  it("uses translated messages, with no literal English left", () => {
    expect(source.includes('message: "')).toBe(false);
    expect(source.includes('t("deleteAccountSuccess")')).toBe(true);
  });

  it("reports a failure in a native alert and shows progress on the row", () => {
    expect(source.includes('Alert.alert("", t("deleteAccountFailed"))')).toBe(
      true,
    );
    expect(source.includes('t("deleteAccountInProgress")')).toBe(true);
  });
});

// w21/968: the account was deleted, but a sign-out that threw left no word.
describe("runAccountDeletion when the local sign-out throws", () => {
  it("still reports the deletion", async () => {
    const outcome = await runAccountDeletion({
      deleteAccount: async () => true,
      signOut: async () => {
        throw new Error("Keychain locked");
      },
    });
    expect(outcome).toBe("deleted");
  });

  it("is caught in the screen's confirm handler", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "main-content.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes(
        'handleDeleteAccount().catch(()=>Alert.alert("",t("deleteAccountFailed")),);',
      ),
    ).toBe(true);
  });
});

// w7/m7/t003: deleting the account cannot cancel an App Store subscription, so
// Delete Account says so, with Apple's sheet, before asking to confirm (ADR 001
// D10).
const appStore = (willRenew: boolean): DeletionBilling => ({
  source: BillingSource.AppStore,
  store: { provider: BillingSource.AppStore, willRenew },
});

describe("appStoreKeepsBilling", () => {
  it("is true for an App Store plan that renews, billing retry included", () => {
    expect(appStoreKeepsBilling(appStore(true))).toBe(true);
  });

  it("is false once the subscriber has turned renewal off", () => {
    expect(appStoreKeepsBilling(appStore(false))).toBe(false);
  });

  it("is false for the plans deletion cancels itself", () => {
    const googlePlay: DeletionBilling = {
      source: BillingSource.GooglePlay,
      store: { provider: BillingSource.GooglePlay, willRenew: true },
    };
    const stripe: DeletionBilling = {
      source: BillingSource.Stripe,
      store: null,
    };
    expect(appStoreKeepsBilling(googlePlay)).toBe(false);
    expect(appStoreKeepsBilling(stripe)).toBe(false);
  });

  it("is false for a Stripe plan that replaces an App Store plan running out", () => {
    expect(
      appStoreKeepsBilling({
        ...appStore(false),
        source: BillingSource.Stripe,
      }),
    ).toBe(false);
  });
});

describe("checkDeletionBilling", () => {
  const answer = (billing: DeletionBilling) => async () => ({
    data: { subscriptionStatus: { billing } },
  });

  it("warns an App Store subscriber whose plan renews", async () => {
    expect(
      await checkDeletionBilling({
        officialServer: true,
        read: answer(appStore(true)),
      }),
    ).toBe("appStoreKeepsBilling");
  });

  it("goes straight on for a plan that bills nowhere after deletion", async () => {
    for (const billing of [
      appStore(false),
      { source: BillingSource.Stripe, store: null },
      { source: BillingSource.None, store: null },
    ]) {
      expect(
        await checkDeletionBilling({
          officialServer: true,
          read: answer(billing),
        }),
      ).toBe("clear");
    }
  });

  it("does not ask a server that sells no store plan", async () => {
    let asked = false;
    const check = await checkDeletionBilling({
      officialServer: false,
      read: async () => {
        asked = true;
        return answer(appStore(true))();
      },
    });
    expect(check).toBe("clear");
    expect(asked).toBe(false);
  });

  it("stops when the read fails, so the warning is never skipped", async () => {
    const network = new Error("Network request failed");
    expect(
      await checkDeletionBilling({
        officialServer: true,
        read: async () => ({ error: network }),
      }),
    ).toBe("failed");
    expect(
      await checkDeletionBilling({
        officialServer: true,
        read: async () => {
          throw network;
        },
      }),
    ).toBe("failed");
  });
});

describe("the AccountDeletionBilling document", () => {
  const read = (...parts: string[]) =>
    fs.readFileSync(path.join(__dirname, "..", "..", "..", ...parts), "utf8");
  const document = parse(
    read("common", "graphql", "queries", "accountDeletionBilling.graphql"),
  );

  it("is valid against today's server", () => {
    const schema = buildSchema(read("generated-graphql", "schema.graphql"));
    expect(validate(schema, document)).toEqual([]);
  });

  it("selects only billing, so the server skips the Stripe history", () => {
    const [operation] = document.definitions;
    if (operation.kind !== Kind.OPERATION_DEFINITION) throw new Error("query");
    const [status] = operation.selectionSet.selections;
    if (status.kind !== Kind.FIELD || !status.selectionSet) {
      throw new Error("subscriptionStatus");
    }
    expect(
      status.selectionSet.selections.map((field) =>
        field.kind === Kind.FIELD ? field.name.value : field.kind,
      ),
    ).toEqual(["billing"]);
  });

  it("lets Delete Account go on when an older server rejects it", async () => {
    const schema = buildSchema(
      read("common", "__tests__", "fixtures", "older-server.schema.graphql"),
    );
    const rejected = validate(schema, document);
    expect(rejected.length > 0).toBe(true);
    const check = await checkDeletionBilling({
      officialServer: true,
      read: async () => ({
        error: {
          graphQLErrors: rejected.map((error) => ({
            message: error.message,
            extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          })),
        },
      }),
    });
    expect(check).toBe("clear");
  });
});

describe("the App Store warning's buttons", () => {
  it("offer StoreKit's subscriptions sheet first on iOS", () => {
    expect(appStoreWarningActions("ios")).toEqual([
      "manage",
      "continue",
      "cancel",
    ]);
  });

  it("link to no other store on Android", () => {
    expect(appStoreWarningActions("android")).toEqual(["continue", "cancel"]);
  });
});

describe("Settings' Delete Account row", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "main-content.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("reads who bills the plan before it asks to confirm", () => {
    expect(source.includes("onPress={()=>voidstartDeletion()}")).toBe(true);
    expect(source.includes('fetchPolicy:"network-only"')).toBe(true);
    expect(source.includes("warnAppStoreBilling();")).toBe(true);
  });

  it("opens StoreKit's sheet from the warning", () => {
    expect(
      source.includes(
        "onPress:()=>voidrunStoreSheet(showManageSubscriptionsIOS)",
      ),
    ).toBe(true);
  });
});
