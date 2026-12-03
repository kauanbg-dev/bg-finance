/* ---------- carregamento ---------- */

function demoTransactions() {
  const base = today().slice(0, 7);
  const items = [];
  let id = 1;
  const add = (monthsAgo, day, description, amount, type, category) => {
    const ym = shiftMonth(base, -monthsAgo);
    const n = id++;
    items.push({ id: n, position: n, description, amount, type, category_name: category, date: `${ym}-${pad(day)}` });
  };
  [2, 1, 0].forEach((ago) => {
    add(ago, 5, "Salário", 4800, "income", "Salário");
    add(ago, 8, "Aluguel", 1350, "expense", "Moradia");
    add(ago, 10, "Mercado do mês", 620 + ago * 45, "expense", "Alimentação");
    add(ago, 12, "Spotify + Netflix", 64.8, "expense", "Assinaturas");
    add(ago, 15, "Uber", 92 + ago * 18, "expense", "Transporte");
    add(ago, 18, "Projeto freelance", 900 + ago * 250, "income", "Freelance");
    add(ago, 21, "Curso online", 129.9, "expense", "Educação");
    add(ago, 24, "Cinema e jantar", 180 - ago * 30, "expense", "Lazer");
  });
    add(0, 5, "Café", 18.5, "expense", "Alimentação");
    add(0, 3, "Farmácia", 74.5, "expense", "Saúde");
  add(0, 4, "Internet", 119.9, "expense", "Contas");
  add(0, 6, "Ração", 89, "expense", "Pets");
  add(0, 9, "Camiseta", 79.9, "expense", "Compras");
  add(1, 27, "Rendimento CDB", 86.4, "income", "Investimentos");
  return items.filter((t) => t.date <= today());
}

async function loadCategories() {
  try {
    apiCategories = await api("GET", "/categories");
  } catch {
    apiCategories = [];
  }
  fillCatSelect(categorySelect, typeInput.value || "income");
}

async function loadTransactions() {
  try {
    allTransactions = await api("GET", "/transactions");
  } catch {
    allTransactions = [];
  }
  loading = false;
  refreshCatFilter();
  renderDashboard();
}

let incomes = [];
let editingIncomeId = null;
let incomePostedNotice = false;
let onboardingStatus = null;
const ONBOARD_PREVIEW_KEY = "bg-onboard";

function fillDaySelect(select, kind = "monthly") {
  if (!select) return;
  const count = kind === "business" ? 10 : kind === "biweekly" ? 16 : 31;
  const current = Math.min(Number(select.value || 5) || 5, count);
  select.innerHTML = Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    const label = kind === "business" ? `${n}º dia útil` : `Dia ${n}`;
    return `<option value="${n}">${label}</option>`;
  }).join("");
  select.value = String(current);
}

function incomeKindLabel(kind, payDay) {
  if (kind === "business") return `${payDay}º dia útil`;
  if (kind === "biweekly") return `quinzenal (dia ${payDay} e dia ${Math.min(Number(payDay) + 15, 31)})`;
  return `todo dia ${payDay}`;
}

function setPayKindButtons(root, kind) {
  root?.querySelectorAll("[data-income-kind], [data-onboard-kind]").forEach((btn) => {
    const value = btn.dataset.incomeKind || btn.dataset.onboardKind;
    btn.classList.toggle("active", value === kind);
  });
}

function syncPayDayField(kind, { select, label, hidden } = {}) {
  if (hidden) hidden.value = kind;
  fillDaySelect(select, kind);
  if (label) {
    label.textContent = kind === "business" ? "Qual dia útil" : kind === "biweekly" ? "Primeira queda no mês" : "Dia que cai";
  }
}

function fillIncomeDays() {
  const kind = document.getElementById("income-kind")?.value || "monthly";
  syncPayDayField(kind, {
    select: document.getElementById("income-day"),
    label: document.getElementById("income-day-label"),
    hidden: document.getElementById("income-kind"),
  });
  const onboardKind = document.getElementById("onboard-salary-kind")?.value || "monthly";
  syncPayDayField(onboardKind, {
    select: document.getElementById("onboard-salary-day"),
    label: document.getElementById("onboard-salary-day-label"),
    hidden: document.getElementById("onboard-salary-kind"),
  });
  fillDaySelect(document.getElementById("onboard-bill-day"), "monthly");
}

function upcomingPayDates(payDay, kind = "monthly", count = 3) {
  const dates = [];
  let next = nextPayDate(payDay, today(), kind);
  while (dates.length < count) {
    dates.push(next);
    next = advancePayDate(payDay, next, kind);
  }
  return dates;
}

