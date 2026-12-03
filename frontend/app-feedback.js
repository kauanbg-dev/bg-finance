/* ---------- feedback ---------- */

function friendlyError(err, fallback = "Não foi possível completar a ação. Tente de novo.") {
  const raw = String(err?.message ?? err ?? "").trim();
  if (!raw) return fallback;
  if (
    /cannot read propert/i.test(raw)
    || /is not a function/i.test(raw)
    || /unexpected token/i.test(raw)
    || /undefined is not/i.test(raw)
    || /failed to fetch|networkerror|load failed/i.test(raw)
    || /^(typeerror|referenceerror|syntaxerror|error):/i.test(raw)
  ) {
    return fallback;
  }
  return raw;
}

function toast(message, kind = "success", action) {
  if (!message || message.silent || message === "Sessão expirada") return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  const text = document.createElement("span");
  text.textContent = kind === "error" ? friendlyError(message?.message ?? message) : message;
  el.appendChild(text);
  let timer;
  const dismiss = () => {
    clearTimeout(timer);
    el.classList.remove("show");
    setTimeout(() => el.remove(), 250);
  };
  if (action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action";
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      dismiss();
      action.run();
    });
    el.appendChild(btn);
  }
  toastsEl.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  timer = setTimeout(dismiss, action ? 6000 : 3200);
}

const dialog = document.getElementById("dialog");
const dialogTitle = document.getElementById("dialog-title");
const dialogText = document.getElementById("dialog-text");
const dialogForm = document.getElementById("dialog-form");
const dialogField = document.getElementById("dialog-field");
const dialogInput = document.getElementById("dialog-input");
const dialogOk = document.getElementById("dialog-ok");
const dialogCancel = document.getElementById("dialog-cancel");
let closeActiveDialog = null;

function syncModalLock() {
  document.body.classList.toggle("modal-lock", Boolean(document.querySelector(".modal:not(.hidden)")));
}

function askDialog({ title, text = "", placeholder = "", okLabel = "Confirmar", cancelLabel = "Cancelar", input = false, inputType = "text", danger = false }) {
  return new Promise((resolve) => {
    dialogTitle.textContent = title;
    dialogText.textContent = text;
    dialogField.classList.toggle("hidden", !input);
    dialogInput.type = input ? inputType : "text";
    dialogInput.autocomplete = inputType === "password" ? "current-password" : "off";
    dialogInput.value = "";
    dialogInput.placeholder = placeholder;
    dialogOk.textContent = okLabel;
    dialogCancel.textContent = cancelLabel;
    dialogOk.classList.toggle("danger", danger);
    dialog.classList.add("dialog-arming");
    dialog.classList.remove("hidden");
    syncModalLock();
    let armed = false;
    const arm = () => {
      if (armed || dialog.classList.contains("hidden")) return;
      armed = true;
      dialog.classList.remove("dialog-arming");
      (input ? dialogInput : dialogTitle).focus();
    };
    const armTimer = setTimeout(arm, 380);

    const backdrop = dialog.querySelector(".modal-backdrop");
    const finish = (value) => {
      clearTimeout(armTimer);
      dialog.classList.add("hidden");
      syncModalLock();
      dialog.classList.remove("dialog-arming");
      dialogInput.type = "text";
      dialogOk.classList.remove("danger");
      dialogCancel.textContent = "Cancelar";
      dialogForm.removeEventListener("submit", onSubmit);
      dialogCancel.removeEventListener("click", onCancel);
      backdrop.removeEventListener("click", onDismiss);
      closeActiveDialog = null;
      resolve(value);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      if (!armed) return;
      finish(input ? dialogInput.value.trim() : true);
    };
    const onCancel = () => {
      if (!armed) return;
      finish(false);
    };
    const onDismiss = () => {
      if (!armed) return;
      finish(null);
    };
    dialogForm.addEventListener("submit", onSubmit);
    dialogCancel.addEventListener("click", onCancel);
    backdrop.addEventListener("click", onDismiss);
    closeActiveDialog = onDismiss;
  });
}
