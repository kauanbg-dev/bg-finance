/* ---------- tabela e resumo ---------- */

function matchesFilters(t, { month, type, cat, q }) {
  const date = txDate(t);
  if (month && !date.startsWith(month)) return false;
  if (type && t.type !== type) return false;
  if (cat && inferCategory(t) !== cat) return false;
  if (q && !String(t.description).toLowerCase().includes(q)) return false;
  return true;
}

function currentFilters() {
  return {
    month: monthFilter?.value || "",
    type: typeFilter?.value || "",
    cat: categoryFilter?.value || "",
    q: (searchFilter?.value || "").trim().toLowerCase(),
  };
}

function filteredRows() {
  const filters = currentFilters();
  return allTransactions.filter((t) => matchesFilters(t, filters));
}

function refreshCatFilter() {
  const current = categoryFilter.value;
  const cats = [...new Set(allTransactions.map(inferCategory))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  categoryFilter.innerHTML =
    `<option value="">Todas</option>` + cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  if (cats.includes(current)) categoryFilter.value = current;
}

function emptyRow(message) {
  tbody.innerHTML = `<tr class="empty-row"><td colspan="6"><div class="empty-state">${ICON.inbox}<span>${message}</span></div></td></tr>`;
}

function txRank(t) {
  const pos = Number(t.position);
  return Number.isFinite(pos) && pos !== 0 ? pos : Number(t.id) || 0;
}

function placeLocal(list, id, beforeId, copyDate, dateKey = "date", dateValue = null) {
  const from = list.findIndex((item) => String(item.id) === String(id));
  if (from < 0) return false;
  const moved = list[from];
  const prevDate = dateKey ? String(moved[dateKey] || "").slice(0, 10) : "";
  let to = beforeId == null || beforeId === "" ? list.length : list.findIndex((item) => String(item.id) === String(beforeId));
  if (to < 0) to = list.length;
  const sameSlot = to === from || to === from + 1;
  if (!sameSlot) {
    list.splice(from, 1);
    if (from < to) to -= 1;
    list.splice(to, 0, moved);
  }
  const idx = list.indexOf(moved);
  const neighbor = list[idx + 1] || list[idx - 1];
  const nextDate = dateValue || (copyDate && neighbor ? neighbor[dateKey] : null);
  if (nextDate) moved[dateKey] = nextDate;
  if (sameSlot && String(moved[dateKey] || "").slice(0, 10) === prevDate) return false;
  list.forEach((item, index) => {
    item.position = (list.length - index) * 1000;
  });
  return true;
}

function dragHandle(label) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "drag-handle";
  btn.title = "Arraste para outro dia";
  btn.setAttribute("aria-label", label || "Arrastar");
  btn.innerHTML = ICON.grip;
  return btn;
}

let dropLineEl = null;

function visibleDragNodes(kind, skip) {
  return [...document.querySelectorAll(`[data-drag="${kind}"]`)]
    .filter((node) => node !== skip && node.getClientRects().length > 0)
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
}

function dropLine() {
  if (!dropLineEl) {
    dropLineEl = document.createElement("div");
    dropLineEl.className = "drop-line";
    dropLineEl.innerHTML = '<span class="drop-line-mark"></span><span class="drop-line-label"></span>';
    document.body.appendChild(dropLineEl);
  }
  return dropLineEl;
}

function hideDropLine() {
  dropLineEl?.classList.remove("is-on");
  document.querySelectorAll(".is-drop-target").forEach((node) => node.classList.remove("is-drop-target"));
}

function dropDayLabel(iso) {
  if (!iso) return "Soltar aqui";
  const parts = dayParts(iso);
  if (parts.label === "Hoje") return "Mover para hoje";
  if (parts.label === "Ontem") return "Mover para ontem";
  return `Mover para ${parts.label.toLowerCase()} ${parts.num}`;
}

