import { expect, test, type Page } from "@playwright/test";
import {
  auth,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createAccount, newAccount } from "../lib/accounts.ts";
import { env } from "../lib/env.ts";
import { BrowserOAuthProvider } from "../lib/oauth-provider.ts";
import { hydrated, logIn, signUp } from "../lib/pages.ts";

const serverUrl = `${env.baseUrl}/api-gateway/mcp`;
const scope = "openid offline_access ledger.read";

/** As an MCP host does: discover, register, send the user, trade the code. */
async function connect(provider: BrowserOAuthProvider) {
  expect(await auth(provider, { serverUrl, scope })).toBe("REDIRECT");
  const authorizationCode = provider.code;
  expect(await auth(provider, { serverUrl, authorizationCode })).toBe(
    "AUTHORIZED",
  );
  return provider.tokens()!;
}

function claimsOf(jwt: string): Record<string, unknown> {
  const payload = Buffer.from(jwt.split(".")[1], "base64url").toString();
  return JSON.parse(payload) as Record<string, unknown>;
}

test("an MCP client connects for a user who logs in", async ({ page }) => {
  const account = await createAccount({ withDefaultLedger: true });
  const provider = new BrowserOAuthProvider(page, (consent) =>
    logIn(consent, account),
  );
  const tokens = await connect(provider);
  expect(tokens.id_token).toBeTruthy();
  expect(tokens.expires_in).toBe(3600);

  const { authorizationServerUrl, authorizationServerMetadata: metadata } =
    await discoverOAuthServerInfo(serverUrl);
  const claims = claimsOf(tokens.access_token);
  expect(claims.iss).toBe(metadata?.issuer);
  expect([claims.aud].flat()).toContain(serverUrl);
  expect(claims.ledger_id).toBeTruthy();

  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(serverUrl), {
      requestInit: {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      },
    }),
  );
  expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  await client.close();

  const clientInformation = provider.clientInformation()!;
  const refreshed = await refreshAuthorization(authorizationServerUrl, {
    metadata,
    clientInformation,
    refreshToken: tokens.refresh_token!,
  });
  expect(refreshed.access_token).toBeTruthy();

  // Last: a code used twice also revokes the tokens it gave.
  await expect(
    exchangeAuthorization(authorizationServerUrl, {
      metadata,
      clientInformation,
      authorizationCode: provider.code,
      codeVerifier: provider.codeVerifier(),
      redirectUri: provider.redirectUrl,
    }),
  ).rejects.toMatchObject({ errorCode: "invalid_grant" });
});

test("an MCP client connects for a user who signs up on the way", async ({
  page,
}) => {
  const account = newAccount();
  const provider = new BrowserOAuthProvider(page, async (consent: Page) => {
    await hydrated(consent.locator("#email"));
    await consent.getByRole("button", { name: /^sign ?up$/i }).click();
    await signUp(consent, account);
  });
  const tokens = await connect(provider);
  // The ledger every sign-up comes with.
  expect(claimsOf(tokens.access_token).ledger_id).toBeTruthy();
});

test("a code is worth nothing without the client's verifier", async ({
  page,
}) => {
  const account = await createAccount({ withDefaultLedger: true });
  const provider = new BrowserOAuthProvider(page, (consent) =>
    logIn(consent, account),
  );
  expect(await auth(provider, { serverUrl, scope })).toBe("REDIRECT");
  provider.saveCodeVerifier("x".repeat(43));
  const { authorizationServerUrl, authorizationServerMetadata: metadata } =
    await discoverOAuthServerInfo(serverUrl);
  await expect(
    exchangeAuthorization(authorizationServerUrl, {
      metadata,
      clientInformation: provider.clientInformation()!,
      authorizationCode: provider.code,
      codeVerifier: provider.codeVerifier(),
      redirectUri: provider.redirectUrl,
    }),
  ).rejects.toMatchObject({ errorCode: "invalid_grant" });
});

test("a request without a code challenge is refused", async ({ page }) => {
  const provider = new BrowserOAuthProvider(page, async () => {});
  const { authorizationServerUrl, authorizationServerMetadata: metadata } =
    await discoverOAuthServerInfo(serverUrl);
  const { client_id } = await registerClient(authorizationServerUrl, {
    metadata,
    clientMetadata: provider.clientMetadata,
  });
  const url = new URL(metadata!.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id,
    response_type: "code",
    scope,
    redirect_uri: provider.redirectUrl,
    state: "smoke",
  }).toString();
  await page.route(`${provider.redirectUrl}**`, (route) =>
    route.fulfill({ body: "captured" }),
  );
  await page.goto(url.href);
  await page.waitForURL(`${provider.redirectUrl}**`);
  expect(new URL(page.url()).searchParams.get("error")).toBe("invalid_request");
});
