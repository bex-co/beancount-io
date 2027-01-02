# Smoke tests

Playwright drives a running stack from the outside, through every service at once:

| Test                | What it does                                                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sign-up.spec.ts`   | signs up, enters the emailed code, logs out, logs back in                                                                                                         |
| `ledger.spec.ts`    | creates a ledger, finds it in the list, deletes it                                                                                                                |
| `mcp-oauth.spec.ts` | connects as an MCP client does: discovery, registration, consent for a new and an existing user, tokens, one tool listing, and the refusals the protocol asks for |

[`ci-smoke.yml`](../../.github/workflows/ci-smoke.yml) runs them every day against [`deploy/docker`](../docker/README.md), built from that day's `main`.

## Run them yourself

```bash
corepack enable
yarn install
yarn playwright install chromium
cp .env.example .env   # the stack's addresses and its ADMIN_TOKEN
yarn test              # --headed or --ui to watch
```

- `ADMIN_TOKEN` reads the sign-up codes, so the stack needs email verification on: leave `SELF_HOST` blank.
- Sign-up fails unless the stack can send mail. Set `SEND_GRID_API_KEY`, or add [`mail.yml`](mail.yml), which takes the mail and drops it, as the workflow does.
- Each run signs up five accounts named `smoke_…` and leaves them there. The API lets one address sign up ten times an hour.
- `mcp-oauth.spec.ts` needs an OAuth signing key (`OAUTH_JWKS` or `OAUTH_JWKS_FROM_AUTH_SECRET=true`).