function hitDayCard(y) {
  const cards = [...document.querySelectorAll(".day-card")].filter((card) => card.getClientRects().length);
  for (const card of cards) {
    const box = card.getBoundingClientRect();
    if (y >= box.top - 12 && y <= box.bottom + 12) return card;
  }
  let best = null;
  let bestDist = 72;
  for (const card of cards) {
    const box = card.getBoundingClientRect();
    const dist = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
    if (dist < bestDist) {
      bestDist = dist;
      best = card;
    }
  }
  return best;
}

function paintDropLine(anchor, atTop, labelText) {
  const line = dropLine();
  if (!anchor) {
    hideDropLine();
    return;
  }
  const box = anchor.getBoundingClientRect();
  const inset = Math.min(16, Math.max(8, box.width * 0.04));
  line.style.top = `${(atTop ? box.top : box.bottom) - 1}px`;
  line.style.left = `${box.left + inset}px`;
  line.style.width = `${Math.max(box.width - inset * 2, 48)}px`;
  const label = line.querySelector(".drop-line-label");
  if (label) label.textContent = labelText || "Soltar aqui";
  line.classList.toggle("has-label", Boolean(labelText));
  line.classList.add("is-on");
}

function planDrop(kind, skip, y) {
  hideDropLine();
  if (kind === "tx-card" || kind === "tx-row") {
    const card = hitDayCard(y);
    if (card) {
      card.classList.add("is-drop-target");
      const day = card.dataset.day || "";
      const items = [...card.querySelectorAll(`[data-drag="${kind}"]`)].filter((node) => node !== skip && node.getClientRects().length);
      let beforeEl = null;
      for (const node of items) {
        const box = node.getBoundingClientRect();
        if (y < box.top + box.height / 2) {
          beforeEl = node;
          break;
        }
      }
      let beforeId = beforeEl ? beforeEl.dataset.id : null;
      if (!beforeId) {
        const cards = [...document.querySelectorAll(".day-card")];
        const next = cards[cards.indexOf(card) + 1];
        const first = [...(next?.querySelectorAll(`[data-drag="${kind}"]`) || [])].find((node) => node !== skip);
        beforeId = first ? first.dataset.id : null;
      }
      paintDropLine(beforeEl || items[items.length - 1] || card, Boolean(beforeEl || !items.length), dropDayLabel(day));
      return { beforeId, date: day };
    }
  }
  const nodes = visibleDragNodes(kind, skip);
  if (!nodes.length) return { beforeId: null, date: "" };
  let beforeEl = null;
  for (const node of nodes) {
    const box = node.getBoundingClientRect();
    if (y < box.top + box.height / 2) {
      beforeEl = node;
      break;
    }
  }
  const anchor = beforeEl || nodes[nodes.length - 1];
  const day = (beforeEl || anchor).dataset.day || "";
  ((beforeEl || anchor).closest?.(".day-card") || beforeEl || anchor).classList.add("is-drop-target");
  paintDropLine(anchor, Boolean(beforeEl), dropDayLabel(day));
  return { beforeId: beforeEl ? beforeEl.dataset.id : null, date: day };
}

function beforeIdAt(kind, skip, y) {
  const plan = planDrop(kind, skip, y);
  blockDrag.plan = plan;
  return plan?.beforeId ?? null;
}

const blockDrag = {
  press: 0,
  pointerId: null,
  startX: 0,
  startY: 0,
  lastY: 0,
  dragging: false,
  didMove: false,
  ghost: null,
  el: null,
  kind: "",
  onDrop: null,
  plan: null,
};

function stopBlockDrag() {
  clearTimeout(blockDrag.press);
  blockDrag.press = 0;
  blockDrag.pointerId = null;
  blockDrag.dragging = false;
  blockDrag.el?.classList.remove("is-dragging");
  document.body.classList.remove("is-block-dragging");
  blockDrag.ghost?.remove();
  blockDrag.ghost = null;
  blockDrag.el = null;
  blockDrag.onDrop = null;
  blockDrag.plan = null;
  hideDropLine();
}

