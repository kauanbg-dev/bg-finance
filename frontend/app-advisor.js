// No celular o chat ocupa a área visível de verdade: quando o teclado abre, a área
// encolhe e o campo de digitar sobe junto, em vez de ficar escondido atrás dele.
function fitAdvisor() {
  const root = document.documentElement;
  const on = advisorFullscreen();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const light = root.dataset.theme === "light";
    const color = on ? (light ? "#008069" : "#1f2c34") : (light ? "#f3f6fb" : "#0f172a");
    if (meta.getAttribute("content") !== color) meta.setAttribute("content", color);
  }
  if (!on) {
    root.style.removeProperty("--advisor-h");
    root.style.removeProperty("--advisor-top");
    root.classList.remove("advisor-kb", "advisor-tight");
    return;
  }
  const vv = window.visualViewport;
  const steady = vv && Math.abs(vv.scale - 1) < 0.01;
  const height = steady ? vv.height : window.innerHeight;
  const top = steady ? Math.max(0, vv.offsetTop) : 0;
  root.style.setProperty("--advisor-h", `${height}px`);
  root.style.setProperty("--advisor-top", `${top}px`);
  root.classList.toggle("advisor-kb", window.innerHeight - height > 120);
  root.classList.toggle("advisor-tight", height < 470);
  if (advisorPinned) scrollAdvisorToEnd();
}

function scheduleAdvisorFit() {
  if (advisorFitFrame) return;
  advisorFitFrame = requestAnimationFrame(() => {
    advisorFitFrame = 0;
    fitAdvisor();
  });
}

function renderAdvisorDayDivider(label) {
  const log = document.getElementById("advisor-log");
  if (!log || !label) return;
  const day = document.createElement("div");
  day.className = "advisor-day";
  day.textContent = label;
  log.appendChild(day);
}

function pushAdvisorBubble(text, who, at = new Date().toISOString(), opts = {}) {
  const log = document.getElementById("advisor-log");
  if (!log) return null;
  const stamp = at || new Date().toISOString();
  const day = advisorDayLabel(stamp);
  if (day && day !== log.dataset.lastDay) {
    renderAdvisorDayDivider(day);
    log.dataset.lastDay = day;
  }
  const row = document.createElement("div");
  row.className = `advisor-row is-${who}`;
  const bubble = document.createElement("div");
  bubble.className = "advisor-bubble";
  fillAdvisorBubble(bubble, text, who);
  appendAdvisorTime(bubble, stamp);
  row.append(makeAdvisorAvatar(who), bubble);
  const follow = advisorPinned;
  log.appendChild(row);
  if (opts.live) {
    row.classList.add("is-new");
    if (who === "user") scrollAdvisorToEnd();
    else if (follow) revealAdvisorRow(row);
    else document.getElementById("advisor-jump")?.classList.add("has-new");
  }
  if (!opts.skipSave) {
    advisorMessages.push({ who, text: String(text || ""), at: stamp });
    saveAdvisorChat();
  }
  return row;
}

function paintAdvisorStatus(typing) {
  const status = document.getElementById("advisor-peer-status");
  if (!status) return;
  status.textContent = typing ? "digitando…" : "online";
  status.dataset.state = typing ? "typing" : "online";
}

function showAdvisorTyping() {
  const log = document.getElementById("advisor-log");
  if (!log) return null;
  paintAdvisorStatus(true);
  const row = document.createElement("div");
  row.className = "advisor-row is-bot is-typing is-new";
  row.dataset.typing = "1";
  const bubble = document.createElement("div");
  bubble.className = "advisor-bubble";
  const dots = document.createElement("div");
  dots.className = "advisor-typing";
  dots.setAttribute("aria-label", "Consultor digitando");
  dots.innerHTML = "<span></span><span></span><span></span>";
  bubble.appendChild(dots);
  row.append(makeAdvisorAvatar("bot"), bubble);
  const follow = advisorPinned;
  log.appendChild(row);
  if (follow) scrollAdvisorToEnd();
  return row;
}

function hideAdvisorTyping(row) {
  row?.remove();
  paintAdvisorStatus(false);
}

function paintAdvisorChat() {
  const log = document.getElementById("advisor-log");
  if (!log) return;
  log.replaceChildren();
  delete log.dataset.lastDay;
  if (!advisorMessages.length) {
    const at = new Date().toISOString();
    advisorMessages = [{ who: "bot", text: ADVISOR_WELCOME, at }];
    saveAdvisorChat();
  }
  advisorMessages.forEach((msg) => {
    pushAdvisorBubble(msg.text, msg.who, msg.at, { skipSave: true });
  });
  scrollAdvisorToEnd();
}

function ensureAdvisorWelcome() {
  const log = document.getElementById("advisor-log");
  if (!log) return;
  if (!log.childElementCount) {
    advisorMessages = loadAdvisorChat();
    paintAdvisorChat();
  }
}

// chamado sempre que a tela troca: uma lista escondida perde a posição da rolagem
function openAdvisorScreen() {
  ensureAdvisorWelcome();
  fitAdvisor();
  scrollAdvisorToEnd();
  paintAdvisorSend();
}

function closeAdvisor() {
  if (advisorPushed && location.hash === "#advisor") {
    history.back();
    return;
  }
  showView(advisorPrevView || "home");
}

async function clearAdvisorChat() {
  const ok = await askDialog({
    title: "Apagar conversa?",
    text: "Todas as mensagens com o consultor serão apagadas. Não dá para desfazer.",
    okLabel: "Apagar",
    danger: true,
  });
  if (ok !== true) return;
  advisorMessages = [];
  try {
    sessionStorage.removeItem(advisorChatKey());
  } catch {
    /* ignore */
  }
  paintAdvisorChat();
  toast("Conversa apagada");
}

function paintAdvisorSend() {
  const input = document.getElementById("advisor-input");
  const send = document.getElementById("advisor-send");
  if (send) send.disabled = advisorBusy || !String(input?.value || "").trim();
}

function setAdvisorBusy(busy) {
  advisorBusy = busy;
  document.querySelectorAll(".advisor-chip[data-ask]").forEach((chip) => {
    chip.disabled = busy;
  });
  paintAdvisorSend();
}

async function askAdvisor(message) {
  const text = String(message || "").trim();
  if (!text || advisorBusy) return;
  setAdvisorBusy(true);
  pushAdvisorBubble(text, "user", undefined, { live: true });
  const typing = showAdvisorTyping();
  const started = Date.now();
  let reply;
  try {
    const result = await api("POST", "/advisor/ask", { message: text });
    reply = result?.answer || "Não consegui montar a resposta.";
  } catch (err) {
    reply = friendlyError(err, "Não foi possível consultar agora.");
  }
  // resposta instantânea faria o “digitando…” só piscar na tela
  const wait = 350 - (Date.now() - started);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  hideAdvisorTyping(typing);
  pushAdvisorBubble(reply, "bot", undefined, { live: true });
  setAdvisorBusy(false);
  // em tela de toque, focar o campo abriria o teclado por cima da resposta
  if (advisorFinePointer.matches) document.getElementById("advisor-input")?.focus();
}

