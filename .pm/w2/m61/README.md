# w2 · m61 — Every refusal `bea` makes before a write is its own check

**Worker:** worker2 **Goal:** changing one write refusal in the CLI means reading and editing one small check, not a 2,446-line function **Status:** todo (t001–t005 done)

**Internal:** no user sees a difference. Every message, JSON envelope, exit code and written byte stays as it is.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Pin what each refusal says, and which one wins — **DONE** | 30m | — |
| t002 | Turn the refusals into an ordered list of checks — **DONE** | 60m | t001 |
| t003 | Move the checks out of `write.py` — **DONE** | 30m | t002 |
| t004 | Simplify — **DONE** | 15m | t003 |
| t005 | Test coverage — **DONE** | 20m | t004 |
| t006 | Closeout | 10m | t005 |

Estimates are an agent's time, most of it test runs.

## Definition of done

- `validate_candidate` is 200 lines or less: it loads the ledger once, runs the checks in order, and returns the warnings.
- Each refusal is a named function that takes the same loaded state and can be tested alone. Their order is written in one place.
- The checks live outside `cli/src/bea_engine/ledger/write.py`.
- t001's recorded outputs are byte-identical, and `make check-all` passes.
- `bea add` and `bea import` load the ledger no more often than before (`test_bulk_refusal_load_count.py`), and a large batch is not slower.

## Source + Goal linkage

- **Source:** `/pm-brainstorm quality improvement and simplifications (do not change features or user experiences)`, 2026-12-27, candidate 3; user request via /pmx, 2026-12-27; user routed to w2.
- **Evidence:** a measured cost. `validate_candidate` was 711 lines 60 days before 2026-12-27 and is 2,446 at `a275fe8de`; `write.py` went from 4,591 to 14,799. In those 60 days 103 of the 526 CLI fixes that changed source (20%) touched `write.py`. No data shows that splitting it will lower the number of bugs; the gain is a cheaper and safer change.
- **Goal linkage:** **A1 — Agent-native accounting:** these refusals are what keeps an agent from writing a wrong entry, so they must stay easy to correct.
- **Expected outcome:** the next fix to a write refusal changes one check and its test. Read it from the first two such fixes after this lands.
- **Why now:** the function grew from 2,310 to 2,446 lines between `2d926feb0` and `a275fe8de` (302 commits), and each added refusal makes the split harder. Adoption surface is omitted: nothing a user or an agent touches changes.

## Sequencing

w1's `cli-qa` routine keeps landing fixes in the same file. Start each task from a fresh `main`, land each task by itself, and land t002 in steps, one group of refusals at a time, so a concurrent fix meets a small conflict. A fix that lands meanwhile is carried into its check, never dropped.
