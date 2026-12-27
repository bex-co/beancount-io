# ADR022: AI Assistant Chat History Persistence

- Status: Draft
- Status notes: Draft since 2026-11-14 (was Proposed): the [requirements to settle before implementation](#requirements-to-settle-before-implementation) are open, and nothing is scheduled from this record. On 2026-11-21 the dashboard's second, sandbox-backed chat surface was removed (`/ask` now always redirects to `/agent`), so this record covers the one remaining surface.
- Date: 2026-08-17
- Decision owners: Backend (persistence + endpoint), Dashboard (client)
- Scope: Persisting the AI assistant conversations of the dashboard's chat surface in `dashboard/src/features/ai-agent/pages/agent/` — what survives reload/navigation, **which service owns the store**, and which mechanism to reuse.

## Context

The dashboard has one AI assistant surface, `AgentPageImpl` in `dashboard/src/features/ai-agent/pages/agent/page.tsx`, which already uses the Vercel AI SDK: **`useChat` + `DefaultChatTransport`** from `@ai-sdk/react` / `ai`, cookie auth (`credentials: "include"`), calling the backend directly at `${config.apiUrl}agent`. The backend route already answers with the AI SDK **`UIMessage` stream**. The protocol half of a history mechanism is therefore in place; the storage half is not.

| | Agent |
| --- | --- |
| Dashboard route | `/ledger/:owner/:name/agent` (the older `/ask` path redirects here, keeping `?q=`) |
| Page | `dashboard/src/features/ai-agent/pages/agent/` |
| Backend route | `POST /api-gateway/agent` (`backend-cluster/backend-v2/src/features/ai-agent/api/agent-route.ts`) |
| Brain | In-process tool-loop agent (BQL, list/read/edit ledger files, receipt parse + insert), capped at ten steps |
| What the client sends each turn | The **full `UIMessage[]`** plus `ledgerId` and `sessionId` |
| What the server uses | The full client-supplied history, converted to model messages; `sessionId` is only logged |
| Conversation memory | None on the server — the client is the memory |
| Client identifier | `sessionId` (`aisess_…`), kept in `sessionStorage` under `ai-agent-session` by `dashboard/src/features/ai-agent/hooks/use-agent-session.ts`; survives a reload in the same tab |

Conversation state is **ephemeral**:

- `useChat` is seeded with a single welcome bubble on every mount. A reload or navigation wipes the visible history. The `sessionId` survives the reload, but nothing is keyed on it, so it restores nothing.
- **No durable history exists anywhere.** There are no chat or message tables in backend-v2, no history read, and no history list. The dashboard has no "New chat" action either; `useAgentSession` exposes `startNewSession`, but nothing calls it.
- The route **already owns the trust boundary**: `resolveAuthUser` (`backend-cluster/backend-v2/src/features/ai-agent/utils/route-guards.ts`) resolves the caller, `resolveAgentAccessMode` (`backend-cluster/backend-v2/src/features/ai-agent/agent-access.ts`) authorizes the ledger and decides read vs. write tools, and the AI-CFO quota is checked before the turn and debited after it. They run on the service that owns the product **Postgres/Drizzle database** and user identity.
- The dashboard's own **Nitro server is not in the chat data path** (it serves only SSR HTML/assets).
- Two things shape what "a stored message" means. Ledger edits and receipt inserts are `needsApproval` tools: the stream ends with a tool part in `approval-requested` state, and the client re-sends the conversation with an approval response (`sendAutomaticallyWhen`), so **an existing assistant message changes after it was first produced**. Attachments travel as `file` parts plus `data-file-upload` parts carrying a temp-asset `objectKey`.

`backend-v2` lives in this monorepo (`backend-cluster/backend-v2`), so the backend and dashboard halves of this work land in one repository and can be tracked on one board. The mobile app's gated-off agent screen, which spoke the same `/api-gateway/agent` route, was removed on 2026-12-21 (`docs/adrs/ADR002-mobile-ai-assistant.md`), so the dashboard is the only client.

## Decision Drivers

- Restore the conversation across reload/navigation, and enable **durable, cross-device** history — not device-local scratch state.
- **Persistence must live with the service that already owns identity, auth, and the database.** Durable user records do not belong in the presentation/SSR layer.
- Reuse a **standard, maintained history mechanism** instead of a bespoke store.
- Keep the agent **unchanged**.
- Control **data custody** for financial chat text (prefer our own database over a third party).
- Honor the repository's **REST / GraphQL / MCP parity** rule for the new history capability.
- Enable **resumable streaming** as a natural next step.

## Decision

Persist chat history in **backend-v2 — the service that already owns the database, user identity, auth, quota, and the chat route** — using the **Vercel AI SDK ecosystem's history mechanism** (server-side `loadChat`/`saveChat`, the `UIMessage` "parts" shape, stable server IDs, optional resumable streams). The **dashboard stays a pure client**: it already runs `useChat` against the backend, so its remaining work is to hydrate from a backend history read and to add a history list.

Explicitly **rejected**: the dashboard's Nitro server owning a datastore (it would duplicate the backend's identity/auth/schema/ops and split user data across two stores — a presentation layer should not own durable records), and client-only `localStorage` (device-local, non-authoritative, bespoke).