function liftBlockDrag(event) {
  const el = blockDrag.el;
  if (!el) return;
  blockDrag.dragging = true;
  blockDrag.didMove = false;
  blockDrag.lastY = event.clientY;
  el.classList.add("is-dragging");
  document.body.classList.add("is-block-dragging");
  try {
    el.setPointerCapture(event.pointerId);
  } catch (_) {
    /* ignore */
  }
  const ghost = document.createElement("div");
  ghost.className = "drag-ghost";
  const desc = (el.querySelector(".day-item-desc, .desc-cell")?.textContent || "").trim();
  const amt = (el.querySelector(".day-item-amt, td.amount")?.textContent || "").trim();
  const title = document.createElement("span");
  title.className = "drag-ghost-desc";
  title.textContent = desc || "Lançamento";
  ghost.appendChild(title);
  if (amt) {
    const value = document.createElement("span");
    value.className = "drag-ghost-amt";
    value.textContent = amt;
    ghost.appendChild(value);
  }
  ghost.style.width = `${Math.min(el.getBoundingClientRect().width, 340)}px`;
  document.body.appendChild(ghost);
  ghost.style.left = `${event.clientX - 40}px`;
  ghost.style.top = `${event.clientY - 22}px`;
  blockDrag.ghost = ghost;
  beforeIdAt(blockDrag.kind, el, event.clientY);
}

document.addEventListener("pointermove", (event) => {
  if (event.pointerId !== blockDrag.pointerId) return;
  blockDrag.lastY = event.clientY;
  if (!blockDrag.dragging) {
    if (Math.abs(event.clientX - blockDrag.startX) > 8 || Math.abs(event.clientY - blockDrag.startY) > 8) {
      clearTimeout(blockDrag.press);
      blockDrag.press = 0;
    }
    return;
  }
  event.preventDefault();
  if (Math.abs(event.clientX - blockDrag.startX) > 6 || Math.abs(event.clientY - blockDrag.startY) > 6) blockDrag.didMove = true;
  if (blockDrag.ghost) {
    blockDrag.ghost.style.left = `${event.clientX - 40}px`;
    blockDrag.ghost.style.top = `${event.clientY - 22}px`;
  }
  if (event.clientY < 72) window.scrollBy(0, -18);
  else if (event.clientY > window.innerHeight - 88) window.scrollBy(0, 18);
  beforeIdAt(blockDrag.kind, blockDrag.el, event.clientY);
}, { passive: false });

document.addEventListener("pointerup", (event) => {
  if (blockDrag.pointerId == null || event.pointerId !== blockDrag.pointerId) return;
  const el = blockDrag.el;
  const onDrop = blockDrag.onDrop;
  const kind = blockDrag.kind;
  const y = event.clientY || blockDrag.lastY;
  const plan = blockDrag.dragging ? planDrop(kind, el, y) : null;
  const changedDay = Boolean(plan?.date && el?.dataset.day && plan.date !== el.dataset.day);
  const dropped = blockDrag.dragging && (blockDrag.didMove || changedDay);
  stopBlockDrag();
  if (!dropped || !onDrop) return;
  if (el) el.dataset.dragged = "1";
  onDrop(plan);
});
document.addEventListener("pointercancel", (event) => {
  if (event.pointerId === blockDrag.pointerId) stopBlockDrag();
});

function bindBlockDrag(el, kind, onDrop) {
  el.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (event.target.closest("a, input, select, textarea, summary, .pay-btn, .action-btn, .btn, .charge-more, .piggy-open")) return;
    blockDrag.el = el;
    blockDrag.kind = kind;
    blockDrag.onDrop = onDrop;
    blockDrag.startX = event.clientX;
    blockDrag.startY = event.clientY;
    blockDrag.lastY = event.clientY;
    blockDrag.pointerId = event.pointerId;
    blockDrag.didMove = false;
    if (event.target.closest(".drag-handle")) liftBlockDrag(event);
    else blockDrag.press = window.setTimeout(() => liftBlockDrag(event), 320);
  });
  el.addEventListener("click", (event) => {
    if (el.dataset.dragged === "1") {
      event.preventDefault();
      event.stopPropagation();
      delete el.dataset.dragged;
    }
  }, true);
}

