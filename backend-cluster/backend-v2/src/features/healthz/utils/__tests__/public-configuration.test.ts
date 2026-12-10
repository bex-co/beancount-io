import { readFeatureFlags } from "../public-configuration";

describe("readFeatureFlags emailDelivery", () => {
  it("is false on a production server with no mail key", async () => {
    const flags = await readFeatureFlags({
      env: "production",
      sendGrid: { apiKey: "" },
      selfHost: false,
      storePurchase: { appStore: false, googlePlay: false },
    });
    expect(flags.emailDelivery).toBe(false);
  });

  it("is true on a production server with a mail key", async () => {
    const flags = await readFeatureFlags({
      env: "production",
      sendGrid: { apiKey: "SG.test-key" },
      selfHost: false,
      storePurchase: { appStore: false, googlePlay: false },
    });
    expect(flags.emailDelivery).toBe(true);
  });

  it("is false on a development server, which only logs mail", async () => {
    const flags = await readFeatureFlags({
      env: "development",
      sendGrid: { apiKey: "SG.test-key" },
      selfHost: false,
      storePurchase: { appStore: false, googlePlay: false },
    });
    expect(flags.emailDelivery).toBe(false);
  });
});

describe("readFeatureFlags selfHost", () => {
  it.each([true, false])("repeats the deployment's setting: %s", async (on) => {
    const flags = await readFeatureFlags({
      env: "production",
      sendGrid: { apiKey: "" },
      selfHost: on,
      storePurchase: { appStore: false, googlePlay: false },
    });
    expect(flags.selfHost).toBe(on);
  });
});

describe("readFeatureFlags store purchase switches", () => {
  const flags = (selfHost: boolean, appStore: boolean, googlePlay: boolean) =>
    readFeatureFlags({
      env: "production",
      sendGrid: { apiKey: "" },
      selfHost,
      storePurchase: { appStore, googlePlay },
    });

  it("reports each store's switch on its own", async () => {
    expect(await flags(false, true, false)).toMatchObject({
      appStorePurchase: true,
      googlePlayPurchase: false,
    });
    expect(await flags(false, false, true)).toMatchObject({
      appStorePurchase: false,
      googlePlayPurchase: true,
    });
  });

  it("is off on a self-hosted stack whatever the switches say", async () => {
    expect(await flags(true, true, true)).toMatchObject({
      appStorePurchase: false,
      googlePlayPurchase: false,
    });
  });
});
