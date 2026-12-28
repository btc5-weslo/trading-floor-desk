const express = require("express");
const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "data");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const PORT = Number(process.env.PORT) || 3000;

const ROLES = [
  "Desk Lead",
  "Market Analyst",
  "Research Analyst",
  "Strategist",
  "Risk Manager",
  "Execution Trader",
  "Trade Reviewer",
  "Benjamin",
];

const CHAIN = ["Market Analyst", "Research Analyst", "Strategist", "Risk Manager"];

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
  } catch {
    return fallback;
  }
}

function readText(file) {
  try {
    return fs.readFileSync(path.join(DATA_DIR, file), "utf8");
  } catch {
    return "";
  }
}

function nowIso() {
  const d = new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  let off = get("timeZoneName").replace("GMT", "");
  if (!off) off = "-05:00";
  const m = off.match(/^([+-])(\d{1,2})(?::?(\d{2}))?$/);
  if (m) off = m[1] + m[2].padStart(2, "0") + ":" + (m[3] || "00");
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}${off}`;
}

function tradingDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function seedState() {
  const config = readJson("config.json", {
    desk_name: "Trading Floor",
    mode: "PAPER",
    live_execution_enabled: false,
    paper_starting_equity_usd: 100000,
  });
  const limits = readJson("position-limits.json", {
    max_risk_per_trade_pct: 3,
    max_total_portfolio_exposure_pct: 10,
    daily_loss_limit_pct: 5,
  });
  const portfolio = readJson("paper-portfolio.json", {
    mode: "PAPER",
    starting_equity_usd: 100000,
    current_equity_usd: 100000,
    daily_realized_pnl_usd: 0,
    daily_unrealized_pnl_usd: 0,
    total_exposure_usd: 0,
    total_exposure_pct: 0,
    desk_paused_for_day: false,
    trading_date: tradingDate(),
    open_positions: [],
  });
  const ticketsFile = readJson("tickets.json", { next_id: 1, prefix: "TF-", tickets: [] });
  const logRaw = readText("trade-log.jsonl");
  const tradeLog = logRaw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    })
    .filter(Boolean);

  const opened = nowIso();
  return {
    config,
    limits,
    portfolio,
    next_id: ticketsFile.next_id || 1,
    prefix: ticketsFile.prefix || "TF-",
    tickets: Array.isArray(ticketsFile.tickets) ? ticketsFile.tickets : [],
    trade_log: tradeLog,
    feed: [
      {
        id: "feed-1",
        role: "Desk Lead",
        kind: "status",
        text: "Floor is open in PAPER mode. Starting paper equity $100,000. No open positions. Approval is by exact ticket ID only.",
        at: opened,
      },
      {
        id: "feed-2",
        role: "Risk Manager",
        kind: "limits",
        text: "Hard stops loaded: max 3% risk per trade, max 10% total exposure, 5% daily loss limit (flat + pause). I hold veto over Strategist and Desk Lead.",
        at: opened,
      },
      {
        id: "feed-3",
        role: "Execution Trader",
        kind: "guard",
        text: "PAPER mode: fills are simulated. No exchange connection is used. I execute only tickets Benjamin approves by exact ticket ID, and I refuse any key with withdrawal permission.",
        at: opened,
      },
    ],
    feed_seq: 4,
  };
}

let state;
try {
  if (fs.existsSync(STATE_FILE)) {
    state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  }
} catch {
  state = null;
}
if (!state) state = seedState();

function persist() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error("persist failed", err.message);
  }
}

function ticketId(n) {
  return state.prefix + String(n).padStart(4, "0");
}

function post(role, text, kind) {
  const entry = {
    id: "feed-" + state.feed_seq++,
    role,
    kind: kind || "note",
    text,
    at: nowIso(),
  };
  state.feed.push(entry);
  if (state.feed.length > 400) state.feed = state.feed.slice(-400);
  return entry;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function dailyPnlPct() {
  const start = state.portfolio.starting_equity_usd || 100000;
  const pnl = (state.portfolio.daily_realized_pnl_usd || 0) + (state.portfolio.daily_unrealized_pnl_usd || 0);
  return (pnl / start) * 100;
}

function exposurePct() {
  const eq = state.portfolio.current_equity_usd || state.portfolio.starting_equity_usd || 100000;
  const open = state.portfolio.open_positions || [];
  const usd = open.reduce((s, p) => s + Math.abs(Number(p.notional_usd) || 0), 0);
  state.portfolio.total_exposure_usd = usd;
  state.portfolio.total_exposure_pct = eq ? (usd / eq) * 100 : 0;
  return state.portfolio.total_exposure_pct;
}

function checkDailyStop() {
  const pct = dailyPnlPct();
  const limit = state.limits.daily_loss_limit_pct ?? 5;
  if (pct <= -limit && !state.portfolio.desk_paused_for_day) {
    state.portfolio.desk_paused_for_day = true;
    for (const p of state.portfolio.open_positions || []) {
      p.status = "closed";
      p.closed_reason = "daily_loss_limit";
    }
    state.portfolio.open_positions = [];
    exposurePct();
    post("Risk Manager", `Daily loss limit breached (${pct.toFixed(2)}% vs -${limit}%). Desk goes flat and pauses new tickets for the day.`, "risk");
    post("Desk Lead", "Daily loss limit hit. Desk is flat and paused for the day. Benjamin is alerted only for invalidation hits on open positions; this pause is a risk halt.", "status");
  }
  return pct;
}

function publicState() {
  checkDailyStop();
  exposurePct();
  const eq = state.portfolio.current_equity_usd;
  return {
    desk_name: state.config.desk_name || "Trading Floor",
    mode: "PAPER",
    live_execution_enabled: false,
    mode_locked: true,
    approval_policy: "ticket_id_only",
    timezone: "America/New_York",
    now: nowIso(),
    portfolio: {
      ...state.portfolio,
      equity_usd: eq,
      daily_pnl_pct: Number(dailyPnlPct().toFixed(4)),
      total_exposure_pct: Number((state.portfolio.total_exposure_pct || 0).toFixed(4)),
      desk_status: state.portfolio.desk_paused_for_day ? "PAUSED" : "ACTIVE",
    },
    limits: state.limits,
    tickets: state.tickets,
    trade_log: state.trade_log,
    feed: state.feed,
    roles: ROLES.filter((r) => r !== "Benjamin"),
    next_ticket_id: ticketId(state.next_id),
  };
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, status: "ok", mode: "PAPER", service: "trading-floor-desk" });
});

app.get("/api/state", (_req, res) => {
  res.json(publicState());
});

app.post("/api/feed", (req, res) => {
  const role = String(req.body?.role || "").trim();
  const text = String(req.body?.text || "").trim();
  if (!ROLES.includes(role)) return res.status(400).json({ error: "Unknown role. Posts must come from a desk role or Benjamin." });
  if (!text) return res.status(400).json({ error: "Message is empty." });
  if (text.length > 2000) return res.status(400).json({ error: "Message is too long." });
  const entry = post(role, text, req.body?.kind === "signal" ? "signal" : "note");
  persist();
  res.status(201).json({ entry, state: publicState() });
});

app.post("/api/tickets", (req, res) => {
  checkDailyStop();
  if (state.portfolio.desk_paused_for_day) {
    return res.status(409).json({ error: "Desk is paused for the day after the 5% daily loss limit. No new tickets." });
  }
  const b = req.body || {};
  const asset = String(b.asset || "").trim().toUpperCase();
  const direction = String(b.direction || "").trim().toLowerCase();
  const notional = num(b.notional_usd);
  const entry = num(b.entry);
  const invalidation = num(b.invalidation_level);
  const units = num(b.units);

  if (!asset) return res.status(400).json({ error: "Asset is required." });
  if (direction !== "long" && direction !== "short") return res.status(400).json({ error: "Direction must be long or short." });
  if (notional == null || notional <= 0) return res.status(400).json({ error: "Size (USD notional) must be a positive number." });
  if (entry == null || entry <= 0) return res.status(400).json({ error: "Entry price must be a positive number." });
  if (invalidation == null || invalidation <= 0) return res.status(400).json({ error: "Invalidation level is required." });
  if (direction === "long" && invalidation >= entry) return res.status(400).json({ error: "For a long, invalidation must be below entry." });
  if (direction === "short" && invalidation <= entry) return res.status(400).json({ error: "For a short, invalidation must be above entry." });

  const gates = {
    research_confirmed: b.research_confirmed === true,
    backtest_90d_passed: b.backtest_90d_passed === true,
    out_of_sample_passed: b.out_of_sample_passed === true,
    risk_go: b.risk_go === true,
  };
  if (!gates.research_confirmed) {
    post("Research Analyst", `Paper idea ${asset} ${direction} stopped: second independent source check was not confirmed.`, "gate");
    persist();
    return res.status(422).json({ error: "Research Analyst gate failed: second independent source not confirmed. Idea does not move forward." });
  }
  if (!gates.backtest_90d_passed || !gates.out_of_sample_passed) {
    post("Strategist", `Paper idea ${asset} ${direction} killed: 90-day backtest and out-of-sample check must both pass. Not forwarded to Risk Manager.`, "gate");
    persist();
    return res.status(422).json({ error: "Strategist killed the idea: 90-day backtest and separate out-of-sample check must both pass." });
  }
  if (!gates.risk_go) {
    post("Risk Manager", `Paper idea ${asset} ${direction} vetoed before ticketing.`, "gate");
    persist();
    return res.status(422).json({ error: "Risk Manager veto. No ticket issued." });
  }

  const equity = state.portfolio.current_equity_usd || 100000;
  const stopDist = Math.abs(entry - invalidation) / entry;
  const riskUsd = notional * stopDist;
  const riskPct = (riskUsd / equity) * 100;
  const exposureAfter = exposurePct() + (notional / equity) * 100;
  const maxRisk = state.limits.max_risk_per_trade_pct ?? 3;
  const maxExp = state.limits.max_total_portfolio_exposure_pct ?? 10;

  if (riskPct > maxRisk + 1e-9) {
    post("Risk Manager", `Veto: ${asset} ${direction} risk ${riskPct.toFixed(2)}% exceeds ${maxRisk}% max risk per trade. No ticket issued.`, "risk");
    persist();
    return res.status(422).json({ error: `Risk Manager veto: risk ${riskPct.toFixed(2)}% exceeds ${maxRisk}% per trade.`, risk_pct: riskPct });
  }
  if (exposureAfter > maxExp + 1e-9) {
    post("Risk Manager", `Veto: ${asset} ${direction} would put total exposure at ${exposureAfter.toFixed(2)}%, above ${maxExp}% max. No ticket issued.`, "risk");
    persist();
    return res.status(422).json({ error: `Risk Manager veto: exposure after ticket ${exposureAfter.toFixed(2)}% exceeds ${maxExp}%.`, exposure_pct_after: exposureAfter });
  }

  const id = ticketId(state.next_id);
  state.next_id += 1;
  const ticket = {
    ticket_id: id,
    asset,
    direction,
    size: { units: units != null ? units : Number((notional / entry).toFixed(6)), notional_usd: Number(notional.toFixed(2)) },
    entry: { type: "limit", price: entry },
    invalidation_level: invalidation,
    agent_chain: CHAIN.slice(),
    mode: "PAPER",
    status: "presented",
    created_at: nowIso(),
    human_decision: null,
    executed_at: null,
    risk_usd: Number(riskUsd.toFixed(2)),
    risk_pct: Number(riskPct.toFixed(4)),
    exposure_pct_after: Number(exposureAfter.toFixed(4)),
    backtest_90d: { passed: true, summary: String(b.backtest_summary || "Marked passed on the dashboard paper form.").slice(0, 300) },
    out_of_sample: { passed: true, summary: String(b.oos_summary || "Marked passed on the dashboard paper form.").slice(0, 300) },
    research_confirmation: { confirmed: true, summary: String(b.research_summary || "Second independent source confirmed on the dashboard paper form.").slice(0, 300) },
    risk_decision: { decision: "go", sized_by: "Risk Manager", decided_at: nowIso() },
    exit_rules: b.exit_rules ? String(b.exit_rules).slice(0, 300) : null,
    sample: b.sample === true,
  };
  state.tickets.push(ticket);
  post("Risk Manager", `Ticket ${id} presented to Benjamin: ${asset} ${direction.toUpperCase()}, size $${ticket.size.notional_usd.toLocaleString("en-US")}, entry ${entry}, invalidation ${invalidation}, risk ${riskPct.toFixed(2)}%. Chain: ${CHAIN.join(" → ")}. Approve or reject by typing the exact ticket ID.`, "ticket");
  persist();
  res.status(201).json({ ticket, state: publicState() });
});

app.post("/api/tickets/decide", (req, res) => {
  const cited = String(req.body?.ticket_id_cited ?? "");
  const decision = String(req.body?.decision || "").trim().toLowerCase();
  if (decision !== "approved" && decision !== "rejected") {
    return res.status(400).json({ error: "Decision must be approved or rejected." });
  }
  if (!cited.trim()) {
    return res.status(400).json({ error: "Type the exact ticket ID. A verbal yes is not an approval." });
  }
  // Exact match only: no trimming of internal spaces beyond rejecting mismatch, case-sensitive.
  const ticket = state.tickets.find((t) => t.ticket_id === cited);
  if (!ticket) {
    return res.status(400).json({ error: `No ticket matches the exact ID "${cited}". Approval and rejection require the exact ticket ID.` });
  }
  if (ticket.status !== "presented") {
    return res.status(409).json({ error: `${ticket.ticket_id} is ${ticket.status} and cannot be decided again.` });
  }
  if (decision === "approved" && state.portfolio.desk_paused_for_day) {
    return res.status(409).json({ error: "Desk is paused for the day. New approvals are blocked." });
  }
  ticket.human_decision = {
    decision,
    ticket_id_cited: cited,
    decided_at: nowIso(),
  };
  ticket.status = decision === "approved" ? "approved" : "rejected";
  post("Benjamin", `${decision === "approved" ? "Approved" : "Rejected"} ${cited} by exact ticket ID.`, "decision");
  if (decision === "approved") {
    post("Execution Trader", `${cited} is approved by exact ticket ID. Ready for PAPER execution. No exchange connection.`, "ticket");
  } else {
    post("Desk Lead", `${cited} rejected by Benjamin. It will not be executed.`, "ticket");
  }
  persist();
  res.json({ ticket, state: publicState() });
});

app.post("/api/tickets/execute", (req, res) => {
  const id = String(req.body?.ticket_id ?? "");
  const ticket = state.tickets.find((t) => t.ticket_id === id);
  if (!ticket) return res.status(404).json({ error: "Unknown ticket ID." });
  if (state.config.mode !== "PAPER" || state.config.live_execution_enabled) {
    return res.status(403).json({ error: "Live execution is locked. PAPER mode only." });
  }
  if (state.portfolio.desk_paused_for_day) {
    return res.status(409).json({ error: "Desk is paused for the day." });
  }
  const hd = ticket.human_decision;
  if (!hd || hd.decision !== "approved" || hd.ticket_id_cited !== ticket.ticket_id) {
    return res.status(403).json({ error: "No ticket ID approval, no execution. Benjamin must approve by exact ticket ID first." });
  }
  if (ticket.status !== "approved") {
    return res.status(409).json({ error: `${ticket.ticket_id} is ${ticket.status}, not approved.` });
  }
  ticket.status = "executed";
  ticket.executed_at = nowIso();
  const position = {
    ticket_id: ticket.ticket_id,
    asset: ticket.asset,
    direction: ticket.direction,
    size: ticket.size,
    notional_usd: ticket.size.notional_usd,
    entry: ticket.entry.price,
    invalidation_level: ticket.invalidation_level,
    opened_at: ticket.executed_at,
    status: "open",
    unrealized_pnl_usd: 0,
  };
  state.portfolio.open_positions = state.portfolio.open_positions || [];
  state.portfolio.open_positions.push(position);
  exposurePct();

  const logEntry = {
    event: "execution",
    ticket_id: ticket.ticket_id,
    asset: ticket.asset,
    direction: ticket.direction,
    size: ticket.size,
    entry: ticket.entry,
    invalidation_level: ticket.invalidation_level,
    agent_chain: ticket.agent_chain,
    mode: "PAPER",
    executed_at: ticket.executed_at,
    logged_at: nowIso(),
    setup_prediction: `${ticket.direction} ${ticket.asset} from ${ticket.entry.price}, invalidation ${ticket.invalidation_level}`,
    outcome: "open",
    gap: null,
    append_only: true,
  };
  state.trade_log.push(logEntry);
  post("Execution Trader", `PAPER fill ${ticket.ticket_id}: ${ticket.asset} ${ticket.direction.toUpperCase()} $${ticket.size.notional_usd.toLocaleString("en-US")} at ${ticket.entry.price}. Simulated. No exchange connection used.`, "execution");
  post("Trade Reviewer", `Logged ${ticket.ticket_id} to the append-only trade log within 10 minutes of execution.`, "log");
  persist();
  res.json({ ticket, state: publicState() });
});

app.post("/api/positions/close", (req, res) => {
  const id = String(req.body?.ticket_id ?? "");
  const exit = num(req.body?.exit_price);
  const positions = state.portfolio.open_positions || [];
  const idx = positions.findIndex((p) => p.ticket_id === id);
  if (idx < 0) return res.status(404).json({ error: "No open paper position for that ticket ID." });
  if (exit == null || exit <= 0) return res.status(400).json({ error: "Exit price must be a positive number." });
  const pos = positions[idx];
  const units = pos.size?.units ?? (pos.notional_usd / pos.entry);
  const pnl = pos.direction === "long" ? (exit - pos.entry) * units : (pos.entry - exit) * units;
  positions.splice(idx, 1);
  state.portfolio.daily_realized_pnl_usd = (state.portfolio.daily_realized_pnl_usd || 0) + pnl;
  state.portfolio.current_equity_usd = (state.portfolio.current_equity_usd || 100000) + pnl;
  exposurePct();

  const ticket = state.tickets.find((t) => t.ticket_id === id);
  if (ticket) ticket.status = "closed";

  const predicted = pos.direction === "long" ? "price holds above invalidation and moves in favor of the long" : "price holds below invalidation and moves in favor of the short";
  const hitInvalidation = pos.direction === "long" ? exit <= pos.invalidation_level : exit >= pos.invalidation_level;
  const outcome = pnl > 0 ? "win" : pnl < 0 ? "loss" : "flat";
  const gap = hitInvalidation
    ? "Invalidation was reached. Setup failed at the stated stop."
    : pnl >= 0
      ? "Closed without hitting invalidation. Outcome consistent with the setup direction."
      : "Closed at a loss without the invalidation print recorded at exit. Review entry timing and exit.";

  state.trade_log.push({
    event: "post_mortem",
    ticket_id: id,
    asset: pos.asset,
    direction: pos.direction,
    entry: pos.entry,
    exit_price: exit,
    invalidation_level: pos.invalidation_level,
    pnl_usd: Number(pnl.toFixed(2)),
    setup_prediction: predicted,
    outcome,
    gap,
    closed_at: nowIso(),
    logged_at: nowIso(),
    append_only: true,
  });
  post("Trade Reviewer", `Post-mortem ${id}: predicted ${predicted}; outcome ${outcome} (${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}). Gap: ${gap}`, "review");
  if (hitInvalidation) {
    post("Desk Lead", `Invalidation hit on ${id} (${pos.asset}). This is the only class of event that wakes Benjamin overnight.`, "alert");
  }
  checkDailyStop();
  persist();
  res.json({ pnl_usd: Number(pnl.toFixed(2)), state: publicState() });
});

app.post("/api/log", (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ error: "Log note is empty." });
  const entry = {
    event: "note",
    role: "Trade Reviewer",
    text: text.slice(0, 1000),
    logged_at: nowIso(),
    append_only: true,
  };
  state.trade_log.push(entry);
  post("Trade Reviewer", text.slice(0, 1000), "log");
  persist();
  res.status(201).json({ entry, state: publicState() });
});

// Append-only: no delete or edit routes for the trade log.
app.all("/api/log", (_req, res) => {
  res.status(405).json({ error: "Trade log is append-only. Entries are never deleted." });
});
app.delete("/api/log/:id", (_req, res) => {
  res.status(405).json({ error: "Trade log is append-only. Losing trades are never deleted." });
});

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Trading Floor dashboard listening on 0.0.0.0:${PORT} (PAPER)`);
});
