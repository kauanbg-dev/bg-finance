/* ---------- menu, dívidas e ajustes ---------- */

const VIEWS = new Set(["home", "debts", "subs", "savings", "settings", "cards", "advisor"]);
// mesma regra do CSS: celular em pé ou deitado abre o chat em tela cheia
const advisorPhone = window.matchMedia("(max-width: 719px), (max-height: 500px)");
const advisorFinePointer = finePointer;
let advisorPrevView = "home";
let advisorPushed = false;
let debts = [];
let editingDebtId = null;

const debtForm = document.getElementById("debt-form");
const debtName = document.getElementById("debt-name");
const debtAmount = document.getElementById("debt-amount");
const debtDue = document.getElementById("debt-due");
const debtKind = document.getElementById("debt-kind");
const debtNotes = document.getElementById("debt-notes");
const debtSubmit = document.getElementById("debt-submit");
const debtCancel = document.getElementById("debt-cancel");

function viewFromHash() {
  const name = location.hash.replace("#", "");
  return VIEWS.has(name) ? name : "home";
}

function closeNavMore() {
  const list = document.getElementById("nav-more-list");
  const more = document.getElementById("nav-more-btn");
  if (list) list.hidden = true;
  if (more) more.setAttribute("aria-expanded", "false");
}

function showView(name, scroll = true) {
  if (!VIEWS.has(name)) name = "home";
  const prev = document.documentElement.dataset.view || "home";
  if (name === "advisor" && prev !== "advisor") advisorPrevView = prev;
  document.documentElement.dataset.view = name;
  document.querySelectorAll(".app-view").forEach((el) => {
    el.hidden = el.id !== `view-${name}`;
  });
  document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
    const on = btn.dataset.view === name;
    btn.classList.toggle("is-active", on);
    if (on) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  const moreBtn = document.getElementById("nav-more-btn");
  if (moreBtn) {
    moreBtn.classList.toggle(
      "is-active",
      name === "subs" || name === "savings" || name === "settings" || name === "advisor"
    );
  }
  closeNavMore();
  const nextHash = name === "home" ? "" : `#${name}`;
  if (location.hash !== nextHash) {
    const url = location.pathname + location.search + nextHash;
    // no celular o chat abre em tela cheia: o "voltar" do aparelho fecha o chat em vez de sair do app
    if (name === "advisor" && prev !== "advisor" && advisorPhone.matches) {
      history.pushState(null, "", url);
      advisorPushed = true;
    } else {
      history.replaceState(null, "", url);
    }
  }
  if (name !== "advisor") advisorPushed = false;
  if (name === "home" && chartsNeedDraw) renderDashboard();
  else if (name === "home") requestAnimationFrame(() => Object.values(charts).forEach((chart) => chart?.resize()));
  if (name === "settings") loadTelegram();
  if (scroll) window.scrollTo(0, 0);
  if (name === "advisor") openAdvisorScreen();
  else fitAdvisor();
}

function bindNavigation() {
  document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => showView(btn.dataset.view));
  });
  const moreBtn = document.getElementById("nav-more-btn");
  const moreList = document.getElementById("nav-more-list");
  if (moreBtn && moreList) {
    moreBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = moreList.hidden;
      moreList.hidden = !open;
      moreBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("click", (event) => {
      if (moreList.hidden) return;
      if (moreList.contains(event.target) || moreBtn.contains(event.target)) return;
      closeNavMore();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeNavMore();
    });
  }
  window.addEventListener("hashchange", () => showView(viewFromHash(), false));
}

function applyChartPrefs() {
  const anyOn = CHART_OPTIONS.some((opt) => chartPrefs[opt.id] !== false);
  CHART_OPTIONS.forEach((opt) => {
    const card = document.querySelector(`[data-chart="${opt.id}"]`);
    if (card) card.hidden = chartPrefs[opt.id] === false;
  });
  const note = document.getElementById("charts-off");
  if (note) note.hidden = anyOn;
  if (document.getElementById("view-home")?.hidden) chartsNeedDraw = true;
  document.querySelectorAll("[data-chart-toggle]").forEach((input) => {
    input.checked = chartPrefs[input.dataset.chartToggle] !== false;
  });
}

function buildChartPrefs() {
  const list = document.getElementById("chart-prefs");
  if (!list) return;
  CHART_OPTIONS.forEach((opt) => {
    const row = document.createElement("label");
    row.className = "pref-row";
    const copy = document.createElement("span");
    copy.className = "pref-copy";
    const title = document.createElement("strong");
    title.textContent = opt.title;
    const hint = document.createElement("span");
    hint.textContent = opt.hint;
    copy.append(title, hint);
    const sw = document.createElement("span");
    sw.className = "switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = chartPrefs[opt.id] !== false;
    input.dataset.chartToggle = opt.id;
    input.setAttribute("role", "switch");
    input.setAttribute("aria-label", opt.title);
    const knob = document.createElement("i");
    sw.append(input, knob);
    row.append(copy, sw);
    input.addEventListener("change", () => saveChartPref(opt.id, input.checked));
    list.appendChild(row);
  });
}

async function loadSettings() {
  try {
    const data = await api("GET", "/settings");
    if (data?.charts) {
      chartPrefs = data.charts;
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ charts: chartPrefs }));
    }
    onboardingStatus = data?.onboarding?.status || null;
  } catch {
    /* usa os ajustes que ja estavam no aparelho */
  }
  applyChartPrefs();
}

async function saveChartPref(id, on) {
  const previous = chartPrefs[id];
  chartPrefs = { ...chartPrefs, [id]: on };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ charts: chartPrefs }));
  applyChartPrefs();
  if (!document.getElementById("view-home")?.hidden) renderDashboard();
  try {
    const payload = {};
    CHART_OPTIONS.forEach((opt) => {
      payload[opt.id] = chartPrefs[opt.id] !== false;
    });
    const saved = await api("PUT", "/settings", { charts: payload });
    if (saved?.charts) {
      CHART_OPTIONS.forEach((opt) => {
        if (typeof saved.charts[opt.id] === "boolean") chartPrefs[opt.id] = saved.charts[opt.id];
      });
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ charts: chartPrefs }));
      applyChartPrefs();
    }
  } catch (err) {
    chartPrefs = { ...chartPrefs, [id]: previous };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ charts: chartPrefs }));
    applyChartPrefs();
    if (!document.getElementById("view-home")?.hidden) renderDashboard();
    toast(err.message, "error");
  }
}

function setDebtKind(kind) {
  if (debtKind) debtKind.value = kind;
  document.querySelectorAll("#debt-form [data-kind]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.kind === kind);
  });
  syncDebtCardField();
}

function syncDebtCardField() {
  const field = document.getElementById("debt-card-field");
  const select = document.getElementById("debt-card");
  const isCard = debtKind?.value === "credit_card";
  if (field) field.hidden = !isCard;
  if (!select || !isCard) return;
  const current = select.value;
  select.replaceChildren();
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = wallet.length ? "Escolher cartão" : "Nenhum cartão cadastrado";
  select.appendChild(blank);
  wallet.forEach((card) => {
    const option = document.createElement("option");
    option.value = String(card.id);
    option.textContent = `${cardName(card)} •••• ${card.last4}`;
    select.appendChild(option);
  });
  if (wallet.some((card) => String(card.id) === current)) select.value = current;
}

function setDebtPaidFlag(paid) {
  const input = document.getElementById("debt-paid");
  if (input) input.value = paid ? "1" : "0";
  document.querySelectorAll("#debt-form [data-paid]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.paid === (paid ? "1" : "0"));
  });
}

function resetDebtForm() {
  editingDebtId = null;
  debtForm?.reset();
  setDebtKind("credit_card");
  setDebtPaidFlag(false);
  if (debtSubmit) debtSubmit.textContent = "Adicionar dívida";
  closeEntryForm(debtForm);
}

function dueMeta(iso) {
  const day = String(iso || "").slice(0, 10);
  if (!day) return null;
  const diff = Math.round((new Date(`${day}T12:00:00`) - new Date(`${today()}T12:00:00`)) / 86400000);
  if (diff < 0) {
    const n = Math.abs(diff);
    return { text: `Atrasada há ${n} dia${n === 1 ? "" : "s"}`, tone: "bad" };
  }
  if (diff === 0) return { text: "Vence hoje", tone: "warn" };
  if (diff === 1) return { text: "Vence amanhã", tone: "warn" };
  if (diff <= 7) return { text: `Vence em ${diff} dias`, tone: "warn" };
  return null;
}