Reusable ecosystem components (implemented **in the backend**, consumed by the dashboard client):

- **Backend**: the AI SDK message-persistence pattern — `loadChat(chatId)`, `saveChat(chatId, messages)` on the stream's **`onFinish`**, the **`UIMessage`** shape as the stored source of truth, and `createIdGenerator()` for stable IDs. The store is the **backend's existing Postgres/Drizzle**, using the Chat SDK schema shape (`chats`, `messages` with `parts`). Persistence reuses the route's existing `resolveAuthUser` + `resolveAgentAccessMode`, so reads and writes are authorized by the same checks as a turn.
- **Dashboard (client only)**: keep `useChat` + `DefaultChatTransport`; send a `chatId` with each turn; hydrate initial messages from a backend history read; add a per-ledger **history list** and a **New chat** action, reusing the Chat SDK history-list pattern.
- **Later**: `vercel/resumable-stream` + `useChat({ resume: true })` to rejoin an in-progress generation after reload. backend-v2 already connects to Redis, so this needs no new datastore.

Keeping the store in the backend's own Postgres also **avoids any third-party data-custody surface** for financial chat text.

This record stays **Proposed**. Nothing below is built, and the [requirements to settle before implementation](#requirements-to-settle-before-implementation) are open product and policy questions that this record does not decide.

## Architecture

### Current architecture (ephemeral)

The dashboard server is **not** in the chat path; the browser calls the backend directly and nothing is persisted.

```mermaid
flowchart TB
  browser["Browser — AgentPageImpl<br/>useChat (AI SDK), messages in React state (ephemeral)"]
  dash["Dashboard Nitro server<br/>(SSR / assets only — NOT in chat path)"]
  subgraph be["backend-v2 (owns auth + DB)"]
    agentRoute["POST /api-gateway/agent<br/>auth · ledger access · quota"]
    loop["in-process tool-loop agent<br/>stateless — full history from the client"]
  end

  dash -. "serves the page only" .-> browser
  browser -- "UIMessage[] + sessionId · cookie" --> agentRoute --> loop
  agentRoute -- "UIMessage stream" --> browser
```

Reload / navigation wipes the React state. **No store anywhere.**

### Proposed architecture (backend owns history)

The **backend** gains the AI SDK history mechanism and persists to **its own** database. The dashboard stays a pure client and is **still not in the data path**; the datastore stays where identity and auth already are.

```mermaid
flowchart TB
  browser["Browser — AgentPageImpl<br/>useChat (AI SDK)"]
  dash["Dashboard Nitro server<br/>(SSR / assets only — still NOT in chat path)"]
  subgraph be["backend-v2 — owns identity · auth · DB · chat + history"]
    routes["POST /api-gateway/agent<br/>+ history list / read / delete"]
    persist["loadChat / saveChat (onFinish)<br/>authorized like a turn"]
    store[("Backend Postgres<br/>chats + messages(parts)")]
    loop["in-process tool-loop agent (unchanged)"]
  end

  dash -. "serves the page only" .-> browser
  browser -- "useChat: messages + chatId · cookie" --> routes
  routes --> loop
  routes --> persist --> store
  routes -- "UIMessage stream (live)" --> browser
  persist -. "hydrate on mount (history read)" .-> browser
```

History is durable and cross-device; the store lives in the backend's own Postgres (no new data owner, no third-party). The agent and the trust boundary stay exactly where they are.

### Proposed turn sequence

```mermaid
sequenceDiagram
  participant U as Browser (useChat)
  participant B as backend-v2
  participant S as Backend Postgres

  Note over U,S: Page mount — restore
  U->>B: read history for chatId (cookie)
  B->>S: loadChat(chatId), authorized for the caller
  S-->>B: UIMessage[]
  B-->>U: seed messages (restored, cross-device)

  Note over U,S: New turn
  U->>B: POST { chatId, message(s) }
  Note over B: resolveAuthUser · ledger access · quota (existing)
  B->>B: run the agent (unchanged)
  B-->>U: UIMessage stream (live render)
  B->>S: saveChat(chatId, UIMessage[]) — onFinish

  opt Resumable streams (later)
    U->>B: rejoin the stream for chatId on reload
    B-->>U: replay in-progress stream (backend Redis)
  end
```

## Database Schema (backend-v2 Postgres / Drizzle)

New tables in the backend's existing database, following its conventions: `text` primary keys generated in app code with `prefixedNanoidBase58("<prefix>_", 20)` (e.g. `chat_…`, `msg_…`), `text` `user_id` (Beancount user IDs are Mongo ObjectIds/UUIDs — not numeric), `jsonb` for the AI SDK message parts, and `timestamp(...).defaultNow()`. The shape below is the proposal; columns marked as depending on an open requirement are not final.

### Entity relationships

```mermaid
erDiagram
  users ||--o{ ai_assistant_chats : owns
  ai_assistant_chats ||--o{ ai_assistant_messages : contains
  ai_assistant_chats ||--o{ ai_assistant_streams : "has (resumable, optional)"

  ai_assistant_chats {
    text id PK "chat_<base58>"
    text user_id FK "users.id (owner)"
    text ledger_id "owner/name"
    text title "nullable; from first user message"
    text visibility "private; wider values pending an open requirement"
    timestamp created_at
    timestamp updated_at
  }
  ai_assistant_messages {
    text id PK "msg_<base58> (stable, server-generated)"
    text chat_id FK "ai_assistant_chats.id"
    integer seq "position within the chat"
    text role "user | assistant | system"
    jsonb parts "AI SDK UIMessage.parts"
    jsonb metadata "UIMessage.metadata, nullable"
    timestamp created_at
    timestamp updated_at
  }
  ai_assistant_streams {
    text id PK "strm_<base58>"
    text chat_id FK "ai_assistant_chats.id"
    timestamp created_at
  }
```

### Drizzle definitions

```ts
// New file: backend-cluster/backend-v2/src/features/ai-agent/data/ai-assistant-chat-model/schema.ts
import {
  pgTable,
  text,
  integer,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { users } from "@/features/auth/data/user-model/schema";

// id: prefixedNanoidBase58("chat_" | "msg_" | "strm_", 20)

export const aiAssistantChats = pgTable(
  "ai_assistant_chats",
  {
    id: text("id").primaryKey(), // chat_<base58>
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ledgerId: text("ledger_id").notNull(), // "owner/name"
    title: text("title"), // derived from first user message
    visibility: text("visibility").notNull().default("private"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // List a user's chats within a ledger, most-recent first.
    index("ai_assistant_chats_user_ledger_updated_idx").on(
      t.userId,
      t.ledgerId,
      t.updatedAt,
    ),
  ],
);

export const aiAssistantMessages = pgTable(
  "ai_assistant_messages",
  {
    id: text("id").primaryKey(), // msg_<base58>, stable + server-generated
    chatId: text("chat_id")
      .notNull()
      .references(() => aiAssistantChats.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(), // position within the chat
    role: text("role").notNull(), // "user" | "assistant" | "system"
    parts: jsonb("parts").notNull(), // AI SDK UIMessage.parts (text/tool/file/data)
    metadata: jsonb("metadata"), // UIMessage.metadata
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // Load one chat's messages in order.
    uniqueIndex("ai_assistant_messages_chat_seq_idx").on(t.chatId, t.seq),
  ],
);

// Optional — only if resumable streams are adopted.
export const aiAssistantStreams = pgTable(
  "ai_assistant_streams",
  {
    id: text("id").primaryKey(), // strm_<base58>
    chatId: text("chat_id")
      .notNull()
      .references(() => aiAssistantChats.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("ai_assistant_streams_chat_idx").on(t.chatId)],
);
```

### Design notes

- **`parts` is the source of truth.** Store the AI SDK **`UIMessage.parts`** (not the provider `ModelMessage` shape) as `jsonb`. `loadChat(chatId)` selects rows ordered by `(chat_id, seq)` and rebuilds `UIMessage[]`; validate with `validateUIMessages` on load. File parts and `data-file-upload` parts are ordinary parts, so there is no separate attachments column.
- **Messages are upserted, not appended.** An assistant message is not final when first streamed: a tool part moves from `approval-requested` to its result after the user answers, in a later request. `saveChat` therefore upserts by message `id` and bumps `updated_at`; an insert-only log would store the pending state forever. `seq` gives a stable order that does not depend on timestamps.
- **The stored conversation is complete.** The stored `UIMessage[]` is the whole conversation and can drive the next turn. The `ask`/`agent` access mode stays a per-request decision and is not stored on the chat.
- **Scoping & auth.** Every query filters by the caller's `user_id` (from `resolveAuthUser`) and passes the same ledger authorization as a turn (`resolveAgentAccessMode`). As drawn, chats are private to their owner within a ledger; `visibility` is reserved, and whether anything wider is ever allowed is an open requirement below.
- **Deletion.** `ON DELETE CASCADE` from `ai_assistant_chats` → messages/streams, and from `users` → chats, so deleting a chat or a user removes the rows. Retention policy and what deletion must reach beyond these tables are open requirements below.
- **At rest.** Rows live in the backend's own Postgres (encryption at rest per infra). For stronger guarantees on financial text, `pgcrypto` column encryption of `parts`/`metadata` is an option (trade-off: defeats server-side search/analytics).

## Migration Plan

Nothing in this plan is started, and it is not scheduled on the `.pm` board. It begins only after the [requirements below](#requirements-to-settle-before-implementation) are settled.

### Already in place

- The surface uses `useChat` + `DefaultChatTransport` against the backend, and the route emits the `UIMessage` stream. The transport migration this record originally planned is done; no response-shape change or client cutover remains.
- Stop, retry, tool activity, approval cards, attachments, and the quota upgrade panel are already expressed as `UIMessage` parts and `useChat` state.

### Backend-v2 (`backend-cluster/backend-v2`)

- Add the `ai_assistant_chats` / `ai_assistant_messages` tables (Drizzle — see [Database Schema](#database-schema-backend-v2-postgres--drizzle)) with a migration under `backend-cluster/backend-v2/src/drizzle/migrations`.
- Accept a `chatId` on the agent route and persist the turn in the handler that pipes the stream (`backend-cluster/backend-v2/src/features/ai-agent/service/agent-handler/self-hosted-agent-handler.ts`). Assign stable server message IDs.
- Add history **list**, **read**, and **delete** as service operations exposed on REST, GraphQL, and MCP, following `backend-cluster/backend-v2/docs/api-parity.md`.
- Leave the agent unchanged.
- Later: resumable streams on the backend's existing Redis + the `ai_assistant_streams` table.

### Dashboard (`dashboard/`) — client only, behind a flag

- Send `chatId` with each turn and hydrate `useChat`'s initial messages from the history read instead of the welcome bubble alone.
- Decide what the existing `sessionId` becomes once a `chatId` exists.
- Add the per-ledger **history list** and a **New chat** action.

### Mobile (`mobile/`)

- No work under this record. The mobile agent screen was removed on 2026-12-21 (`docs/adrs/ADR002-mobile-ai-assistant.md`); a future mobile client would hydrate from the same history read.

## Alternatives Considered

### Dashboard Nitro server owns the datastore (rejected)
The presentation/SSR layer would become a stateful data-owning service — duplicating identity resolution, auth, schema, migrations, backups, and retention that `backend-v2` already provides, and splitting the same user's data (and two auth checks) across two stores. A frontend/BFF should not own durable user records. This is the design this ADR explicitly moves **away** from.

### Dashboard as a thin proxy, backend owns the store (rejected)
The dashboard Nitro route could wrap the backend stream and call backend history endpoints — keeping the store in the backend but adding a hop and a second service in the path. It was only ever justified if the backend could not emit the `UIMessage` protocol directly. The route now does, so the client talks to the backend.

### Client-only `localStorage` (rejected)
Device-local, non-authoritative display-only continuity, storage-limited, and a bespoke format we carry forever. Rejected for a durable, server-owned mechanism.

### Vercel Marketplace store (Upstash/Neon) as system of record (rejected)
The clients are host-agnostic and would work, but placing financial chat text on third-party infra adds custody/DPA/subprocessor surface for no compute benefit — and the backend already has Postgres and Redis.

### Migrate dashboard hosting to Vercel (`preset: 'vercel'`) — out of scope
A runtime-model shift with no persistence-specific benefit; unrelated to where history is stored.

### Vercel Blob / Global Config (rejected)
Object storage (no querying/TTL) and read-optimized config (slow global writes) — wrong tools for per-user mutable chat data.

## Consequences

### Positive
- **Correct ownership**: history lives with the service that already owns identity, auth, quota, ledger access, and the database — no split-brain, no second data tier.
- **Durable and cross-device**; a real system of record.
- Financial chat text stays in **our own Postgres** — no third-party custody/DPA surface.
- The dashboard stays a **pure client**; the agent is untouched.
- Reuses a standard ecosystem mechanism the client already runs (`useChat`, `UIMessage`), adding only `loadChat`/`saveChat` and, later, resumable streams; `UIMessage` is a portable schema.
- Backend and dashboard changes land in one repository.

### Negative
- A new class of stored personal financial data: chat text, tool inputs and outputs, and attachment references, with the retention, deletion, and access obligations that brings.
- Three API surfaces to build and keep in parity for list/read/delete, not one history GET.
- The approval round-trip forces upsert semantics — more moving parts than an append-only log.
- The agent route's contract changes if the server stops accepting client-supplied history, which also affects the mobile client.

## Requirements to settle before implementation

These are open. This record does not decide them; implementation does not start until each has an answer.

- **REST / GraphQL / MCP parity.** History list, read, and delete are customer-facing capabilities, and the repository rule requires them on all three surfaces wherever protocol and credential policy permit, with identical inputs, results, authorization, and failure behavior. Settle the operation shapes on each surface, which credentials (session, API key, OAuth token) may read or delete chat history, and whether any surface gets a documented exemption.
- **Retention and deletion.** How long chats are kept; whether there is a TTL or a per-user limit; whether "delete my history" is per chat, per ledger, or account-wide; and how deletion reaches backups, replicas, and logs.
- **Collaborator visibility on shared ledgers.** Whether a chat about a shared ledger is visible only to its author or to other collaborators, and what `visibility` may hold.
- **Access revoked.** What happens to a user's chats about a ledger once they lose access to it, or once the ledger is deleted or transferred: hidden, read-only, or purged. A stored chat contains ledger data the user may no longer be allowed to read.
- **Persisted tool outputs.** Tool parts carry query results and file contents. Decide which parts are stored in full, which are truncated or dropped, and whether a restored chat may show data that has since changed or been removed from the ledger.
- **Attachment keys.** `data-file-upload` parts reference temp-asset object keys. Decide whether history stores those keys, what a restored chat shows once the object is gone, and whether attachments need durable storage of their own. Temp objects expire: operators are told to expire `tmp/` in the temp bucket after about a day (`deploy/docker/.env.example`), so a key in a restored chat is usually gone.
- **Account deletion and export.** How chat history is covered by account deletion and by any data-export obligation.
- **Not trusting client-supplied history.** The agent route takes the full `UIMessage[]` from the client. Once the server holds the record, decide whether the server loads history itself and accepts only the new message (and the approval response), and how a client-sent message that contradicts the stored one is handled. Persisting whatever the client sends would let a client rewrite its own history, including tool results.

## Open Questions

- Endpoint shape: where `chatId` travels on the existing route, and the names of the history operations on each surface.
- `chatId` scheme and its relationship to today's `sessionId`.
- Whether resumable streams are worth building for this surface.
- Sequencing and feature-flagging of the backend and dashboard changes.

## References

Internal:
- `dashboard/src/features/ai-agent/pages/agent/page.tsx` — `AgentPageImpl`: `useChat`, `DefaultChatTransport`, approvals, attachments
- `dashboard/src/features/ai-agent/hooks/use-agent-session.ts` — the `sessionStorage`-backed `sessionId`
- `backend-cluster/backend-v2/src/features/ai-agent/api/agent-route.ts` — the authenticated chat route
- `backend-cluster/backend-v2/src/features/ai-agent/service/agent-handler/self-hosted-agent-handler.ts` — ledger authorization, quota, and the piped `UIMessage` stream
- `backend-cluster/backend-v2/docs/api-parity.md` and `docs/adrs/ADR008-backend-v2-surface-parity.md` — the parity rule the history operations must meet
- `docs/adrs/ADR002-mobile-ai-assistant.md` — the removed mobile client of the agent route

Vercel AI SDK history mechanism:
- https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-message-persistence — `loadChat`/`saveChat`, `onFinish`, `UIMessage`, `createIdGenerator`
- https://ai-sdk.dev/docs/ai-sdk-ui/chatbot-resume-streams — `useChat({ resume: true })`
- https://github.com/vercel/resumable-stream — Redis-backed resumable streams
- https://github.com/vercel/ai-chatbot/blob/main/lib/db/schema.ts — Chat / Message / Stream schema
- https://vercel.com/blog/introducing-chat-sdk — Chat SDK overview

Store / hosting / residency (for the rejected third-party options):
- https://vercel.com/docs/marketplace-storage — Vercel Marketplace storage (Upstash / Neon)
- https://github.com/upstash/redis-js and https://neon.com/docs/serverless/serverless-driver — host-agnostic clients
- https://neon.com/security and https://upstash.com/docs/redis/help/compliance — encryption / residency posture
