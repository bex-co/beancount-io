import { expect, type Page } from "@playwright/test";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { env } from "./env.ts";

/**
 * An MCP client whose user is a Playwright page. `signIn` takes the consent
 * page from its sign-in form to the ledger choice.
 */
export class BrowserOAuthProvider implements OAuthClientProvider {
  readonly redirectUrl = `${env.baseUrl}/oauth-test-callback`;
  readonly clientMetadata: OAuthClientMetadata = {
    client_name: "Smoke test",
    redirect_uris: [this.redirectUrl],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope: "openid offline_access ledger.read",
  };
  private client?: OAuthClientInformationMixed;
  private saved?: OAuthTokens;
  private verifier = "";
  /** The authorization code the browser came back with. */
  code = "";

  constructor(
    private readonly page: Page,
    private readonly signIn: (page: Page) => Promise<void>,
  ) {}

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.client;
  }

  saveClientInformation(client: OAuthClientInformationMixed): void {
    this.client = client;
  }

  tokens(): OAuthTokens | undefined {
    return this.saved;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.saved = tokens;
  }

  codeVerifier(): string {
    return this.verifier;
  }

  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    const { page } = this;
    await page.route(`${this.redirectUrl}**`, (route) =>
      route.fulfill({ body: "captured" }),
    );
    await page.goto(authorizationUrl.href);
    await page.waitForURL((url) => url.pathname === "/oauth/consent");
    await this.signIn(page);

    // The radio is visually hidden inside the card that names its ledger.
    await page
      .locator("label", { has: page.locator('input[name="ledger"]') })
      .first()
      .click();
    await page.getByRole("button", { name: "Approve access" }).click();
    await page.waitForURL(`${this.redirectUrl}**`);
    this.code = new URL(page.url()).searchParams.get("code") ?? "";
    expect(this.code, page.url()).not.toBe("");
  }
}