function debtAction(icon, label, onClick, extra = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `action-btn ${extra}`.trim();
  btn.innerHTML = icon;
  btn.setAttribute("aria-label", label);
  btn.addEventListener("click", onClick);
  return btn;
}

const MONTHS_FULL = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function debtDay(debt) {
  return debt.due_date ? String(debt.due_date).slice(0, 10) : "";
}

function scheduleBucket(day) {
  if (!day) return "later";
  const now = today();
  if (day < now) return "late";
  const diff = Math.round((new Date(`${day}T12:00:00`) - new Date(`${now}T12:00:00`)) / 86400000);
  const thisMonth = now.slice(0, 7);
  if (day.slice(0, 7) === thisMonth || diff <= 7) return "soon";
  if (day.slice(0, 7) === shiftMonth(thisMonth, 1)) return "next";
  return "later";
}

function debtBucket(debt) {
  if (debt.paid_at) return "paid";
  return scheduleBucket(debtDay(debt));
}

function debtStatus(debt, bucket) {
  if (bucket === "paid") return { text: "Paga", tone: "good" };
  const info = dueMeta(debt.due_date);
  if (info) return info;
  if (bucket === "late") return { text: "Atrasada", tone: "bad" };
  return null;
}

function debtCard(debt, bucket) {
  const paid = bucket === "paid";
  const article = document.createElement("article");
  article.className = `debt-item is-${bucket}`;
  const info = debtStatus(debt, bucket);

  const top = document.createElement("div");
  top.className = "debt-top";
  const main = document.createElement("div");
  const title = document.createElement("div");
  title.className = "debt-title";
  title.textContent = debt.name;
  const meta = document.createElement("p");
  meta.className = "debt-meta";
  const parts = [];
  if (paid && debt.paid_at) parts.push(formatDate(paidDay(debt)));
  else if (debt.due_date) parts.push(formatDate(debtDay(debt)));
  if (debt.notes) parts.push(debt.notes);
  meta.textContent = parts.join(" · ") || (paid ? "Quitada" : "Sem vencimento");
  const tags = document.createElement("div");
  tags.className = "debt-tags";
  const kind = document.createElement("span");
  kind.className = "tag";
  kind.textContent = DEBT_KINDS[debt.kind] || "Outro";
  tags.appendChild(kind);
  const linked = wallet.find((card) => String(card.id) === String(debt.card_id || ""));
  if (linked) {
    const cardTag = document.createElement("span");
    cardTag.className = "tag";
    cardTag.textContent = `${cardName(linked)} •••• ${linked.last4}`;
    tags.appendChild(cardTag);
  }
  if (info) {
    const tag = document.createElement("span");
    tag.className = `tag ${info.tone}`.trim();
    tag.textContent = info.text;
    tags.appendChild(tag);
  }
  main.append(title, meta, tags);
  const amount = document.createElement("p");
  amount.className = "debt-amount";
  amount.textContent = money(debt.amount);
  top.append(main, amount);

  const actions = document.createElement("div");
  actions.className = "row-actions";
  if (paid) {
    const reopen = document.createElement("button");
    reopen.type = "button";
    reopen.className = "btn secondary";
    reopen.textContent = "Reabrir";
    reopen.addEventListener("click", () => setDebtPaid(debt, false));
    actions.appendChild(reopen);
  } else {
    const pay = document.createElement("button");
    pay.type = "button";
    pay.className = "pay-btn";
    pay.textContent = "Marcar como paga";
    pay.addEventListener("click", () => setDebtPaid(debt, true));
    actions.append(pay, debtAction(ICON.edit, "Editar", () => startEditDebt(debt)));
  }
  actions.appendChild(debtAction(ICON.trash, "Excluir", () => removeDebt(debt), "delete"));
  article.append(top, actions);
  return article;
}

function sumDebts(items) {
  return items.reduce((sum, debt) => sum + Number(debt.amount || 0), 0);
}

function monthLabel(key) {
  if (!key) return "Sem data";
  const [year, month] = key.split("-");
  const name = MONTHS_LONG[Number(month) - 1] || key;
  return `${name} ${year}`;
}

function renderMonthStack(hostId, items, dayOf, cardFor, options = {}) {
  const host = typeof hostId === "string" ? document.getElementById(hostId) : hostId;
  if (!host) return;
  const groups = new Map();
  items.forEach((item) => {
    const key = String(dayOf(item) || "").slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  const now = today().slice(0, 7);
  const keys = [...groups.keys()].sort((a, b) => {
    const left = a || "9999";
    const right = b || "9999";
    return options.history ? right.localeCompare(left) : left.localeCompare(right);
  });
  const scope = options.fold || (typeof hostId === "string" ? hostId : "months");
  host.replaceChildren(...keys.map((key) => {
    const list = groups.get(key).sort((a, b) => (txRank(b) - txRank(a)) || String(dayOf(a)).localeCompare(String(dayOf(b))));
    const section = document.createElement("div");
    section.className = "sheet-card debt-group";
    if (!options.history && key && key < now) section.classList.add("is-late-month");
    else if (!options.history && key === now) section.classList.add("is-current-month");
    const header = document.createElement("div");
    header.className = "chart-header";
    const title = document.createElement("div");
    title.className = "month-title";
    const heading = document.createElement("h2");
    heading.textContent = monthLabel(key);
    title.appendChild(heading);
    if (!options.history && key && key < now) {
      const flag = document.createElement("span");
      flag.className = "month-flag";
      flag.textContent = "Atrasado";
      title.appendChild(flag);
    } else if (!options.history && key === now) {
      const flag = document.createElement("span");
      flag.className = "month-flag";
      flag.textContent = "Este mês";
      title.appendChild(flag);
    }
    const sum = document.createElement("span");
    sum.className = "muted";
    sum.textContent = money(sumDebts(list));
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "icon-btn paid-toggle";
    toggle.addEventListener("click", () => {
      const storage = foldStorageKey(scope, key);
      const open = localStorage.getItem(storage) !== "closed";
      localStorage.setItem(storage, open ? "closed" : "open");
      applyMonthFold(section, scope, key);
    });
    const tools = document.createElement("div");
    tools.className = "paid-tools";
    tools.append(sum, toggle);
    header.append(title, tools);
    const body = document.createElement("div");
    body.className = "debt-list";
    body.append(...list.map((item) => cardFor(item)));
    section.append(header, body);
    applyMonthFold(section, scope, key);
    return section;
  }));
}

function foldStorageKey(scope, key) {
  return `bg-finance-fold-${scope}-${key || "none"}`;
}

function applyMonthFold(section, scope, key) {
  const btn = section.querySelector(".paid-toggle");
  const body = section.querySelector(".debt-list");
  if (!btn || !body) return;
  const open = localStorage.getItem(foldStorageKey(scope, key)) !== "closed";
  section.classList.toggle("is-collapsed", !open);
  body.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.setAttribute("aria-label", open ? "Esconder" : "Mostrar");
  btn.innerHTML = open ? ICON.eyeOff : ICON.eye;
}

function paidDay(debt) {
  return debt.paid_at ? String(debt.paid_at).slice(0, 10) : debtDay(debt);
}

function applyPaidFold(card) {
  const btn = card?.querySelector("[data-paid-toggle]");
  const body = card?.querySelector("[data-paid-body]");
  if (!btn || !body) return;
  const open = localStorage.getItem(`bg-finance-fold-${btn.dataset.paidToggle}`) === "open";
  card.classList.toggle("is-collapsed", !open);
  body.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.setAttribute("aria-label", open ? "Esconder pagas" : "Mostrar pagas");
  btn.innerHTML = open ? ICON.eyeOff : ICON.eye;
}

function renderPaidSection(cardId, items, dayOf, cardFor) {
  const card = document.getElementById(cardId);
  const body = card?.querySelector("[data-paid-body]");
  const sum = card?.querySelector("[data-sum]");
  if (!card || !body) return;
  card.hidden = items.length === 0;
  renderMonthStack(body, items, dayOf, cardFor, { history: true, fold: `${cardId}-months` });
  if (sum) sum.textContent = items.length ? money(sumDebts(items)) : "";
  applyPaidFold(card);
}

function bindPaidFolds() {
  document.querySelectorAll("[data-paid-toggle]").forEach((btn) => {
    applyPaidFold(btn.closest(".sheet-card"));
    btn.addEventListener("click", () => {
      const key = `bg-finance-fold-${btn.dataset.paidToggle}`;
      localStorage.setItem(key, localStorage.getItem(key) === "open" ? "closed" : "open");
      applyPaidFold(btn.closest(".sheet-card"));
    });
  });
}

function fillDebtGroup(id, items, bucket) {
  const card = document.getElementById(id);
  const list = card?.querySelector(".debt-list");
  const sum = card?.querySelector("[data-sum]");
  if (!card || !list) return;
  const ordered = [...items].sort((a, b) => debtDay(a).localeCompare(debtDay(b)));
  card.hidden = ordered.length === 0;
  list.replaceChildren(...ordered.map((debt) => debtCard(debt, bucket)));
  if (sum) sum.textContent = ordered.length ? money(sumDebts(ordered)) : "";
}

let dueStripItem = null;

function dueWhen(day) {
  return dueMeta(day) || { text: formatDate(day), tone: "" };
}

function nextDueItem() {
  const items = [];
  debts.forEach((debt) => {
    if (debt.paid_at) return;
    const day = debtDay(debt);
    if (!day) return;
    items.push({ kind: "debt", day, name: debt.name, amount: debt.amount, ref: debt, label: "Dívida" });
  });
  subscriptions.forEach((sub) => {
    if (sub.active === false) return;
    const day = subDay(sub);
    if (!day) return;
    items.push({ kind: "sub", day, name: sub.name, amount: sub.amount, ref: sub, label: "Assinatura" });
  });
  items.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name, "pt-BR"));
  return items[0] || null;
}

