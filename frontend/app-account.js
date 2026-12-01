/* ---------- conta ---------- */

const accountBtn = document.getElementById("account-btn");
const accountMenu = document.getElementById("account-menu");
const miniEmail = document.querySelector(".mini-email");
const miniLabel = document.querySelector(".mini-label");
const avatarImg = document.getElementById("user-avatar-img");
const avatarLetter = document.getElementById("user-avatar-letter");
const menuPhoto = document.getElementById("account-photo-img");
const menuLetter = document.getElementById("account-letter");
const accountName = document.getElementById("account-name");
const accountEmail = document.getElementById("account-email");
const accountSince = document.getElementById("account-since");
const photoInput = document.getElementById("account-photo-input");
const photoLabel = document.getElementById("account-photo-label");
const photoRemove = document.getElementById("account-photo-remove");
let userId = previewMode ? "preview" : "anon";
let avatarKey = `bg-avatar:${userId}`;
let currentUser = previewMode ? { ...previewProfile } : {};

function sinceLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const when = date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return `Conta desde ${when}`;
}

function paintAvatar(dataUrl) {
  const has = Boolean(dataUrl);
  for (const img of [avatarImg, menuPhoto]) {
    if (!img) continue;
    img.hidden = !has;
    if (has) img.src = dataUrl;
    else img.removeAttribute("src");
  }
  if (avatarLetter) avatarLetter.hidden = has;
  if (menuLetter) menuLetter.hidden = has;
  if (photoLabel) photoLabel.textContent = has ? "Trocar foto" : "Colocar foto";
  if (photoRemove) photoRemove.hidden = !has;
}

function setAccount(info) {
  currentUser = { ...currentUser, ...(info || {}) };
  const email = currentUser.email || "";
  const name = (currentUser.name || "").trim() || email.split("@")[0] || "Conta";
  const letter = name.charAt(0).toUpperCase() || "B";
  if (miniEmail) miniEmail.textContent = email;
  if (miniLabel) miniLabel.textContent = name;
  if (accountName) accountName.textContent = name;
  if (accountEmail) accountEmail.textContent = email;
  if (avatarLetter) avatarLetter.textContent = letter;
  if (menuLetter) menuLetter.textContent = letter;
  if (accountBtn) accountBtn.setAttribute("aria-label", `Abrir dados de ${name}`);
  if (accountSince) {
    const since = currentUser.created_at ? sinceLabel(currentUser.created_at) : "";
    accountSince.textContent = since;
    accountSince.hidden = !since;
  }
  paintAvatar(currentUser.avatar || "");
}

function cachedAvatar() {
  try {
    return localStorage.getItem(avatarKey) || "";
  } catch {
    return "";
  }
}

function rememberAvatar(dataUrl) {
  try {
    if (dataUrl) localStorage.setItem(avatarKey, dataUrl);
    else localStorage.removeItem(avatarKey);
  } catch {
    /* a foto continua na conta mesmo se o navegador recusar o cache */
  }
}

if (previewMode) {
  setAccount({
    email: "demo@bgfinance.app",
    name: "Conta demo",
    created_at: previewProfile.created_at,
    avatar: cachedAvatar(),
  });
}

function openAccount(open) {
  if (!accountMenu || !accountBtn) return;
  accountMenu.hidden = !open;
  accountBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

accountBtn?.addEventListener("click", () => {
  openAccount(accountMenu.hidden);
});

document.addEventListener("click", (event) => {
  if (!accountMenu || accountMenu.hidden) return;
  if (event.target.closest(".account")) return;
  openAccount(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const profileModal = document.getElementById("profile-modal");
  if (profileModal && !profileModal.classList.contains("hidden")) {
    closeProfileModal();
    return;
  }
  openAccount(false);
});

document.getElementById("delete-account")?.addEventListener("click", async () => {
  openAccount(false);
  const password = await askDialog({
    title: "Apagar conta",
    text: "Isso apaga a conta, os lançamentos e as dívidas. Não tem como desfazer.",
    placeholder: "Sua senha",
    okLabel: "Apagar conta",
    input: true,
    inputType: "password",
    danger: true,
  });
  if (!password) return;
  try {
    await api("DELETE", "/me", { password });
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem(CATEGORY_KEY);
    await leaveSession();
  } catch (err) {
    toast(err.message, "error");
  }
});

function readPhoto(file) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    return Promise.reject(new Error("Escolha uma imagem"));
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 192;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      URL.revokeObjectURL(url);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      if (dataUrl.length > 140000) {
        reject(new Error("Essa foto ficou grande demais. Tente outra."));
        return;
      }
      resolve(dataUrl);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não foi possível ler a foto"));
    };
    img.src = url;
  });
}

