const ROLE_COLORS = {
  "Desk Lead": "#f0b429",
  "Market Analyst": "#6cb6ff",
  "Research Analyst": "#c3a6ff",
  "Strategist": "#3ecf8e",
  "Risk Manager": "#f07178",
  "Execution Trader": "#ffb86b",
  "Trade Reviewer": "#7ee0d6",
  "Benjamin": "#ffffff",
};

const ROSTER = [
  {
    name: "Desk Lead",
    rules: [
      "Runs the room and coordinates the other six roles.",
      "Owns the overnight monitoring shift.",
      "Wakes Benjamin only for invalidation hits on open positions — nothing else.",
    ],
  },
  {
    name: "Market Analyst",
    rules: [
      "Tracks live price, order book depth, funding rates, and open interest.",
      "Flags anomalies: funding > 30% annualized, depth thinning, unusual OI shifts.",
      "Data only — never proposes trades.",
    ],
  },
  {
    name: "Research Analyst",
    rules: [
      "Tracks news, catalysts, on-chain activity, and sentiment.",
      "Second-source check: verifies any Market Analyst signal against an independent source before it moves forward.",
      "Flags scheduled catalysts: unlocks, ETF flow days, CPI/FOMC timestamps.",
    ],
  },
  {
    name: "Strategist",
    rules: [
      "Converts verified ideas into explicit entry, exit, and sizing rules.",
      "Gate: 90-day backtest AND a separate out-of-sample check on unseen data.",
      "Kills the idea if either fails. Never passes it forward to see what Risk says.",
    ],
  },
  {
    name: "Risk Manager",
    rules: [
      "Hard stops: 3% max risk per trade, 10% max total exposure, 5% daily loss (flat + pause).",
      "Sizes every surviving idea before it becomes a ticket.",
      "Veto over Strategist and Desk Lead. Final say on go/no-go and size.",
    ],
  },
  {
    name: "Execution Trader",
    rules: [
      "Only role permitted to touch an exchange connection.",
      "Executes only tickets Benjamin approved by exact ticket ID.",
      "Trade-only API key guard: refuses to act if withdrawal permission is detected.",
      "PAPER mode: fills are simulated; no exchange connection.",
    ],
  },
  {
    name: "Trade Reviewer",
    rules: [
      "Logs every executed ticket within 10 minutes.",
      "Post-mortem on every closed position: prediction, outcome, gap.",
      "Weekly performance report every Monday 9:00 AM ET.",
      "Never deletes a losing trade from the log.",
    ],
  },
];

const PIPELINE = [
  "Market Analyst flags data",
  "Research Analyst second-source check",
  "Strategist writes rules",
  "90-day backtest + out-of-sample",
  "Risk Manager sizes or vetoes",
  "Ticket presented with required fields",
  "Benjamin decides by exact ticket ID",
  "Execution Trader paper-fills approved IDs",
  "Trade Reviewer logs + post-mortem",
];

const $ = (id) => document.getElementById(id);
let state = null;

function money(n) {
  return Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}