function bindAdvisor() {
  if (advisorReady) return;
  advisorReady = true;
  const input = document.getElementById("advisor-input");
  const send = document.getElementById("advisor-send");
  document.getElementById("advisor-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (advisorBusy) return;
    const text = input?.value || "";
    if (!text.trim()) return;
    if (input) input.value = "";
    askAdvisor(text);
  });
  input?.addEventListener("input", paintAdvisorSend);
  // tocar em enviar ou num atalho não pode roubar o foco do campo, senão o teclado fecha e reabre
  const keepFocus = (event) => event.preventDefault();
  send?.addEventListener("mousedown", keepFocus);
  document.querySelectorAll(".advisor-chip[data-ask]").forEach((btn) => {
    btn.addEventListener("mousedown", keepFocus);
    btn.addEventListener("click", () => askAdvisor(btn.dataset.ask));
  });
  document.getElementById("advisor-fab")?.addEventListener("click", () => showView("advisor"));
  document.getElementById("advisor-clear")?.addEventListener("click", clearAdvisorChat);
  document.getElementById("advisor-back")?.addEventListener("click", closeAdvisor);
  document.getElementById("advisor-jump")?.addEventListener("click", () => scrollAdvisorToEnd(true));
  document.getElementById("advisor-log")?.addEventListener("scroll", onAdvisorScroll, { passive: true });
  window.visualViewport?.addEventListener("resize", scheduleAdvisorFit, { passive: true });
  window.visualViewport?.addEventListener("scroll", scheduleAdvisorFit, { passive: true });
  window.addEventListener("resize", scheduleAdvisorFit, { passive: true });
  advisorPhone.addEventListener?.("change", scheduleAdvisorFit);
  document.addEventListener("bg-theme", scheduleAdvisorFit);
  paintAdvisorSend();
}

let telegramState = { configured: false, linked: false, username: "" };

function paintTelegram() {
  const status = document.getElementById("telegram-status");
  const link = document.getElementById("telegram-link");
  const unlink = document.getElementById("telegram-unlink");
  if (!status || !link || !unlink) return;
  if (!telegramState || !telegramState.configured) {
    status.textContent = "O bot ainda não está ativo neste servidor.";
    link.hidden = true;
    unlink.hidden = true;
    const openBot = document.getElementById("telegram-open");
    if (openBot) openBot.hidden = true;
    return;
  }
  const bot = telegramState.username ? `@${telegramState.username}` : "o bot";
  status.textContent = telegramState.linked
    ? `Conta ligada a ${bot}. Dá para perguntar quanto pagar, ver faturas e lançar gastos por lá.`
    : `Gere um código e envie para ${bot} com /vincular.`;
  link.hidden = false;
  unlink.hidden = !telegramState.linked;
  const open = document.getElementById("telegram-open");
  if (open) {
    if (telegramState.username) {
      open.href = `https://t.me/${telegramState.username}`;
      open.hidden = false;
    } else {
      open.hidden = true;
    }
  }
}

async function loadTelegram() {
  const status = document.getElementById("telegram-status");
  if (!status) return;
  try {
    const data = await api("GET", "/telegram");
    telegramState = {
      configured: Boolean(data?.configured),
      linked: Boolean(data?.linked),
      username: data?.username || "",
    };
    paintTelegram();
  } catch (err) {
    status.textContent = friendlyError(err, "Não foi possível carregar o Telegram agora. Tente de novo em instantes.");
  }
}