function sortTxList(rows) {
  return [...rows].sort((a, b) => {
    let va = a[sortKey];
    let vb = b[sortKey];
    if (sortKey === "date") {
      va = txDate(a);
      vb = txDate(b);
      if (va === vb) {
        const ra = txRank(a);
        const rb = txRank(b);
        if (ra !== rb) return sortDir === "asc" ? ra - rb : rb - ra;
        return Number(b.id) - Number(a.id);
      }
    }
    if (sortKey === "category") {
      va = inferCategory(a);
      vb = inferCategory(b);
    }
    if (sortKey === "amount") {
      va = Number(a.amount);
      vb = Number(b.amount);
    }
    if (typeof va === "string") va = va.toLowerCase();
    if (typeof vb === "string") vb = vb.toLowerCase();
    if (va < vb) return sortDir === "asc" ? -1 : 1;
    if (va > vb) return sortDir === "asc" ? 1 : -1;
    return 0;
  });
}

function renderTable(rows) {
  const sorted = sortTxList(rows);

  document.querySelectorAll(".sheet thead th[data-sort]").forEach((th) => {
    th.classList.toggle("sorted", th.dataset.sort === sortKey);
    th.classList.toggle("asc", th.dataset.sort === sortKey && sortDir === "asc");
  });
  const sortValue = `${sortKey}:${sortDir}`;
  if (mobileSort && mobileSort.value !== sortValue && [...mobileSort.options].some((o) => o.value === sortValue)) {
    mobileSort.value = sortValue;
    mobileSort.dispatchEvent(new CustomEvent("change", { detail: "sync" }));
  }

  txCount.textContent = `${sorted.length} registro${sorted.length === 1 ? "" : "s"}`;
  const heading = document.getElementById("tx-heading");
  const month = monthFilter?.value || "";
  if (heading) {
    heading.textContent = month
      ? `Lançamentos · ${MONTHS_LONG[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`
      : "Lançamentos";
  }
  if (!sorted.length) showMoreBtn.classList.add("hidden");
  if (loading) return emptyRow("Carregando lançamentos…");
  if (!allTransactions.length) return emptyRow("Nenhum lançamento ainda. Adicione o primeiro acima.");
  if (!sorted.length) {
    if (month) return emptyRow(`Nenhum lançamento em ${MONTHS_FULL[Number(month.slice(5)) - 1]} de ${month.slice(0, 4)}.`);
    return emptyRow("Nada encontrado com esses filtros.");
  }

  tbody.innerHTML = "";
  const shown = sortKey === "date" ? renderDays(sorted, month) : renderFlat(sorted);
  const remaining = sorted.length - shown;
  showMoreBtn.classList.toggle("hidden", remaining <= 0);
  showMoreBtn.textContent = `Mostrar mais · ${remaining} restante${remaining === 1 ? "" : "s"}`;
}

const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function dayParts(iso) {
  const [, monthNum, dayNum] = iso.split("-").map(Number);
  const when = new Date(Number(iso.slice(0, 4)), monthNum - 1, dayNum);
  const label = iso === today() ? "Hoje" : iso === shiftDay(today(), -1) ? "Ontem" : WEEKDAYS[when.getDay()];
  return { num: pad(dayNum), label };
}

function appendSpanRow(className, fill) {
  const head = document.createElement("tr");
  head.className = className;
  const cell = document.createElement("td");
  cell.colSpan = 6;
  fill(cell);
  head.appendChild(cell);
  tbody.appendChild(head);
}

