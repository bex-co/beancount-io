import type { TranslationEntry } from "@/i18n";

const enMessages = {
  "userSettings.apiKeys": "Personal access tokens",
  "userSettings.apiKeysDescription":
    "Create scoped credentials for scripts and integrations that use the Beancount.io API. Use a token as your Git password over HTTPS.",
  "userSettings.apiKeyNew": "New token",
  "userSettings.apiKeysLoading": "Loading personal access tokens…",
  "userSettings.apiKeysLoadFailed": "Failed to load personal access tokens",
  "userSettings.apiKeysLoadFailedDescription":
    "We could not load your tokens. Try again.",
  "userSettings.apiKeysRetry": "Try again",
  "userSettings.apiKeysEmpty": "No personal access tokens",
  "userSettings.apiKeysEmptyDescription":
    "Create a token when a script or integration needs API access.",
  "userSettings.createPersonalAccessToken": "Create personal access token",
  "userSettings.createPersonalAccessTokenDescription":
    "Choose only the access this token needs. Use this token as your Git password over HTTPS.",
  "userSettings.apiKeyCreateFailed": "Could not create token",
  "userSettings.apiKeyName": "Token name",
  "userSettings.apiKeyNamePlaceholder": "e.g. Monthly reporting script",
  "userSettings.apiKeyNameDescription":
    "Use a name that identifies where this token will be used.",
  "userSettings.apiKeyScopes": "Permissions",
  "userSettings.apiKeyScopesDescription":
    "Start with read access and grant more only when required.",
  "userSettings.apiKeyReadScopeDescription":
    "Read ledger data. Clone and pull with Git over HTTPS.",
  "userSettings.apiKeyWriteScopeDescription":
    "Create and update ledger data. Push with Git over HTTPS.",
  "userSettings.apiKeyAdminScopeDescription":
    "Perform administrative ledger operations.",
  "userSettings.apiKeyLedgerScope": "Ledger restriction (optional)",
  "userSettings.apiKeyLedgerScopePlaceholder": "owner/ledger",
  "userSettings.apiKeyLedgerScopeDescription":
    "Restrict this token to one ledger using owner/ledger. A restricted token cannot manage SSH keys or personal access tokens.",
  "userSettings.apiKeyExpiration": "Expiration date (optional)",
  "userSettings.apiKeyExpirationDescription":
    "The token remains valid until the end of this UTC date.",
  "userSettings.apiKeyPaidFeature":
    "Creating personal access tokens requires a paid plan.",
  "userSettings.apiKeyCreating": "Creating…",
  "userSettings.apiKeyCreate": "Create token",
  "userSettings.apiKeyCreated": "Token created",
  "userSettings.apiKeyCreatedDescription":
    "Your personal access token is ready.",
  "userSettings.apiKeyCopyNow": "Copy this token now",
  "userSettings.apiKeySecretWarning":
    "For your security, Beancount.io will not show this token again. Store it in a secret manager.",
  "userSettings.personalAccessToken": "Personal access token",
  "userSettings.apiKeyDone": "Done",
  "userSettings.apiKeyNameRequired": "Enter a token name.",
  "userSettings.apiKeyNameTooLong":
    "Token names must be 100 characters or fewer.",
  "userSettings.apiKeyScopeRequired": "Select at least one permission.",
  "userSettings.apiKeyLedgerScopeInvalid":
    "Use owner/ledger format for the ledger restriction.",
  "userSettings.apiKeyExpirationFuture":
    "Choose an expiration date in the future.",
  "userSettings.apiKeySecretMissing":
    "The server did not return the new token. Please try again.",
  "userSettings.apiKeyActive": "Active",
  "userSettings.apiKeyExpired": "Expired",
  "userSettings.apiKeyRevoked": "Revoked",
  "userSettings.apiKeyLedger": "Ledger",
  "userSettings.apiKeyAllLedgers": "All ledgers",
  "userSettings.apiKeyCreatedAt": "Created",
  "userSettings.apiKeyLastUsed": "Last used",
  "userSettings.apiKeyExpiresAt": "Expires",
  "userSettings.apiKeyNoExpiration": "No expiration",
  "userSettings.apiKeyRevoke": "Revoke",
  "userSettings.apiKeyRevokeNamed": "Revoke token {name}",
  "userSettings.apiKeyRevokeNamedWithId": "Revoke token {name} (ID: {id})",
  "userSettings.apiKeyRevokeTitle": "Revoke personal access token?",
  "userSettings.apiKeyRevokeDescription":
    'Revoke "{name}" immediately? Clients using it will lose access.',
  "userSettings.apiKeyRevoking": "Revoking…",
  "userSettings.apiKeyRevokedSuccess": "Personal access token revoked",
} as const;

type ApiKeyMessages = Record<keyof typeof enMessages, string>;

export function toApiKeyEntries(
  messages: ApiKeyMessages,
): Record<string, TranslationEntry> {
  return Object.fromEntries(
    Object.entries(messages).map(([key, message]) => [
      key,
      { message, description: key },
    ]),
  );
}

export const englishApiKeyTranslations = toApiKeyEntries(enMessages);
