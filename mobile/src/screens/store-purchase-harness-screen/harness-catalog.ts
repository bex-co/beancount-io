/** The six App Store products of ADR 001 D1, in the pricing page's order. */
export const APP_STORE_PRODUCT_IDS = [
  "io.beancount.premium.monthly",
  "io.beancount.premium.yearly",
  "io.beancount.growth.monthly",
  "io.beancount.growth.yearly",
  "io.beancount.organization.monthly",
  "io.beancount.organization.yearly",
];

type StoreProduct = {
  id: string;
  displayName?: string | null;
  title: string;
  displayPrice: string;
};

export type CatalogRow = { id: string; name: string; price: string | null };

/**
 * One row per catalog product, in catalog order. A product the store did not
 * return (an unpriced one, say) keeps its row with no price, so the harness
 * shows what is missing as well as what is there.
 */
export function catalogRows(products: readonly StoreProduct[]): CatalogRow[] {
  return APP_STORE_PRODUCT_IDS.map((id) => {
    const product = products.find((candidate) => candidate.id === id);
    return product
      ? {
          id,
          name: product.displayName || product.title,
          price: product.displayPrice,
        }
      : { id, name: id, price: null };
  });
}

type StorePurchase = {
  id: string;
  productId: string;
  purchaseState: string;
  transactionDate: number;
  purchaseToken?: string | null;
  environmentIOS?: string | null;
  appAccountToken?: string | null;
};

/**
 * Adds a purchase the store reported, replacing an earlier report of the same
 * transaction, newest first. The store reports one transaction from several
 * places (the purchase call, its listener, the current entitlements).
 */
export function upsertPurchase<P extends StorePurchase>(
  purchases: readonly P[],
  purchase: P,
): P[] {
  return [...purchases.filter(({ id }) => id !== purchase.id), purchase].sort(
    (a, b) => b.transactionDate - a.transactionDate,
  );
}

/**
 * What the harness shows of a purchase, as field and value. The signed
 * transaction is never one of them: the harness only copies it on request, so
 * it reaches neither the screen nor a log.
 */
export function purchaseFacts(purchase: StorePurchase): [string, string][] {
  return [
    ["productId", purchase.productId],
    ["transactionId", purchase.id],
    ["environment", purchase.environmentIOS ?? "-"],
    ["purchaseState", purchase.purchaseState],
    ["transactionDate", new Date(purchase.transactionDate).toISOString()],
    ["appAccountToken", String(Boolean(purchase.appAccountToken))],
    ["signedTransaction", String(Boolean(purchase.purchaseToken))],
  ];
}

/** A store or backend failure as its code, never its message. */
export function failureCode(error: unknown): string {
  const code =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown }).code
      : undefined;
  return typeof code === "string" ? code : "unknown";
}
