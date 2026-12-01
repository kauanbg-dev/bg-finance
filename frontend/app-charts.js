/* ---------- gráficos ---------- */

const hiddenSeries = {};

function isRadial(chart) {
  return chart.config.type === "doughnut" || chart.config.type === "pie";
}

function setSeriesVisible(chart, item, visible) {
  if (isRadial(chart)) {
    if (chart.getDataVisibility(item.index) !== visible) chart.toggleDataVisibility(item.index);
  } else {
    chart.setDatasetVisibility(item.datasetIndex, visible);
  }
}

const htmlLegendPlugin = {
  id: "htmlLegend",
  beforeUpdate(chart) {
    if (chart.$legendRestored) return;
    chart.$legendRestored = true;
    const hidden = hiddenSeries[chart.canvas.id];
    if (!hidden) return;
    if (isRadial(chart)) {
      chart.data.labels.forEach((text, index) => {
        if (hidden.has(text)) setSeriesVisible(chart, { index }, false);
      });
    } else {
      chart.data.datasets.forEach((ds, datasetIndex) => {
        if (hidden.has(ds.label)) setSeriesVisible(chart, { datasetIndex }, false);
      });
    }
  },
  afterUpdate(chart) {
    const wrapper = chart.canvas.parentNode;
    let box = wrapper.nextElementSibling;
    if (!box || !box.classList.contains("chart-legend")) {
      box = document.createElement("div");
      box.className = "chart-legend";
      wrapper.after(box);
    }
    const radial = isRadial(chart);
    const values = radial ? chart.data.datasets[0].data : [];
    const sum = values.reduce((acc, v) => acc + Number(v || 0), 0);
    box.innerHTML = "";
    chart.options.plugins.legend.labels.generateLabels(chart).forEach((item) => {
      const ds = chart.data.datasets[item.datasetIndex ?? 0];
      const isLine = !radial && (ds.type || chart.config.type) === "line";
      const color = radial
        ? item.fillStyle
        : isLine
          ? ds.borderColor
          : Array.isArray(ds.backgroundColor) ? ds.backgroundColor[0] : ds.backgroundColor;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "legend-chip" + (item.hidden ? " is-off" : "");
      btn.style.setProperty("--c", color);
      btn.setAttribute("aria-pressed", String(!item.hidden));
      btn.title = item.hidden ? "Mostrar no gráfico" : "Ocultar do gráfico";

      const swatch = document.createElement("span");
      swatch.className = "legend-swatch" + (isLine ? " line" : "") + (ds.borderDash ? " dashed" : "");
      const label = document.createElement("span");
      label.textContent = item.text;
      btn.append(swatch, label);
      if (radial && sum) {
        const value = document.createElement("span");
        value.className = "legend-value";
        value.textContent = `${((Number(values[item.index]) / sum) * 100).toFixed(0)}%`;
        btn.appendChild(value);
      }

      btn.addEventListener("click", () => {
        const id = chart.canvas.id;
        hiddenSeries[id] = hiddenSeries[id] || new Set();
        if (item.hidden) hiddenSeries[id].delete(item.text);
        else hiddenSeries[id].add(item.text);
        setSeriesVisible(chart, item, item.hidden);
        chart.update();
      });
      box.appendChild(btn);
    });
  },
};

function chartDefaults() {
  if (!chartDefaults.done) {
    Chart.register(htmlLegendPlugin);
    chartDefaults.done = true;
  }
  const light = document.documentElement.dataset.theme === "light";
  Chart.defaults.color = light ? "#475569" : "#cbd5e1";
  Chart.defaults.borderColor = light ? "rgba(15,23,42,.08)" : "rgba(255,255,255,.06)";
  Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
  Chart.defaults.animation = false;
  Chart.defaults.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  Chart.defaults.plugins.legend.display = false;
  Chart.defaults.plugins.tooltip.backgroundColor = "#0f172a";
  Chart.defaults.plugins.tooltip.titleColor = "#f8fafc";
  Chart.defaults.plugins.tooltip.bodyColor = "#e5e7eb";
  Chart.defaults.plugins.tooltip.borderColor = "rgba(255,255,255,.12)";
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.padding = 10;
}

function destroyChart(id) {
  if (charts[id]) {
    charts[id].destroy();
    charts[id] = null;
  }
}

function tooltipBRL(ctx) {
  const v = ctx.parsed.y ?? ctx.parsed.x ?? ctx.parsed;
  return `${ctx.dataset.label}: ${money(v)}`;
}

function compactMoney(v) {
  return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
}

function markEmpty(canvasId, empty) {
  document.getElementById(canvasId)?.closest(".chart-card")?.classList.toggle("is-empty", empty);
}

