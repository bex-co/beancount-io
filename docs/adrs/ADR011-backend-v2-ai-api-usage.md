# ADR011: AI API usage — provider paths, explicit credentials per path

- Status: Proposed
- Status notes: Proposed since 2026-11-14 (was Accepted). Documents the as-built architecture plus decisions from the 2026-09-07 receipt-parse outage; open items are tracked in [Follow-up](#follow-up-open). Amended 2026-11-21: Path A was removed, leaving Paths B and C ([Amendments](#amendments)).
- Date: 2026-09-07
- Decision owners: Backend (`backend-cluster/backend-v2`); Mobile for the client-side error surfacing
- Scope: which features call which LLM provider through which code path, how each path resolves credentials, where spend and quota are gated, and what a provider failure looks like to callers. Motivated by an outage in which the sandbox AI assistant (Path A, since removed) stayed healthy while every fallback-chain feature (receipt parse, file parse, category suggestions, Plaid AI, the in-process AI assistant) failed with a masked error — because the paths share no credential resolution and nothing documented that. Related: ADR 0002 (mobile, rejected 2026-12-21) for the removed mobile agent client, ADR 0010 for the authz PDP that gates every AI action.

## Context

backend-v2 talks to LLM providers through **two independent call paths**, B and C. A third, Path A, was removed on 2026-11-21 ([Amendments](#amendments)); the letters are kept so references stay stable. The paths were built at different times for different needs, resolve credentials differently, and share nothing but the per-user AI CFO quota service. Until this ADR, the only place that knowledge lived was the code.

```mermaid
flowchart TB
  subgraph features["AI features"]
    agent["AI assistant (dashboard)\nPOST /api-gateway/agent"]
    receipt["parseReceipt / parseFile /\nsuggestCategories (GraphQL + REST)"]
    plaid["Plaid AI categorization +\naccount mapping (3 call sites)"]
    proxy["bea ask model proxy\nPOST /api-gateway/ai/openai/chat/completions"]
  end

  subgraph paths["provider paths"]
    B["Path B — fallback chain\ncreateFallbackLanguageModel\nAnthropic primary → OpenAI fallback"]
    C["Path C — raw proxy\nOPENAI_BASE_URL, default api.openai.com/v1"]
  end

  anthropic["api.anthropic.com"]
  openai["api.openai.com"]

  agent --> B
  receipt --> B
  plaid --> B
  proxy --> C

  B -->|"ANTHROPIC_API_KEY set → direct"| anthropic
  B -->|"OPENAI_API_KEY set → direct"| openai
  C -->|"OPENAI_API_KEY as the bearer,\nignores ANTHROPIC_API_KEY"| openai
```

**Path A — sandbox harness (removed 2026-11-21).** Ran Claude Code in a Cloudflare Sandbox for the dashboard's sandbox AI assistant surface, with its own Anthropic credential. It was deleted with that surface.

**Path B — fallback chain** (`src/features/llm/utils/fallback-language-model.ts`, wrapped by `LLMClient`). An Anthropic-primary → OpenAI-fallback `LanguageModel` for the Vercel `ai` SDK, each provider constructed only when its direct key is set. `doGenerate`/`doStream` try providers in order and throw only when the last one fails non-retriably. Consumers: `parseReceipt`, `parseFile`, `suggestCategories` (`llm-service.ts`), the three Plaid AI call sites (`plaid-item-service.ts`), the liveness probe (`llm-probe.ts`), and `SelfHostedAgentHandler` behind `POST /api-gateway/agent` — which is the route the dashboard's `/agent` page calls. (A mobile client existed behind a disabled gate until 2026-12-21; ADR 0002.)

**Path C — raw proxy** (`invokeOpenAI` in `llm-service.ts`, route `POST /api-gateway/ai/openai/chat/completions` in `openai-chat-completions-route.ts`). An OpenAI-compatible request body passed through to `${OPENAI_BASE_URL}/chat/completions` (default `https://api.openai.com/v1`) with `OPENAI_API_KEY` as the bearer; `ANTHROPIC_API_KEY` is never consulted. Until 2026-11-14 the upstream was a hard-coded BlockEden gateway URL keyed by `BLOCKEDEN_ACCESS_KEY`, which a self-hosted stack has no account for, so `bea ask` could not work there; that variable no longer exists. Its one consumer is `bea ask`'s quota-metered endpoint. It forwards only `gpt-4o` (what `bea ask` sends, and the default when a request names no model) and `LLM_FALLBACK_MODEL` when that is set, and refuses an output cap (`max_completion_tokens` or `max_tokens`) above 4,096 tokens. Both refusals are 400 `BAD_USER_INPUT`, made before quota or upstream work ([Amendments](#amendments), 2026-12-21). The Anthropic twin of this proxy had no first-party caller and appeared in no public contract, so it was deleted together with its `ai.anthropicMessages` verb — a deliberate product removal of a dead operation, not a parity-gap adjustment.

### The 2026-09-07 outage that motivated this document

Mobile receipt scanning failed for every attempt with the client's catch-all "Upload failed. Please try again." An authenticated replay of the mobile flow against production isolated it: presigned-URL mint ✅, S3 PUT ✅, ledger accounts fetch ✅, `parseReceipt` ❌ in under half a second — faster than the accounts query alone, i.e. the LLM leg rejected immediately. Path A, holding its own Anthropic credential, kept the sandbox AI assistant working throughout, which sent the diagnosis in the wrong direction for hours. A sibling probe of `parseFile` escaped the request error boundary entirely and **crashed the production process** (edge 502 for ~10 s until Compose health-gating restarted it).

At the time Path B fell back to the BlockEden gateway for any provider without a direct key, and deployments seeded a placeholder gateway key so the server could boot. Production logs showed **two independent defects, one per provider**, so the fallback chain could not rescue:

1. **Anthropic-via-BlockEden rejected every AI-SDK-shaped request.** With no `ANTHROPIC_API_KEY`, the primary rode the gateway. BlockEden's cost estimator parses the request with a Go struct typing `messages[].content` as `string`; the AI SDK always sends content as an **array of blocks**, so the gateway returned 400 before the request reached Anthropic. Hand-rolled Path C bodies with string content passed, which is why a text probe succeeded.
2. **The OpenAI fallback failed strict-schema validation.** Production had a direct `OPENAI_API_KEY`, so the fallback leg reached OpenAI — and was rejected because the extraction schema declared `date` optional, while OpenAI's `response_format` strict mode requires every property to appear in `required`. The outage logs therefore say nothing about BlockEden's OpenAI route either way.

The last provider's non-retriable error was masked to `INTERNAL_SERVER_ERROR` on both GraphQL and REST, and the mobile client — whose quota/parse error classification was dead code under Apollo's default `errorPolicy` — rendered everything as an upload failure. Deploying a direct `ANTHROPIC_API_KEY` restored the primary; the decisions below remove the conditions that let the outage happen and hide.

## Decisions

### D1 — The paths are named and closed

Path B (fallback chain via `LLMClient` / `createFallbackLanguageModel`), Path C (raw OpenAI-compatible proxy). Path A (sandbox harness) was removed on 2026-11-21. A new AI feature must state which path it uses; the default is Path B through `LLMClient`. Adding a path — or a call site that constructs its own provider client — requires amending this ADR. `fallback-language-model.ts` is the only file in `src/` that constructs a provider client. This is what makes "which features die when credential X dies" answerable from documentation instead of a production incident.

### D2 — Credential resolution is per-path and deliberately asymmetric

| Path | Reads | Ignores | Upstream when unset |
|---|---|---|---|
| B | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` (direct, per provider) | `ANTHROPIC_AUTH_TOKEN` | none — calls fail with the not-configured error |
| C | `OPENAI_API_KEY`, `OPENAI_BASE_URL` | `ANTHROPIC_API_KEY` | none — "Model proxy is not configured. Set OPENAI_API_KEY." |

Path B is direct-keys-only. `createFallbackLanguageModel()` takes no gateway key and has no BlockEden branch, so both providers silently collapsing onto one gateway credential is structurally impossible. Its Anthropic provider is a plain `createAnthropic({ apiKey })`: servers authenticate with real API keys, and the Path B ↔ `ANTHROPIC_AUTH_TOKEN` exclusion is intentional — OAuth subscription tokens are rate-limited and subscription-scoped, unsuitable for server-side extraction volume.

Provider models are config, not code: `LLM_MODEL` / `LLM_FALLBACK_MODEL` select them, defaulting to `claude-sonnet-5` / `gpt-4o`.

### D3 — "AI not configured" is a legal, visible state; the fallback must be a real second leg

Construction never throws. With no key set the factory returns a stub model whose calls raise "LLM is not configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY.", so `LLMClient` — a thin `generateText` wrapper holding the model returned by `createFallbackLanguageModel()` — can be built in service constructors and field initializers (`PlaidItemService` holds one as a plain field) without any credential. Every LLM env var may be empty in `deploy/docker/.env.example`, `deploy/docker-mac/.env.example`, and `bex.yaml`, and the server boots regardless. There is no boot placeholder: a value that boots the server while silently disabling AI is exactly the trap that hid in production.

The fallback chain only delivers availability when its two providers can fail independently. With direct keys they do. Operational rule: set at least `ANTHROPIC_API_KEY` (the primary) in any environment that should serve AI features, and `OPENAI_API_KEY` to have a fallback at all. The OpenAI leg is kept honest by CI: the receipt schema's `date` is required + nullable (the standard strict-mode encoding), and a static gate (`structured-output-strict-compat.test.ts`) walks every registered `Output.object` schema, fails on any strict-mode violation, and asserts the set of `Output.object` call sites is exactly the four registered.

### D4 — Calls are quota-gated per user; aggregate spend is bounded upstream only

`parseReceipt`, `parseFile`, `suggestCategories`, the AI assistant (`SelfHostedAgentHandler`), and the three Plaid AI call sites in `plaid-item-service.ts` (Bank Sync's `suggestCategories` and `suggestAccountMapping`, and `autoMapAccounts`, which runs on its own when a bank is linked or reconciled) check `aiCfoUsageService` before the provider call and record token usage after it. `suggestCategories` (Smart Import's and Bank Sync's), the Plaid account mapping, `parseFile` and `parseReceipt` reserve a generous estimate of the call's tokens right before the model call through `aiCfoUsageService.reserve` (`estimateModelCallTokens`: prompt size plus an output allowance per row or account), sharing one implementation in `features/llm/service/assisted-ai-quota.ts`. A parse's estimate adds the upload (a text upload's bytes divided by 3, 1,600 tokens for an image, 2,500 per PDF page: four for a statement, one for a receipt) and its reply. A statement's reply is sized to the upload at 40 tokens a row, counting a row per 40 bytes of a text upload and 40 rows per image or PDF page, and never more than the extraction's 16,384-token output cap. A receipt's is its one transaction and recommendation plus the ledger's account list (about a hundred names), and its one hold covers both its model calls. Mobile parses and suggestions stay ungated and are charged what a completed call used. The reservation is one conditional upsert that admits the call only while the month's count, reservations included, is below the tier quota; `settle` then replaces it with the recorded usage, or releases it when the call fails. Calls in flight together therefore pass the quota by at most one reservation. Every categorization prompt holds at most 500 transactions: Smart Import refuses a longer batch and the dashboard sends batches of 500, and Bank Sync, which reads the staged rows itself, sends them to the model 500 at a time, each batch reserved and settled in turn. A spent allowance is the same `RESOURCE_LIMIT_REACHED` ("AI CFO Token", `limitOwner: REQUESTER`) on GraphQL, REST and MCP; `autoMapAccounts` swallows it, leaving the new accounts for the user to map by hand. The Path C proxy holds the most a call can cost the same way (the forwarded body's bytes divided by 4, plus its output cap) and settles to the provider's reported `total_tokens`, but keeps its own refusal, HTTP 429 `RATE_LIMITED` with `quotaScope: "account_monthly"`, which `bea ask` reads ([Amendments](#amendments), 2026-12-21). The AI assistant holds one model step's worth (its instructions and conversation as prompt, plus the 8,192-token step output cap) through `reserveOrRefuse` at admission, keeping its 429 `account_monthly` refusal, and settles the hold to the whole turn's usage when the turn ends. A turn that fails, or whose response closes first, releases the hold uncharged; a turn hands the hold back before it runs a receipt parse, which holds its own, so the parse is admitted as it is outside a turn, and the turn's usage is then charged when it ends ([Amendments](#amendments), 2026-12-21). Every settle records the hold against what its call used, so the estimates are tuned from production traffic rather than a billed eval run: one `AI usage hold settled` log line (user, surface, model, held and used tokens, and `charged`, or `released` for a call settled to 0) and the `ai_quota_hold_usage_ratio` histogram by surface and outcome. The model is the one the provider reports answering, so a parse, a category or account-mapping suggestion (Smart Import's or Bank Sync's), or an assistant turn the OpenAI fallback answered names the fallback's model (a receipt parse names its extraction's, an assistant turn its last step's); a proxy call, or a call that failed, names the model it asked for. Neither carries the request, its reply or a ledger. The quota therefore bounds **per-user** spend at the tier quota plus one reservation, plus whatever a call uses beyond its estimate. There is deliberately no application-side aggregate cap — the ceiling is the provider account itself — so enabling a valid key re-activates real billing across every Path B feature at once. Operators watch the upstream usage dashboard after any credential change.

### D5 — Provider failures are masked to clients but must be observable to operators

Non-domain provider errors surface to callers as `INTERNAL_SERVER_ERROR` — correct for clients, insufficient for operators. Three mechanisms close the gap:

- **Not-configured is a clear error, not a masked one.** `parseReceipt`, `parseFile`, and `suggestCategories` call `assertLlmConfigured()` (`llm-service.ts`) immediately after authorization and before any quota, S3, or ledger work, failing with the not-configured message. Path C guards its own key in `invokeModelProxy` with a `CONFIGURATION_ERROR` (HTTP 503) whose hint reads "Set OPENAI_API_KEY (see .env.example)".
- **Provider failures are logged before fallback.** The fallback model logs each failed provider at warn level with its model id. Path B provider URLs no longer carry a gateway key, so those logged errors cannot leak one; Path C sends `OPENAI_API_KEY` in an `Authorization` header and keeps it out of the URL, so no logged or returned URL carries it.
- **The mobile client shows the real cause.** `use-receipt-workflow.ts` classifies the parse leg from the thrown `ApolloError` through `parseErrorCode` in `receipt-utils.ts` (`RESOURCE_LIMIT_REACHED` → quota, else parse) and reports every leg to Sentry via a thin `captureError` seam.

### D6 — A request must never kill the process, and a dead credential must not wait for a user to be discovered

Every Path B/C call site must contain provider failures within the request. `parseFile` awaits extraction directly. `parseReceipt` runs receipt extraction and the ledger accounts fetch concurrently under `Promise.all`: the first rejection fails the request, and `Promise.all` has already attached a handler to the sibling promise, so a later sibling rejection cannot escape as an unhandled rejection. A child-process gate (`upstream-survival.test.ts`) runs the real AI SDK extraction utilities against hostile upstreams (auth reject, socket destroyed mid-body, garbage body, connection reset) under `--unhandled-rejections=strict` and asserts every failure surfaces as a thrown error with the process alive.

Detection is synthetic, not structural. A probe (`llm-probe.ts`) fires once at boot (fire-and-forget, `start-server.ts`) and hourly (`llm-probe` scheduler job): unconfigured logs one quiet info line and makes no traffic; configured-but-dead logs a loud warning within the first minute.

## Follow-up (open)

- Replace the deprecated `"image"` content part in `src/features/llm/utils/prepare-llm-message.ts` with a `file` part carrying `mediaType` (AI SDK runtime deprecation warning observed in production; a warning, not a failure).
- Run the Haiku-vs-Sonnet extraction eval (w2/m30/t006) and record a keep/switch decision — blocked on an operator `ANTHROPIC_API_KEY`; the code prerequisite (`LLM_MODEL` passthrough) is already in place.
- The survival gate exercises the extraction utilities, not `LLMService` itself; a service-level test of the concurrent `parseReceipt` pair would make D6's containment claim machine-checked at the layer where the concurrency lives.

## Artifacts

- `backend-cluster/backend-v2/src/features/llm/utils/fallback-language-model.ts` — Path B provider construction, model config, not-configured stub, and fallback loop
- `backend-cluster/backend-v2/src/features/llm/utils/llm-client.ts` — `LLMClient`, a `generateText` wrapper over the fallback model; construction never throws
- `backend-cluster/backend-v2/src/features/llm/utils/llm-probe.ts`, `backend-cluster/backend-v2/src/scheduler/jobs/llm-probe-job.ts` — Path B liveness probe (boot + hourly)
- `backend-cluster/backend-v2/src/features/llm/service/llm-service.ts` — `parseReceipt` / `parseFile` / `suggestCategories`, the Path C proxy, quota gating
- `backend-cluster/backend-v2/src/features/llm/utils/__tests__/upstream-survival.test.ts`, `backend-cluster/backend-v2/src/features/llm/utils/__tests__/structured-output-strict-compat.test.ts` — the D6 and D3 gates
- `backend-cluster/backend-v2/src/features/plaid/service/plaid-item-service.ts` — Plaid AI call sites (Path B)
- `backend-cluster/backend-v2/src/features/ai-agent/api/agent-route.ts` — `/api-gateway/agent` (Path B) — the dashboard's agent route
- `backend-cluster/backend-v2/src/features/ai-agent/api/openai-chat-completions-route.ts` — Path C route for `bea ask`
- `deploy/docker/.env.example`, `bex.yaml` — LLM env vars, all optional at boot
- `mobile/src/screens/receipt-capture-screen/use-receipt-workflow.ts`, `mobile/src/screens/receipt-capture-screen/receipt-utils.ts` — client-side error classification

## Amendments

- **2026-12-21 — Parse holds are sized to the upload.** A statement parse held the extraction's whole output cap, and a receipt 5,000 tokens for its image and 2,000 for the account list, so a small CSV held about 19,000 tokens and a receipt about 9,500. On the Free plan (20,000 tokens) only two or three parses fit in flight together, and API and MCP callers parsing in parallel were refused while the month still had budget. A statement's reply is now held for the rows its upload can hold, and an image or a receipt's PDF page for what the models read (D4): a 2 KiB CSV holds about 4,900 tokens, a receipt about 4,400 (5,300 as a PDF), a statement photo about 5,300 and a PDF statement about 18,600. Five receipts or three small statements now fit together on a fresh Free month. Admission (`count < limit`) and settling to the real usage are unchanged, so a burst at the limit still reaches the model once. A parse that uses more than its hold, such as a statement with more rows than its size suggests, a large ledger's account list, or a model that reads images at a higher resolution, is still charged what it used; a burst can then pass the allowance by that excess.
- **2026-12-21 — `parseFile`, `parseReceipt` and the AI assistant reserve and settle the allowance.** They checked the allowance, called the model and recorded usage afterwards, so concurrent requests near the limit all passed the same reading. The web parses keep the up-front check (still before any storage call) and hold an estimate right before the model call, settled to the real usage or to 0 on failure; the assistant holds one step's worth at admission (D4). Admission stays `count < limit`, so no sequential caller is refused earlier than before, refusals keep their shapes (`RESOURCE_LIMIT_REACHED` for a parse, 429 `account_monthly` for the assistant), and failed calls stay uncharged. Concurrent calls by one account now see each other's holds, so a burst at the limit reaches the model once. A statement parse holds about 19,000 tokens for a small CSV (more for a larger one or a PDF), a receipt about 9,500 (14,500 as a PDF), and an assistant turn about 9,400 at the start of a conversation, so on the Free plan (20,000 tokens) only a few fit in flight together.
- **2026-12-21 — Path C reserves and settles the allowance.** The proxy checked the allowance, called the model, and recorded usage afterwards, so concurrent requests near the limit all passed the same reading. It now reserves `ceil(forwarded body bytes / 4) + output cap` through `aiCfoUsageService.reserveOrRefuse` right before the upstream call and settles to the reported `total_tokens`, or to 0 when the call fails. Admission stays `count < limit`, so no sequential caller is refused earlier than before; only concurrent bursts near the limit are serialized. The refusal is unchanged (429 `account_monthly`).
- **2026-12-21 — Path C forwards an allowlist of models with a bounded output cap.** The proxy passed any `model` and any positive output cap upstream. That let one Free account send `o1` with `max_completion_tokens: 100000` on the operator's key, and ten concurrent requests at 19,999 of 20,000 tokens reached 76× the monthly allowance. The route schema now admits only `gpt-4o` plus `LLM_FALLBACK_MODEL` when set (the variable already selects Path B's OpenAI model, so a self-hoster whose `OPENAI_BASE_URL` gateway serves another model can allow it without a new setting), and caps both token fields at 4,096. Anything else is 400 `BAD_USER_INPUT` naming the field (and, for a model, the allowed models), before authorization, quota or upstream work. First-party callers are unaffected: the only one is `bea ask`, which sends `gpt-4o` with `max_completion_tokens: 1500`; the dashboard, mobile, `skills/` and scripts do not call the proxy. Undocumented third-party OpenAI-compatible clients that name another model or a cap above 4,096 now get a 400. D4's check-then-record quota on this path is unchanged here.
- **2026-12-06 — The Plaid AI call sites are quota-gated.** The open follow-up asked whether the three Plaid AI call sites should be quota-gated like the other Path B consumers or recorded as exempt. The owner decided on 2026-12-06 to gate them (routed as `w4/m62` t002): Bank Sync was the one AI caller outside the plan's allowance, and the one whose prompt grows with the staging queue. Consequence accepted with the decision: a Free account that used Bank Sync's AI without limit can now reach its allowance. D4 lists them; each Bank Sync suggestion also names its row's `transactionId`, which the 500-row batches need, since a position means nothing across batches.
- **2026-11-21 — Path A removed.** The dashboard's sandbox AI assistant surface, its `POST /api-gateway/sandbox-agent` route, and the Cloudflare Worker control plane behind it were deleted, together with the unscheduled AI health-check job and the `aiFeature` field it fed on `/healthz`. The in-process agent behind `POST /api-gateway/agent` (Path B) is the one chat path, for the dashboard and mobile alike. Paths B and C are unchanged and keep their letters.