async function saveAvatar(dataUrl) {
  paintAvatar(dataUrl);
  const saved = await api("PUT", "/me", { avatar: dataUrl || null });
  rememberAvatar(saved?.avatar || "");
  setAccount(saved || { avatar: dataUrl || null });
}

photoInput?.addEventListener("change", async () => {
  const file = photoInput.files && photoInput.files[0];
  photoInput.value = "";
  if (!file) return;
  try {
    await saveAvatar(await readPhoto(file));
    toast("Foto atualizada");
  } catch (err) {
    paintAvatar(cachedAvatar());
    toast(err.message || "Não foi possível salvar a foto", "error");
  }
});

photoRemove?.addEventListener("click", async () => {
  try {
    await saveAvatar("");
    toast("Foto removida");
  } catch (err) {
    paintAvatar(cachedAvatar());
    toast(err.message || "Não foi possível remover a foto", "error");
  }
});

const profileModal = document.getElementById("profile-modal");
const profileForm = document.getElementById("profile-form");
const profileName = document.getElementById("profile-name");
const profileEmail = document.getElementById("profile-email");
const profileCurrent = document.getElementById("profile-current");
const profilePassword = document.getElementById("profile-password");
const profilePassword2 = document.getElementById("profile-password2");

function closeProfileModal() {
  profileModal?.classList.add("hidden");
  syncModalLock();
  profileForm?.reset();
}

function openProfileModal() {
  openAccount(false);
  if (profileName) profileName.value = (currentUser.name || "").trim();
  if (profileEmail) profileEmail.value = currentUser.email || "";
  if (profileCurrent) profileCurrent.value = "";
  if (profilePassword) profilePassword.value = "";
  if (profilePassword2) profilePassword2.value = "";
  profileModal?.classList.remove("hidden");
  syncModalLock();
  if (finePointer.matches) profileName?.focus();
}

document.getElementById("edit-profile")?.addEventListener("click", openProfileModal);
document.getElementById("edit-profile-settings")?.addEventListener("click", openProfileModal);
document.getElementById("profile-modal-close")?.addEventListener("click", closeProfileModal);
document.getElementById("profile-cancel")?.addEventListener("click", closeProfileModal);
profileModal?.addEventListener("click", (e) => {
  if (e.target.classList.contains("modal-backdrop")) closeProfileModal();
});

profileForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = (profileName?.value || "").trim();
  const email = (profileEmail?.value || "").trim().toLowerCase();
  const currentPassword = profileCurrent?.value || "";
  const newPassword = profilePassword?.value || "";
  const confirm = profilePassword2?.value || "";
  if (name.length < 2) {
    toast("Nome precisa ter pelo menos 2 caracteres", "error");
    return;
  }
  if (!email.includes("@")) {
    toast("Digite um e-mail válido", "error");
    return;
  }
  const passwordIssue = newPassword ? passwordProblem(newPassword, { name, email }) : "";
  if (passwordIssue) {
    toast(passwordIssue, "error");
    return;
  }
  if (newPassword && newPassword !== confirm) {
    toast("A confirmação da senha não bate", "error");
    return;
  }
  const emailChanged = email !== String(currentUser.email || "").toLowerCase();
  if ((emailChanged || newPassword) && !currentPassword) {
    toast("Informe a senha atual para trocar e-mail ou senha", "error");
    return;
  }
  try {
    const saved = await api("PUT", "/me", {
      name,
      email,
      ...(emailChanged || newPassword ? { currentPassword } : {}),
      ...(newPassword ? { newPassword } : {}),
    });
    setAccount(saved || { name, email });
    closeProfileModal();
    toast(saved?.pending_email
      ? `Enviamos um link para ${saved.pending_email}. O e-mail só muda depois que você confirmar.`
      : "Cadastro atualizado");
  } catch (err) {
    toast(err.message || "Não foi possível salvar o cadastro", "error");
  }
});

if (previewMode && cachedAvatar()) previewProfile.avatar = cachedAvatar();