function paintIncomePreview() {
  const hint = document.getElementById("income-preview");
  if (!hint) return;
  const amount = parseAmount(document.getElementById("income-amount")?.value || "");
  const payDay = Number(document.getElementById("income-day")?.value || 5);
  const kind = document.getElementById("income-kind")?.value || "monthly";
  if (Number.isNaN(amount) || amount <= 0) {
    hint.textContent = "No dia combinado o app pergunta se caiu e só então lança.";
    return;
  }
  const dates = upcomingPayDates(payDay, kind).map((day) => formatDate(day)).join(", ");
  const rhythm = kind === "biweekly" ? "entra duas vezes no mês" : kind === "business" ? `entra no ${payDay}º dia útil` : "entra todo mês";
  hint.textContent = `${money(amount)} ${rhythm}. Próximos: ${dates}. Antes de lançar, o app pergunta se caiu.`;
}

function renderSalaryCard() {
  const card = document.getElementById("salary-card");
  const amountEl = document.getElementById("salary-amount");
  const nextEl = document.getElementById("salary-next");
  const edit = document.getElementById("salary-edit");
  const kicker = document.getElementById("salary-kicker");
  const active = incomes.filter((item) => item.active !== false);
  card?.classList.remove("is-late", "is-due");
  if (!active.length) {
    if (kicker) kicker.textContent = "Salário";
    if (amountEl) amountEl.textContent = "Definir quanto entra por mês";
    if (nextEl) nextEl.textContent = "Lança depois que você confirmar que caiu";
    if (edit) edit.textContent = "Definir";
    return;
  }
  const total = active.reduce((sum, item) => sum + Number(item.amount), 0);
  const next = [...active].sort((a, b) => String(a.next_date).localeCompare(String(b.next_date)))[0];
  const when = String(next.next_date || "").slice(0, 10);
  if (kicker) kicker.textContent = next.late ? "Atrasado" : next.due ? "Confirmar se caiu" : next.name;
  if (amountEl) amountEl.textContent = money(total);
  if (nextEl) {
    if (next.late) nextEl.textContent = when ? `Devia ter caído em ${formatDate(when)} · ${incomeKindLabel(next.pay_kind, next.pay_day)}` : "Salário atrasado";
    else if (next.due) nextEl.textContent = "Estava previsto para hoje. Confirme se caiu na conta.";
    else nextEl.textContent = when ? `Próximo em ${formatDate(when)} · ${incomeKindLabel(next.pay_kind, next.pay_day)}` : "Confirma na hora de cair";
  }
  if (edit) edit.textContent = next.due ? "Caiu?" : "Editar";
  card?.classList.toggle("is-late", Boolean(next.late));
  card?.classList.toggle("is-due", Boolean(next.due) && !next.late);
}

function noticePostedIncomes(posted) {
  if (!Array.isArray(posted) || !posted.length) return;
  const total = posted.reduce((sum, item) => sum + Number(item.amount), 0);
  toast(
    posted.length === 1
      ? `Salário de ${money(posted[0].amount)} lançado em ${formatDate(posted[0].date)}`
      : `${posted.length} salários lançados (${money(total)})`
  );
}

let salaryAskBusy = false;

async function confirmSalary(item, received) {
  const saved = await api("POST", `/incomes/${item.id}/confirm`, { received: received === true });
  noticePostedIncomes(saved?.posted);
  await loadIncomes({ ask: false });
  if (received) await loadTransactions();
}

async function askDueSalaries() {
  if (salaryAskBusy) return;
  const root = document.getElementById("onboard");
  if (root && !root.hidden) return;
  const due = incomes.filter((item) => item.active !== false && item.due);
  if (!due.length) return;
  salaryAskBusy = true;
  for (const item of due) {
    const askedKey = `bg-salary-ask:${item.id}:${item.next_date}`;
    try {
      if (sessionStorage.getItem(askedKey) === "1" && item.missed) continue;
    } catch {
      /* segue */
    }
    const ok = await askDialog({
      title: item.late ? "Salário atrasado" : "O salário caiu?",
      text: item.late
        ? `${item.name} de ${money(item.amount)} deveria ter caído em ${formatDate(item.next_date)}. Caiu na conta?`
        : `${item.name} de ${money(item.amount)} estava previsto para hoje. Caiu na conta?`,
      okLabel: "Sim, caiu",
      cancelLabel: "Ainda não",
    });
    if (ok === null) break;
    try {
      sessionStorage.setItem(askedKey, "1");
    } catch {
      /* mock local */
    }
    try {
      await confirmSalary(item, ok === true);
    } catch (err) {
      toast(err.message, "error");
    }
  }
  salaryAskBusy = false;
}

