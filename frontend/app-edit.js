/* ---------- edição ---------- */

const editModal = document.getElementById("edit-modal");
const closeModalBtn = document.getElementById("close-modal");
const cancelEditBtn = document.getElementById("cancel-edit");
const editForm = document.getElementById("edit-form");
const editDescription = document.getElementById("edit-description");
const editAmount = document.getElementById("edit-amount");
const editCategory = document.getElementById("edit-category");
const editDate = document.getElementById("edit-date");
const editIncomeBtn = document.getElementById("edit-income");
const editExpenseBtn = document.getElementById("edit-expense");

let editingTransaction = null;
let editTypeValue = "income";

function openEditModal(t) {
  editingTransaction = t;
  editDescription.value = t.description;
  editAmount.value = Number(t.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  editTypeValue = t.type;
  editDate.value = txDate(t);
  fillCatSelect(editCategory, t.type, t.category_id || inferCategory(t));
  editIncomeBtn.classList.toggle("active", t.type === "income");
  editExpenseBtn.classList.toggle("active", t.type === "expense");
  editModal.classList.remove("hidden");
  syncModalLock();
  if (finePointer.matches) editDescription.focus();
}

function closeEditModal() {
  editModal.classList.add("hidden");
  syncModalLock();
  editingTransaction = null;
}

closeModalBtn?.addEventListener("click", closeEditModal);
cancelEditBtn?.addEventListener("click", closeEditModal);
document.getElementById("delete-edit")?.addEventListener("click", () => {
  const current = editingTransaction;
  if (!current) return;
  closeEditModal();
  deleteTx(current);
});
editModal?.addEventListener("click", (e) => {
  if (e.target.classList.contains("modal-backdrop")) closeEditModal();
});
editIncomeBtn?.addEventListener("click", () => {
  editTypeValue = "income";
  editIncomeBtn.classList.add("active");
  editExpenseBtn.classList.remove("active");
  fillCatSelect(editCategory, "income", editCategory.selectedOptions[0]?.text);
});
editExpenseBtn?.addEventListener("click", () => {
  editTypeValue = "expense";
  editExpenseBtn.classList.add("active");
  editIncomeBtn.classList.remove("active");
  fillCatSelect(editCategory, "expense", editCategory.selectedOptions[0]?.text);
});

function txBody({ description, amount, type, select, date }) {
  return {
    description,
    amount,
    type,
    category_id: Number(select.value) || null,
    category: select.selectedOptions[0]?.text,
    date,
  };
}

editForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingTransaction) return;
  const description = editDescription.value.trim();
  const amount = parseAmount(editAmount.value);
  if (!description) return toast("Informe uma descrição", "error");
  if (Number.isNaN(amount)) return toast("Valor inválido. Use por exemplo 49,90", "error");
  const body = txBody({ description, amount, type: editTypeValue, select: editCategory, date: editDate.value });
  const previous = editingTransaction;
  let added = 0;
  if (body.type === "expense" && isSavedMoney(body.category)) {
    const same = previous.type === "expense" && isSavedMoney(inferCategory(previous));
    added = same ? Math.max(0, amount - Number(previous.amount)) : amount;
  }
  let mirror = false;
  if (!linkingSaved && added > 0.009) {
    const choice = await askMirrorSaved(description, Math.round(added * 100) / 100, true);
    if (choice === null) return;
    mirror = choice === true;
  }
  try {
    await api("PUT", `/transactions/${previous.id}`, body);
    saveCategory(previous.id, body.category);
    if (mirror) {
      linkingSaved = true;
      try {
        await putSavedFromExpense(description, Math.round(added * 100) / 100, body.date);
      } finally {
        linkingSaved = false;
      }
    }
    closeEditModal();
    toast("Lançamento atualizado");
    loadTransactions();
  } catch (err) {
    toast(err.message, "error");
  }
});

async function deleteTx(t) {
  try {
    await api("DELETE", `/transactions/${t.id}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  await loadTransactions();
  toast(`"${t.description}" excluído`, "info", {
    label: "Desfazer",
    run: async () => {
      try {
        const category = inferCategory(t);
        const created = await api("POST", "/transactions", {
          description: t.description,
          amount: Number(t.amount),
          type: t.type,
          category_id: t.category_id || null,
          category,
          date: txDate(t),
        });
        if (created?.id) saveCategory(created.id, category);
        await loadTransactions();
        toast("Lançamento restaurado");
      } catch (err) {
        toast(err.message, "error");
      }
    },
  });
}
