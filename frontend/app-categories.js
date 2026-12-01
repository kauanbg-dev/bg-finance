/* ---------- categorias ---------- */

function categoriesFor(type) {
  const fromApi = apiCategories.filter((c) => c.type === type);
  const byKey = new Map(fromApi.map((c) => [catKey(c.name), c]));
  const defaults = (type === "income" ? INCOME_CATS : EXPENSE_CATS).filter((name) => name !== "Outros");
  const known = new Set([...defaults, "Outros"].map(catKey));
  const pick = (name) => {
    const found = byKey.get(catKey(name));
    return found ? { ...found, name } : { id: name, name, type };
  };
  const custom = fromApi
    .filter((c) => !known.has(catKey(c.name)))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return [...defaults.map(pick), ...custom, pick("Outros")];
}

function fillCatSelect(select, type, selected) {
  if (!select) return;
  const cats = categoriesFor(type);
  select.innerHTML = cats.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  if (selected == null || selected === "") return;
  const match = cats.find((c) => String(c.id) === String(selected) || c.name === selected);
  if (match) select.value = String(match.id);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function setType(type) {
  typeInput.value = type;
  btnIncome.classList.toggle("active", type === "income");
  btnExpense.classList.toggle("active", type === "expense");
  fillCatSelect(categorySelect, type, categorySelect.selectedOptions[0]?.text);
}

btnIncome?.addEventListener("click", () => setType("income"));
btnExpense?.addEventListener("click", () => setType("expense"));
categorySelect?.addEventListener("change", (e) => {
  if (e.detail !== "auto") categoryTouched = true;
});

descriptionInput?.addEventListener("input", () => {
  if (categoryTouched) return;
  const text = descriptionInput.value;
  const hit = KEYWORDS.find(([re]) => re.test(text));
  if (!hit) return;
  const [, cat, kind] = hit;
  if (typeInput.value !== kind) setType(kind);
  fillCatSelect(categorySelect, kind, cat);
  categorySelect.dispatchEvent(new CustomEvent("change", { detail: "auto" }));
});

newCategoryBtn?.addEventListener("click", async () => {
  const type = typeInput.value;
  const name = await askDialog({
    title: "Nova categoria",
    text: `Será criada como categoria de ${type === "income" ? "receita" : "despesa"}.`,
    placeholder: "Ex: Pets, Presentes…",
    okLabel: "Criar",
    input: true,
  });
  if (!name) return;
  if (categoriesFor(type).some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    toast("Essa categoria já existe", "error");
    return;
  }
  try {
    const created = await api("POST", "/categories", { name, type });
    apiCategories.push(created);
    fillCatSelect(categorySelect, type, created.id);
    categoryTouched = true;
    toast(`Categoria "${name}" criada`);
  } catch (err) {
    toast(err.message, "error");
  }
});

if (dateInput && !dateInput.value) dateInput.value = today();
fillCatSelect(categorySelect, "income");

function loadCategoryMap() {
  try {
    return JSON.parse(localStorage.getItem(CATEGORY_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveCategory(id, category) {
  const map = loadCategoryMap();
  map[id] = category;
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(map));
}

function inferCategory(t) {
  if (t.category_name) return t.category_name;
  const map = loadCategoryMap();
  if (t.category) return t.category;
  if (map[t.id]) return map[t.id];
  const text = String(t.description || "");
  for (const [re, cat, kind] of KEYWORDS) {
    if (re.test(text) && (!kind || kind === t.type)) return cat;
  }
  return "Outros";
}

function txDate(t) {
  const raw = String(t.date || t.createdAt || "").slice(0, 10);
  return raw || today();
}