async function loadIncomes({ ask = true } = {}) {
  try {
    const data = await api("GET", "/incomes");
    const items = Array.isArray(data) ? data : data?.items;
    incomes = Array.isArray(items) ? items.map((item) => decorateIncome(item)) : [];
  } catch {
    incomes = [];
  }
  renderSalaryCard();
  if (ask) setTimeout(() => askDueSalaries(), 450);
}

function resetIncomeForm() {
  editingIncomeId = null;
  const name = document.getElementById("income-name");
  const amount = document.getElementById("income-amount");
  const del = document.getElementById("income-delete");
  if (name) name.value = "Salário";
  if (amount) amount.value = "";
  if (del) del.hidden = true;
  setPayKindButtons(document.getElementById("income-form"), "monthly");
  syncPayDayField("monthly", {
    select: document.getElementById("income-day"),
    label: document.getElementById("income-day-label"),
    hidden: document.getElementById("income-kind"),
  });
  paintIncomePreview();
  closeEntryForm(document.getElementById("income-form"));
}

function openIncomeForm(item) {
  const kind = item?.pay_kind || "monthly";
  editingIncomeId = item?.id || null;
  const name = document.getElementById("income-name");
  const amount = document.getElementById("income-amount");
  const del = document.getElementById("income-delete");
  if (name) name.value = item?.name || "Salário";
  if (amount) amount.value = item ? Number(item.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
  if (del) del.hidden = !item;
  setPayKindButtons(document.getElementById("income-form"), kind);
  syncPayDayField(kind, {
    select: document.getElementById("income-day"),
    label: document.getElementById("income-day-label"),
    hidden: document.getElementById("income-kind"),
  });
  const day = document.getElementById("income-day");
  if (day) day.value = String(item?.pay_day || 5);
  paintIncomePreview();
  openEntryForm(document.getElementById("income-form"), amount || name);
}

function bindIncomes() {
  fillIncomeDays();
  document.getElementById("salary-open")?.addEventListener("click", () => {
    openIncomeForm(incomes.find((item) => item.active !== false) || null);
  });
  document.getElementById("salary-edit")?.addEventListener("click", () => {
    const current = incomes.find((item) => item.active !== false) || null;
    if (current?.due) {
      askDueSalaries();
      return;
    }
    openIncomeForm(current);
  });
  document.getElementById("income-cancel")?.addEventListener("click", resetIncomeForm);
  document.getElementById("income-amount")?.addEventListener("input", paintIncomePreview);
  document.getElementById("income-day")?.addEventListener("change", paintIncomePreview);
  document.querySelectorAll("[data-income-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.incomeKind;
      setPayKindButtons(document.getElementById("income-form"), kind);
      syncPayDayField(kind, {
        select: document.getElementById("income-day"),
        label: document.getElementById("income-day-label"),
        hidden: document.getElementById("income-kind"),
      });
      paintIncomePreview();
    });
  });
  document.getElementById("income-delete")?.addEventListener("click", async () => {
    if (!editingIncomeId) return;
    const ok = await askDialog({
      title: "Remover salário?",
      text: "Os lançamentos já feitos no painel ficam. Só para o automático daqui pra frente.",
      okLabel: "Remover",
      danger: true,
    });
    if (ok !== true) return;
    try {
      await api("DELETE", `/incomes/${editingIncomeId}`);
      resetIncomeForm();
      await loadIncomes({ ask: false });
      toast("Salário removido");
    } catch (err) {
      toast(err.message, "error");
    }
  });
  document.getElementById("income-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = document.getElementById("income-name")?.value.trim() || "Salário";
    const amount = parseAmount(document.getElementById("income-amount")?.value || "");
    const payDay = Number(document.getElementById("income-day")?.value);
    const kind = document.getElementById("income-kind")?.value || "monthly";
    if (Number.isNaN(amount)) return toast("Valor inválido. Use por exemplo 4800,00", "error");
    const submit = document.getElementById("income-submit");
    if (submit) submit.disabled = true;
    try {
      const body = { name, amount, pay_day: payDay, pay_kind: kind, active: true };
      editingIncomeId
        ? await api("PUT", `/incomes/${editingIncomeId}`, body)
        : await api("POST", "/incomes", body);
      resetIncomeForm();
      await loadIncomes();
      toast("Salário salvo. No dia combinado o app pergunta se caiu antes de lançar.");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      if (submit) submit.disabled = false;
    }
  });
}