function bindTelegram() {
  document.getElementById("telegram-link")?.addEventListener("click", async () => {
    const button = document.getElementById("telegram-link");
    button.disabled = true;
    try {
      const data = await api("POST", "/telegram/link");
      const box = document.getElementById("telegram-code");
      document.getElementById("telegram-code-value").textContent = data.code;
      const bot = data.username ? `@${data.username}` : "o bot";
      document.getElementById("telegram-code-hint").textContent = `No Telegram, abra ${bot} e envie /vincular ${data.code}. Vale por 15 minutos.`;
      box.hidden = false;
    } catch (err) {
      toast(err.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("telegram-unlink")?.addEventListener("click", async () => {
    try {
      await api("DELETE", "/telegram");
      telegramState = { ...telegramState, linked: false };
      document.getElementById("telegram-code").hidden = true;
      paintTelegram();
      toast("Telegram desvinculado");
    } catch (err) {
      toast(err.message, "error");
    }
  });
}

const SAVE_CATS = {
  investment: ["Renda fixa", "Ações", "Fundos", "Tesouro", "Cripto", "Previdência", "Outros"],
  piggy: ["Viagem", "Casa", "Carro", "Estudos", "Presentes", "Emergência", "Dinheiro guardado", "Outros"],
};
let savings = [];
let editingSaveId = null;

const saveForm = document.getElementById("save-form");
const saveName = document.getElementById("save-name");
const saveAmount = document.getElementById("save-amount");
const saveKind = document.getElementById("save-kind");
const saveCategorySelect = document.getElementById("save-category");
const saveNotes = document.getElementById("save-notes");
const saveSubmit = document.getElementById("save-submit");
const saveCancel = document.getElementById("save-cancel");

function fillSaveCategory(kind, selected) {
  if (!saveCategorySelect) return;
  const cats = SAVE_CATS[kind] || SAVE_CATS.investment;
  saveCategorySelect.innerHTML = cats.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  if (selected && cats.includes(selected)) saveCategorySelect.value = selected;
}

function setSaveKind(kind) {
  const next = SAVE_CATS[kind] ? kind : "investment";
  if (saveKind) saveKind.value = next;
  document.querySelectorAll("#save-form [data-save-kind]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.saveKind === next);
  });
  const current = saveCategorySelect?.selectedOptions[0]?.textContent;
  fillSaveCategory(next, SAVE_CATS[next].includes(current) ? current : SAVE_CATS[next][0]);
  const piggy = next === "piggy";
  const editingPiggy = piggy && !!editingSaveId;
  if (saveAmount) {
    saveAmount.disabled = editingPiggy;
    saveAmount.required = !piggy;
  }
  const amountLabel = document.querySelector("label[for='save-amount']");
  if (amountLabel) amountLabel.textContent = piggy && !editingSaveId ? "Primeiro valor" : "Valor guardado";
}

function resetSaveForm() {
  editingSaveId = null;
  saveForm?.reset();
  setSaveKind("investment");
  if (saveSubmit) saveSubmit.textContent = "Adicionar";
  closeEntryForm(saveForm);
}

const openPiggies = new Set();

function savePayloadFrom(item) {
  const payload = {
    name: item.name,
    kind: item.kind,
    category: item.category,
    amount: Number(item.amount),
    notes: item.notes || "",
  };
  if (item.kind === "piggy") {
    payload.entries = (item.entries || []).map((entry) => ({
      amount: Number(entry.amount),
      deposited_at: String(entry.deposited_at).slice(0, 10),
    }));
  }
  return payload;
}

function togglePiggy(id) {
  if (openPiggies.has(id)) openPiggies.delete(id);
  else openPiggies.add(id);
  renderSavings();
}

async function removePiggyEntry(item, entry) {
  try {
    await api("DELETE", `/savings/${item.id}/entries/${entry.id}`);
    openPiggies.add(item.id);
    await loadSavings();
    toast("Depósito excluído", "info", {
      label: "Desfazer",
      run: async () => {
        try {
          await api("POST", `/savings/${item.id}/entries`, {
            amount: Number(entry.amount),
            deposited_at: String(entry.deposited_at).slice(0, 10),
          });
          openPiggies.add(item.id);
          await loadSavings();
        } catch (err) {
          toast(err.message, "error");
        }
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

async function addPiggyMoney(item, amountInput, dateInput, button) {
  const amount = parseAmount(amountInput.value);
  const day = dateInput.value || today();
  if (Number.isNaN(amount) || amount <= 0) {
    amountInput.focus();
    return toast("Valor inválido. Use por exemplo 49,90", "error");
  }
  if (piggyTwin(item, amount, day)) {
    const again = await askSameEntry(item.name, amount, day, "neste cofrinho");
    if (again !== true) return;
  }
  const choice = await askMirrorSaved(item.name, amount, false);
  if (choice === null) return;
  if (choice && panelTwin(item.name, amount, day)) {
    const again = await askSameEntry(item.name, amount, day, "no painel");
    if (again !== true) return;
  }
  button.disabled = true;
  try {
    await api("POST", `/savings/${item.id}/entries`, { amount, deposited_at: day });
    if (choice) {
      linkingSaved = true;
      try {
        await putExpenseFromSaved(item.name, amount, day);
      } finally {
        linkingSaved = false;
      }
    }
    openPiggies.add(item.id);
    amountInput.value = "";
    toast(`${money(amount)} colocado em ${item.name}`);
    await loadSavings();
  } catch (err) {
    toast(err.message, "error");
  } finally {
    button.disabled = false;
  }
}

function piggyLog(item) {
  const box = document.createElement("div");
  box.className = "piggy-log";
  const entries = [...(item.entries || [])].sort(
    (a, b) => String(b.deposited_at).localeCompare(String(a.deposited_at)) || Number(b.id) - Number(a.id)
  );
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "muted piggy-empty";
    empty.textContent = "Nenhum depósito ainda.";
    box.appendChild(empty);
  } else {
    entries.forEach((entry) => {
      const line = document.createElement("div");
      line.className = "piggy-entry";
      const when = document.createElement("span");
      when.textContent = formatDate(String(entry.deposited_at).slice(0, 10));
      const value = document.createElement("strong");
      value.textContent = money(entry.amount);
      line.append(when, value, debtAction(ICON.trash, "Excluir depósito", () => removePiggyEntry(item, entry), "delete"));
      box.appendChild(line);
    });
  }

  const form = document.createElement("div");
  form.className = "piggy-add";
  const amountField = document.createElement("div");
  amountField.className = "field";
  const amountLabel = document.createElement("label");
  amountLabel.textContent = "Valor";
  const amountInput = document.createElement("input");
  amountInput.type = "text";
  amountInput.inputMode = "decimal";
  amountInput.placeholder = "0,00";
  amountInput.autocomplete = "off";
  amountField.append(amountLabel, amountInput);

  const dateField = document.createElement("div");
  dateField.className = "field";
  const dateLabel = document.createElement("label");
  dateLabel.textContent = "Data";
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.value = today();
  dateField.append(dateLabel, dateInput);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn primary";
  button.textContent = "Colocar no cofrinho";
  button.addEventListener("click", () => addPiggyMoney(item, amountInput, dateInput, button));
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn secondary";
  cancel.textContent = "Cancelar";
  const actions = document.createElement("div");
  actions.className = "entry-actions";
  actions.append(cancel, button);
  form.append(amountField, dateField, actions);
  form.hidden = true;

  const launch = document.createElement("button");
  launch.type = "button";
  launch.className = "add-launch add-launch-compact";
  launch.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Colocar dinheiro</span>`;
  launch.addEventListener("click", () => {
    launch.hidden = true;
    form.hidden = false;
    amountInput.focus();
  });
  cancel.addEventListener("click", () => {
    amountInput.value = "";
    dateInput.value = today();
    form.hidden = true;
    launch.hidden = false;
  });
  box.append(launch, form);
  return box;
}

function saveRow(item) {
  const row = document.createElement("div");
  row.className = "save-row";
  const open = item.kind === "piggy" && openPiggies.has(item.id);
  if (open) row.classList.add("is-open");
  const main = document.createElement("div");
  main.className = "save-main";
  const title = document.createElement(item.kind === "piggy" ? "button" : "div");
  title.className = item.kind === "piggy" ? "debt-title piggy-open" : "debt-title";
  title.textContent = item.name;
  if (item.kind === "piggy") {
    title.type = "button";
    title.setAttribute("aria-expanded", open ? "true" : "false");
    title.addEventListener("click", () => togglePiggy(item.id));
  }
  main.appendChild(title);
  if (item.notes) {
    const meta = document.createElement("p");
    meta.className = "debt-meta";
    meta.textContent = item.notes;
    main.appendChild(meta);
  }
  const amount = document.createElement("p");
  amount.className = "debt-amount";
  amount.textContent = money(item.amount);
  const actions = document.createElement("div");
  actions.className = "row-actions";
  if (item.kind === "piggy") {
    const toggle = debtAction(ICON.chevron, open ? "Esconder depósitos" : "Ver depósitos", () => togglePiggy(item.id), "piggy-toggle");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    actions.appendChild(toggle);
  }
  actions.append(
    debtAction(ICON.edit, "Editar", () => startEditSave(item)),
    debtAction(ICON.trash, "Excluir", () => removeSave(item), "delete")
  );
  row.append(main, amount, actions);
  if (open) row.appendChild(piggyLog(item));
  return row;
}

function saveCategoryCard(category, items) {
  const card = document.createElement("article");
  card.className = "save-cat";
  card.style.setProperty("--c", catColor(category));
  const top = document.createElement("div");
  top.className = "save-cat-top";
  const title = document.createElement("h3");
  title.textContent = category;
  const sum = document.createElement("p");
  sum.textContent = money(sumDebts(items));
  top.append(title, sum);
  const list = document.createElement("div");
  list.className = "save-items";
  list.append(...[...items].sort((a, b) => txRank(b) - txRank(a) || String(a.name).localeCompare(String(b.name))).map(saveRow));
  card.append(top, list);
  return card;
}

function renderSaveKind(kind, title) {
  const items = savings.filter((item) => item.kind === kind);
  if (!items.length) return null;
  const section = document.createElement("div");
  section.className = "sheet-card debt-group";
  const header = document.createElement("div");
  header.className = "chart-header";
  const heading = document.createElement("h2");
  heading.textContent = title;
  const sum = document.createElement("span");
  sum.className = "muted";
  sum.textContent = money(sumDebts(items));
  header.append(heading, sum);
  const grid = document.createElement("div");
  grid.className = "save-items";
  const order = SAVE_CATS[kind];
  const names = [...new Set(items.map((item) => item.category))];
  names.sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
  names.forEach((category) => {
    grid.appendChild(saveCategoryCard(category, items.filter((item) => item.category === category)));
  });
  section.append(header, grid);
  return section;
}

function renderSavings() {
  const invest = savings.filter((item) => item.kind === "investment");
  const piggy = savings.filter((item) => item.kind === "piggy");
  const totalEl = document.getElementById("save-total");
  const totalHint = document.getElementById("save-total-hint");
  const investEl = document.getElementById("save-invest");
  const investHint = document.getElementById("save-invest-hint");
  const piggyEl = document.getElementById("save-piggy");
  const piggyHint = document.getElementById("save-piggy-hint");
  const empty = document.getElementById("save-empty");
  const host = document.getElementById("save-groups");
  if (totalEl) totalEl.textContent = money(sumDebts(savings));
  if (totalHint) totalHint.textContent = savings.length === 1 ? "1 item" : savings.length ? `${savings.length} itens` : "Nada guardado";
  if (investEl) investEl.textContent = money(sumDebts(invest));
  if (investHint) {
    const cats = new Set(invest.map((item) => item.category)).size;
    investHint.textContent = invest.length ? `${cats} categoria${cats === 1 ? "" : "s"}` : "Nenhum investimento";
  }
  if (piggyEl) piggyEl.textContent = money(sumDebts(piggy));
  if (piggyHint) {
    const cats = new Set(piggy.map((item) => item.category)).size;
    piggyHint.textContent = piggy.length ? `${cats} categoria${cats === 1 ? "" : "s"}` : "Nenhum cofrinho";
  }
  if (empty) empty.hidden = savings.length > 0;
  if (host) {
    host.replaceChildren(...[renderSaveKind("investment", "Investimentos"), renderSaveKind("piggy", "Cofrinhos")].filter(Boolean));
  }
}

async function loadSavings() {
  try {
    savings = await api("GET", "/savings");
  } catch {
    savings = [];
  }
  renderSavings();
}

async function removeSave(item) {
  try {
    await api("DELETE", `/savings/${item.id}`);
    if (editingSaveId === item.id) resetSaveForm();
    await loadSavings();
    toast(`"${item.name}" excluído`, "info", {
      label: "Desfazer",
      run: async () => {
        try {
          await api("POST", "/savings", savePayloadFrom(item));
          await loadSavings();
        } catch (err) {
          toast(err.message, "error");
        }
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

function startEditSave(item) {
  editingSaveId = item.id;
  saveName.value = item.name;
  saveAmount.value = Number(item.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  saveNotes.value = item.notes || "";
  setSaveKind(item.kind);
  fillSaveCategory(item.kind, item.category);
  saveSubmit.textContent = "Salvar";
  openEntryForm(saveForm, saveName);
}

function bindSavings() {
  document.querySelectorAll("#save-form [data-save-kind]").forEach((btn) => {
    btn.addEventListener("click", () => setSaveKind(btn.dataset.saveKind));
  });
  saveCancel?.addEventListener("click", resetSaveForm);
  setSaveKind("investment");
  saveForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = saveName.value.trim();
    const kind = saveKind.value || "investment";
    const creatingPiggy = kind === "piggy" && !editingSaveId;
    let amount = parseAmount(saveAmount.value);
    if (creatingPiggy && !String(saveAmount.value || "").trim()) amount = 0;
    if (!name) return toast("Informe o nome", "error");
    if (Number.isNaN(amount) || amount < 0 || (kind !== "piggy" && amount <= 0)) {
      saveAmount.focus();
      return toast("Valor inválido. Use por exemplo 49,90", "error");
    }
    const body = {
      name,
      amount,
      kind,
      category: saveCategorySelect.value,
      notes: saveNotes.value.trim(),
    };
    const previous = editingSaveId ? savings.find((item) => item.id === editingSaveId) : null;
    const editingPiggy = previous?.kind === "piggy" && kind === "piggy";
    const added = editingPiggy ? 0 : previous ? Math.max(0, amount - Number(previous.amount)) : amount;
    if (!editingSaveId && kind === "piggy" && amount > 0) body.deposited_at = today();
    let mirror = false;
    const addedAmount = Math.round(added * 100) / 100;
    const addedDay = body.deposited_at || today();
    if (!linkingSaved && added > 0.009) {
      const choice = await askMirrorSaved(name, addedAmount, false);
      if (choice === null) return;
      mirror = choice === true;
      if (mirror && panelTwin(name, addedAmount, addedDay)) {
        const again = await askSameEntry(name, addedAmount, addedDay, "no painel");
        if (again !== true) return;
      }
    }
    saveSubmit.disabled = true;
    try {
      const saved = editingSaveId
        ? await api("PUT", `/savings/${editingSaveId}`, body)
        : await api("POST", "/savings", body);
      if (saved?.kind === "piggy") openPiggies.add(saved.id);
      if (mirror) {
        linkingSaved = true;
        try {
          await putExpenseFromSaved(name, addedAmount, addedDay);
        } finally {
          linkingSaved = false;
        }
      }
      toast(editingSaveId ? "Atualizado" : "Adicionado");
      resetSaveForm();
      await loadSavings();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      saveSubmit.disabled = false;
    }
  });
}

const CARD_BRANDS = {
  visa: "Visa",
  mastercard: "Mastercard",
  elo: "Elo",
  amex: "Amex",
};

let wallet = [];
let selectedCardId = null;
let editingCardId = null;
let editingCharge = null;

const CARD_COLOR_FALLBACK = { visa: "#1a1f71", mastercard: "#1a1a1a", elo: "#141414", amex: "#016fd0" };

function cardTone(card) {
  return /^#[0-9a-fA-F]{6}$/.test(card?.color || "") ? card.color : CARD_COLOR_FALLBACK[card?.brand] || "#1a1f71";
}

function shadeHex(hex, mix) {
  const num = parseInt(hex.slice(1), 16);
  const channel = (shift) => Math.round(((num >> shift) & 255) * mix);
  const part = (value) => value.toString(16).padStart(2, "0");
  return `#${part(channel(16))}${part(channel(8))}${part(channel(0))}`;
}

function setCardBrand(brand) {
  const input = document.getElementById("card-brand");
  if (input) input.value = brand;
  document.querySelectorAll("#card-form [data-brand]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.brand === brand);
  });
}

function setCardColor(color) {
  const input = document.getElementById("card-color");
  const next = /^#[0-9a-fA-F]{6}$/.test(color || "") ? color : "#820ad1";
  if (input) input.value = next;
  let preset = false;
  document.querySelectorAll("#card-form [data-color]").forEach((btn) => {
    const on = btn.dataset.color.toLowerCase() === next.toLowerCase();
    if (on) preset = true;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const custom = document.getElementById("card-color-custom");
  if (custom) {
    custom.value = next.toLowerCase();
    const wrap = custom.closest(".color-pick-custom");
    wrap?.classList.toggle("is-on", !preset);
    wrap?.style.setProperty("--swatch", next);
  }
}

function setChargePaidFlag(paid) {
  const input = document.getElementById("charge-paid-flag");
  if (input) input.value = paid ? "1" : "0";
  document.querySelectorAll("#charge-form [data-charge-paid]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.chargePaid === (paid ? "1" : "0"));
  });
}

function resetCardForm() {
  editingCardId = null;
  document.getElementById("card-form")?.reset();
  setCardBrand("visa");
  setCardColor("#820ad1");
  const submit = document.getElementById("card-submit");
  if (submit) submit.textContent = "Salvar cartão";
  closeEntryForm(document.getElementById("card-form"));
}

function startEditCard(card) {
  editingCardId = card.id;
  const issuer = document.getElementById("card-issuer");
  const last4 = document.getElementById("card-last4");
  const limit = document.getElementById("card-limit");
  if (issuer) issuer.value = card.issuer;
  const nickname = document.getElementById("card-nickname");
  if (nickname) nickname.value = card.nickname || "";
  if (last4) last4.value = card.last4;
  if (limit) limit.value = Number(card.credit_limit).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  setCardBrand(card.brand);
  setCardColor(cardTone(card));
  const submit = document.getElementById("card-submit");
  if (submit) submit.textContent = "Salvar alterações";
  const form = document.getElementById("card-form");
  openEntryForm(form, issuer);
}

function resetChargeForm() {
  editingCharge = null;
  document.getElementById("charge-form")?.reset();
  setChargePaidFlag(false);
  const date = document.getElementById("charge-date");
  if (date) date.value = today();
  const submit = document.getElementById("charge-submit");
  if (submit) submit.textContent = "Adicionar";
  closeEntryForm(document.getElementById("charge-form"));
}

function startEditCharge(card, charge) {
  editingCharge = { cardId: card.id, ...charge };
  selectedCardId = card.id;
  const description = document.getElementById("charge-description");
  const amount = document.getElementById("charge-amount");
  const date = document.getElementById("charge-date");
  if (description) description.value = charge.description;
  if (amount) amount.value = Number(charge.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (date) date.value = String(charge.spent_at).slice(0, 10);
  setChargePaidFlag(Boolean(charge.paid_at));
  const submit = document.getElementById("charge-submit");
  if (submit) submit.textContent = "Salvar alterações";
  openEntryForm(document.getElementById("charge-form"), description);
}

function cardName(card) {
  return card?.nickname || card?.issuer || "";
}

function selectedCard() {
  return wallet.find((card) => String(card.id) === String(selectedCardId)) || wallet[0] || null;
}

function paintWalletButton() {
  const button = document.getElementById("open-cards");
  const hint = document.getElementById("wallet-open-hint");
  const brand = document.getElementById("wallet-open-brand");
  const digits = document.getElementById("wallet-open-digits");
  if (!button) return;
  button.classList.remove("has-card", "brand-visa", "brand-mastercard", "brand-elo", "brand-amex");
  const card = wallet[0];
  if (!card) {
    if (hint) hint.textContent = "Limite, fatura e extrato";
    if (brand) brand.textContent = "";
    if (digits) digits.textContent = "";
    return;
  }
  button.classList.add("has-card", `brand-${card.brand}`);
  if (hint) hint.textContent = wallet.length > 1 ? `${cardName(card)} · e mais ${wallet.length - 1}` : cardName(card);
  if (brand) brand.textContent = CARD_BRANDS[card.brand] || "";
  if (digits) digits.textContent = `•••• ${card.last4}`;
}

function chargeSum(charges, paid) {
  return charges.filter((charge) => Boolean(charge.paid_at) === paid).reduce((sum, charge) => sum + Number(charge.amount || 0), 0);
}

function cardInvoices(card) {
  return debts.filter((debt) => debt.kind === "credit_card" && String(debt.card_id || "") === String(card.id) && !debt.paid_at);
}

function cardDebtList(card) {
  const linked = debts.filter((debt) => debt.kind === "credit_card" && String(debt.card_id || "") === String(card.id));
  if (linked.length) return linked;
  const issuer = String(card.issuer || "").toLowerCase();
  const unlinked = debts.filter((debt) => debt.kind === "credit_card" && !debt.card_id);
  const named = unlinked.filter((debt) => issuer && String(debt.name || "").toLowerCase().includes(issuer));
  if (named.length) return named;
  return unlinked.length === 1 ? unlinked : [];
}

function invoiceIsFuture(debt) {
  const due = String(debt.due_date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due.slice(0, 7) > today().slice(0, 7);
}

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

function applyWalletSnapshot(payload) {
  if (!payload || !Array.isArray(payload.cards) || !Array.isArray(payload.debts)) return false;
  wallet = payload.cards;
  debts = payload.debts;
  if (!wallet.some((card) => String(card.id) === String(selectedCardId))) selectedCardId = wallet[0]?.id ?? null;
  fillImportCards();
  syncDebtCardField();
  renderDebts();
  return true;
}

async function reloadWallet() {
  try {
    const [cards, nextDebts] = await Promise.all([api("GET", "/cards"), api("GET", "/debts")]);
    applyWalletSnapshot({ cards, debts: nextDebts });
  } catch (err) {
    toast(err.message, "error");
  }
}

function bumpInvoiceLocal(card, delta) {
  const value = roundMoney(delta);
  if (!card || !value) return;
  const open = cardDebtList(card)
    .filter((debt) => !debt.paid_at)
    .sort((a, b) => String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")));
  if (value < 0) {
    let left = -value;
    for (const debt of open) {
      if (left <= 0.009) break;
      const current = roundMoney(debt.amount);
      const take = Math.min(current, left);
      const next = roundMoney(current - take);
      left = roundMoney(left - take);
      if (next <= 0.009) debt.paid_at = debt.paid_at || new Date().toISOString();
      else debt.amount = next;
    }
    return;
  }
  const statement = open.find((debt) => !invoiceIsFuture(debt)) || open[0];
  if (statement) {
    statement.amount = roundMoney(Number(statement.amount) + value);
    statement.paid_at = null;
    if (!statement.card_id) statement.card_id = card.id;
  }
}

async function syncWallet(result) {
  if (applyWalletSnapshot(result)) return;
  if (!previewMode) await reloadWallet();
}

async function saveInvoice(debt, amount, paid) {
  await api("PUT", `/debts/${debt.id}`, debtPayloadFrom({ ...debt, amount }, paid));
}

async function applyChargeToInvoices(card, amount, paying) {
  const value = roundMoney(amount);
  if (!card || !(value > 0)) return false;
  const open = cardDebtList(card)
    .filter((debt) => !debt.paid_at)
    .sort((a, b) => String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")));
  if (paying) {
    let left = value;
    let changed = false;
    for (const debt of open) {
      if (left <= 0.009) break;
      const current = roundMoney(debt.amount);
      const take = Math.min(current, left);
      if (take <= 0.009) continue;
      const next = roundMoney(current - take);
      left = roundMoney(left - take);
      if (next <= 0.009) await saveInvoice(debt, current, true);
      else await saveInvoice(debt, next, false);
      debt.amount = next <= 0.009 ? current : next;
      debt.paid_at = next <= 0.009 ? debt.paid_at || new Date().toISOString() : null;
      changed = true;
    }
    return changed;
  }
  const statement = open.find((debt) => !invoiceIsFuture(debt));
  if (statement) {
    const next = roundMoney(Number(statement.amount) + value);
    await saveInvoice(statement, next, false);
    statement.amount = next;
    return true;
  }
  const paid = cardDebtList(card)
    .filter((debt) => debt.paid_at && !invoiceIsFuture(debt))
    .sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
  if (paid[0]) {
    await saveInvoice(paid[0], value, false);
    paid[0].amount = value;
    paid[0].paid_at = null;
    return true;
  }
  if (open[0]) {
    const next = roundMoney(Number(open[0].amount) + value);
    await saveInvoice(open[0], next, false);
    open[0].amount = next;
    return true;
  }
  const month = today().slice(0, 7);
  const created = await api("POST", "/debts", {
    name: `Fatura ${card.issuer} ${month.slice(5)}/${month.slice(0, 4)}`,
    kind: "credit_card",
    amount: value,
    due_date: "",
    notes: "Fatura do cartão",
    paid: false,
    card_id: card.id,
  });
  debts.unshift(created);
  return true;
}

function cardLimitUse(card) {
  const openCharges = chargeSum(card.charges || [], false);
  const invoices = cardInvoices(card)
    .slice()
    .sort((a, b) => String(a.due_date || "").localeCompare(String(b.due_date || "")));
  let covered = openCharges;
  let extra = 0;
  invoices.forEach((debt) => {
    const amount = Number(debt.amount) || 0;
    const taken = Math.min(covered, amount);
    covered -= taken;
    extra += amount - taken;
  });
  return {
    used: Math.round((openCharges + extra) * 100) / 100,
    invoices,
    uncovered: Math.round(Math.max(0, covered) * 100) / 100,
  };
}

function invoiceRow(debt) {
  const row = document.createElement("article");
  row.className = "charge-row invoice-row";
  const name = document.createElement("div");
  name.className = "charge-name";
  name.textContent = debt.name;
  const meta = document.createElement("div");
  meta.className = "charge-meta";
  const when = debt.due_date ? formatDate(String(debt.due_date).slice(0, 10)) : "Sem vencimento";
  const bucket = debtBucket(debt);
  const where = bucket === "next" ? "Mês que vem" : bucket === "late" ? "Atrasada" : bucket === "soon" ? "Este mês" : "";
  meta.textContent = [when, where, debt.notes].filter(Boolean).join(" · ");
  const amount = document.createElement("div");
  amount.className = "charge-amount";
  amount.textContent = money(debt.amount);
  const actions = document.createElement("div");
  actions.className = "charge-actions";
  const pay = document.createElement("button");
  pay.type = "button";
  pay.className = "pay-btn";
  pay.textContent = "Paguei";
  pay.addEventListener("click", () => setDebtPaid(debt, true));
  actions.append(pay);
  row.append(name, amount, meta, actions);
  return row;
}

function chargeRow(card, charge) {
  const row = document.createElement("article");
  row.className = "charge-row";
  const name = document.createElement("div");
  name.className = "charge-name";
  name.textContent = charge.description;
  const meta = document.createElement("div");
  meta.className = "charge-meta";
  meta.textContent = formatDate(String(charge.spent_at).slice(0, 10));
  const amount = document.createElement("div");
  amount.className = "charge-amount";
  amount.textContent = money(charge.amount);
  const actions = document.createElement("div");
  actions.className = "charge-actions";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = charge.paid_at ? "btn secondary" : "pay-btn";
  toggle.textContent = charge.paid_at ? "Reabrir" : "Paguei";
  toggle.addEventListener("click", () => setChargePaid(card, charge, !charge.paid_at));
  const more = document.createElement("details");
  more.className = "charge-more";
  const summary = document.createElement("summary");
  summary.textContent = "Mais";
  summary.setAttribute("aria-label", "Mais ações");
  const menu = document.createElement("div");
  menu.className = "charge-more-menu";
  const edit = document.createElement("button");
  edit.type = "button";
  edit.textContent = "Editar";
  edit.addEventListener("click", () => {
    more.removeAttribute("open");
    startEditCharge(card, charge);
  });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Excluir";
  remove.addEventListener("click", () => {
    more.removeAttribute("open");
    removeCharge(card, charge);
  });
  menu.append(edit, remove);
  more.append(summary, menu);
  actions.append(toggle, more);
  row.append(name, amount, meta, actions);
  return row;
}

function renderCardsView() {
  paintWalletButton();
  const card = selectedCard();
  selectedCardId = card?.id ?? null;
  const empty = document.getElementById("card-empty");
  const panel = document.getElementById("card-panel");
  const host = document.getElementById("plastic-host");
  const switcher = document.getElementById("card-switch");
  if (empty) empty.hidden = wallet.length > 0;
  if (panel) panel.hidden = !card;
  if (!host || !switcher) return;
  switcher.hidden = wallet.length < 2;
  switcher.replaceChildren(...wallet.map((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.id === card?.id ? "is-on" : "";
    btn.textContent = `${cardName(item)} •••• ${item.last4}`;
    btn.addEventListener("click", () => {
      selectedCardId = item.id;
      resetChargeForm();
      renderCardsView();
    });
    return btn;
  }));
  host.replaceChildren();
  const edit = document.getElementById("card-edit");
  if (edit) edit.hidden = !card;
  if (!card) return;
  const plastic = document.createElement("article");
  plastic.className = `plastic brand-${card.brand}`;
  const tone = cardTone(card);
  plastic.style.background = `linear-gradient(145deg, ${tone}, ${shadeHex(tone, 0.45)})`;
  const top = document.createElement("div");
  top.className = "plastic-top";
  const issuer = document.createElement("span");
  issuer.className = "plastic-issuer";
  issuer.textContent = card.issuer;
  if (card.nickname) {
    const nick = document.createElement("small");
    nick.className = "plastic-nickname";
    nick.textContent = card.nickname;
    issuer.append(nick);
  }
  const brand = document.createElement("span");
  brand.className = "plastic-brand";
  brand.textContent = CARD_BRANDS[card.brand] || card.brand;
  top.append(issuer, brand);
  const chip = document.createElement("span");
  chip.className = "plastic-chip";
  chip.setAttribute("aria-hidden", "true");
  const digits = document.createElement("p");
  digits.className = "plastic-digits";
  digits.textContent = `•••• ${card.last4}`;
  const foot = document.createElement("div");
  foot.className = "plastic-foot";
  const footBrand = document.createElement("span");
  footBrand.textContent = "Crédito";
  const footLimit = document.createElement("span");
  footLimit.textContent = money(card.credit_limit);
  foot.append(footBrand, footLimit);
  plastic.append(top, chip, digits, foot);
  host.appendChild(plastic);

  const charges = card.charges || [];
  const open = charges.filter((item) => !item.paid_at);
  const paid = charges.filter((item) => item.paid_at);
  const usage = cardLimitUse(card);
  const openSum = usage.used;
  const limit = Number(card.credit_limit) || 0;
  const free = Math.max(0, limit - openSum);
  const usedPct = limit ? Math.min(100, (openSum / limit) * 100) : 0;
  const limitCard = document.querySelector(".limit-card");
  if (limitCard) limitCard.classList.toggle("is-over", openSum > limit);
  const fill = document.getElementById("limit-fill");
  if (fill) fill.style.width = `${usedPct}%`;
  const total = document.getElementById("limit-total");
  if (total) total.textContent = money(limit);
  const used = document.getElementById("limit-used");
  if (used) used.textContent = `Fatura ${money(openSum)}`;
  const freeEl = document.getElementById("limit-free");
  if (freeEl) freeEl.textContent = openSum > limit ? "Acima do limite" : `Livre ${money(free)}`;
  const invoiceRows = usage.invoices.map((debt) => invoiceRow(debt));
  if (usage.uncovered > 0.009) {
    const pending = document.createElement("article");
    pending.className = "charge-row invoice-row";
    const name = document.createElement("div");
    name.className = "charge-name";
    name.textContent = "Extrato ainda sem fatura";
    const meta = document.createElement("div");
    meta.className = "charge-meta";
    meta.textContent = "Também entra no limite";
    const amount = document.createElement("div");
    amount.className = "charge-amount";
    amount.textContent = money(usage.uncovered);
    pending.append(name, amount, meta);
    invoiceRows.push(pending);
  }
  document.getElementById("invoice-list")?.replaceChildren(...invoiceRows);
  const invoiceEmpty = document.getElementById("invoice-empty");
  if (invoiceEmpty) invoiceEmpty.hidden = invoiceRows.length > 0;
  open.sort((a, b) => txRank(b) - txRank(a) || String(b.spent_at).localeCompare(String(a.spent_at)));
  paid.sort((a, b) => txRank(b) - txRank(a) || String(b.paid_at).localeCompare(String(a.paid_at)));
  document.getElementById("charge-open")?.replaceChildren(...open.map((item) => chargeRow(card, item)));
  document.getElementById("charge-paid")?.replaceChildren(...paid.map((item) => chargeRow(card, item)));
  const openEmpty = document.getElementById("charge-open-empty");
  const paidEmpty = document.getElementById("charge-paid-empty");
  if (openEmpty) openEmpty.hidden = open.length > 0;
  if (paidEmpty) paidEmpty.hidden = paid.length > 0;
}

async function loadCards() {
  try {
    wallet = await api("GET", "/cards");
  } catch {
    wallet = [];
  }
  if (!wallet.some((card) => card.id === selectedCardId)) selectedCardId = wallet[0]?.id ?? null;
  fillImportCards();
  renderCardsView();
  syncDebtCardField();
  if (debts.length) renderDebts();
}

async function setChargePaid(card, charge, paid) {
  const previous = charge.paid_at;
  charge.paid_at = paid ? previous || new Date().toISOString() : null;
  bumpInvoiceLocal(card, paid ? -Number(charge.amount) : Number(charge.amount));
  renderDebts();
  toast(paid ? "Pago e a fatura diminuiu" : "Voltou para a fatura");
  try {
    const result = await api("PUT", `/cards/${card.id}/charges/${charge.id}`, {
      description: charge.description,
      amount: Number(charge.amount),
      spent_at: String(charge.spent_at).slice(0, 10),
      paid,
    });
    await syncWallet(result);
  } catch (err) {
    charge.paid_at = previous;
    toast(err.message, "error");
    await reloadWallet();
  }
}

async function removeCharge(card, charge) {
  const unpaid = !charge.paid_at;
  const list = card.charges || [];
  const index = list.indexOf(charge);
  if (index >= 0) list.splice(index, 1);
  if (unpaid) bumpInvoiceLocal(card, -Number(charge.amount));
  renderDebts();
  toast(`"${charge.description}" excluído`);
  try {
    const result = await api("DELETE", `/cards/${card.id}/charges/${charge.id}`);
    await syncWallet(result);
  } catch (err) {
    if (index >= 0) list.splice(index, 0, charge);
    toast(err.message, "error");
    await reloadWallet();
  }
}

function bindCards() {
  document.querySelectorAll('[data-open-form="card-form"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      editingCardId = null;
      document.getElementById("card-form")?.reset();
      setCardBrand("visa");
      setCardColor("#820ad1");
      const submit = document.getElementById("card-submit");
      if (submit) submit.textContent = "Salvar cartão";
    });
  });
  document.querySelectorAll("#card-form [data-brand]").forEach((btn) => {
    btn.addEventListener("click", () => setCardBrand(btn.dataset.brand));
  });
  document.querySelectorAll("#card-form [data-color]").forEach((btn) => {
    btn.addEventListener("click", () => setCardColor(btn.dataset.color));
  });
  document.getElementById("card-color-custom")?.addEventListener("input", (event) => setCardColor(event.target.value));
  document.querySelector('[data-open-form="charge-form"]')?.addEventListener("click", () => {
    editingCharge = null;
    document.getElementById("charge-form")?.reset();
    setChargePaidFlag(false);
    const date = document.getElementById("charge-date");
    if (date) date.value = today();
    const submit = document.getElementById("charge-submit");
    if (submit) submit.textContent = "Adicionar";
  });
  document.querySelectorAll("#charge-form [data-charge-paid]").forEach((btn) => {
    btn.addEventListener("click", () => setChargePaidFlag(btn.dataset.chargePaid === "1"));
  });
  document.getElementById("card-cancel")?.addEventListener("click", resetCardForm);
  document.getElementById("charge-cancel")?.addEventListener("click", resetChargeForm);
  document.getElementById("card-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const issuer = document.getElementById("card-issuer").value.trim();
    const last4 = document.getElementById("card-last4").value.replace(/\D/g, "");
    const creditLimit = parseAmount(document.getElementById("card-limit").value);
    if (!issuer) return toast("Informe a empresa do cartão", "error");
    if (!/^\d{4}$/.test(last4)) return toast("Use os 4 últimos números", "error");
    if (Number.isNaN(creditLimit)) return toast("Informe o limite", "error");
    const submit = document.getElementById("card-submit");
    if (submit) submit.disabled = true;
    const payload = {
      issuer,
      brand: document.getElementById("card-brand").value,
      last4,
      credit_limit: creditLimit,
      color: document.getElementById("card-color").value,
      nickname: document.getElementById("card-nickname").value.trim(),
    };
    try {
      if (editingCardId) {
        await api("PUT", `/cards/${editingCardId}`, payload);
        selectedCardId = editingCardId;
        resetCardForm();
        await loadCards();
        toast("Cartão atualizado");
      } else {
        const created = await api("POST", "/cards", payload);
        selectedCardId = created.id;
        resetCardForm();
        await loadCards();
        toast("Cartão adicionado");
      }
    } catch (err) {
      toast(err.message, "error");
    } finally {
      if (submit) submit.disabled = false;
    }
  });
  document.getElementById("charge-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const card = selectedCard();
    if (!card) return;
    const description = document.getElementById("charge-description").value.trim();
    const amount = parseAmount(document.getElementById("charge-amount").value);
    const spentAt = document.getElementById("charge-date").value || today();
    if (!description) return toast("Informe a descrição", "error");
    if (Number.isNaN(amount)) return toast("Valor inválido. Use por exemplo 49,90", "error");
    try {
      const alreadyPaid = document.getElementById("charge-paid-flag").value === "1";
      const current = editingCharge;
      if (current) {
        const wasUnpaid = !current.paid_at;
        const prev = { ...current };
        if (wasUnpaid) bumpInvoiceLocal(card, -Number(current.amount));
        Object.assign(current, { description, amount, spent_at: spentAt, paid_at: alreadyPaid ? current.paid_at || new Date().toISOString() : null });
        if (!alreadyPaid) bumpInvoiceLocal(card, amount);
        resetChargeForm();
        renderDebts();
        toast("Lançamento atualizado");
        const result = await api("PUT", `/cards/${card.id}/charges/${prev.id}`, {
          description,
          amount,
          spent_at: spentAt,
          paid: alreadyPaid,
        });
        await syncWallet(result);
      } else {
        const temp = {
          id: `tmp-${Date.now()}`,
          card_id: card.id,
          description,
          amount,
          spent_at: spentAt,
          paid_at: alreadyPaid ? new Date().toISOString() : null,
        };
        card.charges = card.charges || [];
        card.charges.unshift(temp);
        if (!alreadyPaid) bumpInvoiceLocal(card, amount);
        resetChargeForm();
        renderDebts();
        toast(alreadyPaid ? "Lançado como pago" : "Lançado e a fatura aumentou");
        const result = await api("POST", `/cards/${card.id}/charges`, {
          description,
          amount,
          spent_at: spentAt,
          paid: alreadyPaid,
        });
        await syncWallet(result);
      }
    } catch (err) {
      toast(err.message, "error");
      await reloadWallet();
    }
  });
  document.getElementById("card-edit")?.addEventListener("click", () => {
    const card = selectedCard();
    if (card) startEditCard(card);
  });
  document.getElementById("card-remove")?.addEventListener("click", async () => {
    const card = selectedCard();
    if (!card) return;
    const ok = await askDialog({
      title: "Excluir cartão?",
      text: `Apagar o ${card.issuer} final ${card.last4} e o extrato dele?`,
      okLabel: "Excluir",
      cancelLabel: "Cancelar",
    });
    if (ok !== true) return;
    try {
      await api("DELETE", `/cards/${card.id}`);
      selectedCardId = null;
      await loadCards();
      toast("Cartão excluído");
    } catch (err) {
      toast(err.message, "error");
    }
  });
}

let bootDone = false;
function revealApp() {
  if (bootDone) return;
  bootDone = true;
  document.documentElement.classList.remove("booting");
  document.documentElement.classList.add("ready");
  const screen = document.getElementById("boot-screen");
  if (screen) screen.setAttribute("aria-busy", "false");
}
setTimeout(revealApp, 12000);

window.addEventListener("pageshow", (event) => {
  if (previewMode || !event.persisted) return;
  document.documentElement.classList.add("booting");
  api("GET", "/me")
    .then((me) => {
      userId = me?.id || "anon";
      avatarKey = `bg-avatar:${userId}`;
      setAccount(me || {});
      revealApp();
    })
    .catch(() => {
      window.location.replace("login.html");
    });
});

(async function init() {
  if (!previewMode) {
    try {
      const me = await api("GET", "/me");
      userId = me?.id || "anon";
      avatarKey = `bg-avatar:${userId}`;
      rememberAvatar(me?.avatar || "");
      setAccount(me || {});
    } catch {
      window.location.replace("login.html");
      return;
    }
  }
  if (monthFilter && !monthFilter.value) monthFilter.value = today().slice(0, 7);
  fillIncomeDays();
  enhanceControls();
  buildChartPrefs();
  applyChartPrefs();
  bindEntryForms();
  bindNavigation();
  bindDebts();
  bindLoans();
  bindSubscriptions();
  bindPaidFolds();
  bindSavings();
  bindCards();
  bindTelegram();
  bindAdvisor();
  bindIncomes();
  bindOnboard();
  const start = viewFromHash();
  if (start !== "home") showView(start, false);
  if (previewMode) allTransactions = demoTransactions();
  if (!document.getElementById("view-home")?.hidden) renderDashboard();
  try {
    await Promise.all([
      loadCategories(),
      loadSettings(),
      loadTransactions(),
      loadDebts(),
      loadLoans(),
      loadSubscriptions(),
      loadSavings(),
      loadCards(),
      loadIncomes(),
    ]);
  } catch (err) {
    toast(err.message || "Não foi possível carregar o painel", "error");
  }
  revealApp();
  await maybeOnboard();
})();
