// ?preview=1 roda tudo com dados falsos, sem backend (bom pra testar layout)
const PREVIEW_FLAG = "bg-preview";
const previewRequested = new URLSearchParams(location.search).get("preview") === "1" || location.hash === "#preview";
if (previewRequested) {
  try {
    sessionStorage.setItem(PREVIEW_FLAG, "1");
  } catch {
    /* mock local nao depende desse storage */
  }
}
let previewMode = previewRequested;
try {
  previewMode = previewMode || sessionStorage.getItem(PREVIEW_FLAG) === "1";
} catch {
  /* segue com o query string */
}
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

function fitWatch() {
  // O teclado virtual reduz innerHeight/visualViewport. screen mantém o tamanho
  // real do aparelho e evita transformar um celular em layout de relógio ao digitar.
  const width = Math.min(screen.width || window.innerWidth, screen.availWidth || screen.width || window.innerWidth);
  const height = Math.min(screen.height || window.innerHeight, screen.availHeight || screen.height || window.innerHeight);
  const watch = width <= 430 && height <= 520;
  document.documentElement.classList.toggle("watch", watch);
  document.documentElement.classList.toggle(
    "watch-round",
    watch && (Math.abs(width - height) < 48 || window.matchMedia("(shape: round)").matches)
  );
}
fitWatch();
window.addEventListener("resize", fitWatch);
window.visualViewport?.addEventListener("resize", fitWatch);

const CATEGORY_KEY = "bg-finance-categories";
const INCOME_CATS = ["Salário", "Freelance", "Investimentos", "Benefícios", "Reembolso", "Outros"];
const EXPENSE_CATS = [
  "Alimentação",
  "Moradia",
  "Contas",
  "Transporte",
  "Saúde",
  "Educação",
  "Lazer",
  "Assinaturas",
  "Compras",
  "Pets",
  "Cuidados",
  "Impostos",
  "Trabalho",
  "Dinheiro guardado",
  "Outros",
];
const CAT_COLORS = {
  salario: "#34d399",
  freelance: "#2dd4bf",
  investimentos: "#60a5fa",
  beneficios: "#a3e635",
  reembolso: "#22d3ee",
  extra: "#fbbf24",
  alimentacao: "#fb923c",
  moradia: "#818cf8",
  contas: "#facc15",
  transporte: "#38bdf8",
  saude: "#f87171",
  educacao: "#a78bfa",
  lazer: "#e879f9",
  assinaturas: "#c084fc",
  compras: "#fb7185",
  pets: "#f59e0b",
  cuidados: "#f9a8d4",
  impostos: "#78716c",
  trabalho: "#64748b",
  "dinheiro guardado": "#4ade80",
  outros: "#94a3b8",
  "renda fixa": "#3b82f6",
  acoes: "#34d399",
  fundos: "#a78bfa",
  tesouro: "#fbbf24",
  cripto: "#fb923c",
  previdencia: "#818cf8",
  viagem: "#38bdf8",
  casa: "#6366f1",
  carro: "#fb7185",
  estudos: "#c084fc",
  presentes: "#f472b6",
  emergencia: "#f87171",
};
const MONTHS_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const MONTHS_LONG = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const PALETTE = ["#60a5fa", "#a78bfa", "#34d399", "#f87171", "#fbbf24", "#22d3ee", "#fb7185", "#c084fc", "#4ade80", "#94a3b8"];
const ICON = {
  edit: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.4 2.6a2.1 2.1 0 0 1 3 3l-9 9a2 2 0 0 1-.85.5l-2.9.85a.5.5 0 0 1-.6-.6l.85-2.9a2 2 0 0 1 .5-.85z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  up: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  grip: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="9" cy="7" r="1.6"/><circle cx="15" cy="7" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="17" r="1.6"/><circle cx="15" cy="17" r="1.6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 13l2.5-7h11L20 13v6H4z"/><path d="M4 13h5l1 2h4l1-2h5"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  eye: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a3 3 0 0 0 4.2 4.2"/><path d="M9.9 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a18.4 18.4 0 0 1-3.2 4.2"/><path d="M6.1 6.1C3.6 7.8 2 12 2 12s3.5 7 10 7a10.8 10.8 0 0 0 4.1-.8"/></svg>',
};
const KEYWORDS = [
  [/sal[aá]rio|pagamento|holerite/i, "Salário", "income"],
  [/freelance|freela|cliente/i, "Freelance", "income"],
  [/dividend|rendimento|juros/i, "Investimentos", "income"],
  [/mercado|ifood|padaria|restaurante|lanche|almo[cç]o|jantar|feira/i, "Alimentação", "expense"],
  [/aluguel|condom[ií]nio|financiamento/i, "Moradia", "expense"],
  [/luz|energia|água|agua|internet|telefone|celular|conta de/i, "Contas", "expense"],
  [/uber|\b99\b|gasolina|combust[ií]vel|passagem|estacionamento|metr[oô]|ônibus|onibus/i, "Transporte", "expense"],
  [/farm[aá]cia|m[eé]dic|plano de sa[uú]de|consulta|academia/i, "Saúde", "expense"],
  [/netflix|spotify|prime|youtube|assinatura|disney|hbo/i, "Assinaturas", "expense"],
  [/cinema|\bbar\b|viagem|show|lazer/i, "Lazer", "expense"],
  [/curso|faculdade|livro|escola/i, "Educação", "expense"],
  [/roupa|shopping|shopee|magazine|compra/i, "Compras", "expense"],
  [/pet|ração|racao|veterin/i, "Pets", "expense"],
  [/salão|salao|barbe|cabelo|estética|estetica/i, "Cuidados", "expense"],
  [/imposto|ipva|iptu|multa|darf/i, "Impostos", "expense"],
  [/cofrinho|poupan[cç]a|dinheiro guardado/i, "Dinheiro guardado", "expense"],
  [/reembolso/i, "Reembolso", "income"],
  [/benef[ií]cio|vale|13º|13o|f[eé]rias|plr/i, "Benefícios", "income"],
];