function onboardHello() {
  const name = String(currentUser?.name || "").trim().split(/\s+/)[0];
  return name && name.toLowerCase() !== "conta" ? name : "";
}

function showOnboardPane(name) {
  const steps = { ask: "1 de 3", salary: "2 de 3", bill: "3 de 3", done: "Pronto" };
  const titles = {
    ask: onboardHello() ? `Oi, ${onboardHello()}. Quer um primeiro contato?` : "Quer um primeiro contato?",
    salary: "Quanto cai na conta por mês?",
    bill: "Tem um gasto fixo que pesa todo mês?",
    done: "Tudo certo. Você pode mudar isso depois.",
  };
  const texts = {
    ask: "Dá pra salvar o salário e um gasto fixo agora. Se clicar em não, o painel continua do jeito que está.",
    salary: "Fica salvo. No dia combinado o app pergunta se caiu e só então lança.",
    bill: "Aluguel, escola, plano de saúde. Se não tiver, pula.",
    done: "O salário continua editável no Painel. Toque no card verde para mudar valor, dia útil ou quinzena.",
  };
  document.getElementById("onboard-step").textContent = steps[name] || "";
  document.getElementById("onboard-title").textContent = titles[name] || "";
  document.getElementById("onboard-text").textContent = texts[name] || "";
  const backOf = { salary: "ask", bill: "salary", done: "bill" };
  const back = document.getElementById("onboard-back");
  if (back) {
    back.hidden = !backOf[name];
    back.dataset.onboardBack = backOf[name] || "";
  }
  document.querySelectorAll("[data-onboard-pane]").forEach((pane) => {
    pane.classList.toggle("hidden", pane.dataset.onboardPane !== name);
  });
}

function openOnboard() {
  const root = document.getElementById("onboard");
  if (!root) return;
  fillIncomeDays();
  const day = document.getElementById("onboard-salary-day");
  const billDay = document.getElementById("onboard-bill-day");
  if (day) day.value = "5";
  if (billDay) billDay.value = "10";
  showOnboardPane("ask");
  root.hidden = false;
  root.classList.remove("hidden");
  document.body.classList.add("onboard-lock");
}

function closeOnboard() {
  const root = document.getElementById("onboard");
  if (!root) return;
  root.hidden = true;
  root.classList.add("hidden");
  document.body.classList.remove("onboard-lock");
  setTimeout(() => askDueSalaries(), 300);
}

async function saveOnboarding(status) {
  onboardingStatus = status;
  try {
    if (previewMode) sessionStorage.setItem(ONBOARD_PREVIEW_KEY, status);
  } catch {
    /* mock local */
  }
  try {
    await api("PUT", "/settings", { onboarding: { status } });
  } catch {
    /* o painel segue mesmo se o ajuste nao gravar */
  }
}

function accountLooksUsed() {
  return Boolean(
    allTransactions.length
    || incomes.length
    || (typeof wallet !== "undefined" && wallet.length)
    || debts.length
    || subscriptions.length
    || savings.length
  );
}

async function maybeOnboard() {
  if (previewMode) {
    try {
      if (sessionStorage.getItem(ONBOARD_PREVIEW_KEY)) return;
    } catch {
      /* segue */
    }
    if (previewSettings.onboarding?.status) return;
    openOnboard();
    return;
  }
  if (onboardingStatus === "done" || onboardingStatus === "skipped") return;
  if (accountLooksUsed()) {
    await saveOnboarding("done");
    return;
  }
  openOnboard();
}

async function saveOnboardSalary() {
  const name = document.getElementById("onboard-salary-name")?.value.trim() || "Salário";
  const amount = parseAmount(document.getElementById("onboard-salary-amount")?.value || "");
  const payDay = Number(document.getElementById("onboard-salary-day")?.value || 5);
  if (Number.isNaN(amount) || amount <= 0) {
    toast("Informe o valor do salário. Use por exemplo 4800,00", "error");
    document.getElementById("onboard-salary-amount")?.focus();
    return false;
  }
  const kind = document.getElementById("onboard-salary-kind")?.value || "monthly";
  const body = { name, amount, pay_day: payDay, pay_kind: kind, active: true };
  const current = incomes.find((item) => item.active !== false);
  if (current) await api("PUT", `/incomes/${current.id}`, body);
  else await api("POST", "/incomes", body);
  await loadIncomes({ ask: false });
  return true;
}

