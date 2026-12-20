import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runScenario } from "./sim.mjs";
import { DEFAULT_STRATEGIES } from "./strategies.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const idx = process.argv.indexOf("--config");
const configPath = idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
const rawConfig = configPath
    ? JSON.parse(readFileSync(resolve(configPath), "utf8"))
    : {};
const { scenarioName = "Default Outage (50 req/s, 90% 503)", ...simConfig } = rawConfig;

const cfg = {
    seed: 2026,
    durationMs: 8000,
    arrivalIntervalMs: 20,
    maxConcurrency: 4,
    serviceMs: 50,
    faultServiceMs: 30,
    faultRetryAfterMs: 0,
    maxQueue: 12,
    faultStartMs: 1000,
    faultEndMs: 2500,
    faultErrorRate: 0.9,
    maxRetries: 5,
    baseMs: 80,
    capMs: 1600,
    bucketMs: 250,
    ...simConfig,
};

const results = DEFAULT_STRATEGIES.map((strategy) => runScenario(strategy, cfg));
const payload = { scenarioName, config: cfg, results };
const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>StormLab v0.2 — Interactive Timeline Viewer</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: #0d1117; color: #e6edf3; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 24px; }
  h1 { margin: 0 0 6px; font-size: 22px; }
  .sub { color: #8b949e; font-size: 13px; margin-bottom: 18px; }
  .bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; align-items: center; }
  button { background: #161b22; color: #c9d1d9; border: 1px solid #30363d; border-radius: 6px; padding: 6px 12px; cursor: pointer; font-size: 12px; }
  button.active { background: #1f6feb; color: #fff; border-color: #388bfd; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; border: 1px solid #30363d; background: #161b22; font-size: 12px; cursor: pointer; user-select: none; }
  .chip.off { opacity: 0.4; }
  .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
  .card { position: relative; background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 14px; margin-bottom: 18px; }
  canvas { width: 100%; height: 340px; display: block; }
  #tip { position: fixed; pointer-events: none; display: none; background: rgba(13,17,23,0.96); border: 1px solid #30363d; border-radius: 8px; padding: 8px 10px; font-size: 12px; line-height: 1.5; z-index: 10; min-width: 190px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #21262d; text-align: right; }
  th:first-child, td:first-child { text-align: left; }
  th { color: #8b949e; font-weight: 600; }
  .sbar { display: inline-block; width: 90px; height: 8px; background: #21262d; border-radius: 4px; overflow: hidden; vertical-align: middle; margin-right: 6px; }
  .sfill { height: 100%; border-radius: 4px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>StormLab v0.2 — Retry-Storm Timeline Viewer</h1>
  <div class="sub" id="subtitle"></div>
  <div class="bar">
    <button data-metric="rps" class="active">Upstream RPS</button>
    <button data-metric="queue">Peak Queue Depth</button>
    <button data-metric="breaker">Circuit Breaker State (0/1/2)</button>
  </div>
  <div class="chips" id="chips"></div>
  <div class="card">
    <canvas id="chart"></canvas>
  </div>
  <div class="card">
    <table>
      <thead>
        <tr>
          <th>Strategy</th><th>Resilience</th><th>Amp</th><th>Drops</th>
          <th>Fast-Fail</th><th>Budget Cut</th><th>OK%</th><th>Post-Fault%</th><th>p95 (ms)</th>
        </tr>
      </thead>
      <tbody id="tbody"></tbody>
    </table>
  </div>
</div>
<div id="tip"></div>
<script>
const DATA = __STORMLAB_DATA__;
const COLORS = ["#f85149","#fb8f44","#d29922","#e3b341","#3fb950","#2ea043","#58a6ff","#a371f7"];
const enabled = DATA.results.map((_, i) => i === 0 || i === 2 || i === 4 || i === 6 || i === 7);
let metric = "rps";
let hoverIdx = -1;

document.getElementById("subtitle").textContent =
  DATA.scenarioName + " · fault window " +
  (DATA.config.faultStartMs / 1000).toFixed(1) + "s–" +
  (DATA.config.faultEndMs / 1000).toFixed(1) + "s · " +
  DATA.config.bucketMs + "ms buckets";

const chipsEl = document.getElementById("chips");
DATA.results.forEach((r, i) => {
  const el = document.createElement("span");
  el.className = "chip" + (enabled[i] ? "" : " off");
  el.innerHTML = '<span class="dot" style="background:' + COLORS[i % COLORS.length] + '"></span>' + r.name;
  el.onclick = () => {
    enabled[i] = !enabled[i];
    el.classList.toggle("off", !enabled[i]);
    draw();
  };
  chipsEl.appendChild(el);
});

document.querySelectorAll("button[data-metric]").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll("button[data-metric]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    metric = btn.dataset.metric;
    draw();
  };
});

function seriesOf(r) {
  if (metric === "queue") return r.queueBuckets;
  if (metric === "breaker") return r.breakerBuckets;
  const scale = 1000 / DATA.config.bucketMs;
  return r.buckets.map((c) => c * scale);
}

const tbody = document.getElementById("tbody");
[...DATA.results].sort((a, b) => b.resilienceScore - a.resilienceScore).forEach((r) => {
  const color = r.resilienceScore >= 75 ? "#3fb950" : r.resilienceScore >= 50 ? "#d29922" : "#f85149";
  const tr = document.createElement("tr");
  tr.innerHTML =
    "<td>" + r.name + "</td>" +
    '<td><span class="sbar"><span class="sfill" style="width:' + r.resilienceScore + "%;background:" + color + '"></span></span>' + r.resilienceScore.toFixed(1) + "</td>" +
    "<td>" + r.amplification.toFixed(2) + "x</td>" +
    "<td>" + r.overloadDrops + "</td>" +
    "<td>" + r.breakerFastFails + "</td>" +
    "<td>" + r.budgetExhausted + "</td>" +
    "<td>" + r.successRate.toFixed(1) + "%</td>" +
    "<td>" + r.postFaultSuccessRate.toFixed(1) + "%</td>" +
    "<td>" + r.p95LatencyMs.toFixed(0) + "</td>";
  tbody.appendChild(tr);
});

const canvas = document.getElementById("chart");
const tip = document.getElementById("tip");
const pad = { l: 58, r: 20, t: 18, b: 30 };

function draw() {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(320, Math.floor(rect.width * dpr));
  canvas.height = Math.floor(340 * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = 340;
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const n = DATA.results[0].buckets.length;

  let maxY = metric === "breaker" ? 2 : 1;
  DATA.results.forEach((r, i) => {
    if (!enabled[i]) return;
    seriesOf(r).forEach((v) => { if (v > maxY) maxY = v; });
  });
  if (metric !== "breaker") maxY = Math.ceil(maxY * 1.1);

  const xOf = (idx) => pad.l + (idx / Math.max(1, n - 1)) * pw;
  const yOf = (val) => pad.t + ph - (val / maxY) * ph;

  ctx.clearRect(0, 0, w, h);

  // Shaded fault window
  const fx0 = pad.l + (DATA.config.faultStartMs / DATA.config.durationMs) * pw;
  const fx1 = pad.l + (DATA.config.faultEndMs / DATA.config.durationMs) * pw;
  ctx.fillStyle = "rgba(248, 81, 73, 0.14)";
  ctx.fillRect(fx0, pad.t, Math.max(2, fx1 - fx0), ph);
  ctx.fillStyle = "#f85149";
  ctx.font = "11px Segoe UI, sans-serif";
  ctx.fillText("Fault window", fx0 + 4, pad.t + 13);

  // Grid & Y labels
  ctx.strokeStyle = "#21262d";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#8b949e";
  const ticks = metric === "breaker" ? [0, 1, 2] : [0, maxY * 0.25, maxY * 0.5, maxY * 0.75, maxY];
  const labels = { 0: "CLOSED", 1: "HALF", 2: "OPEN" };
  ticks.forEach((t) => {
    const y = yOf(t);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(w - pad.r, y);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText(metric === "breaker" ? labels[t] : Math.round(t).toString(), pad.l - 8, y + 4);
  });

  // X labels
  ctx.textAlign = "center";
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 8))) {
    ctx.fillText(((i * DATA.config.bucketMs) / 1000).toFixed(1) + "s", xOf(i), h - 8);
  }

  // Lines
  DATA.results.forEach((r, i) => {
    if (!enabled[i]) return;
    const vals = seriesOf(r);
    ctx.beginPath();
    ctx.strokeStyle = COLORS[i % COLORS.length];
    ctx.lineWidth = 2.2;
    vals.forEach((v, idx) => {
      const x = xOf(idx);
      const y = yOf(v);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  });

  if (hoverIdx >= 0 && hoverIdx < n) {
    const hx = xOf(hoverIdx);
    ctx.strokeStyle = "#8b949e";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(hx, pad.t);
    ctx.lineTo(hx, pad.t + ph);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

canvas.onmousemove = (e) => {
  const rect = canvas.getBoundingClientRect();
  const n = DATA.results[0].buckets.length;
  const rel = (e.clientX - rect.left - pad.l) / Math.max(1, rect.width - pad.l - pad.r);
  hoverIdx = Math.max(0, Math.min(n - 1, Math.round(rel * (n - 1))));
  const stateNames = ["closed", "half_open", "open"];
  let html = "<strong>t = " + ((hoverIdx * DATA.config.bucketMs) / 1000).toFixed(2) + "s</strong><br/>";
  DATA.results.forEach((r, i) => {
    if (!enabled[i]) return;
    const v = seriesOf(r)[hoverIdx];
    const fmt = metric === "breaker" ? stateNames[v] : Math.round(v) + (metric === "rps" ? " req/s" : " q");
    html += '<span style="color:' + COLORS[i % COLORS.length] + '">●</span> ' + r.name + ": <b>" + fmt + "</b><br/>";
  });
  tip.innerHTML = html;
  tip.style.display = "block";
  tip.style.left = Math.min(window.innerWidth - 230, e.clientX + 14) + "px";
  tip.style.top = Math.max(10, e.clientY + 14) + "px";
  draw();
};
canvas.onmouseleave = () => { hoverIdx = -1; tip.style.display = "none"; draw(); };
window.onresize = draw;
draw();
</script>
</body>
</html>
`;

const outPath = resolve(__dirname, "viewer.html");
writeFileSync(outPath, html.replace("__STORMLAB_DATA__", () => safeJson), "utf8");
console.log(`Wrote ${outPath} (${results.length} strategies)`);