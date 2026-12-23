# w6 · m14 — Upgrade Rustledger without breaking ledger queries

**Worker:** worker1 **Goal:** Users gain the approved BQL fixes while existing ledger queries and validation retain their supported behavior. **Status:** in progress (t001–t010 done; t011 waits for the change to land)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Keep BQL answers available when a ledger has recoverable diagnostics — **DONE** | 60m | — |
| [t002](./done/t002.md) | Report each validation diagnostic once — **DONE** | 60m | — |
| [t003](./done/t003.md) | Verify parser compatibility on the candidate engine — **DONE** | 90m | t001, t002 |
| [t004](./done/t004.md) | Verify booking, plugins and validation on the candidate engine — **DONE** | 90m | t001, t002 |
| [t005](./done/t005.md) | Verify BQL parity and worker recovery on the candidate engine — **DONE** | 90m | t001, t002 |
| [t006](./done/t006.md) | Adopt Rustledger 0.25.0 after the compatibility checks pass — **DONE** | 45m | t003, t004, t005 |
| [t007](./done/t007.md) | Recheck the release-dependent ledger work — **DONE** | 60m | t006 |
| [t008](./done/t008.md) | Adoption surface — **DONE** | 25m | t007 |
| [t009](./done/t009.md) | Simplify — **DONE** | 30m | t008 |
| [t010](./done/t010.md) | Test coverage — **DONE** | 45m | t008 |
| [t011](./t011.md) | Closeout | 15m | t009, t010 |

## Definition of done

- The ledger owns the 0.25.0 pin and Yarn-generated lockfile. Native verification, the BQL oracle and the package's CI checks pass.
- Across Query, REST, GraphQL and MCP, callers still get valid answers when a ledger has recoverable diagnostics. Fatal queries keep the supported refusal behavior. Booking, validation and BQL changes have regression evidence.
- The twelve w6 notes and linked release-dependent cases each record the evidence that lets them proceed or the condition still outstanding. Hosted acceptance stays with the individual cases.

## Source + Goal linkage

- **Source:** The owner's delegated unblock decision on December 9. The existing [upgrade investigation](../../w31-routine/blocked/404.md) remains the source of technical evidence. This milestone owns the implementation.
- **Evidence:** The direct upgrade failed at least 273 native verification assertions. Isolated 0.25.0 WASM probes passed for [016](../blocked/016.md), [017](../blocked/017.md), [018](../blocked/018.md), [022](../blocked/022.md), [023](../blocked/023.md), [024](../blocked/024.md), [025](../blocked/025.md), [026](../blocked/026.md), [029](../blocked/029.md), [034](../blocked/034.md), [035](../blocked/035.md) and [037](../blocked/037.md).
- **Goal linkage:** A1. Readers and agents can query, validate and interpret a ledger consistently across the supported interfaces.
- **Expected outcome:** Adopt one verified engine release and proceed with the existing user-visible BQL acceptance work.
- **Why now:** The release contains the requisite query fixes. Stage compatible changes while the old pin remains safe, then take the pin and release-specific changes together after the gates pass. The adoption task verifies the changed user-facing query and validation paths.