async function saveOnboardBill() {
  const name = document.getElementById("onboard-bill-name")?.value.trim() || "Aluguel";
  const raw = document.getElementById("onboard-bill-amount")?.value || "";
  if (!String(raw).trim()) return true;
  const amount = parseAmount(raw);
  if (Number.isNaN(amount) || amount <= 0) {
    toast("Valor inválido. Use por exemplo 1500,00 — ou deixe em branco para pular.", "error");
    document.getElementById("onboard-bill-amount")?.focus();
    return false;
  }
  const dueDay = Number(document.getElementById("onboard-bill-day")?.value || 10);
  const due = paydayOn(Number(today().slice(0, 4)), Number(today().slice(5, 7)), dueDay);
  await api("POST", "/subscriptions", {
    name,
    amount,
    due_date: due,
    cycle: "monthly",
    notes: "",
    active: true,
    pay_with: "other",
  });
  await loadSubscriptions();
  return true;
}

function bindOnboard() {
  document.querySelectorAll("[data-onboard-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.onboardKind;
      setPayKindButtons(document.getElementById("onboard-salary"), kind);
      syncPayDayField(kind, {
        select: document.getElementById("onboard-salary-day"),
        label: document.getElementById("onboard-salary-day-label"),
        hidden: document.getElementById("onboard-salary-kind"),
      });
    });
  });
  document.getElementById("onboard-yes")?.addEventListener("click", () => showOnboardPane("salary"));
  document.getElementById("onboard-no")?.addEventListener("click", async () => {
    await saveOnboarding("skipped");
    closeOnboard();
  });
  document.getElementById("onboard-salary")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      if (await saveOnboardSalary()) showOnboardPane("bill");
    } catch (err) {
      toast(err.message, "error");
    }
  });
  document.getElementById("onboard-bill")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      if (!(await saveOnboardBill())) return;
      await saveOnboarding("done");
      showOnboardPane("done");
    } catch (err) {
      toast(err.message, "error");
    }
  });
  document.querySelectorAll("[data-onboard-skip]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.dataset.onboardSkip;
      if (next === "done") await saveOnboarding("done");
      showOnboardPane(next);
    });
  });
  document.querySelectorAll("[data-onboard-back]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prev = btn.dataset.onboardBack;
      if (prev) showOnboardPane(prev);
    });
  });
  document.getElementById("onboard-finish")?.addEventListener("click", () => {
    closeOnboard();
  });
}

function debounce(fn, ms) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function applyFilters() {
  visibleCount = PAGE_SIZE;
  renderDashboard();
}

const filterToggle = document.getElementById("filter-toggle");
const filterExtra = document.getElementById("filter-extra");
const filterActions = document.getElementById("filter-actions");

function paintFilterToggle() {
  if (!filterToggle) return;
  const count = (typeFilter?.value ? 1 : 0) + (categoryFilter?.value ? 1 : 0);
  filterToggle.textContent = count ? `Filtros · ${count}` : "Filtros";
  filterToggle.classList.toggle("is-on", count > 0);
}

function setFilterPanel(open) {
  if (filterExtra) filterExtra.hidden = !open;
  if (filterActions) filterActions.hidden = !open;
  filterToggle?.setAttribute("aria-expanded", open ? "true" : "false");
}

function onTypeFilter() {
  paintFilterToggle();
  applyFilters();
}

filterToggle?.addEventListener("click", () => setFilterPanel(Boolean(filterExtra?.hidden)));
monthFilter?.addEventListener("change", applyFilters);
typeFilter?.addEventListener("change", onTypeFilter);
categoryFilter?.addEventListener("change", onTypeFilter);
searchFilter?.addEventListener("input", debounce(applyFilters, 200));
paintFilterToggle();
applyChartsFold();
document.getElementById("charts-toggle")?.addEventListener("click", () => {
  const open = chartsFoldOpen();
  localStorage.setItem("bg-finance-fold-charts", open ? "closed" : "open");
  applyChartsFold();
  if (!open) renderDashboard();
});
chartMode?.addEventListener("change", renderDashboard);

function stepMonth(delta) {
  monthFilter.value = shiftMonth(monthFilter.value || today().slice(0, 7), monthFilter.value ? delta : 0);
  monthFilter.dispatchEvent(new Event("change"));
}
monthPrev?.addEventListener("click", () => stepMonth(-1));
monthNext?.addEventListener("click", () => stepMonth(1));

clearFilterBtn?.addEventListener("click", () => {
  [typeFilter, categoryFilter].forEach((el) => {
    if (!el) return;
    el.value = "";
    el.dispatchEvent(new Event("change"));
  });
  if (searchFilter) searchFilter.value = "";
  if (monthFilter) {
    monthFilter.value = today().slice(0, 7);
    monthFilter.dispatchEvent(new Event("change"));
  }
  renderDashboard();
});

