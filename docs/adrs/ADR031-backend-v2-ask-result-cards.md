# ADR031: Ask result cards — figures computed from the ledger, shown as interactive views

- Status: Draft
- Status notes: Written 2026-12-13 from a production reproduction and a local proof of concept (not merged); the same day it gained what people ask finance assistants and where financial answers go wrong, from vendor documentation and published studies ([References](#references)). On 2026-12-14 the view catalogue (D4) was settled from how analytics assistants and UI protocols choose an answer's form, studies of text against charts, and the IBCS notation for business reports. Nothing is scheduled from this record until the owner moves it to Proposed.
- Date: 2026-12-13
- Owners: backend-v2 (the agent's presentation tool, figures, view choice), dashboard (cards), the only client of `/api-gateway/agent` since [ADR 002](./ADR002-mobile-ai-assistant.md) was rejected
- Baseline: `main` at `50c31934f` (2026-12-13).
- Scope: How the in-product agent behind Ask (`POST /api-gateway/agent`) presents what it found: when an answer carries a card instead of prose alone, which view a card uses, who computes the figures on it, what every card must state, what the reader can do on it, and how those choices are evaluated. Out of scope: widgets inside ChatGPT, Claude or other MCP hosts (MCP Apps), layouts composed by the model, advice that needs no ledger query, a mobile client (its screen was removed when ADR 002 was rejected), chat history ([ADR 022](./ADR022-dashboard-chat-history-persistence.md)), and any new data capability. It adds no roadmap items; only `/pm` writes the board.

## Context

### What Ask does today

The agent ([`beancount-agent.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/service/agent-handler/beancount-agent.ts)) answers with the AI SDK `UIMessage` stream. It finds figures with `runBqlQuery`, which returns the query's **rendered text** ([`bql-query-tool.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/tools/bql-query-tool.ts)); that text is byte-identical to MCP's `runBqlQuery` and GraphQL's `queryShellText` (`cross-surface-parity.test.ts`). The instructions end with "Answer concisely, with concrete numbers", so the model writes every figure into its prose, including totals and shares it adds up itself. The dashboard ([`agent-message-list.tsx`](../../dashboard/src/features/ai-agent/pages/agent/agent-message-list/agent-message-list.tsx)) renders that prose as Markdown and each query as one collapsed line. Tool parts already map to components for approvals (ledger edits, receipt inserts), so the rendering path for a card exists.

### What a reproduction showed

On 2026-12-13 a QA account asked Ask on beancount.io, over an example ledger, "2017 年 8 月我的钱都花在哪了？按类别列出来。" (where did my money go in August 2017, by category). The agent ran one query (9.6 s) and answered with 20 accounts as a bulleted list under six headings, then three totals. Every figure matched a direct query, but the three totals were the model's own arithmetic, the list ran past one screen, only two of the six groups got a total and none a share, the answer compared one account (rent) with a whole category (taxes), and taxes (52.7 %) sat beside discretionary spending.

A local baseline on the same code, eight questions over the SAMPLE ledger, with `gpt-5.5` as the model (no Anthropic key was available locally), confirmed the pattern: 135 figures in the replies, **45 of them computed by the model**, and all 15 percentages. They were correct in these runs. Nothing made them so. Replies to the main question took 12–14 s and ran 650–960 characters.

### What people ask a finance assistant about their own books

No ledger, bank or budgeting assistant publishes how often each kind of question is asked. What vendors document is which questions their assistants are built for. Across Monarch, Copilot Money, Cleo, Ramp, Mercury and Intuit's QuickBooks assistant, and the BookSQL accounting benchmark, questions about the user's own books fall into eight kinds. The grouping is ours; the examples are the vendors'.

| # | Kind | Examples from the sources |
| --- | --- | --- |
| 1 | A total for a category, payee or account over a period | "How much have I spent on dining out over the last 18 months?" (Monarch); "How much have I spent at Target this fall?" (Copilot Money) |
| 2 | A comparison: period against period, or against the user's own average | "How does my restaurant spending compare to last month?", "Where am I overspending this month compared to average?" (Monarch); "Which vendors increased 30%+ this quarter vs last?" (Ramp) |
| 3 | A ranking or a breakdown | "Categorize last month's expenses and show me where I spent the most" (Mercury); "What are the top 5 spend categories with MoM deltas as a table?" (Ramp) |
| 4 | A trend | "graph our burn over the last 6 months, and tell me how quickly our burn rate is increasing month over month" (Mercury) |
| 5 | Why a number changed | "Why did my net income drop last quarter?", "What drove up my marketing expenses last month?" (Intuit); "Why did my net worth change this month?" (Monarch) |
| 6 | Recurring charges | "What are all the subscriptions I pay for currently?" (Monarch); the most expensive subscription (Cleo) |
| 7 | An exception list | "List all unmatched transactions over $500 from October" (Ramp); "Which of my accounts charge fees?" (Monarch) |
| 8 | Balances, receivables, net worth | customer open balances and invoice values (BookSQL); net worth (Monarch) |

Advice ("should I pay off debt or buy a house?") and product how-to questions are promoted too; they need no query over the ledger.

The only usage numbers come from general chatbots. In 1.53 million ChatGPT and Gemini prompts from an opt-in US and India panel (August–October 2025, a preprint), finance made up 5–6 % of conversations; within finance, analysing one's own money ("where is my money going?") was 14–18 %, and looking up outside facts was the largest intent at about 40 %. None of this gives Ask's own mix; Ask's logs will (D8).

Three patterns repeat across the vendors:

- **An answer is several pieces.** Ramp returns a report with charts, tables and written insights, and takes follow-ups that re-slice it ("break this down by department") or change the period ("show last quarter vs this quarter"). Users ask for compound answers in one prompt: a trend and its growth rate, or a ranking with month-over-month changes as a table.
- **Code does the arithmetic.** Cleo filters and calculates with deterministic tools and keeps the model to interpreting the request and writing the reply. Even so, its own benchmark on one user's month got 17 of 21 figures right, and every system it tested struggled with one-off transfers and reimbursements.
- **Aggregates and lookups are different jobs.** Ramp's agent skills send totals, trends, rankings and breakdowns to one skill and transaction pulls and vendor spend to another: the same split as a summary view against a table of postings.

### Where financial answers go wrong

The failure modes are well documented, mostly by vendors' own instructions to their agents and by text-to-SQL research on accounting data:

- **Periods.** Questions name periods loosely ("this fall", "since January", the last financial year), and "this quarter" can mean quarter-to-date or the whole quarter. Date filters are a main failure of current models on BookSQL, and Ramp warns that its end dates are exclusive.
- **Signs and columns.** Models mix up debit, credit and amount columns (BookSQL). In Beancount an expense posting is positive and an income posting negative, and a refund is a negative expense posting that a total nets out.
- **Transfers and reimbursements.** Moving money between one's own accounts is not spending. In a double-entry ledger such a transfer never touches `Expenses` or `Income`, so totals over those accounts exclude it; a question about money leaving an account counts it unless it is taken out.
- **Payee variants.** "Delta Air Lines" and "Delta Airlines" are one payee to a reader and two to a query; Ramp's agent flags such variants.
- **Overlapping measures.** Adding two measures that share transactions double-counts them, and an open invoice is a commitment, not money paid (Ramp).
- **Hard query shapes.** Nested period comparisons, distinct counts and filters by account type fail more often (BookSQL).
- **Partial results.** A result cut at a limit must say so.
- **Several units.** Beancount ledgers often hold several currencies and commodities. None of the sources covers this beyond one note that a vendor's agent lacks it.

### What others do

- ChatGPT's Intelligent UI (October 2026) answers with text, charts, buttons and small apps chosen by the model. A third-party analysis describes a streamed markup compiled on the server, a closed catalogue of about 70 native components, a sandboxed runtime, and tool results referenced by id rather than copied by the model. OpenAI offers no developer API for it.
- In the AI SDK, a typed tool part maps to a component (the pattern Ask already uses for approvals); json-render lets a model compose components from a catalogue; MCP Apps lets a server ship an HTML view into a host.

### How assistants choose an answer's form

No product or protocol found offers every chart form to its agent. The practice that repeats is a small catalogue the client owns, a default chosen by rule from the question and the result, and a way for the reader to switch.

- **Not every answer is a chart.** In a crowdsourced study of a conversational assistant, 41 % of participants wanted no chart at all after a comparison question with a simple answer, and called text precise and not overly complicated; those who wanted a chart wanted the answer among the other data points (Hearst and Tory, 2019). Text helps readers recall exact values and charts help them recall trends (Kim et al., in Hearst, 2023). Preference for a chart, a table or text varies with the reader (a 2024 preprint). Chatbots that answer with text and charts drew users into longer analyses (grouping, filtering, comparing) than voice alone (Setlur and Tory, 2022). Power BI Q&A and ThoughtSpot show a single value as a number card.
- **The agent gets a few forms; the full library stays behind it.** ThoughtSpot has more than twenty chart types, but its Spotter agent works with standard charts (bar, line, donut) and the rest are reached by editing the answer. Databricks Genie Code creates bar, line, point map, scatter, pie and counter charts from language, out of a longer list for dashboards. Tableau Pulse organises its answers by 14 insight types (period-over-period change, top contributors, unexpected values…): kinds of question, not kinds of chart.
- **The reader can switch.** Power BI Q&A takes "as a pie chart" after the question; ThoughtSpot has a change-visualisation control; Genie takes a follow-up asking for another chart.
- **The client owns the catalogue.** In Google's A2UI the agent can request only components in the client's catalogue, and unknown types are rejected. OpenAI's guidelines for apps in ChatGPT use cards "only when visual interaction improves the workflow", and limit an inline card to two actions with no drill-ins, tabs or deeper navigation.
- **Rules pick the default.** Automatic presentation since Mackinlay (1986) first drops the forms that cannot express the data faithfully, then ranks the rest by how accurately they are read; Tableau's Show Me (2007) turned this into a default plus ranked alternatives. Models still choose wrong chart types: benchmarks of LLM chart generation count it as a distinct error (VisEval, 2024), and it remains after execution checks (a 2026 preprint).
- **Finance has a notation.** IBCS, whose notation part is ISO 24896:2026, rests on one rule: what means the same looks the same. Actuals are solid and dark, the previous year solid and light, plans outlined and forecasts hatched; time runs along the horizontal axis and structure (categories) down the vertical; variances get their own charts and waterfalls; speedometer gauges are dropped as ineffective.
- **Some forms are read badly.** In a 2024 study of visualisation literacy, stacked area, area and stacked bar charts were the hardest; reading one value off a stacked area chart was 10 % accurate, mostly because readers took a stack's height for the category's own value.

### What we already have

The BQL page's result table, CSV export and `?query=` deep link ([`query-result-card.tsx`](../../dashboard/src/features/bql/components/query-result-card.tsx)); report charts for a hierarchy ([`hierarchy-tree-map.tsx`](../../dashboard/src/features/reports/balance-sheet/hierarchy-tree-map.tsx)), money flow ([`cash-flow-sankey.tsx`](../../dashboard/src/features/reports/overview/components/cash-flow-sankey.tsx)), income against expenses ([`income-expenses-chart.tsx`](../../dashboard/src/features/reports/overview/components/income-expenses-chart.tsx)), stacked periods, budgets and net worth; the balance sheet's and trial balance's folding account tree with totals ([`hierarchy-list.tsx`](../../dashboard/src/features/reports/balance-sheet/hierarchy-list.tsx)), and the reports' table of values per period ([`chart-period-table.tsx`](../../dashboard/src/features/reports/components/chart-period-table.tsx)). No report shows investment holdings. The BQL page's own chart rule ([`chart-utils.ts`](../../dashboard/src/features/bql/lib/chart-utils.ts), Fava's: exactly two columns, one unit) does not fit Ask: the queries the model writes for "where did my money go" have an account, an amount and a currency, and a category often holds two units (USD and a 401(k) unit).

## Decision drivers

- Every figure a reader sees on a card, and every total, change or share the model states, comes from the ledger through code.
- Every card says what it counted: the dates, what it left out, and whether it is complete.
- The answer reads at a glance; detail is one tap away and never a model call.
- The reader can check it: the query, the rows, and the BQL page are on the card.
- The same question gets the same view, and the choice is testable.
- A card appears only when it adds to the words; a single figure stays a figure.
- What means the same looks the same on every card.
- Existing renderers and formatters are reused; no new dependency.
- The prose still answers on its own, for a client that shows no cards.
- Not slower than today.

## Decision

### D1. A presentation tool, separate from exploration

The agent gains `showResult`. It takes the query whose result the reader should see, the intent (D4), the view the reader asked for if they named one ("as a table", "as a line"), a title in the reader's language, the period as a start date and an exclusive end date, the account level to group by, and up to three follow-up questions. The model calls it once per answer, after any exploratory queries, at the point in the reply where the card belongs (parts keep their order). A question that asks for several things is answered inside one card: several headline figures are a `summary`, a trend carries its growth rate, a comparison table carries its change columns.

`runBqlQuery` stays as it is: its text keeps parity with MCP and GraphQL, and exploratory queries stay one collapsed line instead of each becoming a card.

### D2. The server computes every figure on a card

`showResult` runs the structured query (the same `ledgerShell.queryShell` the BQL page and MCP's `runBqlQueryStructured` use) and builds the view's figures in code:

- exact decimal sums, never floats;
- every derived figure, too: changes between periods in amount and percent, the average of earlier periods a comparison uses as its baseline, growth rates, shares;
- accounts grouped by the requested level (`Expenses:Food:Restaurant` under `Expenses:Food`), each group with its accounts;
- the unit with the largest total is the card's unit; other units are listed apart and never added in;
- all-negative amounts (income) are shown as magnitudes; mixed signs get no shares;
- a result cut at the row ceiling yields no total, and an empty result yields no card (the model says so in words).

### D3. The model reads back the card's figures, not its rows

The tool's `toModelOutput` hands the model the card's figures (total, groups, shares, changes, top accounts, other units, the period, what was left out), with one instruction: give the takeaway in one to three sentences, cite only these figures, do not list the rows again. The client still receives the rows (up to 200 for the table). History conversion passes the tool set (`convertToModelMessages(..., { tools })` in [`self-hosted-agent-handler.ts`](../../backend-cluster/backend-v2/src/features/ai-agent/service/agent-handler/self-hosted-agent-handler.ts)), so the history the client re-sends is shaped the same way on later turns.

### D4. The view is chosen by rule, from the intent and the data's shape

The model declares what the reader is asking; it does not pick a chart. The server checks the result's shape and picks the view from a closed catalogue the client renders, falling back to a table when the shape does not fit. Aggregates get a summary view; lookups and exception lists get a table of postings.

The first choice is whether to show a card at all. A single figure is printed as a figure, never as a one-bar chart; a balance the reply states in one sentence gets no card, as in the proof of concept; advice gets prose. A chart is the default where it helps most, for trends and for comparing many parts, and the reply still states the exact figures (D7).

The intents come from the eight kinds of question in [Context](#what-people-ask-a-finance-assistant-about-their-own-books), plus four the vendors' examples underplay: financial statements, parts over many periods, investment holdings (common in Beancount ledgers; the sources are budgeting and small-business tools), and several headline figures at once. The views are design choices made by the rule in [How assistants choose an answer's form](#how-assistants-choose-an-answers-form): drop the views the result cannot be shown in faithfully (the vetoes below), then take the most accurately read of the rest. Position and length on a common baseline are read more accurately than area and angle (Cleveland and McGill, 1984), which is why bars lead; no study comparing chart forms for financial questions was found, so D8 tests each choice before it ships. The step is the one in [Sequencing](#sequencing).

| Kind | Intent | Shape | View | Instead, when | Step |
| --- | --- | --- | --- | --- | --- |
| 1 | `total` | one figure, from its postings | the figure, its dates and the number of postings; the postings as a table on demand | several units: one figure per unit | 2 |
| — | `summary` | two to four headline figures for one period (income, spending, savings rate) | a row of figures, each with its change against the previous period | more than four: a table | 2 |
| 2 | `compare` | parts × two periods, or a period against the average of earlier ones | one part: both figures and the change in amount and percent. Several: bars of the change, largest first, increases and decreases in two hues | asked for a table: a table with change columns | 2 |
| 3 | `breakdown` | one period, parts of one sign | ranked bars with the total and shares, drill into groups | more than 10 parts: top 9 and Other; mixed signs: a table | 1, proof of concept |
| 4 | `trend` | one to four series over time, in one unit | one series: columns for discrete periods, a line past ~24 points or for days; two to four (income and spending, several accounts): lines or paired columns, labelled directly; a growth rate when asked | a ratio such as the savings rate: its own chart, never a second axis | 2 |
| 5 | `explain` | parts × two periods | the change as the headline, then a waterfall from the earlier figure to the later one when both ends matter (net income, net worth) | more than eight parts, or only the movers matter: the parts ranked by signed contribution (diverging bars); each part one tap from its postings | 2 |
| — | `statement` | an income statement or balance sheet for a period, optionally against an earlier one | the statement as an indented table with subtotals that folds by level, reusing the reports' account tree; change columns for two periods | — | 3 |
| — | `matrix` | parts × three or more periods | a table, one column per period, cells shaded by amount in one hue, with total row and column | up to five parts and the question is how the mix changed: small multiples | 3 |
| 6 | `recurring` | payees that repeat at a cadence | a table: payee, amount, cadence, last date, next expected | — | 3 |
| 7 | `list` | postings matching a filter | a table, sorted, with the filter stated | one transaction: the entry with its postings and a link to its source line | 1, proof of concept |
| 8 | `balances` | accounts at a date, or one series over time | the figure and a table per account; net worth over time as a line | — | 3 |
| — | `holdings` | positions at a date, with cost and market value | allocation as ranked bars by market value; unrealised gain or loss per holding as diverging bars; value and cost over time as two lines in one unit | no price for a commodity: at cost, stated on the card | 4, after unit conversion is decided |
| — | `hierarchy` | two or more levels, more than ~20 leaves, all positive | a treemap with drill-down, reusing the balance sheet's | figures must be read: the statement table or ranked bars | 4 |
| — | `composition over time` | time × up to five parts | small multiples: one small column chart per part on a shared scale | asked for one chart: stacked columns with a table beside them | 4 |
| — | `flow` | sources to uses | a Sankey, reusing Overview's | more than ~15 nodes: fold small ones | 4 |
| — | `budget` | actual and budget per part | a meter list | — | 4 |
| — | `pace` | spending so far in a period against an earlier period or the average | this period's cumulative line against the comparison's, on one scale | — | 4 |
| — | `distribution` | the amounts of many postings ("what does a grocery trip usually cost?") | a histogram with the median marked | few postings: the list | 4 |
| — | advice, how-to | no ledger query | prose, no card | — | — |

**Not in the catalogue:** pie and donut charts (ranked bars, or a segmented bar for one whole, are read more exactly), gauges and speedometers (a meter; IBCS drops them), radar and 3-D charts, two value axes, stacked area (the hardest form to read values from), scatter plots (ledger questions rarely relate two continuous measures), maps (a ledger records no places), and projections such as a forecast or a runway, which are not ledger figures until code computes them by a stated method (D2). A reader who asks for one of these gets the nearest catalogue view, and the reply says so in one sentence.

**One notation.** After IBCS, what means the same looks the same on every card: the current period is solid in the series hue, an earlier period the same hue lighter, an average a line, a budget outlined, a projection hatched; increases and decreases keep the same two hues; time runs left to right and parts are horizontal bars, largest first.

**The reader's choice.** A reader can switch any card to its table, and to any other catalogue view that passes the result's vetoes. A view the reader names in words is honoured when it passes them; when it does not, the card uses the default and the reply says why ("the amounts include refunds, so a treemap cannot show them").

Whatever the intent, the shape vetoes some views: negative amounts rule out area forms (treemap, pie, segmented bar); two units never share an axis; two measures never get two axes; more than about eight meaningful parts become a table or top N and Other; a truncated result gets no summary view.

### D5. Every card says what it counted

Each card states, and the model's figures (D3) carry with them:

- **The period as dates.** "This quarter", "this fall" or "last year" becomes a start and an end date, printed on the card. When a phrase has two readings (quarter-to-date or the whole quarter), the agent answers the likelier one, says which in the reply, and offers the other as a follow-up, so correcting it is one tap rather than a clarifying round trip.
- **What was left out.** Other units (with their totals), and, for a question about money leaving an account, the transfers between the user's own accounts that were taken out.
- **Contra postings.** Refunds and reversals inside a total are counted and named, not silently netted.
- **Payee variants.** Payees that differ only in spelling or punctuation are flagged, not merged.
- **Completeness.** A result cut at a limit says so, and is never summed.

Measures that can share postings (spending and transfers out of the same account, paid and open invoices) are reported side by side, never added.

### D6. What the reader can do on a card

- **On the card, no model call:** drill into a group and back; include or exclude groups, with the total and shares recomputed exactly; switch to the table (the BQL page's table) or to another catalogue view the result allows (D4); read exact decimals.
- **Elsewhere in the app:** an account opens its journal filtered to the account and period; the query opens on the BQL page; the rows download as CSV.
- **A new turn:** the latest reply offers the card's follow-up questions, typically a re-slice ("by payee"), another period, or the other reading of an ambiguous one; a tap asks it.

The ranked bars are HTML, not canvas: every row is the bar, its figures, and the drill button or account link, so the view needs no second list for keyboard and screen-reader readers and follows the theme and text direction. Views that need a plotting library (trend, treemap, Sankey) reuse the existing ECharts components, each beside the table view.

OpenAI's guidelines for cards inside ChatGPT allow two actions and no drill-ins or tabs. Ask is the product's own place for questions about the ledger, so a card keeps its drill-down and view switch, but nothing deeper: more belongs on the BQL page or the report the card links to. D8's logs decide whether drill-down earns its place.

### D7. The prose stands alone; cards are progressive

The reply always carries its takeaway in words, with figures from D3, so a client without cards still answers the question, and a reader who prefers text (two in five, for a simple comparison, in Hearst and Tory's study) gets the exact figures without reading the chart; for a text-only client the precedent is a table sorted by amount with a subtotal and the D5 notes (Ramp). A client declares in its request that it renders cards, and only then is `showResult` offered to the model; older or other clients get today's behaviour. This must exist before any client other than the current dashboard reaches Ask.

### D8. A view ships when its evaluation passes

Each intent has evaluation questions with the expected intent and view, written from the eight kinds, and a second set that targets the failure modes: an ambiguous period ("this quarter"), a refund inside the period, a transfer between the user's own accounts, two spellings of one payee, a category holding two units, a result past the row ceiling, a period with no entries, an advice question that needs no query, a reader naming a view the result allows and one it does not, and a request for a form outside the catalogue. A run checks that every figure in the reply comes from a tool result (none computed by the model), that the view and the D5 notes are right, and how long the answer takes. The evaluation runs on the production model before a view ships, since the proof of concept used another.

After launch, each card records its intent and view, switches to the table or another view, views named in words, drill-downs, and follow-ups; a view whose switch rate is high is the wrong default for its intent. A view joins the catalogue only when a kind of question has no good view, the new view is read better than the table in the evaluation, and the logs show the question is asked; requests for forms outside the catalogue are logged as that evidence. The recorded intents are also the first measure of what Ask's users actually ask, which no published source gives.

## Proof of concept (2026-12-13)

Built locally, not merged: `showResult` with the `breakdown` and `table` views, D2, D3 and D6 on the dashboard; D5 only for other units and empty results. Same local stack, ledger, model (`gpt-5.5`) and eight questions as the baseline:

| | Baseline | Proof of concept |
| --- | --- | --- |
| Main question, three runs | 11.8 / 13.8 / 13.8 s | 5.2 / 5.7 / 4.6 s |
| Main question, reply length | 659 / 796 / 959 characters | 153 / 173 / 154 characters |
| Figures in the replies | 135, 45 computed by the model | 36, none computed by the model |
| Percentages in the replies | 15, all computed by the model | 13, all from the tool |
| "Where did my money go in August 2025?" | 31.4 s, eight queries | 5.5 s, one call |

The model chose well without examples: a card for every breakdown question, a table for a monthly series, prose for a balance and for a month with no entries. A follow-up tap produced a second card with figures matching a direct query. Not built: the intents of steps 2 to 4, switching to views other than the table, the period as dates and the rest of D5, the capability declaration (D7), and translations beyond English and Chinese.

## Consequences

- Figures on cards and in replies are correct by construction, and replies get shorter and faster when the model goes straight to the card.
- The tool's input grows with each intent (two periods for `compare` and `explain`, a cadence for `recurring`), and each intent needs its own server computation and tests.
- One more tool and one more section of instructions; the tests that list the agent's tools change with it.
- Cards travel in the history the client re-sends each turn: up to 200 rows per card against the 2 MiB request limit ([`body-parser-middleware.ts`](../../backend-cluster/backend-v2/src/server/middleware/body-parser-middleware.ts)). Long conversations with many cards need a lower cap or history trimming.
- A card is a snapshot of the ledger when it was answered. Today the conversation lives only in the tab; once [ADR 022](./ADR022-dashboard-chat-history-persistence.md) stores history, an old card needs its date and a way to run it again.
- Each view is a renderer to maintain on every client that shows cards, with its table, its notation and its evaluation; the catalogue grows only on evidence (D8).
- Some readers will ask for a form the catalogue leaves out and get the nearest view with a sentence of explanation.

## Alternatives considered

- **A model-composed layout** (a markup like Intelligent UI's, or json-render): rejected for now. Ask's results are typed tables, and a small set of views chosen by rule answers the eight kinds of question; a composed layout still needs every value checked against the data, and adds a dependency.
- **Every chart form the plotting library offers, chosen by the model:** rejected. Products with large chart libraries still give their agents a few standard charts, models still choose wrong chart types, the less familiar forms are read worse, and each view costs its server figures, D5 notes, table, accessibility and evaluation.
- **A chart on every answer:** rejected. A single figure reads best as a figure, and a large minority of readers prefers text for simple answers.
- **The BQL page's chart rule as is:** rejected. The queries the model writes have three columns and mixed units; the rule would draw nothing.
- **Structured rows from every `runBqlQuery`:** rejected. It breaks text parity with MCP and GraphQL, makes every exploratory query a card, and fills the history.
- **The client re-runs the query to draw it:** rejected. The figures could differ from what the model saw, and the model would still add up totals itself.
- **Ask a clarifying question for every ambiguous period:** rejected as the default. Answering the likelier reading, saying so, and offering the other as a follow-up costs the reader one tap only when the guess is wrong.
- **An MCP Apps view for ChatGPT and Claude:** a separate decision. Terminal agents, the main MCP clients, render no views.

## Sequencing

1. `breakdown` and `list` on the dashboard with D5 and D7, on the production model's evaluation.
2. `total` and `summary`; `compare` and `explain`, which share their data (parts over two periods); `trend` with up to four series; the one notation and switching between views. Comparisons and "why did this change" recur across the vendors' examples. Evaluation questions first.
3. `statement` and `matrix`, reusing the reports' account tree and period table; `recurring` and `balances`.
4. `holdings` once unit conversion is decided; treemap, composition over time, Sankey, budget, `pace` and `distribution`, reusing the report components where they exist.

A client other than the dashboard (there is none since ADR 002 was rejected) gets cards only after D7's capability declaration.

## Open questions

- Does the takeaway go before the card or after it? The model calls the tool first, so today the card leads.
- The reply follows the interface language, so a question in another language can get a mixed reply. This predates the cards; is it fixed here or separately?
- Should the next turn see what the reader excluded or drilled into? Intelligent UI keeps such state from the model.
- Is the card's unit the ledger's operating currency, or the unit with the largest total as in the proof of concept? And when units are converted, at cost or at market, and at which date? No source covers this for a double-entry ledger.
- What counts as spending? Taxes and pension contributions dominated the reproduced month, and a ledger marks nothing as discretionary. Should the reader's include and exclude choices be remembered?
- Should the tool apply the period to the query itself, rather than trust the query the model wrote to match the dates on the card?
- Recurring charges need cadence detection that the ledger does not record; is it computed per question, or kept?
- Should a reader be able to prefer text, with cards folded by default? Two in five readers in one study wanted no chart for a simple comparison.
- Is one card per answer enough? `summary` covers several headline figures; a question that needs two different views (a trend and a breakdown) would need two cards.
- Holdings need market prices and a conversion rule (the unit question above); which prices does a card use, and how does it say so when a commodity has none?

## Implementation status

Nothing is on `main`. The proof of concept lives on an unmerged local branch.

## References

Vendor pages show which questions products are built for, not how often users ask them; several features they describe are in beta and may change.

- Monarch, [About Monarch's AI Assistant](https://help.monarch.com/hc/en-us/articles/16116906962452-About-Monarch-s-AI-Assistant).
- Copilot Money, [Money Assistant tips and tricks](https://help.copilot.money/en/articles/16632134-money-assistant-tips-tricks).
- Cleo, [Introducing Cleo 3.0](https://web.meetcleo.com/blog/Introducing-cleo-3-0) (2025): deterministic tools for arithmetic, and a vendor-run benchmark on 129 transactions and 21 figures.
- Ramp, [Reporting Agent](https://support.ramp.com/reporting-agent/) and the [spend-analysis agent skill](https://agents.ramp.com/skills/ramp-spend-analysis).
- Mercury, [Mercury in ChatGPT](https://openai.com/business/plugins/mercury/).
- Intuit, [Understand business trends and anomalies with Intuit Intelligence](https://quickbooks.intuit.com/learn-support/en-us/help-article/intuit-ai/understand-business-trends-anomalies-intuit-intelligence/L6RpHl0M4_US_en_US).
- Kumar et al., [BookSQL: A Large Scale Text-to-SQL Dataset for Accounting Domain](https://aclanthology.org/2024.naacl-long.28/), NAACL 2024. Its questions are templated from 183 expert-written seeds, and a later study found errors in about 12 % of its reference queries.
- [arXiv:2608.02100](https://arxiv.org/html/2608.02100) (2026, preprint, not peer-reviewed): finance in 1.53 million ChatGPT and Gemini prompts from an opt-in panel; intents are multi-label, from a classifier with a micro-F1 of about 71.
- Cleveland and McGill, "Graphical Perception: Theory, Experimentation, and Application to the Development of Graphical Methods", *Journal of the American Statistical Association* 79 (1984).

Choosing an answer's form. Product documentation describes current versions and changes often.

- Hearst and Tory, [Would You Like A Chart With That? Incorporating Visualizations into Conversational Interfaces](https://www.researchgate.net/publication/338068536_Would_You_Like_A_Chart_With_That_Incorporating_Visualizations_into_Conversational_Interfaces), IEEE VIS 2019 short paper; the 41 % figure is as reported in Hearst, [Show It or Tell It? Text, Visualization, and Their Combination](https://people.ischool.berkeley.edu/~hearst/papers/hearst_CACM23_preprint.pdf) (CACM 2023 preprint), which also summarises Kim et al. on recalling values and trends.
- [Optimizing Data Delivery: Insights from User Preferences](https://arxiv.org/abs/2411.07451) (2024, preprint): chart, table or text preference by reader traits.
- Setlur and Tory, [How do you Converse with an Analytical Chatbot?](https://arxiv.org/abs/2203.08420), CHI 2022.
- ThoughtSpot, [Spotter limitations](https://docs.thoughtspot.com/cloud/26.11.0.cl/spotter-limitations) and [chart types](https://docs.thoughtspot.com/cloud/26.4.0.cl/chart-types).
- Databricks, [Genie with dashboards](https://docs.databricks.com/aws/en/dashboards/genie-spaces) and [AI/BI dashboard visualization types](https://docs.databricks.com/aws/en/dashboards/manage/visualizations/types).
- Tableau, [Insight types in Tableau Pulse](https://help.tableau.com/current/online/en-us/pulse_insights_platform_insight_types.htm).
- Microsoft, [Create a Q&A visual in Power BI](https://learn.microsoft.com/en-us/power-bi/visuals/power-bi-visualization-q-and-a).
- OpenAI, [UI guidelines](https://developers.openai.com/plugins/concepts/ui-guidelines) for apps in ChatGPT.
- Google, [Introducing A2UI](https://developers.googleblog.com/introducing-a2ui-an-open-project-for-agent-driven-interfaces/).
- Mackinlay, [Automating the Design of Graphical Presentations of Relational Information](https://doi.org/10.1145/22949.22950), *ACM Transactions on Graphics* 5 (1986); Mackinlay, Hanrahan and Stolte, [Show Me: Automatic Presentation for Visual Analysis](https://doi.org/10.1109/TVCG.2007.70594), IEEE InfoVis 2007.
- Chen et al., [VisEval: A Benchmark for Data Visualization in the Era of Large Language Models](https://arxiv.org/abs/2407.00981), IEEE VIS 2024; [Execution-Verified Multiagent Pipelines for Natural Language Visualization Code Generation](https://arxiv.org/abs/2612.13330) (2026, preprint).
- [Reading Between the Pixels: Investigating the Barriers to Visualization Literacy](https://doi.org/10.1145/3613904.3642760), CHI 2024.
- [IBCS](https://www.ibcs.com/) (International Business Communication Standards); its notation part is ISO 24896:2026, Notation for Business Reporting ([Zebra BI](https://zebrabi.com/zbi_blog/ibcs-iso-standards/)).