let chartLib = null;
function loadChartLib() {
  if (typeof Chart !== "undefined") return Promise.resolve();
  if (chartLib) return chartLib;
  chartLib = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "chart.umd.min.js";
    script.onload = resolve;
    script.onerror = () => {
      chartLib = null;
      reject(new Error("Não foi possível carregar os gráficos"));
    };
    document.head.appendChild(script);
  });
  return chartLib;
}

function updateCharts(rows, income, expense) {
  if (document.getElementById("view-home")?.hidden) {
    chartsNeedDraw = true;
    return;
  }
  chartsNeedDraw = false;
  if (typeof Chart === "undefined") {
    loadChartLib()
      .then(() => {
        if (!chartsFoldOpen()) return;
        const next = filteredRows();
        const sum = totals(next);
        updateCharts(next, sum.income, sum.expense);
      })
      .catch(() => {});
    return;
  }
  chartDefaults();
  const byMonth = new Map();
  const byCat = new Map();
  const byDay = new Map();

  rows.forEach((t) => {
    const date = txDate(t);
    const month = date.slice(0, 7);
    const cat = inferCategory(t);
    const amount = Number(t.amount);
    if (!byMonth.has(month)) byMonth.set(month, { income: 0, expense: 0 });
    if (!byDay.has(date)) byDay.set(date, { income: 0, expense: 0 });
    const m = byMonth.get(month);
    const d = byDay.get(date);
    if (t.type === "income") {
      m.income += amount;
      d.income += amount;
    } else {
      m.expense += amount;
      d.expense += amount;
      byCat.set(cat, (byCat.get(cat) || 0) + amount);
    }
  });

  const months = Array.from(byMonth.keys()).sort();
  let running = 0;
  const saldo = months.map((m) => {
    const item = byMonth.get(m);
    running += item.income - item.expense;
    return running;
  });

  if (chartPrefs.flow === false) destroyChart("flow");
  else {
  markEmpty("chartFlow", !rows.length);
  destroyChart("flow");
  charts.flow = new Chart(document.getElementById("chartFlow"), {
    type: "bar",
    data: {
      labels: months.map(monthShort),
      datasets: [
        {
          type: "bar",
          label: "Receitas",
          data: months.map((m) => byMonth.get(m).income),
          backgroundColor: "rgba(52, 211, 153, .8)",
          borderRadius: 8,
          maxBarThickness: 38,
          yAxisID: "y",
        },
        {
          type: "bar",
          label: "Despesas",
          data: months.map((m) => byMonth.get(m).expense),
          backgroundColor: "rgba(248, 113, 113, .8)",
          borderRadius: 8,
          maxBarThickness: 38,
          yAxisID: "y",
        },
        {
          type: "line",
          label: "Saldo acumulado",
          data: saldo,
          borderColor: "#60a5fa",
          backgroundColor: "rgba(96,165,250,.15)",
          pointBackgroundColor: "#60a5fa",
          pointRadius: 3,
          tension: 0.35,
          yAxisID: "y1",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        tooltip: { callbacks: { label: tooltipBRL } },
      },
      scales: {
        x: { grid: { display: false } },
        y: { beginAtZero: true, ticks: { callback: compactMoney } },
        y1: {
          position: "right",
          grid: { drawOnChartArea: false },
          ticks: { callback: compactMoney },
        },
      },
    },
  });
  }

  const catEntries = Array.from(byCat.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  if (chartPrefs.category === false) destroyChart("category");
  else {
  markEmpty("chartCategory", !catEntries.length);
  destroyChart("category");
  charts.category = new Chart(document.getElementById("chartCategory"), {
    type: "bar",
    data: {
      labels: catEntries.map((c) => c[0]),
      datasets: [
        {
          label: "Despesas",
          data: catEntries.map((c) => c[1]),
          backgroundColor: catEntries.map((c) => catColor(c[0])),
          borderRadius: 8,
          maxBarThickness: 26,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        htmlLegend: false,
        tooltip: { callbacks: { label: tooltipBRL } },
      },
      scales: {
        x: { ticks: { callback: compactMoney } },
        y: { grid: { display: false } },
      },
    },
  });
  }

  const mixMode = chartMode?.value || "mix";
  const mixLabels = mixMode === "cats" ? catEntries.map((c) => c[0]) : ["Receitas", "Despesas"];
  const mixData = mixMode === "cats" ? catEntries.map((c) => c[1]) : [income, expense];
  const mixColors = mixMode === "cats" ? catEntries.map((c) => catColor(c[0])) : ["#34d399", "#f87171"];
  if (chartPrefs.mix === false) destroyChart("mix");
  else {
  markEmpty("chartMix", !mixData.some(Boolean));
  destroyChart("mix");
  charts.mix = new Chart(document.getElementById("chartMix"), {
    type: "doughnut",
    data: {
      labels: mixLabels,
      datasets: [{ data: mixData, backgroundColor: mixColors, borderColor: getComputedStyle(document.documentElement).getPropertyValue("--bg1").trim() || "#0f172a", borderWidth: 3, hoverOffset: 6 }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.label}: ${money(ctx.parsed)}`,
          },
        },
      },
    },
  });
  }

  const days = Array.from(byDay.keys()).sort();
  if (chartPrefs.daily === false) destroyChart("daily");
  else {
  markEmpty("chartDaily", !days.length);
  destroyChart("daily");
  charts.daily = new Chart(document.getElementById("chartDaily"), {
    type: "line",
    data: {
      labels: days.map((d) => formatDate(d).slice(0, 5)),
      datasets: [
        {
          label: "Receitas",
          data: days.map((d) => byDay.get(d).income),
          borderColor: "#34d399",
          backgroundColor: "rgba(52,211,153,.12)",
          fill: true,
          pointRadius: 2,
          tension: 0.35,
        },
        {
          label: "Despesas",
          data: days.map((d) => byDay.get(d).expense),
          borderColor: "#f87171",
          backgroundColor: "rgba(248,113,113,.10)",
          fill: true,
          pointRadius: 2,
          tension: 0.35,
        },
        {
          label: "Saldo do dia",
          data: days.map((d) => byDay.get(d).income - byDay.get(d).expense),
          borderColor: "#60a5fa",
          borderDash: [6, 4],
          pointRadius: 0,
          tension: 0.35,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        tooltip: { callbacks: { label: tooltipBRL } },
      },
      scales: {
        x: { grid: { display: false } },
        y: { ticks: { callback: compactMoney } },
      },
    },
  });
  }
}

function renderPivot(rows) {
  if (!rows.length) {
    pivotWrap.innerHTML = `<div class="empty-state">${ICON.inbox}<span>Sem dados para montar a tabela.</span></div>`;
    return;
  }
  const months = [...new Set(rows.map((t) => txDate(t).slice(0, 7)))].sort();
  const cats = [...new Set(rows.map(inferCategory))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const grid = {};
  cats.forEach((c) => {
    grid[c] = {};
    months.forEach((m) => (grid[c][m] = { income: 0, expense: 0 }));
  });
  rows.forEach((t) => {
    const m = txDate(t).slice(0, 7);
    const c = inferCategory(t);
    if (!grid[c] || grid[c][m] == null) return;
    if (t.type === "income") grid[c][m].income += Number(t.amount);
    else grid[c][m].expense += Number(t.amount);
  });

  const cell = (v, strong) => {
    const cls = v > 0 ? "pos" : v < 0 ? "neg" : "";
    const text = v ? money(v) : "—";
    return `<td class="num ${cls}">${strong ? `<strong>${text}</strong>` : text}</td>`;
  };
  const head = ["Categoria", ...months.map(monthShort), "Total"].map(
    (h, i) => `<th class="${i ? "num" : ""}">${h}</th>`
  );
  const body = cats
    .map((c) => {
      let total = 0;
      const cells = months.map((m) => {
        const net = grid[c][m].income - grid[c][m].expense;
        total += net;
        return cell(net);
      });
      return `<tr><td><span class="cat-chip" style="--c:${catColor(c)}">${escapeHtml(c)}</span></td>${cells.join("")}${cell(total, true)}</tr>`;
    })
    .join("");

  const monthTotals = months.map((m) => cell(cats.reduce((acc, c) => acc + grid[c][m].income - grid[c][m].expense, 0), true));
  const grand = cats.reduce((acc, c) => acc + months.reduce((s, m) => s + grid[c][m].income - grid[c][m].expense, 0), 0);

  pivotWrap.innerHTML = `
    <table class="sheet pivot">
      <thead><tr>${head.join("")}</tr></thead>
      <tbody>${body}
        <tr class="total-row"><td><strong>Total</strong></td>${monthTotals.join("")}${cell(grand, true)}</tr>
      </tbody>
    </table>`;
}

function chartsFoldOpen() {
  return localStorage.getItem("bg-finance-fold-charts") === "open";
}

function applyChartsFold() {
  const card = document.getElementById("charts-fold");
  const btn = document.getElementById("charts-toggle");
  const body = document.getElementById("charts-body");
  if (!btn || !body) return;
  const open = chartsFoldOpen();
  card?.classList.toggle("is-collapsed", !open);
  body.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.setAttribute("aria-label", open ? "Esconder gráficos" : "Mostrar gráficos");
  btn.innerHTML = `${open ? ICON.eyeOff : ICON.eye}<span>${open ? "Esconder" : "Mostrar"}</span>`;
}

function renderDashboard() {
  const rows = filteredRows();
  const { income, expense } = totals(rows);
  renderCards(rows, income, expense);
  renderTable(rows);
  if (chartsFoldOpen()) updateCharts(rows, income, expense);
  renderPivot(rows);
}
