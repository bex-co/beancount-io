# DO NOT DO — roadmap anti-goals and guardrails

Use this file as a hard constraint when running `/pm-brainstorm` and `/pm`. If a proposed milestone/task conflicts with any item below, reject it.

## Anti-goals

- Do not propose roadmap work that is not clearly tied to a `.pm/GOAL.md` pillar (effortless capture, AI-powered ease, analytics & insights, plain-text fidelity).
- Do not create milestones that are vague, non-testable, or missing an observable outcome for the app user.
- Do not create milestones for sub-hour work; keep those as inbox notes (`wN/NNN.md`).
- Do not add "nice-to-have" work that has no clear sequence/dependency/risk rationale for why it must happen now.
- Do not duplicate existing milestones/tasks without a clear gap analysis and replacement intent.
- Do not propose features that break plain-text fidelity — proprietary data formats, lossy transforms of the ledger, or app state that cannot round-trip to valid beancount.
- Do not propose AI features that silently mutate the user's ledger; AI proposes, the user reviews and confirms.
- Do not plan work that hard-codes colors (use theme tokens), bypasses `useTranslations()`/the `src/translations/` base file, or hand-edits `src/generated-graphql/` or `yarn.lock`.
- Do not plan tasks that require new dependencies without flagging it explicitly (repo rule: ask the user before adding dependencies).
- Do not include tasks that cannot name the concrete files/screens/GraphQL operations they touch.
- Do not treat speculative ideas as committed roadmap items without explicit source context.
- Do not build a BQL console or raw-query surface on mobile (`queryShell` / `queryShellText`). Typing queries on a phone is a poor fit; Reports and AI-powered features are the mobile way to answer ad-hoc questions. (Owner decision 2026-07-14; superseded inbox note `w1/003` and the rejected 2026-07-13 `/pm-brainstorm` m15 proposal.)
- No agent chat ("Ask Beancount.io") in the mobile app. The m32 screen, which shipped behind a disabled gate and never reached a user, was removed on 2026-12-21 together with its gate, Home card, route and AI SDK dependencies; ADR002 is Rejected. Do not re-add a chat surface or propose ADR002's P2–P4. Non-chat AI (receipt capture, smart account suggestions) remains in scope under the AI-powered-ease pillar. (Owner decisions 2026-08-19, which froze the surface and rejected the `/pm-brainstorm` m33/m34 proposals, and 2026-12-21, which removed it.)

## Minimum bar for a meaningful milestone

Every proposed milestone must include:

- goal linkage (which `.pm/GOAL.md` pillar it advances),
- expected outcome (observable impact for beancount.io users),
- why now (dependency/risk/sequence rationale),
- definition of done with a testable end state.
