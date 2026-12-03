/* ---------- api ---------- */

function handleAuth(response) {
  if (response.status === 401 || response.status === 403) {
    wipeLocalAccount();
    window.location.replace("login.html");
    return true;
  }
  return false;
}

let previewSeq = 100;
let previewProfile = {
  id: 1,
  name: "Conta demo",
  email: "demo@bgfinance.app",
  created_at: "2026-01-15T12:00:00.000Z",
  avatar: null,
};

let previewSettings = { charts: { flow: true, category: true, mix: true, daily: true }, onboarding: { status: null } };
let previewTelegram = { linked: false };
let previewDebts = [];
let previewSubs = [];
let previewSavings = [];
let previewIncomes = [];

function seedPreviewDebts() {
  if (previewDebts.length) return;
  seedPreviewCards();
  const soon = shiftDay(today(), 3);
  const late = shiftDay(today(), -4);
  const next = `${shiftMonth(today().slice(0, 7), 1)}-12`;
  const nubank = previewCards.find((card) => card.last4 === "4532");
  const itau = previewCards.find((card) => card.last4 === "8811");
  const openOf = (card) => Math.round(card.charges.filter((charge) => !charge.paid_at).reduce((sum, charge) => sum + Number(charge.amount), 0) * 100) / 100;
  previewDebts = [
    { id: ++previewSeq, name: "Fatura Nubank", kind: "credit_card", card_id: nubank.id, amount: openOf(nubank), due_date: soon, notes: "Fatura do mês", paid_at: null },
    { id: ++previewSeq, name: "Empréstimo pessoal", kind: "loan", amount: 3200, due_date: late, notes: "Parcela 4 de 12", paid_at: null },
    { id: ++previewSeq, name: "Fatura Itaú", kind: "credit_card", card_id: itau.id, amount: openOf(itau), due_date: next, notes: "Fecha no mês que vem", paid_at: null },
    { id: ++previewSeq, name: "IPVA", kind: "other", amount: 480, due_date: `${shiftMonth(today().slice(0, 7), 3)}-15`, notes: "Parcela 1", paid_at: null },
    { id: ++previewSeq, name: "Material da escola", kind: "other", amount: 320, due_date: `${shiftMonth(today().slice(0, 7), 4)}-10`, notes: "", paid_at: null },
    { id: ++previewSeq, name: "Parcela antiga", kind: "loan", amount: 400, due_date: shiftDay(today(), -40), notes: "", paid_at: new Date().toISOString() },
  ];
}

function seedPreviewSubs() {
  if (previewSubs.length) return;
  const next = `${shiftMonth(today().slice(0, 7), 1)}-08`;
  previewSubs = [
    { id: ++previewSeq, name: "Netflix", cycle: "monthly", amount: 55.9, due_date: shiftDay(today(), 2), notes: "Plano padrão", active: true, pay_with: "card", paid_dates: [`${shiftMonth(today().slice(0, 7), -1)}-15`, `${shiftMonth(today().slice(0, 7), -2)}-15`] },
    { id: ++previewSeq, name: "Academia", cycle: "monthly", amount: 129.9, due_date: shiftDay(today(), -6), notes: "", active: true, paid_dates: [`${shiftMonth(today().slice(0, 7), -1)}-05`] },
    { id: ++previewSeq, name: "iCloud", cycle: "yearly", amount: 149.9, due_date: next, notes: "200 GB", active: true },
    { id: ++previewSeq, name: "Seguro do carro", cycle: "yearly", amount: 890, due_date: `${shiftMonth(today().slice(0, 7), 3)}-20`, notes: "", active: true },
    { id: ++previewSeq, name: "Domínio", cycle: "yearly", amount: 60, due_date: `${shiftMonth(today().slice(0, 7), 4)}-05`, notes: "", active: true },
    { id: ++previewSeq, name: "Spotify", cycle: "monthly", amount: 21.9, due_date: shiftDay(today(), -20), notes: "", active: false },
  ];
}

function previewPiggy(name, category, notes, deposits) {
  const entries = deposits.map(([monthsAgo, day, amount]) => ({
    id: ++previewSeq,
    amount,
    deposited_at: `${shiftMonth(today().slice(0, 7), -monthsAgo)}-${pad(day)}`,
  }));
  return {
    id: ++previewSeq,
    name,
    kind: "piggy",
    category,
    notes,
    entries,
    amount: Math.round(entries.reduce((sum, entry) => sum + entry.amount, 0) * 100) / 100,
  };
}

let previewCards = [];
let previewLoans = null;