function appendDayCard(iso, ordered, sortedList) {
  const parts = dayParts(iso);
  appendSpanRow("day-card-row", (cell) => {
    const card = document.createElement("div");
    card.className = `day-card${ordered.length > 1 ? " multi" : ""}`;
    card.dataset.day = iso;
    const rail = document.createElement("div");
    rail.className = "day-rail";
    const num = document.createElement("span");
    num.className = "day-num";
    num.textContent = parts.num;
    const label = document.createElement("span");
    label.className = "day-label";
    label.textContent = parts.label;
    rail.append(num, label);
    const list = document.createElement("div");
    list.className = "day-items";
    ordered.forEach((t, index) => {
      const line = document.createElement("div");
      line.className = "day-line";
      if (index > 0) line.classList.add("has-edge");
      line.dataset.drag = "tx-card";
      line.dataset.id = String(t.id);
      line.dataset.day = iso;
      line.appendChild(dragHandle(`Arrastar ${t.description}`));
      bindBlockDrag(line, "tx-card", (beforeId) => placeTransaction(t, beforeId));
      const row = document.createElement("button");
      row.type = "button";
      row.className = "day-item";
      const meta = document.createElement("span");
      meta.className = "day-item-meta";
      const desc = document.createElement("span");
      desc.className = "day-item-desc";
      desc.textContent = t.description;
      const chip = document.createElement("span");
      chip.className = "cat-chip day-item-cat";
      const category = inferCategory(t);
      chip.style.setProperty("--c", catColor(category));
      chip.textContent = category;
      meta.append(desc, chip);
      const amt = document.createElement("span");
      amt.className = `day-item-amt ${t.type === "income" ? "income" : "expense"}`;
      amt.textContent = `${t.type === "expense" ? "− " : "+ "}${money(t.amount)}`;
      row.append(meta, amt);
      row.addEventListener("click", () => openEditModal(t));
      const actions = document.createElement("div");
      actions.className = "day-actions";
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "action-btn edit";
      editBtn.title = "Editar";
      editBtn.setAttribute("aria-label", `Editar ${t.description}`);
      editBtn.innerHTML = ICON.edit;
      editBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openEditModal(t);
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "action-btn delete";
      delBtn.title = "Excluir";
      delBtn.setAttribute("aria-label", `Excluir ${t.description}`);
      delBtn.innerHTML = ICON.trash;
      delBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        deleteTx(t);
      });
      actions.append(editBtn, delBtn);
      line.append(row, actions);
      list.appendChild(line);
    });
    card.append(rail, list);
    cell.appendChild(card);
  });
}

function renderDays(sorted, month) {
  const byDay = new Map();
  sorted.forEach((t) => {
    const day = txDate(t);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(t);
  });
  let shown = 0;
  let lastMonth = "";
  for (const [day, items] of byDay) {
    if (shown >= visibleCount) break;
    const rowMonth = day.slice(0, 7);
    if (!month && rowMonth !== lastMonth) {
      lastMonth = rowMonth;
      appendSpanRow("month-row", (cell) => {
        cell.textContent = `${MONTHS_LONG[Number(rowMonth.slice(5)) - 1]} ${rowMonth.slice(0, 4)}`;
      });
    }
    const ordered = items;
    appendDayCard(day, ordered, sorted);
    ordered.forEach((t, index) => {
      const classes = [];
      if (index === 0) classes.push("day-start");
      if (index === ordered.length - 1) classes.push("day-end");
      appendTxRow(t, true, classes, index === 0 ? ordered.length : -1, sorted);
    });
    appendSpanRow("day-gap-row", (cell) => {
      cell.setAttribute("aria-hidden", "true");
    });
    shown += items.length;
  }
  return shown;
}

function renderFlat(sorted) {
  sorted.slice(0, visibleCount).forEach((t) => appendTxRow(t, false, [], 0, sorted));
  return Math.min(sorted.length, visibleCount);
}

async function confirmDayMove(t, toDay) {
  const fromDay = txDate(t);
  if (!toDay || toDay === fromDay) return true;
  const dest = dropDayLabel(toDay).replace(/^Mover para /, "");
  const ok = await askDialog({
    title: "Mudar o dia?",
    text: `Deseja mover “${t.description}” para ${dest}?`,
    okLabel: "Sim, mudar",
    cancelLabel: "Não",
  });
  return ok === true;
}

