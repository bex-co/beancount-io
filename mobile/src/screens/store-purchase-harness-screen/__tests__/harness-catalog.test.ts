import { APP_STORE_PRODUCT_IDS } from "../../../common/store-purchase/store-catalog";
import {
  catalogRows,
  failureCode,
  purchaseFacts,
  upsertPurchase,
} from "../harness-catalog";

const product = (id: string, displayPrice: string, displayName?: string) => ({
  id,
  title: `${id} title`,
  displayName,
  displayPrice,
});

const SIGNED = "eyJhbGciOiJFUzI1NiJ9.payload.signature";
const purchase = (id: string, transactionDate: number, productId = "p") => ({
  id,
  productId,
  purchaseState: "purchased",
  transactionDate,
  purchaseToken: SIGNED,
  environmentIOS: "Sandbox",
  appAccountToken: "account-token",
});

describe("the harness catalog", () => {
  it("is the five App Store products ADR 001 sells, without Organization yearly", () => {
    expect(APP_STORE_PRODUCT_IDS).toEqual([
      "io.beancount.premium.monthly",
      "io.beancount.premium.yearly",
      "io.beancount.growth.monthly",
      "io.beancount.growth.yearly",
      "io.beancount.organization.monthly",
    ]);
  });

  it("lists the products in catalog order with the store's names and prices", () => {
    const rows = catalogRows([
      product("io.beancount.growth.yearly", "$99.99", "Growth Yearly"),
      product("io.beancount.premium.monthly", "$4.99", ""),
    ]);
    expect(rows.map((row) => row.id)).toEqual(APP_STORE_PRODUCT_IDS);
    expect(rows[0]).toEqual({
      id: "io.beancount.premium.monthly",
      name: "io.beancount.premium.monthly title",
      price: "$4.99",
    });
    expect(rows[3]).toEqual({
      id: "io.beancount.growth.yearly",
      name: "Growth Yearly",
      price: "$99.99",
    });
  });

  it("keeps a product the store did not return, without a price", () => {
    const rows = catalogRows([]);
    expect(rows[4]).toEqual({
      id: "io.beancount.organization.monthly",
      name: "io.beancount.organization.monthly",
      price: null,
    });
    expect(rows.every((row) => row.price === null)).toBe(true);
  });

  it("ignores products outside the catalog, Organization yearly among them", () => {
    for (const id of [
      "io.beancount.other",
      "io.beancount.organization.yearly",
    ]) {
      const rows = catalogRows([product(id, "$1")]);
      expect(rows.some((row) => row.id === id || row.price !== null)).toBe(
        false,
      );
    }
  });
});

describe("purchases the store reports", () => {
  it("keep one entry per transaction, newest first", () => {
    let list = upsertPurchase([], purchase("1", 100));
    list = upsertPurchase(list, purchase("2", 300));
    list = upsertPurchase(list, purchase("1", 100, "again"));
    expect(list.map(({ id, productId }) => [id, productId])).toEqual([
      ["2", "p"],
      ["1", "again"],
    ]);
  });

  it("never show the signed transaction, only whether there is one", () => {
    const facts = purchaseFacts(purchase("2000000123", Date.UTC(2026, 11, 9)));
    expect(facts.some(([, value]) => value.includes(SIGNED))).toBe(false);
    expect(facts.some(([, value]) => value.includes("account-token"))).toBe(
      false,
    );
    expect(Object.fromEntries(facts)).toEqual({
      productId: "p",
      transactionId: "2000000123",
      environment: "Sandbox",
      purchaseState: "purchased",
      transactionDate: "2026-12-09T00:00:00.000Z",
      appAccountToken: "true",
      signedTransaction: "true",
    });
  });

  it("say so when a purchase carries no token", () => {
    const facts = Object.fromEntries(
      purchaseFacts({
        ...purchase("3", 0),
        purchaseToken: null,
        appAccountToken: undefined,
        environmentIOS: undefined,
      }),
    );
    expect([
      facts.environment,
      facts.appAccountToken,
      facts.signedTransaction,
    ]).toEqual(["-", "false", "false"]);
  });
});

describe("failures", () => {
  it("show the code, never the message", () => {
    expect(
      failureCode({ code: "user-cancelled", message: "secret detail" }),
    ).toBe("user-cancelled");
    expect(failureCode(new Error("Network request failed"))).toBe("unknown");
    expect(failureCode(null)).toBe("unknown");
    expect(failureCode({ code: 42 })).toBe("unknown");
  });
});