function exportCsv() {
  const rows = filteredRows();
  if (!rows.length) return toast("Não há lançamentos para exportar", "error");
  const lines = [["Data", "Descrição", "Categoria", "Tipo", "Valor"].join(";")];
  rows.forEach((t) => {
    lines.push(
      [
        formatDate(txDate(t)),
        `"${String(t.description).replace(/"/g, '""')}"`,
        inferCategory(t),
        t.type === "income" ? "Receita" : "Despesa",
        Number(t.amount).toFixed(2).replace(".", ","),
      ].join(";")
    );
  });
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `bg-finance${monthFilter.value ? "-" + monthFilter.value : ""}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`${rows.length} lançamento${rows.length === 1 ? "" : "s"} exportado${rows.length === 1 ? "" : "s"}`);
}

exportBtn?.addEventListener("click", exportCsv);
document.getElementById("export-csv-settings")?.addEventListener("click", exportCsv);

const importHint = document.getElementById("import-hint");
const statementFile = document.getElementById("statement-file");
let importSource = "account";

function paintImportSource() {
  const field = document.getElementById("import-card-field");
  if (field) field.hidden = importSource !== "card";
  if (importHint) {
    importHint.textContent = importSource === "card"
      ? "Compras entram no extrato do cartão escolhido e somam na fatura do mês."
      : "Extrato da conta. Valor positivo vira receita e negativo vira despesa.";
  }
}

document.querySelectorAll("#import-source [data-source]").forEach((btn) => {
  btn.addEventListener("click", () => {
    importSource = btn.dataset.source;
    document.querySelectorAll("#import-source [data-source]").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    paintImportSource();
  });
});
paintImportSource();

function fillImportCards() {
  const select = document.getElementById("import-card");
  if (!select) return;
  const current = select.value;
  select.replaceChildren();
  if (!wallet.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Cadastre um cartão primeiro";
    select.append(opt);
    return;
  }
  wallet.forEach((card) => {
    const opt = document.createElement("option");
    opt.value = String(card.id);
    opt.textContent = `${cardName(card)} •••• ${card.last4}`;
    select.append(opt);
  });
  if (wallet.some((card) => String(card.id) === current)) select.value = current;
  else if (selectedCardId) select.value = String(selectedCardId);
}

function parseCsvLine(line, sep) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') {
      quoted = !quoted;
      continue;
    }
    if (ch === sep && !quoted) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function importDay(value) {
  const raw = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  if (/^\d{8}/.test(raw)) return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  return "";
}

function parseImportAmount(value) {
  let s = String(value || "").trim().replace(/[R$\s]/g, "");
  if (!s) return NaN;
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function parseStatementCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ";" : ",";
  const header = parseCsvLine(lines[0], sep).map((h) => h.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, ""));
  const find = (...names) => header.findIndex((h) => names.includes(h));
  const dateI = find("date", "data");
  const titleI = find("title", "description", "descricao", "memo", "nome");
  const amountI = find("amount", "valor", "value");
  const catI = find("category", "categoria");
  const start = dateI >= 0 || titleI >= 0 ? 1 : 0;
  return lines.slice(start).map((line) => {
    const cols = parseCsvLine(line, sep);
    return {
      date: importDay(dateI >= 0 ? cols[dateI] : cols[0]),
      description: (titleI >= 0 ? cols[titleI] : cols[1] || "").slice(0, 120),
      amount: parseImportAmount(amountI >= 0 ? cols[amountI] : cols[2]),
      category: catI >= 0 ? cols[catI] || "" : "",
    };
  }).filter((row) => row.date && row.description && Number.isFinite(row.amount) && row.amount !== 0);
}

function parseStatementOfx(text) {
  return text.split(/<STMTTRN>/i).slice(1).map((block) => {
    const grab = (tag) => {
      const match = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, "i"));
      return match ? match[1].trim() : "";
    };
    return {
      date: importDay(grab("DTPOSTED")),
      description: (grab("MEMO") || grab("NAME")).slice(0, 120),
      amount: parseImportAmount(grab("TRNAMT")),
      category: "",
    };
  }).filter((row) => row.date && row.description && Number.isFinite(row.amount) && row.amount !== 0);
}

statementFile?.addEventListener("change", async () => {
  const file = statementFile.files?.[0];
  statementFile.value = "";
  if (!file) return;
  const text = await file.text();
  const ofx = /\.ofx$|\.qfx$/i.test(file.name) || /<OFX>/i.test(text);
  const rows = ofx ? parseStatementOfx(text) : parseStatementCsv(text);
  if (!rows.length) return toast("Não encontrei lançamentos nesse arquivo", "error");
  try {
    const payload = { source: importSource, rows };
    if (importSource === "card") {
      const cardId = Number(document.getElementById("import-card")?.value);
      if (!Number.isInteger(cardId) || cardId <= 0) return toast("Escolha o cartão da fatura", "error");
      payload.card_id = cardId;
      selectedCardId = cardId;
    }
    const result = await api("POST", "/imports/statement", payload);
    await Promise.all([loadTransactions(), loadDebts(), loadCards()]);
    const debtNote = result.debts ? ` e ${result.debts} fatura${result.debts === 1 ? "" : "s"}` : "";
    toast(`${result.added} lançamento${result.added === 1 ? "" : "s"} importado${result.added === 1 ? "" : "s"}${debtNote}`);
    if (importSource === "card") showView("debts");
  } catch (err) {
    toast(err.message, "error");
  }
});

const SAVED_MONEY = "Dinheiro guardado";
let linkingSaved = false;

function isSavedMoney(name) {
  return catKey(name) === catKey(SAVED_MONEY);
}

function askMirrorSaved(description, amount, toSaved) {
  return askDialog({
    title: toSaved ? "Colocar em Investimentos?" : "Lançar como despesa?",
    text: toSaved
      ? `Adicionar ${money(amount)} de ${description} na aba Investimentos?`
      : `Lançar ${money(amount)} de ${description} como despesa em Dinheiro guardado?`,
    okLabel: toSaved ? "Sim, guardar" : "Sim, lançar",
    cancelLabel: "Não",
  });
}

function sameMoney(a, b) {
  return Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
}

function panelTwin(description, amount, date) {
  const day = String(date || today()).slice(0, 10);
  return allTransactions.some(
    (item) => catKey(item.description) === catKey(description) && sameMoney(item.amount, amount) && txDate(item) === day
  );
}

function piggyTwin(item, amount, date) {
  const day = String(date || today()).slice(0, 10);
  return (item?.entries || []).some(
    (entry) => sameMoney(entry.amount, amount) && String(entry.deposited_at).slice(0, 10) === day
  );
}

function askSameEntry(description, amount, date, where) {
  const day = formatDate(String(date || today()).slice(0, 10));
  return askDialog({
    title: "Já existe um igual",
    text: `Já tem ${money(amount)} de ${description} em ${day} ${where}. Quer lançar mesmo assim?`,
    okLabel: "Lançar mesmo assim",
    cancelLabel: "Não lançar",
  });
}

async function putSavedFromExpense(description, amount, date) {
  const day = String(date || today()).slice(0, 10);
  const current = savings.find(
    (item) => item.kind === "piggy" && isSavedMoney(item.category) && catKey(item.name) === catKey(description)
  );
  if (current) {
    await api("POST", `/savings/${current.id}/entries`, { amount, deposited_at: day });
  } else {
    await api("POST", "/savings", {
      name: description,
      amount,
      kind: "piggy",
      category: SAVED_MONEY,
      notes: "",
      deposited_at: day,
    });
  }
  await loadSavings();
}

async function putExpenseFromSaved(name, amount, date) {
  const day = String(date || today()).slice(0, 10);
  const created = await api("POST", "/transactions", {
    description: name,
    amount,
    type: "expense",
    category: SAVED_MONEY,
    date: day,
  });
  if (created?.id) saveCategory(created.id, SAVED_MONEY);
  chartsNeedDraw = true;
  if (monthFilter) monthFilter.value = day.slice(0, 7);
  await loadTransactions();
  monthFilter?.dispatchEvent(new Event("change"));
}

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const description = descriptionInput.value.trim();
  const amount = parseAmount(amountInput.value);
  if (!description) return toast("Informe uma descrição", "error");
  if (Number.isNaN(amount)) {
    amountInput.focus();
    return toast("Valor inválido. Use por exemplo 49,90", "error");
  }
  const body = txBody({ description, amount, type: typeInput.value, select: categorySelect, date: dateInput.value || today() });
  if (panelTwin(description, amount, body.date)) {
    const again = await askSameEntry(description, amount, body.date, "no painel");
    if (again !== true) return;
  }
  let mirror = false;
  if (!linkingSaved && body.type === "expense" && isSavedMoney(body.category) && amount > 0) {
    const choice = await askMirrorSaved(description, amount, true);
    if (choice === null) return;
    mirror = choice === true;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = "Salvando…";
  try {
    const created = await api("POST", "/transactions", body);
    if (created?.id) saveCategory(created.id, body.category);
    if (mirror) {
      linkingSaved = true;
      try {
        await putSavedFromExpense(description, amount, body.date);
      } finally {
        linkingSaved = false;
      }
    }
    resetTxForm();
    toast(`${body.type === "income" ? "Receita" : "Despesa"} de ${money(amount)} adicionada`);
    await loadTransactions();
  } catch (err) {
    toast(err.message, "error");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Adicionar";
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const openMenus = document.querySelectorAll(".menu-select.open, .month-picker.open");
  if (openMenus.length) {
    openMenus.forEach((el) => el.classList.remove("open"));
    return;
  }
  if (closeActiveDialog) closeActiveDialog();
  else if (!editModal.classList.contains("hidden")) closeEditModal();
  else closeOpenEntryForm();
});

const txModal = document.getElementById("tx-modal");
const sheetBody = document.getElementById("sheet-body");
const sheetTitle = document.getElementById("tx-modal-title");

function sheetTitleFor(form) {
  const id = form?.id;
  if (id === "transaction-form") return "Novo lançamento";
  if (id === "debt-form") return editingDebtId ? "Editar dívida" : "Nova dívida";
  if (id === "loan-form") return editingLoanId ? "Editar empréstimo" : "Novo empréstimo";
  if (id === "card-form") return editingCardId ? "Editar cartão" : "Novo cartão";
  if (id === "charge-form") return editingCharge ? "Editar extrato" : "Lançar no extrato";
  if (id === "sub-form") return editingSubId ? "Editar assinatura" : "Nova assinatura";
  if (id === "save-form") return editingSaveId ? "Editar" : "Adicionar";
  if (id === "income-form") return editingIncomeId ? "Editar salário" : "Definir salário";
  return "Adicionar";
}

function parkForm(form) {
  if (!form) return;
  form.classList.add("hidden");
  if (form.id === "transaction-form") return;
  const home = document.querySelector(`[data-form-home="${form.id}"]`);
  if (home) home.after(form);
}

function openTxModal(focus) {
  openEntryForm(form, focus);
}

function closeTxModal() {
  closeEntryForm(form);
}

function openEntryForm(target, focus) {
  if (!target || !txModal) return;
  if (target.id === "transaction-form" && dateInput && !dateInput.value) dateInput.value = today();
  sheetBody?.querySelectorAll("form.entry-form").forEach((el) => {
    if (el !== target) parkForm(el);
  });
  if (target.parentElement !== sheetBody) sheetBody?.appendChild(target);
  target.classList.remove("hidden");
  if (sheetTitle) sheetTitle.textContent = sheetTitleFor(target);
  txModal.classList.remove("hidden");
  syncModalLock();
  const field = focus || target.querySelector("input:not([type='hidden']):not(:disabled)");
  if (finePointer.matches) requestAnimationFrame(() => field?.focus({ preventScroll: true }));
}

function closeEntryForm(target) {
  parkForm(target);
  const stillOpen = sheetBody?.querySelector("form.entry-form:not(.hidden)");
  if (stillOpen) return;
  txModal?.classList.add("hidden");
  syncModalLock();
}

function resetTxForm() {
  if (descriptionInput) descriptionInput.value = "";
  if (amountInput) amountInput.value = "";
  categoryTouched = false;
  if (dateInput) dateInput.value = today();
  setType("income");
  closeTxModal();
}

function dismissSheet() {
  const openForm = sheetBody?.querySelector("form.entry-form:not(.hidden)");
  if (!openForm) {
    closeEntryForm(form);
    return;
  }
  if (openForm.id === "transaction-form") resetTxForm();
  else if (openForm.id === "debt-form") resetDebtForm();
  else if (openForm.id === "loan-form") resetLoanForm();
  else if (openForm.id === "sub-form") resetSubForm();
  else if (openForm.id === "save-form") resetSaveForm();
  else if (openForm.id === "card-form") resetCardForm();
  else if (openForm.id === "charge-form") resetChargeForm();
  else if (openForm.id === "income-form") resetIncomeForm();
  else closeEntryForm(openForm);
}

function closeOpenEntryForm() {
  if (txModal && !txModal.classList.contains("hidden")) dismissSheet();
}

function bindEntryForms() {
  document.querySelectorAll("[data-open-form]").forEach((btn) => {
    btn.addEventListener("click", () => openEntryForm(document.getElementById(btn.dataset.openForm)));
  });
  document.getElementById("tx-cancel")?.addEventListener("click", resetTxForm);
  document.getElementById("tx-modal-close")?.addEventListener("click", dismissSheet);
  txModal?.querySelector(".modal-backdrop")?.addEventListener("click", dismissSheet);
}