function seedPreviewCards() {
  if (previewCards.length) return;
  const paid = new Date().toISOString();
  const nubank = ++previewSeq;
  const itau = ++previewSeq;
  previewCards = [
    {
      id: nubank,
      issuer: "Nubank",
      nickname: "Dia a dia",
      brand: "mastercard",
      last4: "4532",
      color: "#820ad1",
      credit_limit: 8000,
      charges: [
        { id: ++previewSeq, card_id: nubank, description: "Mercado", amount: 186.4, spent_at: shiftDay(today(), -2), paid_at: null },
        { id: ++previewSeq, card_id: nubank, description: "Posto", amount: 220, spent_at: shiftDay(today(), -6), paid_at: null },
        { id: ++previewSeq, card_id: nubank, description: "Farmácia", amount: 64.9, spent_at: shiftDay(today(), -12), paid_at: paid },
      ],
    },
    {
      id: itau,
      issuer: "Itaú",
      brand: "visa",
      last4: "8811",
      color: "#ec7000",
      credit_limit: 5000,
      charges: [
        { id: ++previewSeq, card_id: itau, description: "Restaurante", amount: 92, spent_at: shiftDay(today(), -1), paid_at: null },
        { id: ++previewSeq, card_id: itau, description: "Uber", amount: 34.5, spent_at: shiftDay(today(), -9), paid_at: paid },
      ],
    },
  ];
}

function paydayOn(year, month, payDay) {
  const last = new Date(year, month, 0).getDate();
  const day = Math.min(Math.max(1, Number(payDay) || 1), last);
  return `${year}-${pad(month)}-${pad(day)}`;
}

function addDaysIso(iso, delta) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + Number(delta));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

function isBusinessDay(iso) {
  const date = new Date(`${iso}T12:00:00`);
  const week = date.getDay();
  if (week === 0 || week === 6) return false;
  const year = date.getFullYear();
  const holidays = new Set([
    `${year}-01-01`,
    `${year}-04-21`,
    `${year}-05-01`,
    `${year}-09-07`,
    `${year}-10-12`,
    `${year}-11-02`,
    `${year}-11-15`,
    `${year}-11-20`,
    `${year}-12-25`,
  ]);
  const easter = easterSunday(year);
  holidays.add(addDaysIso(easter, -48));
  holidays.add(addDaysIso(easter, -47));
  holidays.add(addDaysIso(easter, -2));
  holidays.add(addDaysIso(easter, 60));
  return !holidays.has(iso);
}

function nthBusinessDay(year, month, nth) {
  const want = Math.min(Math.max(1, Number(nth) || 5), 10);
  const last = new Date(year, month, 0).getDate();
  let count = 0;
  let fallback = paydayOn(year, month, last);
  for (let day = 1; day <= last; day += 1) {
    const iso = `${year}-${pad(month)}-${pad(day)}`;
    if (!isBusinessDay(iso)) continue;
    count += 1;
    fallback = iso;
    if (count === want) return iso;
  }
  return fallback;
}

function biweeklyDates(year, month, payDay) {
  const last = new Date(year, month, 0).getDate();
  const first = Math.min(Math.max(1, Number(payDay) || 5), Math.min(16, last));
  const second = Math.min(first + 15, last);
  const days = second === first ? [first] : [first, second];
  return days.map((day) => `${year}-${pad(month)}-${pad(day)}`);
}

function occurrencesInMonth(kind, payDay, year, month) {
  if (kind === "business") return [nthBusinessDay(year, month, payDay)];
  if (kind === "biweekly") return biweeklyDates(year, month, payDay);
  return [paydayOn(year, month, payDay)];
}

function nextPayDate(payDay, from = today(), kind = "monthly") {
  const start = String(from).slice(0, 10);
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  for (let step = 0; step < 28; step += 1) {
    const hit = occurrencesInMonth(kind, payDay, year, month).find((day) => day >= start);
    if (hit) return hit;
    const next = shiftMonth(`${year}-${pad(month)}`, 1);
    year = Number(next.slice(0, 4));
    month = Number(next.slice(5, 7));
  }
  return start;
}

function advancePayDate(payDay, current, kind = "monthly") {
  return nextPayDate(payDay, addDaysIso(String(current).slice(0, 10), 1), kind);
}

function decorateIncome(row, now = today()) {
  const next = String(row.next_date || "").slice(0, 10);
  const due = Boolean(row.active !== false && next && next <= now);
  const late = Boolean(row.missed) || (due && next < now);
  return { ...row, pay_kind: row.pay_kind || "monthly", due, late };
}

function seedPreviewIncomes() {
  if (previewIncomes.length) return;
  const payDay = 5;
  const kind = "business";
  const now = today();
  const thisPay = nextPayDate(payDay, `${now.slice(0, 8)}01`, kind);
  previewIncomes = [
    decorateIncome({
      id: ++previewSeq,
      name: "Salário",
      amount: 4800,
      pay_day: payDay,
      pay_kind: kind,
      next_date: thisPay,
      last_posted_on: `${shiftMonth(now.slice(0, 7), -1)}-05`,
      missed: thisPay < now,
      active: true,
    }),
  ];
}

