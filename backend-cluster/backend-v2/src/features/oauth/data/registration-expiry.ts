import type { AdapterFactory, AdapterPayload } from "oidc-provider";
import { OAUTH_CONFIG } from "../utils/oauth-config";
import { DelegatingAdapter } from "./delegating-adapter";

/** What a dynamic registration writes. oidc-provider gives neither a lifetime. */
const REGISTRATION_MODELS: ReadonlySet<string> = new Set([
  "Client",
  "RegistrationAccessToken",
]);

class RegistrationExpiryAdapter extends DelegatingAdapter {
  override upsert(id: string, payload: AdapterPayload, expiresIn: number) {
    return this.inner.upsert(
      id,
      payload,
      expiresIn || OAUTH_CONFIG.dynamicRegistration.unapprovedTtlSeconds,
    );
  }
}

/**
 * Gives a new registration a lifetime, because registering needs no account.
 * One that someone approves is kept (`keepRegisteredClient`). Rows already
 * stored without an expiry are left as they are.
 */
export function withRegistrationExpiry(
  factory: AdapterFactory,
): AdapterFactory {
  return (name: string) => {
    const adapter = factory(name);
    return REGISTRATION_MODELS.has(name)
      ? new RegistrationExpiryAdapter(adapter)
      : adapter;
  };
}

/**
 * Removes a registered client's expiry once someone approves it: the
 * connection needs the client on every refresh. `factory` is the storage
 * itself, without `withRegistrationExpiry`. A client that is not stored (a
 * fixed id or a metadata document) has nothing to keep.
 */
export async function keepRegisteredClient(
  factory: AdapterFactory,
  clientId: string,
): Promise<void> {
  const clients = factory("Client");
  const registered = await clients.find(clientId);
  if (registered) await clients.upsert(clientId, registered, 0);
}
