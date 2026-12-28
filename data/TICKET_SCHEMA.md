# Ticket Schema — Trading Floor

Ticket IDs are issued from `tickets.json`: `prefix` + zero-padded `next_id` (e.g. `TF-0001`), then `next_id` is incremented. IDs are never reused.

Every ticket presented to the human must contain at minimum: **asset, direction, size, entry, invalidation level, and the agent chain that produced it**.

## Required fields

| Field | Type | Description |
|---|---|---|
| `ticket_id` | string | Unique ID, e.g. `TF-0001`. The only identifier the human may approve or reject by. |
| `asset` | string | Instrument / symbol, e.g. `BTC-PERP`. |
| `direction` | string | `long` or `short`. |
| `size` | number | Position size as approved by Risk Manager (units and/or USD notional; include unit). |
| `entry` | number or object | Entry price or explicit entry rule (e.g. `{"type": "limit", "price": 95000}`). |
| `invalidation_level` | number | Price at which the setup is invalidated / hard stop. Required. |
| `agent_chain` | array of strings | Ordered list of agents that produced the ticket, e.g. `["Market Analyst", "Research Analyst", "Strategist", "Risk Manager"]`. |
| `mode` | string | `PAPER` until Benjamin explicitly instructs otherwise. |
| `status` | string | One of: `draft`, `risk_approved`, `presented`, `approved`, `rejected`, `executed`, `cancelled`, `closed`. |
| `created_at` | string | ISO 8601 timestamp with offset, America/New_York. |
| `human_decision` | object or null | `null` until decided; then `{"decision": "approved" \| "rejected", "ticket_id_cited": "TF-0001", "decided_at": "..."}`. Valid only if `ticket_id_cited` exactly matches `ticket_id`. |
| `executed_at` | string or null | ISO 8601 timestamp of (paper) execution; `null` until executed. |

## Recommended fields

| Field | Type | Description |
|---|---|---|
| `exit_rules` | object | Take-profit / exit logic from Strategist. |
| `risk_usd` | number | Dollar risk from entry to invalidation. |
| `risk_pct` | number | Risk as % of current equity (must be <= 3.0). |
| `exposure_pct_after` | number | Total portfolio exposure % after this ticket (must be <= 10.0). |
| `backtest_90d` | object | `{"passed": true, "window": "...", "summary": "..."}`. |
| `out_of_sample` | object | `{"passed": true, "window": "...", "summary": "..."}` on data the backtest never saw. |
| `research_confirmation` | object | Second independent source check by Research Analyst. |
| `risk_decision` | object | `{"decision": "go" \| "veto", "sized_by": "Risk Manager", "decided_at": "..."}`. |

## Example (illustrative only — not a live ticket)

```json
{
  "ticket_id": "TF-0001",
  "asset": "BTC-PERP",
  "direction": "long",
  "size": { "units": 0.03, "notional_usd": 2850 },
  "entry": { "type": "limit", "price": 95000 },
  "invalidation_level": 93500,
  "agent_chain": ["Market Analyst", "Research Analyst", "Strategist", "Risk Manager"],
  "mode": "PAPER",
  "status": "presented",
  "created_at": "2026-12-28T10:00:00-05:00",
  "human_decision": null,
  "executed_at": null
}
```

## Approval rules

- The human approves or rejects **by exact ticket ID only**. A verbal "yes, do it" is not an approval.
- Execution Trader executes only tickets whose `human_decision.decision` is `approved` and whose `ticket_id_cited` matches `ticket_id`.
- While `mode` is `PAPER`, execution is simulated against `paper-portfolio.json`; no exchange connection is used.
