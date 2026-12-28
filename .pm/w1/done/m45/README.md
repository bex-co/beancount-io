# w1 · m45 — Move entries to another file in one atomic commit

**Worker:** worker1 **Goal:** an agent splitting or reorganizing a hosted ledger ("put August in `2026/08.bean`") moves a set of entries into another file, creating it and adding its `include` when asked, in one previewed commit. The ledger's balances and errors are exactly what they were, and no intermediate state with an orphan file or a broken balance assertion is ever committed. **Status:** done

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Write the move contract — **DONE** | 30m | — |
| t002 | Move workflow: delete the slices, append to the target and include it, gated and committed once — **DONE** | 75m | t001 |
| t003 | `moveEntrySources` on MCP, REST and GraphQL, with parity rows — **DONE** | 60m | t002 |
| t004 | Document the operation, add a split-by-year recipe, and record the new tool for directory review — **DONE** | 30m | t003 |
| t005 | Move and undo on the hosted endpoint after the deploy — **DONE** | 30m | t004, t008 |
| t006 | Adoption surface — **DONE** | 30m | t004 |
| t007 | Simplify — **DONE** | 15m | t006 |
| t008 | Test coverage — **DONE** | 45m | t006, t007 |
| t009 | Closeout — **DONE** | 15m | t005, t008 |

Production verification (t005) runs after Test coverage so it checks the revision that closes the milestone, as w1/m41 did.

## Unblocked

- **Unblocked 2026-12-20:** both conditions cleared. Production serves `moveEntrySources` (`tools/list` 47 tools). It runs backend-v2 at or after `febc48ae5`, which [w23-routine/242](../../../w23-routine/done/242.md) records as live on 2026-12-14, and `58107fb90` is an ancestor of `febc48ae5`. The hosted move in t005 also proves the ledger-service half. w23-routine/242 was resolved on 2026-12-14: `revertCommit` works on production on MCP, REST and GraphQL (fix `febc48ae5`, live gate `5f16459f6`). t005 then ran the hosted check.
- **Block history:** blocked 2026-11-13 with everything but the hosted check shipped and green: the ledger operation (`1432c9951`), the three surfaces with parity proof (`5a63f593a`), the docs and the split-by-year recipe (`475f06654`), the adoption surfaces (`e1fe860f6`), Simplify (`8c3127933`) and Test coverage, including the live-engine move across a balance assertion (`58107fb90`). Production did not serve `moveEntrySources` yet (46 tools after the `renameAccount` deploy), and the undo step waited on w23-routine/242, because `revertCommit` answered `INTERNAL_SERVER_ERROR` in production.

## Definition of done

- On a synthetic ledger where a `balance` assertion in `main.bean` depends on three August transactions, moving those three entries to a new `2026/08.bean` with `includeFrom: main.bean` previews `valid: true` with the diff of both files, and the real call makes exactly one commit and returns its `commit` sha.
- After the commit, the ledger's error list and every account balance are identical to before, the entries' text is byte-identical in the target, and `main.bean` includes the new file once.
- A target that no loaded file includes, with no `includeFrom`, is refused naming the fix, and nothing is written. A stale `sha256sum` for any listed entry refuses the whole move.
- REST, GraphQL and MCP accept the same inputs and return the same results and failures; the parity gate and `yarn test` pass in `backend-cluster/backend-v2`.
- t005 records a move and its `revertCommit` undo on the hosted endpoint, with the date.

## Source + Goal linkage

- **Source:** [w1/228](../../done/228.md) (from `/qa-find-bugs-mcp`, 2026-11-10): moving entries between files "previews `valid:false` whenever a balance assertion spans the move. Only 'create the file, then rewrite the whole main file' works, and it leaves an orphan file in between." [w1/227](../../done/227.md) made that orphan visible (`notLoaded`) but did not remove the two-step path; the atomic `createPullRequest` route is blocked ([w3-routine/645](../../../w3-routine/blocked/645.md)). `/pm-brainstorm for w1`, 2026-11-13, item 4; routed by the user via `/pmx` the same day.
- **Goal linkage:** **A1 — Agent-native accounting:** an agent can restructure a hosted ledger the way people organize theirs, safely, in one reviewed step.
- **Expected outcome:** splitting a ledger by year or by account is one call and one commit, which `revertCommit` undoes. Signals: success of reorganize requests in MCP QA, no `notLoaded` orphans left from splits.
- **Why now:** it shares [m43](../../done/m43/README.md)'s machinery (`changeFiles` plus the projected new-error gate), and [m44](../../done/m44/README.md) lets an agent collect every entry's hash and `sha256sum` in one call. The owner decided on 2026-10-30 (w21/588) that file creation never auto-includes; this operation adds an `include` only when the caller names `includeFrom`, and otherwise refuses, as `appendLedgerText` does for an unloaded path (w23-routine/035). t005's undo needed [w23-routine/242](../../../w23-routine/done/242.md) fixed and deployed (resolved 2026-12-14). **Risk:** a new tool during the ChatGPT review ([w6/m11](https://github.com/bex-co/beancount-io/blob/c1b8af4ebd27b6fb67177f4b51ed8cc4bd342326/.pm/w6/blocked/m11/README.md)), handled in t004 without resubmitting. Adoption surface is included because this adds an agent-facing tool and API.

## Out of scope

- Moving whole files (`renameLedgerFile` already does this).
- Reordering entries inside one file.