function renderDueStrip() {
  const strip = document.getElementById("due-strip");
  if (!strip) return;
  const item = nextDueItem();
  dueStripItem = item;
  if (!item) {
    strip.hidden = true;
    return;
  }
  const when = dueWhen(item.day);
  strip.hidden = false;
  strip.classList.toggle("is-bad", when.tone === "bad");
  strip.classList.toggle("is-warn", when.tone === "warn");
  const whenEl = document.getElementById("due-strip-when");
  const nameEl = document.getElementById("due-strip-name");
  const amountEl = document.getElementById("due-strip-amount");
  if (whenEl) whenEl.textContent = when.text;
  if (nameEl) nameEl.textContent = item.name;
  if (amountEl) amountEl.textContent = money(item.amount);
  const open = document.getElementById("due-strip-open");
  if (open) open.setAttribute("aria-label", `Abrir ${item.label.toLowerCase()} ${item.name}`);
}

document.getElementById("due-strip-open")?.addEventListener("click", () => {
  if (!dueStripItem) return;
  showView(dueStripItem.kind === "debt" ? "debts" : "subs");
});

document.getElementById("due-strip-pay")?.addEventListener("click", async () => {
  const item = dueStripItem;
  if (!item) return;
  if (item.kind === "debt") await setDebtPaid(item.ref, true);
  else await registerSubPayment(item.ref);
});

function renderDebts() {
  const groups = { late: [], soon: [], next: [], later: [], paid: [] };
  debts.forEach((debt) => groups[debtBucket(debt)].push(debt));
  const open = debts.filter((debt) => !debt.paid_at);
  const openEl = document.getElementById("debt-open");
  const hint = document.getElementById("debt-open-hint");
  const lateEl = document.getElementById("debt-late");
  const lateHint = document.getElementById("debt-late-hint");
  const soonEl = document.getElementById("debt-soon");
  const soonHint = document.getElementById("debt-soon-hint");
  const monthEl = document.getElementById("debt-month");
  const monthHint = document.getElementById("debt-month-hint");
  const badge = document.getElementById("debt-badge");
  const empty = document.getElementById("debt-empty");
  const nextName = MONTHS_FULL[Number(shiftMonth(today().slice(0, 7), 1).slice(5)) - 1];
  if (openEl) openEl.textContent = money(sumDebts(open));
  if (hint) hint.textContent = open.length === 1 ? "1 dívida" : open.length ? `${open.length} dívidas` : "Nenhuma dívida";
  if (lateEl) lateEl.textContent = money(sumDebts(groups.late));
  if (lateHint) lateHint.textContent = groups.late.length === 1 ? "1 atrasada" : groups.late.length ? `${groups.late.length} atrasadas` : "Nada atrasado";
  if (soonEl) soonEl.textContent = money(sumDebts(groups.soon));
  if (soonHint) soonHint.textContent = groups.soon.length === 1 ? "1 neste mês" : groups.soon.length ? `${groups.soon.length} neste mês` : "Nada neste mês";
  if (monthEl) monthEl.textContent = money(sumDebts(groups.next));
  if (monthHint) monthHint.textContent = groups.next.length ? nextName : "Nada no mês que vem";
  const urgent = groups.late.length + groups.soon.length;
  if (badge) {
    badge.hidden = urgent === 0;
    badge.textContent = urgent > 9 ? "9+" : String(urgent);
  }
  renderMonthStack("debt-months", open, debtDay, (debt) => debtCard(debt, debtBucket(debt)));
  renderPaidSection("debt-paid-card", groups.paid, paidDay, (debt) => debtCard(debt, "paid"));
  if (empty) empty.hidden = open.length > 0;
  renderDueStrip();
  renderCardsView();
}

async function loadDebts() {
  try {
    debts = await api("GET", "/debts");
  } catch {
    debts = [];
  }
  renderDebts();
}

function debtPayloadFrom(debt, paid) {
  return {
    name: debt.name,
    kind: debt.kind,
    amount: Number(debt.amount),
    due_date: debt.due_date ? String(debt.due_date).slice(0, 10) : "",
    notes: debt.notes || "",
    paid,
    card_id: debt.kind === "credit_card" ? debt.card_id || null : null,
  };
}