function confirmPreviewIncome(id, received) {
  seedPreviewIncomes();
  if (!allTransactions.length) allTransactions = demoTransactions();
  const row = previewIncomes.find((item) => String(item.id) === String(id));
  if (!row) return null;
  const now = today();
  const due = String(row.next_date || "").slice(0, 10);
  if (!due || due > now) throw new Error("Esse salário ainda não venceu");
  if (!received) {
    row.missed = true;
    return { item: decorateIncome(row, now), posted: [] };
  }
  const posted = [];
  const exists = allTransactions.some(
    (item) =>
      item.type === "income" &&
      catKey(item.description) === catKey(row.name) &&
      sameMoney(item.amount, row.amount) &&
      txDate(item) === due
  );
  if (!exists) {
    const createdId = ++previewSeq;
    allTransactions.push({
      id: createdId,
      position: createdId,
      description: row.name,
      amount: Number(row.amount),
      type: "income",
      category_name: "Salário",
      date: due,
    });
    posted.push({ name: row.name, amount: Number(row.amount), date: due });
  }
  row.last_posted_on = due;
  row.missed = false;
  row.next_date = advancePayDate(row.pay_day, due, row.pay_kind || "monthly");
  return { item: decorateIncome(row, now), posted };
}

function seedPreviewSavings() {
  if (previewSavings.length) return;
  previewSavings = [
    { id: ++previewSeq, name: "CDB do banco", kind: "investment", category: "Renda fixa", amount: 8000, notes: "Liquidez diária", entries: [] },
    { id: ++previewSeq, name: "Tesouro Selic", kind: "investment", category: "Tesouro", amount: 4500, notes: "", entries: [] },
    { id: ++previewSeq, name: "Ações na corretora", kind: "investment", category: "Ações", amount: 2300, notes: "", entries: [] },
    previewPiggy("Reserva de emergência", "Emergência", "6 meses", [[2, 10, 1000], [1, 3, 2000]]),
    previewPiggy("Viagem de fim de ano", "Viagem", "", [[1, 20, 700], [0, 2, 500]]),
    previewPiggy("Presente", "Presentes", "", [[3, 15, 250]]),
  ];
}