async function placeTransaction(t, plan) {
  const beforeId = plan && typeof plan === "object" ? plan.beforeId : plan;
  const date = plan && typeof plan === "object" ? plan.date : null;
  const fromDay = txDate(t);
  if (!(await confirmDayMove(t, date))) return;
  if (!placeLocal(sortTxList(allTransactions), t.id, beforeId, true, "date", date || null)) return;
  const toDay = txDate(t);
  renderDashboard();
  if (fromDay !== toDay) toast(dropDayLabel(toDay).replace(/^Mover/, "Movido"));
  try {
    await api("POST", `/transactions/${t.id}/place`, { before_id: beforeId ?? null, date: toDay });
  } catch (err) {
    toast(err.message, "error");
    await loadTransactions();
  }
}

async function moveTransaction(t, dir) {
  const group = sortTxList(filteredRows());
  const index = group.findIndex((item) => String(item.id) === String(t.id));
  const other = dir === "up" ? group[index - 1] : group[index + 1];
  if (index < 0 || !other) return;
  if (!(await confirmDayMove(t, txDate(other)))) return;
  const a = txRank(t);
  const b = txRank(other);
  const dateA = t.date;
  t.date = other.date;
  other.date = dateA;
  t.position = b === a ? b + (dir === "up" ? 1 : -1) : b;
  other.position = a;
  renderDashboard();
  try {
    await api("POST", `/transactions/${t.id}/move`, { dir });
  } catch (err) {
    toast(err.message, "error");
    await loadTransactions();
  }
}

function appendTxRow(t, inDay, classes = [], dateSpan = 0, dayGroup = []) {
    const tr = document.createElement("tr");
    if (inDay) tr.classList.add("in-day");
    classes.forEach((name) => tr.classList.add(name));
    const category = inferCategory(t);
    const dateTd = document.createElement("td");
    dateTd.className = "date-cell";
    const [year, monthNum, dayNum] = txDate(t).split("-");
    const dateShort = document.createElement("span");
    dateShort.className = "date-short";
    const dateFull = document.createElement("span");
    dateFull.className = "date-full";
    dateFull.textContent = `${dayNum}/${monthNum}/${year}`;
    if (inDay) {
      const parts = dayParts(txDate(t));
      dateShort.textContent = parts.num;
      const weekday = document.createElement("span");
      weekday.className = "date-wd";
      weekday.textContent = parts.label;
      dateTd.append(dateShort, weekday);
      if (dateSpan > 1) dateTd.rowSpan = dateSpan;
    } else {
      dateShort.textContent = `${dayNum}/${monthNum}`;
      dateTd.append(dateShort, dateFull);
    }
    if (dateSpan !== -1) tr.appendChild(dateTd);
    const descTd = document.createElement("td");
    descTd.className = "desc-cell";
    descTd.textContent = t.description;
    const catTd = document.createElement("td");
    catTd.className = "cat-cell";
    const chip = document.createElement("span");
    chip.className = "cat-chip";
    chip.style.setProperty("--c", catColor(category));
    chip.textContent = category;
    catTd.appendChild(chip);
    tr.append(descTd, catTd);
    const typeTd = document.createElement("td");
    typeTd.className = "type-cell";
    const tag = document.createElement("span");
    tag.className = `tag ${t.type === "income" ? "income" : "expense"}`;
    tag.textContent = t.type === "income" ? "Receita" : "Despesa";
    typeTd.appendChild(tag);
    tr.appendChild(typeTd);

    const valTd = document.createElement("td");
    valTd.className = `num amount ${t.type}`;
    valTd.textContent = `${t.type === "expense" ? "− " : "+ "}${money(t.amount)}`;
    tr.appendChild(valTd);

    const actTd = document.createElement("td");
    actTd.className = "act-cell";
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "action-btn edit";
    editBtn.title = "Editar";
    editBtn.setAttribute("aria-label", "Editar");
    editBtn.innerHTML = ICON.edit;
    editBtn.addEventListener("click", () => openEditModal(t));
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "action-btn delete";
    delBtn.title = "Excluir";
    delBtn.setAttribute("aria-label", "Excluir");
    delBtn.innerHTML = ICON.trash;
    delBtn.addEventListener("click", () => deleteTx(t));
    actions.append(dragHandle(`Arrastar ${t.description}`), editBtn, delBtn);
    actTd.appendChild(actions);
    tr.appendChild(actTd);
    tr.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      if (!window.matchMedia("(max-width: 719px)").matches) return;
      openEditModal(t);
    });
    tr.dataset.drag = "tx-row";
    tr.dataset.id = String(t.id);
    tr.dataset.day = txDate(t);
    bindBlockDrag(tr, "tx-row", (beforeId) => placeTransaction(t, beforeId));
    tbody.appendChild(tr);
}