function linkedCardId(debt) {
  if (!debt || debt.kind !== "credit_card") return null;
  const id = Number(debt.card_id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function settleCardInvoice(cardId, amount, paid) {
  if (!cardId) return 0;
  const result = await api("POST", `/cards/${cardId}/settle`, { amount: Number(amount), paid });
  await loadCards();
  return Number(result?.settled || 0);
}

function paidDebtToast(paid, onPanel, settled) {
  if (!paid) return settled ? "Dívida reaberta e limite do cartão de volta" : "Dívida reaberta";
  if (onPanel && settled) return "Fatura paga, lançada no painel e limite liberado";
  if (settled) return "Fatura paga e limite liberado";
  if (onPanel) return "Paga e lançada no painel";
  return "Dívida marcada como paga";
}

function askPaidOnPanel(debt) {
  return askDialog({
    title: "Adicionar no painel?",
    text: `Lançar ${money(debt.amount)} de ${debt.name} como despesa no painel?`,
    okLabel: "Sim, lançar",
    cancelLabel: "Não",
  });
}

async function addDebtAsExpense(debt) {
  await api("POST", "/transactions", {
    description: debt.name,
    amount: Number(debt.amount),
    type: "expense",
    category: "Outros",
    date: today(),
  });
  chartsNeedDraw = true;
  await loadTransactions();
}

async function setDebtPaid(debt, paid) {
  let onPanel = false;
  if (paid) {
    const choice = await askPaidOnPanel(debt);
    if (choice === null) return;
    onPanel = choice === true;
  }
  try {
    await api("PUT", `/debts/${debt.id}`, debtPayloadFrom(debt, paid));
    const settled = await settleCardInvoice(linkedCardId(debt), debt.amount, paid);
    if (onPanel) await addDebtAsExpense(debt);
    await loadDebts();
    toast(paidDebtToast(paid, onPanel, settled));
  } catch (err) {
    toast(err.message, "error");
  }
}

async function removeDebt(debt) {
  try {
    await api("DELETE", `/debts/${debt.id}`);
    if (editingDebtId === debt.id) resetDebtForm();
    await loadDebts();
    toast(`"${debt.name}" excluída`, "info", {
      label: "Desfazer",
      run: async () => {
        try {
          await api("POST", "/debts", debtPayloadFrom(debt, Boolean(debt.paid_at)));
          await loadDebts();
        } catch (err) {
          toast(err.message, "error");
        }
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

function startEditDebt(debt) {
  editingDebtId = debt.id;
  debtName.value = debt.name;
  debtAmount.value = Number(debt.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  debtDue.value = debt.due_date ? String(debt.due_date).slice(0, 10) : "";
  debtNotes.value = debt.notes || "";
  setDebtKind(DEBT_KINDS[debt.kind] ? debt.kind : "other");
  const cardSelect = document.getElementById("debt-card");
  if (cardSelect) cardSelect.value = debt.card_id ? String(debt.card_id) : "";
  cardSelect?.dispatchEvent(new Event("change"));
  setDebtPaidFlag(Boolean(debt.paid_at));
  debtSubmit.textContent = "Salvar";
  openEntryForm(debtForm, debtName);
}

function bindDebts() {
  document.querySelectorAll("#debt-form [data-kind]").forEach((btn) => {
    btn.addEventListener("click", () => setDebtKind(btn.dataset.kind));
  });
  document.querySelectorAll("#debt-form [data-paid]").forEach((btn) => {
    btn.addEventListener("click", () => setDebtPaidFlag(btn.dataset.paid === "1"));
  });
  document.getElementById("debt-card")?.addEventListener("change", () => {
    const card = wallet.find((item) => String(item.id) === document.getElementById("debt-card")?.value);
    if (!card) return;
    const open = card.charges.filter((charge) => !charge.paid_at).reduce((sum, charge) => sum + Number(charge.amount), 0);
    if (!debtAmount.value.trim() && open > 0) {
      debtAmount.value = open.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    if (!debtName.value.trim()) debtName.value = `Fatura ${card.issuer}`;
  });
  debtCancel?.addEventListener("click", resetDebtForm);
  debtForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = debtName.value.trim();
    const amount = parseAmount(debtAmount.value);
    if (!name) return toast("Informe o nome da dívida", "error");
    if (Number.isNaN(amount)) {
      debtAmount.focus();
      return toast("Valor inválido. Use por exemplo 49,90", "error");
    }
    const paid = document.getElementById("debt-paid")?.value === "1";
    const kind = debtKind.value || "credit_card";
    const cardId = kind === "credit_card" ? Number(document.getElementById("debt-card")?.value) || null : null;
    if (kind === "credit_card" && wallet.length && !cardId) return toast("Escolha o cartão dessa fatura", "error");
    const wasPaid = Boolean(debts.find((d) => d.id === editingDebtId)?.paid_at);
    let onPanel = false;
    if (paid && !wasPaid) {
      const choice = await askPaidOnPanel({ name, amount });
      if (choice === null) return;
      onPanel = choice === true;
    }
    const body = {
      name,
      amount,
      due_date: debtDue.value,
      kind,
      notes: debtNotes.value.trim(),
      paid,
      card_id: cardId,
    };
    debtSubmit.disabled = true;
    try {
      if (editingDebtId) await api("PUT", `/debts/${editingDebtId}`, body);
      else await api("POST", "/debts", body);
      const settled = paid !== wasPaid ? await settleCardInvoice(cardId, amount, paid) : 0;
      if (onPanel) await addDebtAsExpense({ name, amount });
      if (paid !== wasPaid) toast(paidDebtToast(paid, onPanel, settled));
      else toast(editingDebtId ? "Dívida atualizada" : "Dívida adicionada");
      resetDebtForm();
      await loadDebts();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      debtSubmit.disabled = false;
    }
  });
}

let loans = [];
let editingLoanId = null;
const openLoans = new Set();
let loanAddingId = null;

const loanForm = document.getElementById("loan-form");
const loanPerson = document.getElementById("loan-person");
const loanAmount = document.getElementById("loan-amount");
const loanDue = document.getElementById("loan-due");
const loanNotes = document.getElementById("loan-notes");
const loanDirection = document.getElementById("loan-direction");
const loanSubmit = document.getElementById("loan-submit");

function loanPaid(loan) {
  return (loan.payments || []).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
}

function loanLeft(loan) {
  return Math.max(0, Math.round((Number(loan.amount) - loanPaid(loan)) * 100) / 100);
}

function loanDone(loan) {
  return loanLeft(loan) < 0.005;
}

function setLoanDirection(direction) {
  if (loanDirection) loanDirection.value = direction;
  document.querySelectorAll("#loan-form [data-direction]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.direction === direction);
  });
  const label = document.getElementById("loan-person-label");
  if (label) label.textContent = direction === "owed" ? "Para quem emprestei" : "Quem me emprestou";
}

function resetLoanForm() {
  editingLoanId = null;
  loanForm?.reset();
  setLoanDirection("owe");
  if (loanSubmit) loanSubmit.textContent = "Adicionar empréstimo";
  closeEntryForm(loanForm);
}

function startEditLoan(loan) {
  editingLoanId = loan.id;
  loanPerson.value = loan.person;
  loanAmount.value = Number(loan.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  loanDue.value = loan.due_date ? String(loan.due_date).slice(0, 10) : "";
  loanNotes.value = loan.notes || "";
  setLoanDirection(loan.direction);
  loanSubmit.textContent = "Salvar";
  openEntryForm(loanForm, loanPerson);
}

function loanVerb(loan) {
  return loan.direction === "owed" ? "Recebido" : "Devolvido";
}

function loanLog(loan) {
  const box = document.createElement("div");
  box.className = "piggy-log";
  const payments = loan.payments || [];
  if (!payments.length) {
    const empty = document.createElement("p");
    empty.className = "muted piggy-empty";
    empty.textContent = loan.direction === "owed" ? "Nada recebido ainda." : "Nada devolvido ainda.";
    box.appendChild(empty);
  }
  payments.forEach((payment) => {
    const line = document.createElement("div");
    line.className = "piggy-entry";
    const when = document.createElement("span");
    when.textContent = formatDate(String(payment.paid_on).slice(0, 10));
    const value = document.createElement("strong");
    value.textContent = money(payment.amount);
    line.append(when, value, debtAction(ICON.trash, "Excluir este valor", () => removeLoanPayment(loan, payment), "delete"));
    box.appendChild(line);
  });
  if (loanDone(loan) || loanAddingId !== loan.id) return box;

  const form = document.createElement("div");
  form.className = "piggy-add";
  const amountField = document.createElement("div");
  amountField.className = "field";
  const amountLabel = document.createElement("label");
  amountLabel.textContent = loan.direction === "owed" ? "Quanto recebi" : "Quanto devolvi";
  const amountInput = document.createElement("input");
  amountInput.type = "text";
  amountInput.inputMode = "decimal";
  amountInput.autocomplete = "off";
  amountInput.value = loanLeft(loan).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  amountLabel.htmlFor = amountInput.id = `loan-pay-${loan.id}`;
  amountField.append(amountLabel, amountInput);
  const dateField = document.createElement("div");
  dateField.className = "field";
  const dateLabel = document.createElement("label");
  dateLabel.textContent = "Data";
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.value = today();
  dateLabel.htmlFor = dateInput.id = `loan-pay-day-${loan.id}`;
  dateField.append(dateLabel, dateInput);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn secondary";
  cancel.textContent = "Cancelar";
  cancel.addEventListener("click", () => {
    loanAddingId = null;
    renderLoans();
  });
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn primary";
  save.textContent = "Registrar";
  save.addEventListener("click", () => addLoanPayment(loan, amountInput, dateInput, save));
  const actions = document.createElement("div");
  actions.className = "entry-actions";
  actions.append(cancel, save);
  form.append(amountField, dateField, actions);
  box.appendChild(form);
  requestAnimationFrame(() => {
    amountInput.focus({ preventScroll: true });
    amountInput.select();
  });
  return box;
}

function loanCard(loan) {
  const done = loanDone(loan);
  const owed = loan.direction === "owed";
  const paid = loanPaid(loan);
  const bucket = done ? "paid" : scheduleBucket(loan.due_date ? String(loan.due_date).slice(0, 10) : "");
  const article = document.createElement("article");
  article.className = `debt-item loan-item is-${bucket}`;

  const top = document.createElement("div");
  top.className = "debt-top";
  const main = document.createElement("div");
  const title = document.createElement("div");
  title.className = "debt-title";
  title.textContent = loan.person;
  const meta = document.createElement("p");
  meta.className = "debt-meta";
  const parts = [];
  if (!done && loan.due_date) parts.push(`Acertar até ${formatDate(String(loan.due_date).slice(0, 10))}`);
  if (loan.notes) parts.push(loan.notes);
  meta.textContent = parts.join(" · ") || (done ? "Tudo acertado" : "Sem data combinada");
  const tags = document.createElement("div");
  tags.className = "debt-tags";
  const side = document.createElement("span");
  side.className = `tag ${owed ? "good" : "bad"}`;
  side.textContent = owed ? "Me deve" : "Eu devo";
  tags.appendChild(side);
  const info = done ? { text: "Quitado", tone: "good" } : dueMeta(loan.due_date);
  if (info) {
    const tag = document.createElement("span");
    tag.className = `tag ${info.tone}`.trim();
    tag.textContent = info.text;
    tags.appendChild(tag);
  }
  main.append(title, meta, tags);
  const amount = document.createElement("div");
  amount.className = "loan-amount";
  const left = document.createElement("p");
  left.className = `debt-amount${owed ? " is-owed" : ""}`;
  left.textContent = money(done ? loan.amount : loanLeft(loan));
  amount.appendChild(left);
  if (!done && paid > 0) {
    const of = document.createElement("span");
    of.className = "loan-of";
    of.textContent = `de ${money(loan.amount)}`;
    amount.appendChild(of);
  }
  top.append(main, amount);
  article.appendChild(top);

  if (!done && paid > 0) {
    const progress = document.createElement("div");
    progress.className = "loan-progress";
    const bar = document.createElement("div");
    bar.className = "limit-bar";
    const fill = document.createElement("span");
    fill.style.width = `${Math.min(100, (paid / Number(loan.amount)) * 100)}%`;
    bar.appendChild(fill);
    const note = document.createElement("p");
    note.className = "debt-meta";
    note.textContent = `${loanVerb(loan)} ${money(paid)} de ${money(loan.amount)}`;
    progress.append(bar, note);
    article.appendChild(progress);
  }

  const open = openLoans.has(loan.id) || loanAddingId === loan.id;
  const actions = document.createElement("div");
  actions.className = "row-actions";
  if (!done) {
    const pay = document.createElement("button");
    pay.type = "button";
    pay.className = "pay-btn";
    pay.textContent = owed ? "Recebi um valor" : "Devolvi um valor";
    pay.addEventListener("click", () => {
      loanAddingId = loan.id;
      openLoans.add(loan.id);
      renderLoans();
    });
    actions.appendChild(pay);
  }
  if ((loan.payments || []).length) {
    const toggle = debtAction(ICON.chevron, open ? "Esconder histórico" : "Ver histórico", () => {
      if (open) {
        openLoans.delete(loan.id);
        if (loanAddingId === loan.id) loanAddingId = null;
      } else {
        openLoans.add(loan.id);
      }
      renderLoans();
    }, "piggy-toggle");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    actions.appendChild(toggle);
  }
  if (!done) actions.appendChild(debtAction(ICON.edit, "Editar", () => startEditLoan(loan)));
  actions.appendChild(debtAction(ICON.trash, "Excluir", () => removeLoan(loan), "delete"));
  article.appendChild(actions);
  if (open) article.appendChild(loanLog(loan));
  return article;
}

function loanPeopleHint(items) {
  const people = new Set(items.map((loan) => loan.person.toLocaleLowerCase("pt-BR"))).size;
  if (!people) return "Ninguém";
  return people === 1 ? "1 pessoa" : `${people} pessoas`;
}

function renderLoans() {
  const open = loans.filter((loan) => !loanDone(loan));
  const done = loans.filter(loanDone);
  const owe = open.filter((loan) => loan.direction === "owe");
  const owed = open.filter((loan) => loan.direction === "owed");
  const total = (items) => items.reduce((sum, loan) => sum + loanLeft(loan), 0);
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("loan-owe", money(total(owe)));
  set("loan-owe-hint", loanPeopleHint(owe));
  set("loan-owed", money(total(owed)));
  set("loan-owed-hint", loanPeopleHint(owed));
  const empty = document.getElementById("loan-empty");
  if (empty) empty.hidden = open.length > 0;
  const byDue = (a, b) => String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")) || b.id - a.id;
  document.getElementById("loan-list")?.replaceChildren(...[...open].sort(byDue).map(loanCard));
  const doneCard = document.getElementById("loan-done-card");
  if (doneCard) {
    doneCard.hidden = done.length === 0;
    doneCard.querySelector("[data-paid-body]")?.replaceChildren(...done.map(loanCard));
    const sum = doneCard.querySelector("[data-sum]");
    if (sum) sum.textContent = done.length ? money(done.reduce((acc, loan) => acc + Number(loan.amount), 0)) : "";
    applyPaidFold(doneCard);
  }
}

async function loadLoans() {
  try {
    loans = await api("GET", "/loans");
  } catch {
    loans = [];
  }
  renderLoans();
}

function loanBody(loan) {
  return {
    person: loan.person,
    direction: loan.direction,
    amount: Number(loan.amount),
    due_date: loan.due_date ? String(loan.due_date).slice(0, 10) : "",
    notes: loan.notes || "",
  };
}

async function addLoanPayment(loan, amountInput, dateInput, button) {
  const amount = parseAmount(amountInput.value);
  const day = dateInput.value || today();
  if (Number.isNaN(amount) || amount <= 0) {
    amountInput.focus();
    return toast("Valor inválido. Use por exemplo 49,90", "error");
  }
  if (amount > loanLeft(loan) + 0.005) {
    amountInput.focus();
    return toast(`Falta só ${money(loanLeft(loan))}`, "error");
  }
  const owed = loan.direction === "owed";
  const onPanel = await askDialog({
    title: "Adicionar no painel?",
    text: owed
      ? `Lançar ${money(amount)} que ${loan.person} devolveu como receita no painel?`
      : `Lançar ${money(amount)} devolvido para ${loan.person} como despesa no painel?`,
    okLabel: "Sim, lançar",
    cancelLabel: "Não",
  });
  if (onPanel === null) return;
  button.disabled = true;
  try {
    const saved = await api("POST", `/loans/${loan.id}/payments`, { amount, paid_on: day });
    if (onPanel === true) {
      await api("POST", "/transactions", {
        description: owed ? `${loan.person} devolveu` : `Devolução para ${loan.person}`,
        amount,
        type: owed ? "income" : "expense",
        category: "Outros",
        date: day,
      });
      chartsNeedDraw = true;
      await loadTransactions();
    }
    loanAddingId = null;
    const finished = saved ? loanDone(saved) : false;
    if (finished) openLoans.delete(loan.id);
    await loadLoans();
    toast(finished ? `Tudo acertado com ${loan.person}` : `${money(amount)} registrado`);
  } catch (err) {
    toast(err.message, "error");
  } finally {
    button.disabled = false;
  }
}

async function removeLoanPayment(loan, payment) {
  try {
    await api("DELETE", `/loans/${loan.id}/payments/${payment.id}`);
    await loadLoans();
    toast(`${money(payment.amount)} removido`, "info", {
      label: "Desfazer",
      run: async () => {
        try {
          await api("POST", `/loans/${loan.id}/payments`, { amount: Number(payment.amount), paid_on: String(payment.paid_on).slice(0, 10) });
          await loadLoans();
        } catch (err) {
          toast(err.message, "error");
        }
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

async function removeLoan(loan) {
  try {
    await api("DELETE", `/loans/${loan.id}`);
    if (editingLoanId === loan.id) resetLoanForm();
    openLoans.delete(loan.id);
    await loadLoans();
    toast(`Empréstimo de ${loan.person} excluído`, "info", {
      label: "Desfazer",
      run: async () => {
        try {
          const created = await api("POST", "/loans", loanBody(loan));
          for (const payment of [...(loan.payments || [])].reverse()) {
            await api("POST", `/loans/${created.id}/payments`, { amount: Number(payment.amount), paid_on: String(payment.paid_on).slice(0, 10) });
          }
          await loadLoans();
        } catch (err) {
          toast(err.message, "error");
        }
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

function bindLoans() {
  document.querySelectorAll("#loan-form [data-direction]").forEach((btn) => {
    btn.addEventListener("click", () => setLoanDirection(btn.dataset.direction));
  });
  document.getElementById("loan-cancel")?.addEventListener("click", resetLoanForm);
  loanForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const person = loanPerson.value.trim();
    const amount = parseAmount(loanAmount.value);
    if (!person) return toast("Informe o nome da pessoa", "error");
    if (Number.isNaN(amount) || amount <= 0) {
      loanAmount.focus();
      return toast("Valor inválido. Use por exemplo 49,90", "error");
    }
    const body = {
      person,
      direction: loanDirection.value || "owe",
      amount,
      due_date: loanDue.value,
      notes: loanNotes.value.trim(),
    };
    loanSubmit.disabled = true;
    try {
      if (editingLoanId) await api("PUT", `/loans/${editingLoanId}`, body);
      else await api("POST", "/loans", body);
      toast(editingLoanId ? "Empréstimo atualizado" : "Empréstimo adicionado");
      resetLoanForm();
      await loadLoans();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      loanSubmit.disabled = false;
    }
  });
}

const SUB_CYCLES = { monthly: "Mensal", yearly: "Anual" };
let subscriptions = [];
let editingSubId = null;

const subForm = document.getElementById("sub-form");
const subName = document.getElementById("sub-name");
const subAmount = document.getElementById("sub-amount");
const subDue = document.getElementById("sub-due");
const subCycle = document.getElementById("sub-cycle");
const subNotes = document.getElementById("sub-notes");
const subSubmit = document.getElementById("sub-submit");
const subCancel = document.getElementById("sub-cancel");

function addCycle(iso, cycle) {
  const base = String(iso || today()).slice(0, 10);
  const [y, m, d] = base.split("-").map(Number);
  const months = cycle === "yearly" ? 12 : 1;
  const target = new Date(y, m - 1 + months, 1, 12);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, last));
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`;
}

function setSubCycle(cycle) {
  if (subCycle) subCycle.value = cycle;
  document.querySelectorAll("#sub-form [data-cycle]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.cycle === cycle);
  });
}

function setSubPay(pay) {
  const input = document.getElementById("sub-pay");
  const value = pay === "card" ? "card" : "other";
  if (input) input.value = value;
  document.querySelectorAll("#sub-form [data-pay]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.pay === value);
  });
}

function setSubActive(active) {
  const input = document.getElementById("sub-active");
  if (input) input.value = active ? "1" : "0";
  document.querySelectorAll("#sub-form [data-active]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.active === (active ? "1" : "0"));
  });
}

function resetSubForm() {
  editingSubId = null;
  subForm?.reset();
  setSubCycle("monthly");
  setSubActive(true);
  setSubPay("other");
  if (subSubmit) subSubmit.textContent = "Adicionar assinatura";
  closeEntryForm(subForm);
}

function subDay(sub) {
  return sub.due_date ? String(sub.due_date).slice(0, 10) : "";
}

function subBucket(sub) {
  if (sub.active === false) return "off";
  return scheduleBucket(subDay(sub));
}

function monthlyAmount(sub) {
  const amount = Number(sub.amount || 0);
  return sub.cycle === "yearly" ? amount / 12 : amount;
}

function subPayloadFrom(sub, extra = {}) {
  return {
    name: extra.name ?? sub.name,
    cycle: extra.cycle ?? sub.cycle ?? "monthly",
    amount: Number(extra.amount ?? sub.amount),
    due_date: extra.due_date !== undefined ? extra.due_date : subDay(sub),
    notes: extra.notes !== undefined ? extra.notes : (sub.notes || ""),
    active: extra.active !== undefined ? extra.active : sub.active !== false,
    pay_with: extra.pay_with ?? (sub.pay_with === "card" ? "card" : "other"),
    billed_due: extra.billed_due !== undefined ? extra.billed_due : (sub.billed_due ? String(sub.billed_due).slice(0, 10) : ""),
    paid_dates: extra.paid_dates ?? paidDateList(sub),
  };
}

function paidDateList(sub) {
  const raw = sub?.paid_dates;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw ? safePaidDates(raw) : [];
  return list.map((day) => String(day).slice(0, 10)).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day));
}

function safePaidDates(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function paidSubEntries() {
  const rows = [];
  subscriptions.forEach((sub) => {
    paidDateList(sub).forEach((day) => {
      rows.push({ ...sub, due_date: day, paid_on: day });
    });
  });
  return rows;
}

function subCard(sub, bucket) {
  const off = bucket === "off";
  const paid = bucket === "paid";
  const article = document.createElement("article");
  article.className = `debt-item is-${paid ? "paid" : off ? "off" : bucket}`;
  const info = paid ? { text: "Paga", tone: "good" } : off ? { text: "Cancelada", tone: "" } : debtStatus(sub, bucket);

  const top = document.createElement("div");
  top.className = "debt-top";
  const main = document.createElement("div");
  const title = document.createElement("div");
  title.className = "debt-title";
  title.textContent = sub.name;
  const meta = document.createElement("p");
  meta.className = "debt-meta";
  const parts = [];
  if (sub.due_date) parts.push(formatDate(subDay(sub)));
  if (sub.notes) parts.push(sub.notes);
  meta.textContent = parts.join(" · ") || (paid ? "Paga" : off ? "Cancelada" : "Sem data");
  const tags = document.createElement("div");
  tags.className = "debt-tags";
  const cycle = document.createElement("span");
  cycle.className = "tag";
  cycle.textContent = SUB_CYCLES[sub.cycle] || "Mensal";
  tags.appendChild(cycle);
  const pay = document.createElement("span");
  pay.className = sub.pay_with === "card" ? "tag card" : "tag";
  pay.textContent = sub.pay_with === "card" ? "Cartão" : "Outro";
  tags.appendChild(pay);
  if (info) {
    const tag = document.createElement("span");
    tag.className = `tag ${info.tone}`.trim();
    tag.textContent = info.text;
    tags.appendChild(tag);
  }
  main.append(title, meta, tags);
  const amount = document.createElement("p");
  amount.className = "debt-amount";
  amount.textContent = money(sub.amount);
  top.append(main, amount);

  const actions = document.createElement("div");
  actions.className = "row-actions";
  if (paid) {
    article.append(top);
    return article;
  }
  if (off) {
    const reopen = document.createElement("button");
    reopen.type = "button";
    reopen.className = "btn secondary";
    reopen.textContent = "Reativar";
    reopen.addEventListener("click", () => setSubActiveState(sub, true));
    actions.appendChild(reopen);
  } else {
    const pay = document.createElement("button");
    pay.type = "button";
    pay.className = "pay-btn";
    pay.textContent = "Marcar como paga";
    pay.addEventListener("click", () => registerSubPayment(sub));
    actions.append(pay, debtAction(ICON.edit, "Editar", () => startEditSub(sub)));
  }
  actions.appendChild(debtAction(ICON.trash, "Excluir", () => removeSub(sub), "delete"));
  article.append(top, actions);
  return article;
}

function fillSubGroup(id, items, bucket) {
  const card = document.getElementById(id);
  const list = card?.querySelector(".debt-list");
  const sum = card?.querySelector("[data-sum]");
  if (!card || !list) return;
  const ordered = [...items].sort((a, b) => txRank(b) - txRank(a) || subDay(a).localeCompare(subDay(b)));
  card.hidden = ordered.length === 0;
  list.replaceChildren(...ordered.map((sub) => subCard(sub, bucket)));
  if (sum) sum.textContent = ordered.length ? money(sumDebts(ordered)) : "";
}

function renderSubscriptions() {
  const groups = { late: [], soon: [], next: [], later: [], off: [] };
  subscriptions.forEach((sub) => groups[subBucket(sub)].push(sub));
  const active = subscriptions.filter((sub) => sub.active !== false);
  const openEl = document.getElementById("sub-open");
  const hint = document.getElementById("sub-open-hint");
  const lateEl = document.getElementById("sub-late");
  const lateHint = document.getElementById("sub-late-hint");
  const soonEl = document.getElementById("sub-soon");
  const soonHint = document.getElementById("sub-soon-hint");
  const monthEl = document.getElementById("sub-month");
  const monthHint = document.getElementById("sub-month-hint");
  const badge = document.getElementById("sub-badge");
  const empty = document.getElementById("sub-empty");
  const nextName = MONTHS_FULL[Number(shiftMonth(today().slice(0, 7), 1).slice(5)) - 1];
  const monthTotal = active.reduce((sum, sub) => sum + monthlyAmount(sub), 0);
  if (openEl) openEl.textContent = money(monthTotal);
  if (hint) hint.textContent = active.length === 1 ? "1 ativa" : active.length ? `${active.length} ativas` : "Nenhuma assinatura";
  if (lateEl) lateEl.textContent = money(sumDebts(groups.late));
  if (lateHint) lateHint.textContent = groups.late.length === 1 ? "1 atrasada" : groups.late.length ? `${groups.late.length} atrasadas` : "Nada atrasado";
  if (soonEl) soonEl.textContent = money(sumDebts(groups.soon));
  if (soonHint) soonHint.textContent = groups.soon.length === 1 ? "1 neste mês" : groups.soon.length ? `${groups.soon.length} neste mês` : "Nada neste mês";
  if (monthEl) monthEl.textContent = money(sumDebts(groups.next));
  if (monthHint) monthHint.textContent = groups.next.length ? nextName : "Nada no mês que vem";
  const urgent = groups.late.length + groups.soon.length;
  if (badge) {
    badge.hidden = urgent === 0;
    badge.textContent = urgent > 9 ? "9+" : String(urgent);
  }
  renderMonthStack("sub-months", active, subDay, (sub) => subCard(sub, subBucket(sub)));
  renderPaidSection("sub-paid-card", paidSubEntries(), subDay, (sub) => subCard(sub, "paid"));
  fillSubGroup("sub-off-card", groups.off, "off");
  if (empty) empty.hidden = active.length > 0;
  renderDueStrip();
}

async function loadSubscriptions() {
  try {
    subscriptions = await api("GET", "/subscriptions");
  } catch {
    subscriptions = [];
  }
  renderSubscriptions();
}

async function addSubExpense(sub) {
  await api("POST", "/transactions", {
    description: sub.name,
    amount: Number(sub.amount),
    type: "expense",
    category: "Assinaturas",
    date: today(),
  });
  chartsNeedDraw = true;
  await loadTransactions();
}

function invoiceName(month) {
  return `Fatura do cartão ${month.slice(5)}/${month.slice(0, 4)}`;
}

function chargeMonth(sub) {
  const day = subDay(sub);
  return day ? day.slice(0, 7) : shiftMonth(today().slice(0, 7), 1);
}

function nextInvoiceTarget(sub) {
  const month = chargeMonth(sub);
  const open = debts.filter((debt) => debt.kind === "credit_card" && !debt.paid_at);
  const invoices = open.filter((debt) => /fatura/i.test(debt.name));
  const pool = invoices.length ? invoices : open;
  const named = pool.find((debt) => debt.name === invoiceName(month));
  if (named) return { debt: named, month, fresh: false };
  const upcoming = [...pool].sort((a, b) => (debtDay(a) || "9999").localeCompare(debtDay(b) || "9999"));
  const pick = upcoming.find((debt) => !debtDay(debt) || debtDay(debt) >= today()) || upcoming[0];
  if (pick) return { debt: pick, month: debtDay(pick).slice(0, 7) || month, fresh: false };
  return { debt: null, month, fresh: true };
}

function cycleBilled(sub, due) {
  return Boolean(due) && String(sub?.billed_due || "").slice(0, 10) === due && sub?.pay_with === "card";
}

function invoicePhrase(month) {
  const name = MONTHS_LONG[Number(month.slice(5)) - 1] || month;
  return `${name.toLowerCase()} de ${month.slice(0, 4)}`;
}

function askOnInvoice(sub, target) {
  const phrase = invoicePhrase(target.month);
  const label = target.debt?.name || "próxima fatura";
  const text = target.fresh
    ? `Criar a fatura de ${phrase} com ${money(sub.amount)} de ${sub.name}?`
    : `Adicionar ${money(sub.amount)} de ${sub.name} na ${label} de ${phrase}?`;
  return askDialog({
    title: "Colocar na fatura?",
    text,
    okLabel: "Sim, colocar",
    cancelLabel: "Não",
  });
}

async function addSubToInvoice(sub) {
  if (!debts.length) {
    try {
      debts = await api("GET", "/debts");
    } catch {
      debts = [];
    }
  }
  const target = nextInvoiceTarget(sub);
  const amount = Math.round(Number(sub.amount) * 100) / 100;
  if (target.debt) {
    const nextAmount = Math.round((Number(target.debt.amount) + amount) * 100) / 100;
    await api("PUT", `/debts/${target.debt.id}`, debtPayloadFrom({ ...target.debt, amount: nextAmount }, false));
    return target.debt.name;
  }
  const name = invoiceName(target.month);
  await api("POST", "/debts", {
    name,
    kind: "credit_card",
    amount,
    due_date: subDay(sub) || `${target.month}-10`,
    notes: sub.name,
    paid: false,
  });
  return name;
}

async function registerSubPayment(sub) {
  const card = sub.pay_with === "card";
  const due = subDay(sub);
  let onInvoice = false;
  let onPanel = false;
  if (card) {
    if (!cycleBilled(sub, due)) {
      const choice = await askOnInvoice(sub, nextInvoiceTarget(sub));
      if (choice === null) return;
      onInvoice = choice === true;
    }
  } else {
    const choice = await askPaidOnPanel(sub);
    if (choice === null) return;
    onPanel = choice === true;
  }
  const nextDue = addCycle(sub.due_date, sub.cycle);
  const paidDates = paidDateList(sub);
  const stamp = due || today();
  if (!paidDates.includes(stamp)) paidDates.push(stamp);
  try {
    let invoiceNameUsed = "";
    if (onInvoice) invoiceNameUsed = await addSubToInvoice(sub);
    await api("PUT", `/subscriptions/${sub.id}`, subPayloadFrom(sub, {
      due_date: nextDue,
      active: true,
      billed_due: card ? due : "",
      paid_dates: paidDates,
    }));
    if (onPanel) await addSubExpense(sub);
    await loadSubscriptions();
    if (onInvoice) await loadDebts();
    const when = formatDate(nextDue);
    if (onInvoice) toast(`Paga e somada em ${invoiceNameUsed}. Próxima em ${when}`);
    else if (onPanel) toast(`Paga e lançada no painel. Próxima em ${when}`);
    else toast(`Cobrança marcada como paga. Próxima em ${when}`);
  } catch (err) {
    toast(err.message, "error");
  }
}

async function setSubActiveState(sub, active) {
  try {
    await api("PUT", `/subscriptions/${sub.id}`, subPayloadFrom(sub, { active }));
    await loadSubscriptions();
    toast(active ? "Assinatura reativada" : "Assinatura cancelada");
  } catch (err) {
    toast(err.message, "error");
  }
}

async function removeSub(sub) {
  try {
    await api("DELETE", `/subscriptions/${sub.id}`);
    if (editingSubId === sub.id) resetSubForm();
    await loadSubscriptions();
    toast(`"${sub.name}" excluída`, "info", {
      label: "Desfazer",
      run: async () => {
        try {
          await api("POST", "/subscriptions", subPayloadFrom(sub));
          await loadSubscriptions();
        } catch (err) {
          toast(err.message, "error");
        }
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

function startEditSub(sub) {
  editingSubId = sub.id;
  subName.value = sub.name;
  subAmount.value = Number(sub.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  subDue.value = subDay(sub);
  subNotes.value = sub.notes || "";
  setSubCycle(SUB_CYCLES[sub.cycle] ? sub.cycle : "monthly");
  setSubActive(sub.active !== false);
  setSubPay(sub.pay_with);
  subSubmit.textContent = "Salvar";
  openEntryForm(subForm, subName);
}

function bindSubscriptions() {
  document.querySelectorAll("#sub-form [data-cycle]").forEach((btn) => {
    btn.addEventListener("click", () => setSubCycle(btn.dataset.cycle));
  });
  document.querySelectorAll("#sub-form [data-active]").forEach((btn) => {
    btn.addEventListener("click", () => setSubActive(btn.dataset.active === "1"));
  });
  document.querySelectorAll("#sub-form [data-pay]").forEach((btn) => {
    btn.addEventListener("click", () => setSubPay(btn.dataset.pay));
  });
  subCancel?.addEventListener("click", resetSubForm);
  subForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = subName.value.trim();
    const amount = parseAmount(subAmount.value);
    if (!name) return toast("Informe o nome da assinatura", "error");
    if (Number.isNaN(amount)) {
      subAmount.focus();
      return toast("Valor inválido. Use por exemplo 49,90", "error");
    }
    const previous = subscriptions.find((item) => item.id === editingSubId);
    const payWith = document.getElementById("sub-pay")?.value === "card" ? "card" : "other";
    const active = document.getElementById("sub-active")?.value !== "0";
    let onInvoice = false;
    if (payWith === "card" && active && !cycleBilled({ ...previous, pay_with: "card" }, subDue.value)) {
      const choice = await askOnInvoice({ name, amount, due_date: subDue.value }, nextInvoiceTarget({ due_date: subDue.value, amount, name }));
      if (choice === null) return;
      onInvoice = choice === true;
    }
    const body = {
      name,
      amount,
      due_date: subDue.value,
      cycle: subCycle.value || "monthly",
      notes: subNotes.value.trim(),
      active,
      pay_with: payWith,
      billed_due: onInvoice ? subDue.value : (payWith === "card" ? (previous?.billed_due || "") : ""),
      paid_dates: paidDateList(previous || {}),
    };
    subSubmit.disabled = true;
    try {
      let invoiceNameUsed = "";
      if (onInvoice) invoiceNameUsed = await addSubToInvoice({ name, amount, due_date: subDue.value });
      if (editingSubId) await api("PUT", `/subscriptions/${editingSubId}`, body);
      else await api("POST", "/subscriptions", body);
      if (onInvoice) await loadDebts();
      toast(onInvoice ? `Assinatura salva e somada em ${invoiceNameUsed}` : editingSubId ? "Assinatura atualizada" : "Assinatura adicionada");
      resetSubForm();
      await loadSubscriptions();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      subSubmit.disabled = false;
    }
  });
}

let advisorReady = false;
let advisorMessages = [];
let advisorBusy = false;
let advisorPinned = true;
let advisorFitFrame = 0;
const ADVISOR_CHAT_KEY = "bg-advisor-chat";
const ADVISOR_BOT_PHOTO = "advisor-avatar.png";
const ADVISOR_WELCOME =
  "**Olá — eu sou seu consultor financeiro no BG Finance**\n" +
  "Respostas claras, com os seus números:\n" +
  "• quanto você tem e o que vence\n" +
  "• se dá para guardar um valor\n" +
  "• onde cortar primeiro\n" +
  "Próximo passo: toque num atalho abaixo ou escreva a sua pergunta.";

function advisorChatKey() {
  return `${ADVISOR_CHAT_KEY}:${userId || "anon"}`;
}

function advisorClock(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}

function advisorDayLabel(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const day = date.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  if (day === today) return "Hoje";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const y = yesterday.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  if (day === y) return "Ontem";
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "America/Sao_Paulo",
  });
}

function userAdvisorPhoto() {
  return currentUser?.avatar || cachedAvatar() || "";
}

function userAdvisorLetter() {
  const name = (currentUser?.name || "").trim() || (currentUser?.email || "").split("@")[0] || "Eu";
  return name.slice(0, 1).toUpperCase();
}

function makeAdvisorAvatar(who) {
  const avatar = document.createElement("div");
  avatar.className = "advisor-avatar";
  avatar.setAttribute("aria-hidden", "true");
  const photo = who === "bot" ? ADVISOR_BOT_PHOTO : userAdvisorPhoto();
  if (photo) {
    const img = document.createElement("img");
    img.src = photo;
    img.alt = "";
    img.decoding = "async";
    avatar.appendChild(img);
  } else {
    avatar.textContent = who === "bot" ? "BG" : userAdvisorLetter();
  }
  return avatar;
}

function appendAdvisorInline(parent, text) {
  String(text || "")
    .split(/(\*\*[^*\n]+\*\*)/g)
    .forEach((part) => {
      if (!part) return;
      const bold = part.match(/^\*\*([^*\n]+)\*\*$/);
      if (bold) {
        const strong = document.createElement("strong");
        strong.textContent = bold[1];
        parent.appendChild(strong);
      } else {
        parent.appendChild(document.createTextNode(part));
      }
    });
}

function fillAdvisorBubble(bubble, text, who) {
  const body = document.createElement("div");
  body.className = "advisor-body";
  const raw = String(text || "").trim();
  if (!raw) {
    bubble.replaceChildren();
    return;
  }
  if (who !== "bot") {
    const plain = document.createElement("p");
    plain.className = "advisor-text";
    plain.textContent = raw;
    body.appendChild(plain);
    bubble.replaceChildren(body);
    return;
  }

  const lines = raw.split("\n").map((line) => line.trim());
  const isBullet = (line) => /^[•\-–*]\s+/.test(line);
  const hasList = lines.some(isBullet);
  let list = null;
  let first = true;
  lines.forEach((line) => {
    if (!line) {
      list = null;
      return;
    }
    const total = line.match(/^TOTAL:\s*([^|]+?)(?:\s*\|\s*(.+))?$/i);
    if (total) {
      list = null;
      const box = document.createElement("div");
      box.className = "advisor-total";
      const label = document.createElement("span");
      label.className = "advisor-total-label";
      label.textContent = (total[2] || "Resposta").trim();
      const value = document.createElement("span");
      value.className = "advisor-total-value";
      value.textContent = total[1].trim();
      box.append(label, value);
      body.appendChild(box);
      first = false;
      return;
    }
    if (isBullet(line)) {
      if (!list) {
        list = document.createElement("ul");
        list.className = "advisor-lines";
        body.appendChild(list);
      }
      const item = document.createElement("li");
      appendAdvisorInline(item, line.replace(/^[•\-–*]\s+/, ""));
      list.appendChild(item);
      first = false;
      return;
    }
    list = null;
    const step = line.match(/^(?:\*\*)?pr[oó]ximo passo(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/i);
    if (step) {
      const box = document.createElement("div");
      box.className = "advisor-step";
      const label = document.createElement("span");
      label.className = "advisor-step-label";
      label.textContent = "Próximo passo";
      const what = document.createElement("span");
      appendAdvisorInline(what, step[1].charAt(0).toUpperCase() + step[1].slice(1));
      box.append(label, what);
      body.appendChild(box);
      first = false;
      return;
    }
    const title = line.match(/^\*\*([^*]+)\*\*:?$/);
    const block = document.createElement("p");
    if (title) {
      block.className = "advisor-title";
      block.textContent = title[1];
    } else {
      const hasHero = Boolean(body.querySelector(".advisor-title, .advisor-total"));
      const hasKicker = Boolean(body.querySelector(".advisor-kicker"));
      if (first && hasList) block.className = "advisor-lead";
      else if (hasHero && !hasKicker) block.className = "advisor-kicker";
      else block.className = "advisor-text";
      appendAdvisorInline(block, line);
    }
    body.appendChild(block);
    first = false;
  });
  bubble.replaceChildren(body);
}

function appendAdvisorTime(bubble, at) {
  const meta = document.createElement("div");
  meta.className = "advisor-meta";
  const time = document.createElement("time");
  time.className = "advisor-time";
  time.dateTime = at;
  time.textContent = advisorClock(at);
  meta.appendChild(time);
  bubble.appendChild(meta);
}

function saveAdvisorChat() {
  try {
    sessionStorage.setItem(advisorChatKey(), JSON.stringify(advisorMessages.slice(-80)));
  } catch {
    /* ignore quota */
  }
}

function loadAdvisorChat() {
  try {
    const raw = sessionStorage.getItem(advisorChatKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((m) => m && (m.who === "bot" || m.who === "user") && m.text) : [];
  } catch {
    return [];
  }
}

function advisorFullscreen() {
  return document.documentElement.dataset.view === "advisor" && advisorPhone.matches;
}

function paintAdvisorJump() {
  const jump = document.getElementById("advisor-jump");
  if (!jump) return;
  jump.hidden = advisorPinned;
  if (advisorPinned) jump.classList.remove("has-new");
}

function onAdvisorScroll() {
  const log = document.getElementById("advisor-log");
  if (!log) return;
  advisorPinned = log.scrollHeight - log.scrollTop - log.clientHeight < 72;
  paintAdvisorJump();
}

function scrollAdvisorToEnd(smooth = false) {
  const log = document.getElementById("advisor-log");
  if (!log) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  log.scrollTo({ top: log.scrollHeight, behavior: smooth && !calm ? "smooth" : "auto" });
  if (!smooth || calm) {
    advisorPinned = true;
    paintAdvisorJump();
  }
}

// resposta maior que a tela: mostra o começo dela em vez de pular para o fim
function revealAdvisorRow(row) {
  const log = document.getElementById("advisor-log");
  if (!log || !row) return;
  if (row.offsetHeight > log.clientHeight - 16) {
    log.scrollTop = Math.max(0, row.offsetTop - 10);
    onAdvisorScroll();
  } else {
    scrollAdvisorToEnd();
  }
}
