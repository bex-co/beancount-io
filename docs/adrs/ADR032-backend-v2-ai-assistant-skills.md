# ADR032: AI Assistant Skills — MCP tool vocabulary, on-demand playbooks, compute-only sandbox

- Status: Draft
- Status notes: Draft since 2026-12-14. New record; nothing is scheduled from it until the owner moves it to Proposed. Revised 2026-12-27: D5's sandbox is a bex sandbox driven through Render's SDK. Revised 2027-01-01 after a review: renumbered from 030, which another record took; skills supplied by the deployment, script skills kept off MCP, a scoped sandbox key, run limits, and the `editLedgerFiles` replacement stated. The four hosted playbooks it builds on already ship as MCP prompts.
- Date: 2026-12-14
- Owners: backend-v2 (decision and most of the work); dashboard (skill entry points, artifact downloads); skills (playbook sources)
- Baseline: `main` at `7c281c7bfe` (2026-12-14). The removed sandbox agent is read from `dc507b8af^`, the parent of the commit that deleted it on 2026-11-21. Rechecked against `main` at `23179de10a` (2027-01-01).
- Scope: how the AI assistant — the in-process agent behind `POST /api-gateway/agent`, shown to users as "Ask Beancount.io" — gains skills: which tools it holds, where a skill's text lives and how it is loaded, where a skill's scripts run, and the order in which that is built. Out of scope: the MCP server's own surface ([ADR007](./ADR007-backend-v2-mcp-surface.md), [ADR019](./ADR019-backend-v2-mcp-host-compatibility.md)), which skills the suite should contain ([ADR020](./ADR020-skills-accounting-workflow-candidates.md), [ADR025](./ADR025-skills-business-books.md)), how an answer is presented ([ADR031](./ADR031-backend-v2-ask-result-cards.md)), a mobile client ([ADR002](./ADR002-mobile-ai-assistant.md), rejected 2026-12-21), skills a user uploads, and third-party MCP servers connected to the assistant.

## Context

Beancount.io teaches agents accounting procedure in two places, and the AI assistant uses neither.

- **Local agents** get the [`skills/`](../../skills/README.md) suite: sixteen playbooks (close, reconcile, import, ask and others) written against local files and the `bea` CLI. Every one stops at a hosted ledger ([`bea-cli.md`, "Hosted ledgers"](../../skills/beancount-init/references/bea-cli.md)).
- **External agents on a hosted ledger** get the MCP server: thirty-six tools ([`mcp-tools.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/api/mcp-tools.ts)) and four prompts, `close-month`, `reconcile-account`, `categorize-imports` and `spending-report` ([`mcp-prompts.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/api/mcp-prompts.ts)). The prompts are four of the local playbooks rewritten against the MCP tools; `bea-cli.md` maps each to its local skill.
- **The AI assistant** gets one fixed system prompt and six tools.

### What the assistant is today

