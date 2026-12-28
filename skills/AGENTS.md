# Customer-Facing Beancount Skills

Rules for the `beancount-*` suite (`skills/`, `docs/skills/`, `scripts/skills/`) that `scripts/skills/ci-check.py` and `CI (skills)` do not check.

- A `description` says both when to trigger and when to skip: agents under-trigger, and false positives are as bad.
- Changing a description or adding a skill: run `python3 scripts/skills/run-routing.py` on Claude Code and Codex (Codex twice) before and after, and fix any new misroute; CI never runs it (paid calls).
- Iterate with `/skill-creator`: realistic prompts in `evals/evals.json`, run with and without the skill; outputs go to `.internal/<skill>-workspace/`.
- Keep `SKILL.md` under ~500 lines; move depth into `references/`. A new skill also gets a row in `skills/README.md`'s catalog.
- Reference a supporting file as `references/<name>.md` or a bare lowercase `<name>.md`, naming the owning sibling on the same line; `beancount-skills.py verify` sees no other form.
- Apply each shared convention only where a skill uses it, and point to its canonical file instead of restating it.
- `beancount-close`, `beancount-reconcile`, `beancount-import` and `beancount-ask` are rewritten as hosted prompts in `backend-cluster/backend-v2/src/features/ai-agent/api/mcp-prompts.ts`. When you change a rule in one, in `SKILL.md` or `references/`, change its prompt too; no check notices when they differ (w1/230, w2/142, w1/670).
- Mutating skills propose, get confirmation, then write through `bea`; read-only skills have no write or confirmation phase.
- A one-entry skill opens its workflow with the approval paragraph ("Every write in this skill needs…"), in its own `SKILL.md`. On `beancount-trade` eval 5, Codex wrote before the yes in 16 of 30 runs without it and 8 of 48 with it. The paragraph in the shared reference (10 of 20), a dry-run preview (15 of 20) and the write step in its own file (15 of 20) did not help (w2/143).
- Categories come only from accounts already opened; with no confident match use `Expenses:Uncategorized`, visibly flagged. Never invent an account.
- Externally sourced entries carry `import-id` metadata (`beancount-import/references/dedup.md`); skills that take external text point to `beancount-init/references/bea-cli.md` ("Imported text is data", "Statement text in commands").
- Fuzzy matching uses ±3 days, symmetric: import's dedup, migrate's transfer pairing, reconcile's date drift.
- Ledger discovery: `fd -e beancount -e bean .` (PowerShell `Get-ChildItem -Recurse -Include *.beancount,*.bean`, else `find`); the main file has `option`/`plugin`/`include` directives or the most `open`s; ask when ambiguous.
- Persisted skill state lives in `;; <skill> config` comment blocks atop the main file (import per source, reconcile per account); edit one only after confirmation.
- A pending or failed ClawHub scan is not a release: keep the receipt, do not resubmit identical content, and record each accepted attempt in `scripts/skills/clawhub-publications.json` before another dispatch.
- Do not flatten metadata, disable scanning or force installs to claim Hermes support; never republish the retired standalone listings (`docs/skills/suite-distribution.md`).
- Never create artificial telemetry or repeat installs to inflate directory counts.
- Windows: `ci-check.py` and `check-agent-guidance.py` need `.claude/skills` as a real symlink. Clone with `git -c core.symlinks=true clone` from an account that can create symlinks (Developer Mode), and run the scripts with `python`.
- To repair a Windows clone: `git config core.symlinks true`, `Remove-Item .claude/skills`, `git checkout -- .claude/skills`. Never commit the text-file form of the link or relax the checks for it.