document.querySelectorAll(".sheet thead th[data-sort]").forEach((th) => {
  th.addEventListener("click", () => {
    const key = th.dataset.sort;
    if (sortKey === key) sortDir = sortDir === "asc" ? "desc" : "asc";
    else {
      sortKey = key;
      sortDir = key === "amount" || key === "date" ? "desc" : "asc";
    }
    renderDashboard();
  });
});

mobileSort?.addEventListener("change", (e) => {
  if (e.detail === "sync") return;
  [sortKey, sortDir] = mobileSort.value.split(":");
  renderDashboard();
});

function totals(rows) {
  let income = 0;
  let expense = 0;
  rows.forEach((t) => {
    if (t.type === "income") income += Number(t.amount);
    else expense += Number(t.amount);
  });
  return { income, expense };
}

function deltaText(now, before) {
  if (!before) return now ? "Sem dados no mês anterior" : "&nbsp;";
  const pct = ((now - before) / before) * 100;
  const arrow = pct >= 0 ? "▲" : "▼";
  return `${arrow} ${Math.abs(pct).toFixed(0)}% vs mês anterior`;
}

// O saldo principal representa a conta inteira; filtros só alteram a análise do período.
function accountBalance() {
  return allTransactions.reduce((sum, t) => {
    return sum + (t.type === "income" ? Number(t.amount) : -Number(t.amount));
  }, 0);
}

function renderCards(rows, income, expense) {
  const filters = currentFilters();
  const net = income - expense;
  const total = accountBalance();
  const rate = income > 0 ? ((income - expense) / income) * 100 : 0;
  incomeDisplay.textContent = money(income);
  expenseDisplay.textContent = money(expense);
  totalDisplay.textContent = money(total);
  totalDisplay.classList.toggle("negative", total < 0);
  savingsDisplay.textContent = `${rate.toFixed(1).replace(".", ",")}%`;
  rateBarFill.style.width = `${Math.max(0, Math.min(100, rate))}%`;

  if (filters.month) {
    const prevRows = allTransactions.filter((t) => matchesFilters(t, { ...filters, month: shiftMonth(filters.month, -1) }));
    const prev = totals(prevRows);
    incomeHint.innerHTML = deltaText(income, prev.income);
    expenseHint.innerHTML = deltaText(expense, prev.expense);
    incomeHint.className = `card-hint ${income >= prev.income ? "good" : "bad"}`;
    expenseHint.className = `card-hint ${expense <= prev.expense ? "good" : "bad"}`;
  } else {
    const n = rows.filter((t) => t.type === "income").length;
    const m = rows.length - n;
    incomeHint.textContent = `${n} entrada${n === 1 ? "" : "s"}`;
    expenseHint.textContent = `${m} saída${m === 1 ? "" : "s"}`;
    incomeHint.className = expenseHint.className = "card-hint";
  }
  if (filters.month) {
    totalHint.textContent = `${net >= 0 ? "+" : "−"}${money(Math.abs(net))} no mês selecionado`;
    totalHint.className = `card-hint ${net >= 0 ? "good" : "bad"}`;
  } else {
    totalHint.textContent = total >= 0 ? "Você está no positivo" : "Gastos acima das receitas";
    totalHint.className = `card-hint ${total >= 0 ? "good" : "bad"}`;
  }
}