| Aspect | State | Where |
| --- | --- | --- |
| Runtime | An AI SDK `ToolLoopAgent` inside backend-v2, on the Path B fallback model ([ADR011](./ADR011-backend-v2-ai-api-usage.md)) | [`beancount-agent.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/service/agent-handler/beancount-agent.ts) |
| Instructions | One static prompt, with a read-only variant | same file |
| Tools | `runBqlQuery`, `readLedgerFiles`, `listLedgerFiles`, `parseReceipt`; with write access also `editLedgerFiles`, `insertReceiptTransaction`, both approval-gated | [`tools/index.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/tools/index.ts) |
| Budget | 10 steps a turn, 8,192 output tokens a step, tokens debited from the monthly AI allowance | `beancount-agent.ts`, [`self-hosted-agent-handler.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/service/agent-handler/self-hosted-agent-handler.ts) |
| State | None on the server: the client sends the whole conversation each turn, and `sessionId` is unused ([ADR022](./ADR022-dashboard-chat-history-persistence.md) is Draft) | [`agent-route.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/api/agent-route.ts) |
| Output | Text and tool cards. It cannot run code or produce a file | — |
| Authorization | `ai.ledger.ask` first, then an `ai.ledger.agent` write upgrade; every tool call is authorized again through its service | [`authz/README.md`](../../backend-cluster/backend-v2/authz/README.md), [`tools/types.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/tools/types.ts) |

### Gaps

1. **The assistant has no procedures.** Asked to close a month it improvises, while an external agent on the same ledger is handed a seven-phase playbook with refusals and confirm gates.
2. **Its tools are a second vocabulary.** The six tools share `execute*` functions with MCP, and five share a name with an MCP tool. `editLedgerFiles`, one tool with several edit operations, has no MCP counterpart. Shared refusal hints name MCP operations the assistant lacks, so [`agent-hints.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/tools/agent-hints.ts) keeps a translation table, and the hosted playbooks call `checkLedger`, `getLedgerContext`, `runBqlQueryStructured` and `addLedgerEntries`, none of which the assistant holds.
3. **Ten steps is a question's budget, not a procedure's.** `close-month` reconciles every active account inside one of its phases.
4. **Nothing can compute.** The playbooks forbid the model from doing arithmetic ("Do not compute money in your head", `GROUND_RULES` in `mcp-prompts.ts`). BQL covers sums over the ledger. A skill whose rules need a bundled script (allocation, depreciation schedules, a report pack's tie-outs) has nowhere to run it.
5. **Nothing persists.** A multi-session procedure needs a working folder that outlives a turn and a way to hand the user a file.
6. **Usage is unmeasured.** [`product-analytics-review.md`](../../dashboard/docs/product-analytics-review.md) records that assistant usage has no event. This record therefore argues from capability and cost, not demand, and its first phase fixes that.

### What the removed sandbox agent taught us

Until 2026-11-21 backend-v2 had a second assistant (Path A in ADR011): Claude Code running in a Cloudflare Sandbox container over a clone of the ledger repository, driven through `@ai-sdk/harness` and ACP, behind `POST /api-gateway/sandbox-agent`. Its code is in history at `dc507b8af^`: `backend-cluster/agent-box/` (the control-plane Worker), `backend-cluster/backend-v2/src/foundation/sandbox-cloudflare/` (the provider) and `src/features/ai-agent/workflow/sandbox-agent-workflow.ts`.

It could have run the local skills almost unchanged. It was deleted because it "had no entry point and was unused" (commit `dc507b8af`), and its own header said it "currently fails in production". What it showed:

| Observation in the removed code | Lesson for this record |
| --- | --- |
| A second route, a second page (`/ask?mode=`), a second instruction set | One assistant, one route. A capability that is not on the main surface is not used. |
| It held its own Anthropic credential. On 2026-09-07 it stayed up while every Path B feature failed, which misdirected the diagnosis for hours (ADR011) | No new LLM path. Whatever a sandbox does, the model call stays on Path B. |
| The LLM key was forwarded into the container (`credentialEnv`; brokering had no primitive on the provider), and the clone URL embedded the user's Gitea username and password | No credential of any kind enters a sandbox. |
| ACP carried no per-step usage, so a turn could report zero tokens and debit nothing | Metering must come from the loop backend-v2 runs itself. |
| Writes went through a branch and a pull request; permission modes (`allow-reads`, `allow-edits`) were a second trust model beside approval cards | One write path: the approval-gated tools, authorized per call. |
| The container was kept alive per conversation; a second turn could die on the previous turn's bridge port | Containers are disposable. Continuity lives in stored files, not in a live process. |
| Claude Code only: a pinned ACP adapter, model ids silently dropped when unknown, `pnpm` and the agent installed in the image | The sandbox runs scripts, not an agent. Nothing in it depends on a model vendor. |
| A Cloudflare-only Worker package with no CI workflow | The sandbox is optional and sits behind an interface a self-hosted stack can leave unconfigured ([ADR029](./ADR029-deploy-self-hosting-contract.md)). |

Worth recovering from that history: the provider interface with its conformance test, the credential redaction, and the check-quota-before, debit-after pattern. The Cloudflare control plane is not recovered; D5 replaces it.

## Decision

The AI assistant gains skills in one runtime, in three layers that ship in order: the MCP tool vocabulary, playbooks loaded on demand, and a sandbox that only computes.

```mermaid
flowchart TB
  user["user (dashboard)"]

  subgraph be["backend-v2 — one assistant, Path B"]
    route["POST /api-gateway/agent<br/>auth · quota · ledger access"]
    loop["tool loop (ToolLoopAgent)"]
    catalog["skill catalog<br/>names + descriptions in the prompt"]
    load["loadSkill<br/>playbook text on demand"]
    tools["ledger tools<br/>MCP vocabulary · per-call authz · approval on writes"]
    run["runSkillScript<br/>compute only"]
  end

  sandbox["bex sandbox (optional)<br/>no credentials · no network · no ledger remote"]
  store[("workspace + artifacts<br/>object store, keyed by conversation")]
  ledger["ledger service"]

  user --> route --> loop
  loop --> catalog
  loop --> load
  loop --> tools --> ledger
  loop --> run -- "@renderinc/sdk" --> sandbox
  tools -. "results by reference" .-> store
  run -- "restore / save" --> store
  store -. "download links" .-> user
```

### D1. One assistant, one route, one model path

Skills are added to the in-process assistant behind `POST /api-gateway/agent`. There is no second chat surface, no agent runtime inside a container, and no LLM call outside Path B. ADR011 D1 is not amended by this record, because nothing here constructs a provider client.

### D2. The assistant speaks the MCP tool vocabulary

The assistant's tools are built from the MCP tool descriptors: the same names, input schemas, descriptions and `execute*` functions. It is not an MCP client of its own server; the tools are registered in process, as today.

- The bespoke shapes are retired. Five of the six names already exist on MCP and take its schemas. `editLedgerFiles` has no MCP counterpart: it gives way to `addLedgerEntries`, `appendLedgerText`, `updateEntrySource`, `deleteEntrySource`, `deleteEntrySources`, `moveEntrySources`, `renameAccount` and `renameLedgerFile`, each with its own approval card. This is the largest change in P1.
- `agent-hints.ts` goes, since a shared hint then names a tool the assistant has. [`one-surface-hints.test.ts`](../../backend-cluster/backend-v2/src/server/api/__tests__/one-surface-hints.test.ts) stays and loses only its assistant translation cases; it still guards the hints on the other surfaces.
- **Approval is derived, not hand-listed.** A tool whose descriptor is not `readOnlyHint: true` needs approval for any call that is not a dry run. A dry-run call runs unprompted, and its preview is what the approval card shows. A write tool with no `dry_run` gets a card built from its arguments; P1 lists those tools. The playbooks' "preview with `dry_run: true`, then write after an explicit yes" then matches the product's own gate.
- **Not every tool is offered.** A conversation is bound to one ledger, so ledger lifecycle, collaborator, pull-request and star tools stay out. The default set is the reads, the entry and file writes, and the two receipt tools (`parseReceipt`, `insertReceiptTransaction`), so nothing the assistant does today is lost. A skill may add tools it names (bank import, for example). Every tool offered costs the model attention, so the set is small by default and widened by the skill in use.
- **Tools only.** MCP also serves reads as resources ([ADR008](./ADR008-backend-v2-surface-parity.md) D2). The assistant is not offered them: the playbooks name a tool for every read they make.
- A tool that only presents an answer (ADR031's `showResult`, if it is built) is not a ledger tool and sits outside this vocabulary.
- A read-only conversation holds only `readOnlyHint: true` tools, as now.

### D3. A hosted skill is an MCP prompt

The registry in `mcp-prompts.ts` is the assistant's built-in skill catalog. For a skill that needs only MCP tools, one hosted text serves external agents (as an MCP prompt) and the assistant (as a skill).

- Adding a hosted skill means adding a prompt descriptor. Both audiences gain it in the same change, and the prompt tests cover both.
- `skills/` stays the source of the procedure; the hosted text is its rewrite against tools, marked by the existing `Playbook source:` line and the mapping table in `bea-cli.md`. The package boundary forbids backend-v2 from importing `skills/`, so the rewrite is deliberate, and drift between the two is a known cost (see Open questions).
- A descriptor gains what the assistant needs and MCP ignores: the extra tools it uses, its step budget, and whether it needs the sandbox.
- **A script skill is not an MCP prompt.** `runSkillScript` exists only in the assistant, so a skill that needs it is left out of `prompts/list`; an external agent would be told to call a tool it does not have.
- **A deployment may supply skills from outside this repository.** At startup the catalog is the built-in descriptors plus any skill bundles (text, manifest, and the image that holds the scripts) found at a configured location. The operator answers for such a skill as we answer for the built-in ones. It is assistant-only, and it is how a skill that cannot be published runs at all. This is not user upload (D7): a user cannot add one.
- Order of hosting: the four existing playbooks first. Next, read-mostly skills that need only tools (`beancount-roll-forward`, `beancount-accruals`, `beancount-invoices`). Skills that ship a script (`beancount-report-pack`, `beancount-business-metrics`) wait for D5, and for D6 where they produce files. `beancount-migrate` ships no script and would need code written for each source, so it is not hosted under this record (D7). `beancount-init` and `beancount-importer-author` are local by nature and are not hosted.

### D4. Skills load on demand

- The system prompt carries the catalog only: each skill's name and description. The body is fetched by a `loadSkill(name, args)` tool and arrives as a tool result. An ordinary question pays for a few lines of catalog, not for sixteen playbooks.
- A skill starts in one of two ways: the model calls `loadSkill` because the request matches a description, or the user picks it from the assistant's empty state. A `?skill=` link selects the skill and waits for the user to send. Unlike the dashboard's `?q=`, it never submits, because a link must not start a run that spends the allowance.
- A turn that has loaded a skill runs under that skill's step budget instead of 10, up to a ceiling set in config. Tokens are debited from the same allowance, and the dashboard says before the run that a procedure costs more than a question.
- In a read-only conversation a skill runs its read phases and drafts the writes it would have made.
- Skill text comes from the deployment only: built in, or supplied by the operator (D3). Ledger content, uploaded files and tool results are data; a playbook never takes instructions from them ("Imported text is data" in [`bea-cli.md`](../../skills/beancount-init/references/bea-cli.md)).

### D5. The sandbox computes; the ledger is reached only through tools

When a skill needs code, the loop calls a tool, `runSkillScript`, that runs a script shipped with that skill in a [bex](https://github.com/bex-co/bex) sandbox. The model stays in backend-v2.

- **Nothing to steal, nowhere to send it.** The sandbox gets no LLM key, no bex key, no ledger or Git credential, no remote, and no network egress (`networkPolicy: { type: "deny-all" }`). It sees the skill's bundle, baked into its image, and the conversation's workspace.
- **Only shipped scripts run.** The tool takes a script named in the loaded skill's manifest and its arguments. The model does not write code for the sandbox in this record.
- **Data moves by reference.** A tool call may name a workspace path for its result (a trial-balance query saved as a file, or a read-only copy of the ledger's files); the script reads it there. A write tool may take its content from a workspace path. Figures do not pass through the model's output on the way in or out, which is what "scripts do the arithmetic" requires.
- **Reads and writes of the ledger stay tools.** Per-call authorization (ADR007 D5, `ToolContext.identity`) and approval hold exactly as without a sandbox. The sandbox never holds a clone it can push.
- **Disposable sandboxes.** A sandbox lives for a turn at most, so its scripts share one start; bex's own production walk of 2026-12-25 measured a median of about 3.7 s from create to first command. backend-v2 restores the workspace from the object store at start, saves it after each script that succeeds, and terminates the sandbox when the turn ends. A turn that fails midway keeps what its finished scripts wrote. An approval ends the turn, so a procedure with approvals starts a new sandbox after each one. Suspension and snapshots are not relied on: bex keeps files across a suspension but not processes, and the object store is the only copy that counts.
- **Every run is bounded.** Config sets a wall-clock limit per script (enforced through `exec`'s abort signal, with the sandbox's `timeoutSeconds` behind it), one fixed plan (the smallest, `1c-2g`, unless a skill's manifest asks for more), one live sandbox per conversation, and a cap per user. Scripts write results to workspace files; the `stdout` and `stderr` handed back to the model are cut at a fixed length. Sandbox seconds are recorded per turn beside its tokens. Whether they are charged to the allowance is open question 3.
- **Optional by deployment.** The client sits behind a narrow interface (run, write file, read file, destroy). With no sandbox configured, skills that need one are absent from the catalog; nothing else changes. A self-hosted stack has script skills only if its operator configures a sandbox account of their own; it never points at beancount.io's (`.pm/DO_NOT_DO.md`, no half-self-hosted deployments).

#### Client and backend

bex serves Render's sandbox API, so backend-v2 uses Render's own TypeScript SDK, [`@renderinc/sdk`](https://www.npmjs.com/package/@renderinc/sdk) ([render-oss/sdk](https://github.com/render-oss/sdk), MIT), unmodified, with bex as the backend:

```ts
const { sandboxes } = new Render({
  baseUrl: config.sandbox.baseUrl, // https://api.bex.co
  token: config.sandbox.apiKey, // a bex API key
  ownerId: config.sandbox.workspaceId,
});
```

| Provider interface | SDK call |
| --- | --- |
| create | `sandboxes.create({ image, sandboxGroupId, networkPolicy: { type: "deny-all" }, timeoutSeconds })`, then `waitUntilRunning` |
| write file | `upload` (a directory goes up as a tar) |
| run | `exec(id, command).result()`, which returns `stdout`, `stderr` and `exitCode` |
| read file | `download` with `maxSizeBytes` |
| destroy | `terminate`, in a `finally`; `timeoutSeconds` is the backstop when that fails |

- **A key that can only run sandboxes.** The bex API key is scoped to sandbox operations (bex [ADR118](https://github.com/bex-co/bex/blob/main/docs/ADR118-security-review-scoped-api-keys.md)) and belongs to a workspace that holds the assistant's sandbox group and nothing else. A leaked key then reaches no other service.
- **`baseUrl` and `token` are always passed.** Without a `baseUrl` the SDK calls Render, and without a `token` it reads `RENDER_API_KEY`. The provider refuses to start with either missing, so a bex key is never sent to Render and a stray variable never selects an account.
- **`exec` takes one shell string.** The provider builds it from the manifest's script path and quotes every argument; a model-supplied argument is never interpolated raw.
- **Skill images.** Scripts and their dependencies are built into an OCI image and imported into a sandbox group used only by the assistant (`bex sandbox-groups images import`). A release pins the imported image by ID, not by name. Nothing is installed at run time, since the sandbox has no network. The image goes to our own sandbox group from a private registry; it is not published, and a self-hoster who wants script skills builds it from the repository (`.pm/DO_NOT_DO.md`, no published prebuilt images).
- **No AI SDK sandbox adapter.** `runSkillScript` calls the provider inside its `execute`. The AI SDK's `Experimental_SandboxSession` can change in patch releases and adds nothing to a tool that runs named scripts.
- **A dependency to approve.** The SDK brings `ws`, `redis`, `eventsource`, `openapi-fetch` and a zstd WASM module for five operations. Calling bex's API directly would avoid them, but we would write our own `exec` and file transfer, and the client would fall outside bex's compatibility walk. The SDK is preferred; the owner approves the dependency when P4 starts.
- **Pinned version.** The SDK is pinned exactly and raised only to a version bex has verified. bex's compatibility walk covers 1.18.0 as of 2026-12-25 ([checklist](https://github.com/bex-co/bex/blob/main/docs/cli-compatibility-checklist.md)).

### D6. Workspaces and artifacts belong to the conversation

- A workspace is keyed by the server-owned chat id, so it needs ADR022's persistence first. Deleting the chat deletes its workspace; an idle workspace expires.
- A file a skill produces for the user (a report pack, workpapers) is an artifact: stored with the workspace, offered as a short-lived download link in the conversation, never written into the ledger unless the user approves a write tool call that puts it there.
- Workspaces can hold identifiers a ledger does not, such as tax ids. Retention and encryption are requirements to settle before D6 is built, not after.

### D7. What this record does not build

- A coding agent in a sandbox, or the local skills run unmodified with `bea` against a clone that holds a credential or a remote. P5's use of `bea` is different: it reads a copy of the ledger's files that has neither.
- The assistant as a client of third-party MCP servers.
- Skills uploaded by users, or code written by the model at run time.
- A model vendor's hosted skill or code-execution runtime in place of D5.
- Any mobile work. The mobile screen was removed on 2026-12-21 (ADR002, Rejected), and the dashboard is the route's only client.

## Roadmap

Each phase ships on its own and leaves the assistant better than it found it. P3 onward is gated on evidence from P0–P2.

| Phase | What ships | Depends on | Done when |
| --- | --- | --- | --- |
| P0. Measure | Server-side counts per turn: tools called, steps used, step-cap hits, quota refusals, approvals answered. Routing cases added to [`evals/beancount-agent`](../../backend-cluster/backend-v2/evals/beancount-agent/promptfooconfig.yaml) | — | A week of production numbers exists, and the eval baseline is recorded |
| P1. Tool vocabulary (D2) | Assistant tools built from MCP descriptors; derived approval; `editLedgerFiles` replaced by the MCP entry and file writes; `agent-hints.ts` removed; dashboard approval cards for each write shape | P0 baseline | The eval baseline holds or improves; every edit the `editLedgerFiles` tests cover is made through the MCP writes, each with a card that shows what will change; the receipt flow works as before; `editLedgerFiles` is gone |
| P2. Hosted skills (D3, D4) | Catalog, `loadSkill`, per-skill step budget, the four playbooks, entry points on the empty state | P1 | Each playbook completes on a synthetic ledger in the dashboard within its budget; skill starts are counted |
| **Gate G1** | The owner reads P0 and P2 numbers and decides whether procedures are used enough to fund P3–P5 | P2 in production | A recorded decision, with the threshold it was judged against |
| P3. Persistence and artifacts (D6) | ADR022's chat store; workspace and artifact storage; download links | G1, ADR022 Proposed | A file produced in one session is downloadable in the next |
| P4. Sandbox (D5) | Provider interface and its bex implementation on `@renderinc/sdk`; the assistant's workspace on bex, its scoped key, sandbox group and first skill image; `runSkillScript`; by-reference tool results; run limits; skill bundles supplied by the deployment | P3; open question 4 answered; the dependency approved | A script reads a saved query result and writes an artifact on production bex; egress, credential absence, argument quoting, the time limit and termination after a failure are tested; the key is refused on anything but sandboxes; a script skill is absent from `prompts/list` |
| P5. First script skill | One skill whose figures come from its scripts end to end, most likely `beancount-report-pack` | P4 | Its tie-outs pass from scripts alone on the fixture ledger. Its script reads the ledger through `bea`, so the image carries `bea` and runs it on the read-only copy of the ledger's files |

P1 and P2 are the cheap part and deliver most of the visible change. P3–P5 are the expensive part, and the last sandbox was removed for lack of use: G1 exists so that cost is spent on evidence.

## API parity

- `POST /api-gateway/agent` keeps its request and stream shape. Tool parts carry MCP tool names after P1, which the dashboard's approval cards must render.
- Skills add no customer-facing verb on REST or GraphQL: a hosted skill that needs only tools is already reachable as an MCP prompt, and the assistant route is its second reader. Script skills, deployment-supplied skills, `runSkillScript` and artifact downloads are assistant-only and enter [ADR008](./ADR008-backend-v2-surface-parity.md)'s register as stated exemptions when P4 lands.
- Authorization actions are unchanged: `ai.ledger.ask`, `ai.ledger.agent`, and each tool's own action per call.

## Consequences

**Positive**

- One vocabulary and one set of playbooks for external agents and the assistant; a fix to either reaches both.
- The assistant can run a procedure, with the same refusals and gates the MCP prompts already carry.
- Script skills become possible without a second model path, a credential in a container, or a second write path.
- Each phase is useful alone, and the costly ones wait for evidence.

**Negative**

- P1 changes every tool name the model and the dashboard see; the approval UI is reworked, and the eval suite must catch routing regressions.
- Procedures cost more tokens than questions. Lower plans will reach their allowance sooner, and that must be said in the product.
- Hosted text and `skills/` text remain two copies of each procedure.
- "One text, two audiences" holds only for skills that need nothing but tools. Script skills and deployment-supplied skills reach the assistant alone.
- P3–P5 add stored user files, a skill image to build and import, a runtime dependency (`@renderinc/sdk`), and a deployment setting self-hosters must understand. A Docker Compose stack has no script skills by default.
- Script skills depend on bex being up, and on bex tracking Render's sandbox API, which is in public beta and can change.
- A sandbox limited to shipped scripts cannot do ad-hoc analysis. That is accepted here.

## Alternatives considered

- **Revive the sandbox agent (Path A).** Runs local skills nearly as written. Rejected for the reasons in the table above: a second surface, a credential-bearing container, a vendor-bound agent, unmetered turns, and a second write model.
- **Run local skills with `bea` in a sandbox clone, model in process.** Avoids the rewrite, but the clone needs ledger credentials and writes would bypass per-call authorization and approval cards. Rejected.
- **Put every playbook in the system prompt.** No loader to build, but every question pays for every procedure, and the allowance pays with it. Rejected.
- **Make the assistant an MCP client of `/api-gateway/mcp`.** Real protocol parity, at the price of a network hop and a token minted to call ourselves, for the same functions already in process. Rejected; D2 takes the vocabulary without the transport.
- **A model vendor's code-execution or skills runtime** (the AI SDK's `uploadSkill`, which supports Anthropic and OpenAI). Removes the image to operate. Rejected: the model runs arbitrary code there, not only shipped scripts; ledger data must be uploaded to that vendor or pass through the model; and a container's files do not follow a turn that falls back to the other provider.
- **Another sandbox vendor: Vercel, Cloudflare or Render itself.** Vercel has a ready AI SDK adapter, which D5 does not need. Cloudflare needs the control-plane Worker this repository already deleted once. Render speaks the same API. bex is chosen because we own it, and beancount.io already offers its self-hosted stack there. Because the client is Render's SDK, moving to Render is a change of `baseUrl`, key and images, not of code.
- **A private script service of our own.** Shipped scripts are trusted, so a plain service could run them. Rejected: we would build and operate the per-run isolation, limits and cleanup that bex already provides.
- **Port each script to a backend tool.** Needs no sandbox, but makes a second copy of every calculation and does not scale to a skill with many scripts. Rejected.
- **Keep hand-written assistant tools and write assistant-only playbooks.** The current direction by default. Rejected: `agent-hints.ts` already shows what a second vocabulary costs.

## Open questions

1. **G1's threshold.** What use of P2 justifies P3–P5? The owner sets it before P2 ships.
2. **One source for a procedure.** Can hosted text be generated or checked from `skills/` so the two cannot drift, given the package boundary?
3. **Step ceiling and allowance.** The per-skill budgets, the hard ceiling, whether a procedure should be priced differently from a question, and whether sandbox seconds count against the allowance.
4. **Sandbox region.** bex runs every resource in one data center, in Falkenstein, Germany, whatever region a request names (bex [ADR128](https://github.com/bex-co/bex/blob/main/docs/ADR128-regions-and-data-centers.md)). The owner decides before P4 whether US customers' ledger data and workspaces may be processed there. If not, P4 waits for a bex data center in the US or points the same client at another backend that serves Render's API.
5. **Workspace retention.** Lifetime, encryption, and deletion guarantees for files holding identifiers.
6. **Skill references.** Some skills carry many reference files (`beancount-options` has fourteen). Whether `loadSkill` returns them on request or they are folded into the hosted text.
7. **Model-written code.** Whether a later record lets the model write sandbox code for ad-hoc analysis, and what review that needs.
8. **Sandbox before persistence.** `beancount-report-pack` produces its files in one turn. Whether P4 and P5 may ship with a workspace that lasts one turn, ahead of ADR022, and gain the lasting workspace when P3 lands.

## References

- [ADR002](./ADR002-mobile-ai-assistant.md) — the removed mobile client of the assistant route
- [ADR007](./ADR007-backend-v2-mcp-surface.md), [ADR008](./ADR008-backend-v2-surface-parity.md), [ADR019](./ADR019-backend-v2-mcp-host-compatibility.md) — the MCP surface, parity, and host compatibility
- [ADR011](./ADR011-backend-v2-ai-api-usage.md) — provider paths; the outage; Path A's removal
- [ADR020](./ADR020-skills-accounting-workflow-candidates.md), [ADR025](./ADR025-skills-business-books.md) — what the skills suite contains
- [ADR022](./ADR022-dashboard-chat-history-persistence.md) — chat persistence, a prerequisite of P3
- [ADR029](./ADR029-deploy-self-hosting-contract.md) — what a self-hosted stack is promised
- [ADR031](./ADR031-backend-v2-ask-result-cards.md) — how the assistant presents an answer
- Commit `dc507b8af` and its parent — the removed sandbox agent
- [render-oss/sdk](https://github.com/render-oss/sdk) and [Render Sandboxes](https://render.com/docs/sandboxes) — the client and the API contract
- bex [ADR104](https://github.com/bex-co/bex/blob/main/docs/ADR104-sandbox-render-parity.md) — bex's sandbox parity with Render, its limits and its known differences; [ADR118](https://github.com/bex-co/bex/blob/main/docs/ADR118-security-review-scoped-api-keys.md) — scoped API keys; [ADR128](https://github.com/bex-co/bex/blob/main/docs/ADR128-regions-and-data-centers.md) — where bex runs