function money(n) {
  return Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function formatDate(iso) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function monthShort(ym) {
  const [y, m] = ym.split("-");
  return `${MONTHS_PT[Number(m) - 1]}/${y.slice(2)}`;
}

function parseAmount(raw) {
  let s = String(raw || "").replace(/[R$\s]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : NaN;
}

function catKey(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

function catColor(name) {
  const known = CAT_COLORS[catKey(name)];
  if (known) return known;
  let h = 0;
  for (const ch of catKey(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

const form = document.getElementById("transaction-form");
const tbody = document.getElementById("transaction-list");
const incomeDisplay = document.getElementById("income");
const expenseDisplay = document.getElementById("expense");
const totalDisplay = document.getElementById("total");
const savingsDisplay = document.getElementById("savings-rate");
const incomeHint = document.getElementById("income-hint");
const expenseHint = document.getElementById("expense-hint");
const totalHint = document.getElementById("total-hint");
const rateBarFill = document.getElementById("rate-bar-fill");
const logoutBtn = document.getElementById("logout-btn");
const btnIncome = document.getElementById("btn-income");
const btnExpense = document.getElementById("btn-expense");
const typeInput = document.getElementById("type");
const descriptionInput = document.getElementById("description");
const amountInput = document.getElementById("amount");
const submitBtn = document.getElementById("submit-btn");
const newCategoryBtn = document.getElementById("new-category");
const monthFilter = document.getElementById("month-filter");
const monthPrev = document.getElementById("month-prev");
const monthNext = document.getElementById("month-next");
const typeFilter = document.getElementById("type-filter");
const categoryFilter = document.getElementById("category-filter");
const searchFilter = document.getElementById("search-filter");
const clearFilterBtn = document.getElementById("clear-filter");
const exportBtn = document.getElementById("export-csv");
const chartMode = document.getElementById("chart-mode");
const categorySelect = document.getElementById("category");
const dateInput = document.getElementById("tx-date");
const txCount = document.getElementById("tx-count");
const pivotWrap = document.getElementById("pivot-wrap");
const mobileSort = document.getElementById("mobile-sort");
const showMoreBtn = document.getElementById("show-more");
const PAGE_SIZE = 10;
let visibleCount = PAGE_SIZE;

showMoreBtn?.addEventListener("click", () => {
  visibleCount += PAGE_SIZE;
  renderDashboard();
});
const toastsEl = document.getElementById("toasts");

let allTransactions = [];
let apiCategories = [];
let sortKey = "date";
let sortDir = "desc";
const CHART_OPTIONS = [
  { id: "flow", title: "Fluxo mensal", hint: "Receitas, despesas e saldo acumulado" },
  { id: "category", title: "Por categoria", hint: "Quanto cada grupo pesa no período" },
  { id: "mix", title: "Composição", hint: "Receitas contra despesas, ou fatia por categoria" },
  { id: "daily", title: "Evolução diária", hint: "Entradas, saídas e saldo do dia" },
];
const SETTINGS_KEY = "bg-finance-settings";
const DEBT_KINDS = {
  credit_card: "Cartão",
  loan: "Empréstimo",
  other: "Outro",
};

function readStoredCharts() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return raw.charts && typeof raw.charts === "object" ? raw.charts : {};
  } catch {
    return {};
  }
}

let chartPrefs = readStoredCharts();
let charts = {};
let chartsNeedDraw = true;
let loading = true;
let categoryTouched = false;

function wipeLocalAccount() {
  localStorage.removeItem("token");
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith("bg-avatar:")) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* login nao depende desse cache */
  }
}

async function leaveSession() {
  try {
    await fetch("/auth/logout", { method: "POST", credentials: "include", cache: "no-store" });
  } catch {
    /* segue para o login mesmo se o servidor nao responder */
  }
  wipeLocalAccount();
  window.location.replace("login.html");
}

function exitPreview() {
  try {
    sessionStorage.removeItem(PREVIEW_FLAG);
  } catch {
    /* segue para o login */
  }
  window.location.replace("login.html");
}

logoutBtn?.addEventListener("click", () => {
  if (previewMode) {
    exitPreview();
    return;
  }
  leaveSession();
});

document.getElementById("preview-exit")?.addEventListener("click", () => {
  exitPreview();
});

if (previewMode) {
  const banner = document.getElementById("preview-banner");
  if (banner) banner.hidden = false;
}