function shiftDay(iso, delta) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function previewAdvisorAsk(message) {
  seedPreviewCards();
  seedPreviewDebts();
  seedPreviewSubs();
  if (!previewLoans) previewApi("GET", "/loans");
  const q = String(message || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  const moneyPt = (value) =>
    Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dayPt = (raw) => {
    const day = String(raw || "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(8, 10)}/${day.slice(5, 7)}` : "sem data";
  };
  const now = new Date();
  const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const thisKey = ym(now);
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextKey = ym(next);
  const todayKey = today();
  const openDebts = previewDebts.filter((d) => !d.paid_at);
  const activeSubs = previewSubs.filter((s) => s.active !== false);
  const openLoans = (previewLoans || []).filter((loan) => {
    const paid = (loan.payments || []).reduce((sum, p) => sum + Number(p.amount), 0);
    return paid < Number(loan.amount);
  });

  const pack = (key) => {
    const items = [];
    for (const debt of openDebts) {
      const due = String(debt.due_date || "").slice(0, 7);
      if (due !== key) continue;
      items.push({
        name: debt.name,
        amount: Number(debt.amount),
        due: debt.due_date,
        label: debt.kind === "credit_card" || /fatura/i.test(debt.name) ? "Fatura" : "Dívida",
      });
    }
    for (const sub of activeSubs) {
      const due = String(sub.due_date || "").slice(0, 7);
      if (due !== key) continue;
      items.push({ name: sub.name, amount: Number(sub.amount), due: sub.due_date, label: "Assinatura" });
    }
    for (const loan of openLoans) {
      const due = String(loan.due_date || "").slice(0, 7);
      if (due !== key) continue;
      items.push({
        name: loan.direction === "owe" ? `Empréstimo (${loan.person})` : `${loan.person} me deve`,
        amount: Number(loan.amount),
        due: loan.due_date,
        label: loan.direction === "owe" ? "Eu devo" : "Me devem",
      });
    }
    items.sort((a, b) => String(a.due).localeCompare(String(b.due)));
    return items;
  };

  if (/proximo|mes que vem|quanto .*pag/.test(q) || /^\/?proximo\b/.test(q)) {
    const items = pack(nextKey);
    if (!items.length) return { answer: "Nada com vencimento no próximo mês." };
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    return {
      answer: [
        `Próximo mês: ${moneyPt(total)}`,
        ...items.map((item) => `• ${item.name} — ${moneyPt(item.amount)} (${dayPt(item.due)}) · ${item.label}`),
      ].join("\n"),
    };
  }
  if (/vence|este mes|esse mes|atrasad/.test(q) || /^\/?(vence|mes)\b/.test(q)) {
    const items = pack(thisKey);
    if (!items.length) return { answer: "Nada com vencimento neste mês." };
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    return {
      answer: [
        `Este mês: ${moneyPt(total)}`,
        ...items.map((item) => {
          const late = String(item.due).slice(0, 10) < todayKey ? " · atrasada" : "";
          return `• ${item.name} — ${moneyPt(item.amount)} (${dayPt(item.due)}${late}) · ${item.label}`;
        }),
      ].join("\n"),
    };
  }
  if (/fatura|cartao/.test(q) || /^\/?faturas?\b/.test(q)) {
    const rows = openDebts.filter((d) => d.kind === "credit_card" || /fatura/i.test(d.name));
    if (!rows.length) return { answer: "Nenhuma fatura de cartão em aberto." };
    const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);
    return {
      answer: [
        `Faturas em aberto: ${moneyPt(total)}`,
        ...rows.map((row) => `• ${row.name} — ${moneyPt(row.amount)} (vence ${dayPt(row.due_date)})`),
      ].join("\n"),
    };
  }
  if (/assinatura/.test(q)) {
    if (!activeSubs.length) return { answer: "Nenhuma assinatura ativa." };
    return {
      answer: [
        "Assinaturas ativas",
        ...activeSubs.map((sub) => `• ${sub.name} — ${moneyPt(sub.amount)} (próxima ${dayPt(sub.due_date)})`),
      ].join("\n"),
    };
  }
  if (/saldo|resumo/.test(q)) {
    const month = todayKey.slice(0, 7);
    const rows = allTransactions.filter((t) => String(t.date).slice(0, 7) === month);
    const income = rows.filter((t) => t.type === "income").reduce((s, t) => s + Number(t.amount), 0);
    const expense = rows.filter((t) => t.type === "expense").reduce((s, t) => s + Number(t.amount), 0);
    const totalBalance = allTransactions.reduce(
      (sum, t) => sum + (t.type === "income" ? Number(t.amount) : -Number(t.amount)),
      0
    );
    return {
      answer: [
        `Saldo total: ${moneyPt(totalBalance)}`,
        `• Receitas deste mês: ${moneyPt(income)}`,
        `• Despesas deste mês: ${moneyPt(expense)}`,
        `• Resultado deste mês: ${moneyPt(income - expense)}`,
      ].join("\n"),
    };
  }
  if (
    /economiz|poupar|guardar|dica|orcamento|reduzir|gast(o|ar) menos|sobrar|investir|cancelar|vale a pena|consigo|especific/.test(q)
    || /^\/?dicas?\b/.test(q)
    || q.trim().length >= 4
  ) {
    const month = todayKey.slice(0, 7);
    const rows = allTransactions.filter((t) => String(t.date).slice(0, 7) === month);
    const income = rows.filter((t) => t.type === "income").reduce((s, t) => s + Number(t.amount), 0);
    const expense = rows.filter((t) => t.type === "expense").reduce((s, t) => s + Number(t.amount), 0);
    const balance = income - expense;
    const rate = income > 0 ? Math.round((balance / income) * 100) : null;
    const byCat = new Map();
    for (const row of rows.filter((t) => t.type === "expense")) {
      const name = row.category_name || row.category || "Outros";
      byCat.set(name, (byCat.get(name) || 0) + Number(row.amount));
    }
    const topCats = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const subTotal = activeSubs.reduce((sum, sub) => sum + Number(sub.amount), 0);
    const priceySub = [...activeSubs].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    const wantSave = q.match(/guardar\s+(\d+[.,]?\d*)|economizar\s+(\d+[.,]?\d*)|(\d+[.,]?\d*)\s*(reais|r\$)/);
    const target = wantSave ? Number(String(wantSave[1] || wantSave[2] || wantSave[3] || "").replace(",", ".")) : null;
    const tips = [
      "Consultor (demo)",
      `Receitas ${moneyPt(income)} · despesas ${moneyPt(expense)} · saldo ${moneyPt(balance)}`,
      "",
    ];
    if (target && Number.isFinite(target) && target > 0) {
      if (balance >= target) tips.push(`• Sim: com a sobra atual de ${moneyPt(balance)}, ${moneyPt(target)} cabe este mês.`);
      else tips.push(`• Hoje a sobra é ${moneyPt(balance)}. Para chegar em ${moneyPt(target)}, falta cortar cerca de ${moneyPt(Math.max(0, target - balance))}.`);
    }
    if (/icloud|assinatura|cancelar|netflix|spotify/.test(q) && priceySub) {
      tips.push(`• Sua assinatura mais cara na demo é ${priceySub.name} (${moneyPt(priceySub.amount)}). Se quase não usa, cancelar libera esse valor todo mês.`);
    }
    if (rate != null && rate < 10) tips.push(`• Sobra de ${rate}% este mês. Tente guardar ao menos 10–20% da receita.`);
    else if (rate != null) tips.push(`• Você está com ~${rate}% de sobra. Dá para mandar parte para um cofrinho.`);
    if (topCats[0]) tips.push(`• Maior gasto: ${topCats[0][0]} (${moneyPt(topCats[0][1])}). Corte 10–15% nessa categoria.`);
    if (activeSubs.length) tips.push(`• Assinaturas ~${moneyPt(subTotal)}/mês. Vale pausar alguma que quase não usa?`);
    if (openDebts.length) {
      const debtTotal = openDebts.reduce((sum, d) => sum + Number(d.amount), 0);
      tips.push(`• Dívidas em aberto: ${moneyPt(debtTotal)}. Priorize a de maior juros.`);
    }
    tips.push("• No app real com IA ligada, a resposta fica ainda mais específica aos seus lançamentos.");
    return { answer: tips.join("\n") };
  }
  return {
    answer: [
      "Consultor BG Finance",
      "",
      "Pergunte em português, por exemplo:",
      "• Quanto eu pago no próximo mês?",
      "• O que vence este mês?",
      "• Quero economizar, me dá dicas",
    ].join("\n"),
  };
}

function previewApi(method, url, body) {
  if (url === "/incomes" || url.startsWith("/incomes/")) {
    seedPreviewIncomes();
    const parts = url.split("/").filter(Boolean);
    const id = parts[1];
    if (method === "POST" && parts[2] === "confirm") {
      const result = confirmPreviewIncome(id, body?.received === true);
      if (!result) return {};
      return result;
    }
    if (method === "GET") return { items: previewIncomes.map((item) => decorateIncome(item)), due: previewIncomes.filter((item) => decorateIncome(item).due) };
    if (method === "POST") {
      const kind = body.pay_kind || "monthly";
      const created = decorateIncome({
        id: ++previewSeq,
        name: body.name || "Salário",
        amount: Number(body.amount),
        pay_day: Number(body.pay_day),
        pay_kind: kind,
        next_date: nextPayDate(body.pay_day, today(), kind),
        last_posted_on: null,
        missed: false,
        active: body.active !== false,
      });
      previewIncomes.unshift(created);
      return created;
    }
    const index = previewIncomes.findIndex((item) => String(item.id) === id);
    if (index < 0) return {};
    if (method === "PUT") {
      const kind = body.pay_kind || previewIncomes[index].pay_kind || "monthly";
      previewIncomes[index] = decorateIncome({
        ...previewIncomes[index],
        ...body,
        amount: Number(body.amount),
        pay_day: Number(body.pay_day),
        pay_kind: kind,
        next_date: nextPayDate(body.pay_day, today(), kind),
        missed: false,
        active: body.active !== false,
      });
      return previewIncomes[index];
    }
    if (method === "DELETE") previewIncomes.splice(index, 1);
    return { deleted: 1 };
  }
  if (url === "/advisor/ask" && method === "POST") {
    return previewAdvisorAsk(body?.message || "");
  }
  if (url === "/telegram") {
    if (method === "DELETE") {
      previewTelegram.linked = false;
      return { linked: false };
    }
    return { configured: true, username: "bgfinance_bot", linked: previewTelegram.linked };
  }
  if (url === "/telegram/link" && method === "POST") {
    return { code: "DEMO42", username: "bgfinance_bot", expires_in: 900 };
  }
  if (url === "/me") {
    if (method === "DELETE") return { deleted: true };
    if (method === "PUT") {
      const nextEmail = body?.email != null ? String(body.email).trim().toLowerCase() : previewProfile.email;
      if (body?.newPassword || nextEmail !== previewProfile.email) {
        if (!body?.currentPassword) throw new Error("Informe a senha atual");
      }
      previewProfile = {
        ...previewProfile,
        ...(body?.name != null ? { name: String(body.name).trim() } : {}),
        ...(body?.email != null ? { email: nextEmail } : {}),
        ...(Object.prototype.hasOwnProperty.call(body || {}, "avatar") ? { avatar: body.avatar || null } : {}),
      };
    }
    return { ...previewProfile };
  }
  if (url === "/categories") {
    if (method === "POST") return { id: `custom-${++previewSeq}`, name: body.name, type: body.type, user_id: 1 };
    return [];
  }
  if (url === "/settings") {
    if (method === "PUT") {
      if (body?.charts) previewSettings.charts = { ...previewSettings.charts, ...body.charts };
      if (body?.onboarding) previewSettings.onboarding = { status: body.onboarding.status || null };
    }
    return { charts: { ...previewSettings.charts }, onboarding: { ...previewSettings.onboarding } };
  }
  if (url === "/imports/statement" && method === "POST") {
    let added = 0;
    let skipped = 0;
    const invoices = new Map();
    seedPreviewCards();
    seedPreviewDebts();
    const card = body.source === "card"
      ? previewCards.find((item) => String(item.id) === String(body.card_id))
      : null;
    if (body.source === "card" && !card) throw new Error("Escolha o cartao da fatura");
    for (const row of body?.rows || []) {
      const signed = Number(row.amount);
      const description = String(row.description || "").trim();
      const day = String(row.date || "").slice(0, 10);
      if (!description || !day || !Number.isFinite(signed) || signed === 0) {
        skipped += 1;
        continue;
      }
      const type = body.source === "card" ? (signed < 0 ? "income" : "expense") : signed < 0 ? "expense" : "income";
      const amount = Math.abs(signed);
      if (body.source === "card") {
        if (type !== "expense") {
          skipped += 1;
          continue;
        }
        const exists = (card.charges || []).some(
          (c) => c.description === description && Number(c.amount) === amount && String(c.spent_at).slice(0, 10) === day
        );
        if (exists) {
          skipped += 1;
          continue;
        }
        card.charges = card.charges || [];
        card.charges.push({
          id: ++previewSeq,
          card_id: card.id,
          description,
          amount,
          spent_at: day,
          paid_at: null,
        });
        added += 1;
        const month = day.slice(0, 7);
        invoices.set(month, (invoices.get(month) || 0) + amount);
        continue;
      }
      const exists = allTransactions.some(
        (t) => t.description === description && Number(t.amount) === amount && t.type === type && String(t.date).slice(0, 10) === day
      );
      if (exists) {
        skipped += 1;
        continue;
      }
      const createdId = ++previewSeq;
      allTransactions.push({
        id: createdId,
        position: createdId,
        description,
        amount,
        type,
        category_name: row.category || "Outros",
        date: day,
      });
      added += 1;
    }
    for (const [month, total] of invoices) {
      const name = `Fatura ${card.issuer} ${month.slice(5)}/${month.slice(0, 4)}`;
      const current = previewDebts.find((d) => d.name === name && String(d.card_id) === String(card.id) && !d.paid_at);
      const extra = Math.round(total * 100) / 100;
      if (current) current.amount = Math.round((Number(current.amount) + extra) * 100) / 100;
      else {
        previewDebts.unshift({
          id: ++previewSeq,
          name,
          kind: "credit_card",
          card_id: card.id,
          amount: extra,
          due_date: null,
          notes: "Importada da fatura",
          paid_at: null,
        });
      }
    }
    return { added, skipped, debts: invoices.size };
  }
  if (url === "/cards" || url.startsWith("/cards/")) {
    seedPreviewCards();
    const parts = url.split("/").filter(Boolean);
    const card = previewCards.find((item) => String(item.id) === String(parts[1]));
    if (method === "GET" && parts.length === 1) {
      return previewCards.map((item) => ({ ...item, charges: item.charges.map((charge) => ({ ...charge })) }));
    }
    if (method === "POST" && parts.length === 1) {
      const created = {
        id: ++previewSeq,
        issuer: body.issuer,
        nickname: body.nickname || null,
        brand: body.brand,
        last4: String(body.last4 || "").replace(/\D/g, "").slice(0, 4),
        color: body.color || null,
        credit_limit: Number(body.credit_limit),
        charges: [],
      };
      previewCards.unshift(created);
      return { ...created, charges: [] };
    }
    if (!card) return {};
    if (method === "POST" && parts[2] === "settle") {
      const amount = Number(body.amount);
      const paying = body.paid === true;
      let left = amount;
      const list = (paying
        ? card.charges.filter((charge) => !charge.paid_at)
        : card.charges.filter((charge) => charge.paid_at)
      ).sort((a, b) => {
        if (paying) return String(a.spent_at).localeCompare(String(b.spent_at)) || a.id - b.id;
        return String(b.paid_at).localeCompare(String(a.paid_at)) || b.id - a.id;
      });
      let settled = 0;
      for (const charge of list) {
        const value = Number(charge.amount);
        if (value - left > 0.009) break;
        charge.paid_at = paying ? new Date().toISOString() : null;
        left -= value;
        settled += 1;
      }
      return { settled, amount: Math.round((amount - left) * 100) / 100 };
    }
    if (method === "PUT" && parts.length === 2) {
      Object.assign(card, {
        issuer: body.issuer,
        nickname: body.nickname || null,
        brand: body.brand,
        last4: String(body.last4 || "").replace(/\D/g, "").slice(0, 4),
        color: body.color || null,
        credit_limit: Number(body.credit_limit),
      });
      return { ...card, charges: card.charges.map((charge) => ({ ...charge })) };
    }
    if (method === "DELETE" && parts.length === 2) {
      previewCards = previewCards.filter((item) => item !== card);
      return { deleted: 1 };
    }
    if (method === "POST" && parts[2] === "settle") {
      const amount = Number(body.amount);
      const paying = body.paid === true;
      let left = amount;
      const list = (paying
        ? card.charges.filter((charge) => !charge.paid_at)
        : card.charges.filter((charge) => charge.paid_at)
      ).sort((a, b) => {
        if (paying) return String(a.spent_at).localeCompare(String(b.spent_at)) || a.id - b.id;
        return String(b.paid_at).localeCompare(String(a.paid_at)) || b.id - a.id;
      });
      let settled = 0;
      for (const charge of list) {
        const value = Number(charge.amount);
        if (value - left > 0.009) break;
        charge.paid_at = paying ? new Date().toISOString() : null;
        left -= value;
        settled += 1;
      }
      return { settled, amount: Math.round((amount - left) * 100) / 100 };
    }
    if (method === "POST" && parts[4] === "place") return { placed: true };
    if (method === "POST" && parts[2] === "charges" && parts.length < 5) {
      const created = {
        id: ++previewSeq,
        card_id: card.id,
        description: body.description,
        amount: Number(body.amount),
        spent_at: body.spent_at,
        paid_at: body.paid ? new Date().toISOString() : null,
      };
      card.charges.unshift(created);
      return { ...created };
    }
    const charge = card.charges.find((item) => String(item.id) === String(parts[3]));
    if (method === "PUT" && charge) {
      Object.assign(charge, {
        description: body.description,
        amount: Number(body.amount),
        spent_at: body.spent_at,
        paid_at: body.paid ? charge.paid_at || new Date().toISOString() : null,
      });
      return { ...charge };
    }
    if (method === "POST" && parts[4] === "place") return { placed: true };
    if (method === "DELETE" && charge) {
      card.charges = card.charges.filter((item) => item !== charge);
      return { deleted: 1 };
    }
    return {};
  }
  if (url === "/debts" || url.startsWith("/debts/")) {
    seedPreviewDebts();
    const id = url.split("/")[2];
    if (method === "GET") return previewDebts.map((d) => ({ ...d }));
    if (method === "POST" && url.split("/")[3] === "place") return { placed: true };
    if (method === "POST") {
      const created = { ...body, id: ++previewSeq, paid_at: body.paid ? new Date().toISOString() : null };
      previewDebts.unshift(created);
      return { ...created };
    }
    const index = previewDebts.findIndex((d) => String(d.id) === id);
    if (method === "PUT" && index >= 0) {
      previewDebts[index] = {
        ...previewDebts[index],
        ...body,
        paid_at: body.paid ? previewDebts[index].paid_at || new Date().toISOString() : null,
      };
      return { ...previewDebts[index] };
    }
    if (method === "DELETE" && index >= 0) previewDebts.splice(index, 1);
    return {};
  }
  if (url === "/loans" || url.startsWith("/loans/")) {
    if (!previewLoans) {
      previewLoans = [
        {
          id: ++previewSeq,
          person: "Mãe",
          direction: "owe",
          amount: 1000,
          due_date: `${shiftMonth(today().slice(0, 7), 2)}-10`,
          notes: "Conserto do carro",
          payments: [{ id: ++previewSeq, amount: 300, paid_on: shiftDay(today(), -15) }],
        },
        { id: ++previewSeq, person: "João", direction: "owed", amount: 200, due_date: null, notes: "", payments: [] },
      ];
    }
    const parts = url.split("/").filter(Boolean);
    const loan = previewLoans.find((item) => String(item.id) === parts[1]);
    const copy = (item) => ({ ...item, payments: item.payments.map((payment) => ({ ...payment })) });
    if (method === "GET") return previewLoans.map(copy);
    if (method === "POST" && parts.length === 1) {
      const created = { id: ++previewSeq, ...body, due_date: body.due_date || null, payments: [] };
      previewLoans.unshift(created);
      return copy(created);
    }
    if (!loan) return {};
    if (parts[2] === "payments") {
      if (method === "POST") {
        loan.payments.unshift({ id: ++previewSeq, amount: Number(body.amount), paid_on: body.paid_on });
        loan.payments.sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)) || b.id - a.id);
      } else if (method === "DELETE") {
        loan.payments = loan.payments.filter((payment) => String(payment.id) !== parts[3]);
      }
      return copy(loan);
    }
    if (method === "PUT") Object.assign(loan, body, { due_date: body.due_date || null });
    if (method === "DELETE") previewLoans = previewLoans.filter((item) => item !== loan);
    return copy(loan);
  }
  if (url === "/subscriptions" || url.startsWith("/subscriptions/")) {
    seedPreviewSubs();
    const id = url.split("/")[2];
    if (method === "GET") return previewSubs.map((item) => ({ ...item }));
    if (method === "POST" && url.split("/")[3] === "place") return { placed: true };
    if (method === "POST") {
      const created = {
        id: ++previewSeq,
        name: body.name,
        cycle: body.cycle || "monthly",
        amount: body.amount,
        due_date: body.due_date || null,
        notes: body.notes || "",
        active: body.active !== false,
        pay_with: body.pay_with === "card" ? "card" : "other",
        billed_due: body.billed_due || null,
      };
      previewSubs.unshift(created);
      return { ...created };
    }
    const index = previewSubs.findIndex((item) => String(item.id) === id);
    if (method === "PUT" && index >= 0) {
      previewSubs[index] = { ...previewSubs[index], ...body, active: body.active !== false };
      return { ...previewSubs[index] };
    }
    if (method === "DELETE" && index >= 0) previewSubs.splice(index, 1);
    return {};
  }
  if (url === "/savings" || url.startsWith("/savings/")) {
    seedPreviewSavings();
    const parts = url.split("/").filter(Boolean);
    const id = parts[1];
    if (parts[2] === "entries") {
      const saving = previewSavings.find((item) => String(item.id) === id && item.kind === "piggy");
      if (!saving) return {};
      saving.entries = Array.isArray(saving.entries) ? saving.entries : [];
      if (method === "POST") {
        saving.entries.unshift({
          id: ++previewSeq,
          amount: Number(body.amount),
          deposited_at: String(body.deposited_at || today()).slice(0, 10),
        });
        saving.amount = Math.round(saving.entries.reduce((sum, entry) => sum + Number(entry.amount), 0) * 100) / 100;
        return { ...saving, entries: saving.entries.map((entry) => ({ ...entry })) };
      }
      if (method === "DELETE") {
        saving.entries = saving.entries.filter((entry) => String(entry.id) !== parts[3]);
        saving.amount = Math.round(saving.entries.reduce((sum, entry) => sum + Number(entry.amount), 0) * 100) / 100;
        return { deleted: 1 };
      }
      return {};
    }
    if (method === "GET") {
      return previewSavings.map((item) => ({
        ...item,
        entries: (item.entries || []).map((entry) => ({ ...entry })),
      }));
    }
    if (method === "POST" && parts[2] === "place") return { placed: true };
    if (method === "POST") {
      const copied = Array.isArray(body.entries)
        ? body.entries.map((entry) => ({
            id: ++previewSeq,
            amount: Number(entry.amount),
            deposited_at: String(entry.deposited_at).slice(0, 10),
          }))
        : [];
      const entries = copied.length
        ? copied
        : body.kind === "piggy" && Number(body.amount) > 0
          ? [{ id: ++previewSeq, amount: Number(body.amount), deposited_at: String(body.deposited_at || today()).slice(0, 10) }]
          : [];
      const created = {
        id: ++previewSeq,
        name: body.name,
        kind: body.kind || "investment",
        category: body.category,
        notes: body.notes || "",
        entries,
        amount: entries.length
          ? Math.round(entries.reduce((sum, entry) => sum + Number(entry.amount), 0) * 100) / 100
          : Number(body.amount) || 0,
      };
      previewSavings.unshift(created);
      return { ...created, entries: entries.map((entry) => ({ ...entry })) };
    }
    const index = previewSavings.findIndex((item) => String(item.id) === id);
    if (method === "PUT" && index >= 0) {
      const previous = previewSavings[index];
      const kind = body.kind || previous.kind;
      previewSavings[index] = {
        ...previous,
        ...body,
        kind,
        entries: kind === "piggy" ? previous.entries || [] : [],
        amount: kind === "piggy" ? previous.amount : body.amount,
      };
      return { ...previewSavings[index], entries: (previewSavings[index].entries || []).map((entry) => ({ ...entry })) };
    }
    if (method === "DELETE" && index >= 0) previewSavings.splice(index, 1);
    return {};
  }
  const id = url.split("/")[2];
  if (method === "POST" && (url.split("/")[3] === "move" || url.split("/")[3] === "place")) {
    return { moved: true, placed: true };
  }
  if (method === "GET") {
    return allTransactions.map((t) => ({ ...t }));
  }
  if (method === "POST") {
    const createdId = ++previewSeq;
    allTransactions.push({ ...body, id: createdId, position: createdId, category_name: body.category });
    return { id: createdId };
  }
  const index = allTransactions.findIndex((t) => String(t.id) === id);
  if (method === "PUT" && index >= 0) {
    allTransactions[index] = { ...allTransactions[index], ...body, category_name: body.category };
  }
  if (method === "DELETE" && index >= 0) allTransactions.splice(index, 1);
  return {};
}

async function api(method, url, body) {
  if (previewMode) return previewApi(method, url, body);
  const response = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "include",
    cache: "no-store",
  });
  if (handleAuth(response)) {
    const err = new Error("Sessão expirada");
    err.silent = true;
    throw err;
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Não foi possível completar a ação");
  return data;
}