function pct(n) {
  return Number(n || 0).toFixed(1) + "%";
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function when(iso) {
  if (!iso) return "";
  return String(iso).replace("T", " ").replace(/([+-]\d{2}:\d{2})$/, " ET");
}
function roleStyle(role) {
  return `--role:${ROLE_COLORS[role] || "#6cb6ff"}`;
}

function setMsg(id, text, ok) {
  const el = $(id);
  el.textContent = text || "";
  el.className = "hint" + (text ? (ok ? " ok" : " err") : "");
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Request failed (" + res.status + ")"));
  return data;
}

function renderRoster() {
  $("roster").innerHTML = ROSTER.map((r) => `
    <article class="role" style="${roleStyle(r.name)}">
      <div class="tag">[${esc(r.name)}]</div>
      <h3>${esc(r.name)}</h3>
      <ul>${r.rules.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </article>`).join("");
  $("pipeline").innerHTML = PIPELINE.map((s) => `<li>${esc(s)}</li>`).join("");
  const sel = $("feedRole");
  if (!sel.options.length) {
    const roles = ROSTER.map((r) => r.name).concat(["Benjamin"]);
    sel.innerHTML = roles.map((r) => `<option>${esc(r)}</option>`).join("");
  }
}

function renderStats() {
  const p = state.portfolio;
  const status = p.desk_status;
  $("deskStatus").textContent = status;
  $("deskStatus").classList.toggle("paused", status === "PAUSED");
  $("modeBadge").textContent = "PAPER MODE";
  $("stats").innerHTML = [
    ["Equity", money(p.equity_usd ?? p.current_equity_usd)],
    ["Total exposure", `${pct(p.total_exposure_pct)} / ${state.limits.max_total_portfolio_exposure_pct}% max`],
    ["Daily PnL", `${pct(p.daily_pnl_pct)} / -${state.limits.daily_loss_limit_pct}% daily stop`],
    ["Desk status", status],
  ].map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${esc(v)}</div></div>`).join("");
}

function renderFeed() {
  const box = $("feed");
  const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.innerHTML = state.feed.map((m) => `
    <article class="msg" style="${roleStyle(m.role)}">
      <div class="meta"><span class="who">[${esc(m.role)}]</span><span class="when">${esc(when(m.at))}</span></div>
      <p>${esc(m.text)}</p>
    </article>`).join("") || '<p class="empty">No posts yet.</p>';
  if (stick) box.scrollTop = box.scrollHeight;
}

function gauge(label, used, cap, invert) {
  const ratio = cap ? Math.min(1, Math.abs(used) / cap) : 0;
  const cls = ratio >= 1 ? "bad" : ratio >= 0.7 ? "warn" : "";
  return `<div class="gauge">
    <div class="row"><span>${esc(label)}</span><span class="mono">${esc(invert ? used.toFixed(1) + "%" : used.toFixed(1) + "%")} / ${esc(String(cap))}%</span></div>
    <div class="bar"><span class="${cls}" style="width:${(ratio * 100).toFixed(1)}%"></span></div>
  </div>`;
}

function renderRisk() {
  const p = state.portfolio;
  const lim = state.limits;
  const maxTicketRisk = state.tickets.reduce((m, t) => Math.max(m, Number(t.risk_pct) || 0), 0);
  const lossUsed = Math.max(0, -Number(p.daily_pnl_pct || 0));
  $("risk").innerHTML =
    gauge("Max risk per single trade (largest ticket)", maxTicketRisk, lim.max_risk_per_trade_pct) +
    gauge("Max total portfolio exposure", Number(p.total_exposure_pct || 0), lim.max_total_portfolio_exposure_pct) +
    gauge("Daily loss limit — flat + pause", lossUsed, lim.daily_loss_limit_pct, true) +
    `<div class="veto"><strong>Risk Manager veto.</strong> Final say over Strategist and Desk Lead. Breach of the ${lim.daily_loss_limit_pct}% daily loss limit: desk goes flat and pauses new tickets for the day. Current desk status: <strong>${esc(p.desk_status)}</strong>.</div>`;
}

function sizeText(t) {
  if (t.size && typeof t.size === "object") {
    const n = t.size.notional_usd != null ? money(t.size.notional_usd) : "";
    const u = t.size.units != null ? t.size.units + " units" : "";
    return [n, u].filter(Boolean).join(" · ");
  }
  return String(t.size ?? "");
}
function entryText(t) {
  if (t.entry && typeof t.entry === "object") return (t.entry.type ? t.entry.type + " " : "") + t.entry.price;
  return String(t.entry ?? "");
}

function renderTickets() {
  const tb = $("ticketTable").querySelector("tbody");
  if (!state.tickets.length) {
    tb.innerHTML = '<tr><td colspan="10" class="empty">No tickets yet. Next ID: ' + esc(state.next_ticket_id) + '.</td></tr>';
    return;
  }
  tb.innerHTML = state.tickets.map((t) => {
    let action = "—";
    if (t.status === "approved") action = `<button class="secondary" data-exec="${esc(t.ticket_id)}">Paper execute</button>`;
    if (t.status === "executed") action = `<button class="secondary" data-close="${esc(t.ticket_id)}">Close paper position</button>`;
    return `<tr>
      <td class="mono">${esc(t.ticket_id)}</td>
      <td>${esc(t.asset)}</td>
      <td class="${esc(t.direction)}">${esc(t.direction)}</td>
      <td>${esc(sizeText(t))}</td>
      <td class="mono">${esc(entryText(t))}</td>
      <td class="mono">${esc(t.invalidation_level)}</td>
      <td>${esc((t.agent_chain || []).join(" → "))}</td>
      <td class="mono">${t.risk_pct != null ? Number(t.risk_pct).toFixed(2) + "%" : "—"}</td>
      <td><span class="pill ${esc(t.status)}">${esc(t.status)}</span></td>
      <td>${action}</td>
    </tr>`;
  }).join("");
}

function renderLog() {
  const tb = $("logTable").querySelector("tbody");
  if (!state.trade_log.length) {
    tb.innerHTML = '<tr><td colspan="8" class="empty">Trade log is empty. Executions and post-mortems append here. Nothing can be deleted.</td></tr>';
  } else {
    tb.innerHTML = state.trade_log.map((e) => `<tr>
      <td class="mono">${esc(when(e.logged_at || e.executed_at || e.closed_at))}</td>
      <td>${esc(e.event || "entry")}</td>
      <td class="mono">${esc(e.ticket_id || "—")}</td>
      <td>${esc(e.asset || "—")}</td>
      <td>${esc(e.setup_prediction || e.text || "—")}</td>
      <td><span class="pill ${esc(e.outcome || "")}">${esc(e.outcome || "—")}</span></td>
      <td>${esc(e.gap || "—")}</td>
      <td class="mono">${e.pnl_usd != null ? money(e.pnl_usd) : "—"}</td>
    </tr>`).join("");
  }

  const open = state.portfolio.open_positions || [];
  $("positions").innerHTML = open.length
    ? "<h3>Open paper positions</h3>" + open.map((p) => `<div class="msg"><strong>${esc(p.ticket_id)}</strong> ${esc(p.asset)} <span class="${esc(p.direction)}">${esc(p.direction)}</span> · entry ${esc(p.entry)} · invalidation ${esc(p.invalidation_level)}</div>`).join("")
    : '<p class="empty">No open paper positions.</p>';
}

function render() {
  renderStats();
  renderFeed();
  renderRisk();
  renderTickets();
  renderLog();
}

async function refresh() {
  state = await api("/api/state");
  render();
}

$("feedForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: $("feedRole").value, text: $("feedText").value, kind: "signal" }),
    });
    state = data.state;
    $("feedText").value = "";
    setMsg("feedMsg", "Posted to the shared feed.", true);
    render();
  } catch (err) {
    setMsg("feedMsg", err.message, false);
  }
});

$("decideForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const cited = $("citedId").value;
  try {
    const data = await api("/api/tickets/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: $("decision").value, ticket_id_cited: cited }),
    });
    state = data.state;
    setMsg("decideMsg", `${data.ticket.status} ${data.ticket.ticket_id} by exact ticket ID.`, true);
    $("citedId").value = "";
    render();
  } catch (err) {
    setMsg("decideMsg", err.message, false);
  }
});

$("ticketForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    asset: f.asset.value,
    direction: f.direction.value,
    notional_usd: f.notional_usd.value,
    entry: f.entry.value,
    invalidation_level: f.invalidation_level.value,
    research_confirmed: f.research_confirmed.checked,
    backtest_90d_passed: f.backtest_90d_passed.checked,
    out_of_sample_passed: f.out_of_sample_passed.checked,
    risk_go: f.risk_go.checked,
  };
  try {
    const data = await api("/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    state = data.state;
    setMsg("ticketMsg", "Presented " + data.ticket.ticket_id + ". Approve or reject by typing that exact ID.", true);
    render();
  } catch (err) {
    setMsg("ticketMsg", err.message, false);
    await refresh();
  }
});

$("logForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const data = await api("/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: $("logText").value }),
    });
    state = data.state;
    $("logText").value = "";
    setMsg("logMsg", "Appended. The log cannot be deleted.", true);
    render();
  } catch (err) {
    setMsg("logMsg", err.message, false);
  }
});

document.addEventListener("click", async (e) => {
  const exec = e.target.closest("[data-exec]");
  const close = e.target.closest("[data-close]");
  if (exec) {
    try {
      const data = await api("/api/tickets/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket_id: exec.getAttribute("data-exec") }),
      });
      state = data.state;
      render();
    } catch (err) {
      setMsg("decideMsg", err.message, false);
    }
  }
  if (close) {
    const id = close.getAttribute("data-close");
    const px = prompt("Paper exit price for " + id);
    if (px == null) return;
    try {
      const data = await api("/api/positions/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket_id: id, exit_price: px }),
      });
      state = data.state;
      render();
    } catch (err) {
      setMsg("logMsg", err.message, false);
    }
  }
});

renderRoster();
refresh().catch((err) => setMsg("feedMsg", err.message, false));
setInterval(() => refresh().catch(() => {}), 15000);
