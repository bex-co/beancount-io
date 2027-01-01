# w5 · m19 — Retire the model proxy that `bea ask` used

**Worker:** worker1 **Goal:** the API stops serving, and self-hosters stop configuring, an endpoint no current client calls **Status:** blocked — see [Blocked](#blocked)

## Blocked

**Blocked 2026-12-27.** `bea ask` left `main` in `7c23172f0`, but the published bea (0.5.0) still has it and calls `POST /api-gateway/ai/openai/chat/completions`. Removing the route now breaks that command for everyone who has not upgraded, with no release to upgrade to.

- **Blocker:** how much the route is still used is not known. 0.6.0, the first published bea without `bea ask`, came out on 2027-01-01 ([w5/m18](../../done/m18/README.md)), so the 30 days below end on 2027-01-31.
- **Unblock:** one of these holds:
  - 30 days after that release, production shows no more than stray calls to the route over 7 days;
  - the owner decides to retire it sooner.
- **How to read the traffic:** the HTTP request metrics carry the route template since `3b109758b`, once that commit is deployed. `ai_quota_hold_usage_ratio` with `surface="proxy"` also counts these calls, but not those of accounts on an unlimited plan.
- **Who can clear it:** the owner, who can read the production metrics.
- **Next step:** `/pm unblock w5/m19`, then t001.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Remove the route and what only it uses | 60m | — |
| t002 | Stop telling self-hosters to configure `bea ask` | 30m | t001 |
| t003 | Adoption surface | 15m | t002 |
| t004 | Simplify | 15m | t003 |
| t005 | Test coverage | 20m | t003, t004 |
| t006 | Closeout | 10m | t005 |

## Definition of done

- `POST /api-gateway/ai/openai/chat/completions` answers as any unknown API path does, and `bea ask` from bea 0.5.0 then fails with a message, not a traceback.
- `git grep -nE "chat/completions|invokeOpenAI|openaiChatCompletions|AI_MODEL_INVOKE" -- backend-cluster/backend-v2` finds no product code.
- No deployment guide, `.env.example` or compose file mentions `bea ask`. `OPENAI_API_KEY` is still documented as the fallback model's key, and the fallback still works with it.
- backend-v2's checks pass, the parity suite and the operation matrix included.

## Source + Goal linkage

- **Source:** the removal of `bea ask` (`7c23172f0`) and the [ADR011 amendment of 2026-12-26](../../../../docs/adrs/ADR011-backend-v2-ai-api-usage.md#amendments), which leaves the route to "its own change"; user request, 2026-12-27.
- **Evidence:** the owner decided on 2026-12-26 that bea has no embedded AI, and that retiring the proxy is in scope (`.pm/DO_NOT_DO.md`). No client in this repository calls the route. Four deployment guides still tell self-hosters to set a key for `bea ask`.
- **Goal linkage:** **A2 — Frictionless onboarding:** a self-hoster configures only what does something. It also removes a paid model endpoint nothing current uses.
- **Expected outcome:** someone who sets up a self-hosted stack no longer meets a setting for a command that does not exist, and the API has one AI path fewer to secure and meter.
- **Why now:** it can only follow the release in w5/m18. Filed now so that the promise in ADR011 is not lost. Adoption surface is included because the self-host guides change.
