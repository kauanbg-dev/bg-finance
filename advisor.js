const db = require('./database');
const incomes = require('./incomes');

function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function money(value) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function plainMoney(value) {
  return money(value);
}

function spParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')) };
}

function monthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function shiftMonth(year, month, delta) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function monthLabel(year, month) {
  const label = new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatDay(raw) {
  const day = String(raw || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'sem data';
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^\p{L}\p{N}\s/]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSlashCommand(text) {
  return /^\/[A-Za-zÀ-ÿ_]/.test(String(text || '').trim());
}

function detectIntent(text) {
  const raw = String(text || '').trim();
  const cmd = raw.match(/^\/?([A-Za-zÀ-ÿ_]+)(?:@\w+)?(?:\s|$)/);
  if (cmd) {
    const name = normalize(cmd[1]).replace(/_/g, '');
    if (['proximo', 'proximomes', 'pagar'].includes(name)) return 'next_month';
    if (['vence', 'vencimentos', 'mes', 'este'].includes(name)) return 'this_month';
    if (['fatura', 'faturas'].includes(name)) return 'invoices';
    if (['cartao', 'cartoes', 'limite'].includes(name)) return 'cards';
    if (['assinatura', 'assinaturas', 'plano', 'planos'].includes(name)) return 'subs';
    if (['saldo', 'resumo'].includes(name)) return 'summary';
    if (['divida', 'dividas', 'aberto'].includes(name)) return 'open_debts';
    if (['investimento', 'investimentos', 'cofrinho', 'cofrinhos', 'guardado'].includes(name)) return 'savings';
    if (['emprestimo', 'emprestimos', 'pessoas', 'pessoa'].includes(name)) return 'loans';
    if (['extrato', 'ultimos', 'lancamentos'].includes(name)) return 'recent';
    if (['dica', 'dicas', 'economia', 'economizar', 'poupar', 'guardar', 'orcamento'].includes(name)) return 'tips';
    if (['ajuda', 'help', 'start', 'consultor'].includes(name)) return 'help';
    if (raw.startsWith('/')) return 'help';
  }

  const q = normalize(raw);
  if (!q) return 'help';
  // "como faço pra lançar / onde fica..." é dúvida de uso do app, não de economia
  if (/(como (eu )?(faco|fazer|lanco|lancar|cadastr|adicion|coloc|import|export|vincul|conect|apag|exclu|edit|mud|troc|marc|ativ|instal|defin|registr|crio|criar)|onde (eu )?(fica|vejo|ver|acho|encontro|lanco|cadastro|coloco|mudo|troco)|tem como|da pra (eu )?(lancar|importar|exportar|mudar|trocar|usar|ver))/.test(q)) return 'howto';
  // dicas / perguntas de economia antes dos atalhos de mês (ex.: "guardar 500 este mês")
  if (/(economiz|poupar|guardar|orcamento|dica|reduzir gasto|gast(o|ar) menos|sobrar|consigo |vale (a )?pena|cancelar)/.test(q)) return 'tips';
  if (/(proximo mes|mes que vem|quanto (eu )?pago|quanto (eu )?tenho que pagar|o que (eu )?pago)/.test(q)) return 'next_month';
  if (/(o que vence|vencimento|atrasad|vence (hoje|amanha|essa|esta)|o que (eu )?pago este mes|venc(e|em) (este|esse) mes)/.test(q)) return 'this_month';
  if (/(este mes|esse mes)/.test(q) && /(vence|pagar|conta|divida|fatura)/.test(q)) return 'this_month';
  if (/fatura/.test(q)) return 'invoices';
  if (/(cartao|cartoes|limite)/.test(q)) return 'cards';
  if (/(assinatura|netflix|spotify|plano mensal)/.test(q)) return 'subs';
  if (/(investi|cofrinho|guardado|reserva)/.test(q)) return 'savings';
  if (/(me deve|me devem|emprest|devo (pra|para|ao|a )|quem (me )?deve)/.test(q)) return 'loans';
  if (/(extrato|ultimos lancamentos|ultimas (compras|despesas))/.test(q)) return 'recent';
  if (/(saldo|resumo|receita|despesa)/.test(q)) return 'summary';
  if (/(divida|em aberto|falta pagar)/.test(q)) return 'open_debts';
  if (/(ajuda|o que (voce|vc) (faz|sabe)|consultor)/.test(q)) return 'help';
  // pergunta aberta / específica → IA (com fallback de dicas)
  if (q.length >= 4) return 'ai';
  return 'help';
}

function aiConfigured() {
  return Boolean(String(
    process.env.GROQ_API_KEY
    || process.env.AI_GATEWAY_API_KEY
    || process.env.OPENAI_API_KEY
    || ''
  ).trim());
}

function aiConfig() {
  const groq = String(process.env.GROQ_API_KEY || '').trim();
  if (groq) {
    return {
      name: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: groq,
      // grátis e boa na faixa free da Groq (sem cartão)
      model: String(process.env.ADVISOR_AI_MODEL || 'openai/gpt-oss-120b').trim(),
    };
  }
  const gateway = String(process.env.AI_GATEWAY_API_KEY || '').trim();
  if (gateway) {
    return {
      name: 'gateway',
      url: 'https://ai-gateway.vercel.sh/v1/chat/completions',
      key: gateway,
      model: String(process.env.ADVISOR_AI_MODEL || 'openai/gpt-4o-mini').trim(),
    };
  }
  return {
    name: 'openai',
    url: 'https://api.openai.com/v1/chat/completions',
    key: String(process.env.OPENAI_API_KEY || '').trim(),
    model: String(process.env.ADVISOR_AI_MODEL || 'gpt-4o-mini').trim(),
  };
}

function inlineHtml(line) {
  return escapeHtml(line).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
}

function answer(lines, { html = true } = {}) {
  const textPlain = lines.join('\n');
  if (!html) return { textHtml: textPlain, textPlain };
  const textHtml = lines.map(inlineHtml).join('\n');
  return { textHtml, textPlain };
}

function helpAnswer() {
  return answer([
    '**Consultor BG Finance**',
    '',
    'Pode perguntar qualquer coisa sobre o seu dinheiro ou sobre o app, por exemplo:',
    '• Quanto eu pago no próximo mês?',
    '• Quanto gastei com alimentação este mês? E no mês passado?',
    '• Quanto ainda tenho de limite no cartão?',
    '• Quem me deve dinheiro?',
    '• Consigo guardar 500 reais por mês?',
    '• Em quantos meses junto R$ 5.000 no cofrinho?',
    '• Como importo o extrato do banco?',
    '',
    'No Telegram também valem:',
    '/saldo  /proximo  /vence  /faturas  /cartoes  /dividas  /assinaturas  /investimentos  /emprestimos  /extrato  /dicas',
  ]);
}

function sumAmounts(rows) {
  return rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
}

function listBlock(title, rows, emptyLabel, mapLine, limit = 10) {
  if (!rows.length) return [`${title}: ${emptyLabel}`];
  const extra = rows.length > limit ? [`  (+${rows.length - limit} itens não listados)`] : [];
  return [
    `${title} (${rows.length} ${rows.length === 1 ? 'item' : 'itens'}, total ${plainMoney(sumAmounts(rows))}):`,
    ...rows.slice(0, limit).map(mapLine),
    ...extra,
  ];
}

function todayKey(now = spParts()) {
  return `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
}

function cardName(row) {
  const brand = row.brand ? ` ${String(row.brand).toUpperCase()}` : '';
  return row.nickname ? `${row.nickname} (${row.issuer}${brand})` : `${row.issuer}${brand}`;
}

function payKindLabel(row) {
  if (row.pay_kind === 'business') return `${row.pay_day}º dia útil`;
  if (row.pay_kind === 'biweekly') return `quinzenal (dia ${row.pay_day} e dia ${Math.min(Number(row.pay_day) + 15, 31)})`;
  return `todo dia ${row.pay_day}`;
}

async function loadCards(userId) {
  const result = await db.query(
    `SELECT c.id, c.issuer, c.nickname, c.brand, c.credit_limit::float8 AS credit_limit,
            COALESCE(SUM(ch.amount) FILTER (WHERE ch.paid_at IS NULL), 0)::float8 AS used,
            COALESCE(SUM(ch.amount) FILTER (
              WHERE TO_CHAR(ch.spent_at, 'YYYY-MM') = TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
            ), 0)::float8 AS month_spent,
            (SELECT d.due_date::text FROM debts d
              WHERE d.card_id = c.id AND d.paid_at IS NULL
              ORDER BY d.due_date NULLS LAST LIMIT 1) AS invoice_due,
            (SELECT d.amount::float8 FROM debts d
              WHERE d.card_id = c.id AND d.paid_at IS NULL
              ORDER BY d.due_date NULLS LAST LIMIT 1) AS invoice_amount
     FROM cards c
     LEFT JOIN card_charges ch ON ch.card_id = c.id
     WHERE c.user_id = $1
     GROUP BY c.id
     ORDER BY c.id`,
    [userId]
  );
  return result.rows.map((row) => ({
    ...row,
    credit_limit: Number(row.credit_limit),
    used: Number(row.used),
    month_spent: Number(row.month_spent),
    available: Number(row.credit_limit) - Number(row.used),
  }));
}

async function loadSavings(userId) {
  const result = await db.query(
    `SELECT s.name, s.kind, s.category, s.amount::float8 AS amount,
            (SELECT MAX(e.deposited_at)::text FROM piggy_entries e WHERE e.saving_id = s.id AND e.amount > 0) AS last_deposit
     FROM savings s
     WHERE s.user_id = $1
     ORDER BY s.amount DESC, s.id
     LIMIT 20`,
    [userId]
  );
  return result.rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

async function loadLoans(userId) {
  const result = await db.query(
    `SELECT l.person, l.direction, l.amount::float8 AS amount, l.due_date::text AS due_date, l.notes,
            COALESCE((SELECT SUM(p.amount) FROM person_loan_payments p WHERE p.loan_id = l.id), 0)::float8 AS paid
     FROM person_loans l
     WHERE l.user_id = $1
     ORDER BY l.due_date NULLS LAST, l.id
     LIMIT 40`,
    [userId]
  );
  return result.rows
    .map((row) => ({ ...row, amount: Number(row.amount), paid: Number(row.paid), left: Number(row.amount) - Number(row.paid) }))
    .filter((row) => row.left > 0.004);
}

async function buildContext(userId) {
  const now = spParts();
  const today = todayKey(now);
  const next = shiftMonth(now.year, now.month, 1);
  const prev = shiftMonth(now.year, now.month, -1);
  const curKey = monthKey(now.year, now.month);
  const prevKey = monthKey(prev.year, prev.month);
  const first = shiftMonth(now.year, now.month, -5);
  const [user, summary, history, cats, bigOnes, salaries, subs, debts, recent, items, cards, savings, loans] = await Promise.all([
    db.query('SELECT name FROM users WHERE id = $1', [userId]),
    db.query(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0)::float8 AS total_balance,
         COUNT(*)::int AS total_count,
         MIN(date AT TIME ZONE 'America/Sao_Paulo')::date::text AS first_day
       FROM transactions
       WHERE user_id = $1`,
      [userId]
    ),
    db.query(
      `SELECT TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS ym,
              COALESCE(SUM(amount) FILTER (WHERE type = 'income'), 0)::float8 AS income,
              COALESCE(SUM(amount) FILTER (WHERE type = 'expense'), 0)::float8 AS expense
       FROM transactions
       WHERE user_id = $1
         AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') >= $2
       GROUP BY ym
       ORDER BY ym`,
      [userId, monthKey(first.year, first.month)]
    ),
    db.query(
      `SELECT TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS ym, t.type,
              COALESCE(c.name, 'Outros') AS name, SUM(t.amount)::float8 AS total, COUNT(*)::int AS count
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = $1
         AND TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') IN ($2, $3)
       GROUP BY ym, t.type, COALESCE(c.name, 'Outros')
       ORDER BY total DESC`,
      [userId, curKey, prevKey]
    ),
    db.query(
      `SELECT t.description, t.amount::float8 AS amount,
              TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'DD/MM') AS day,
              COALESCE(c.name, 'Outros') AS category
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = $1
         AND t.type = 'expense'
         AND TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') = $2
       ORDER BY t.amount DESC
       LIMIT 5`,
      [userId, curKey]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, pay_day, pay_kind, next_date::text AS next_date, missed
       FROM income_schedules
       WHERE user_id = $1 AND active = TRUE
       ORDER BY next_date, id
       LIMIT 6`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, cycle, due_date::text AS due_date, pay_with
       FROM subscriptions
       WHERE user_id = $1 AND active = TRUE
       ORDER BY amount DESC
       LIMIT 20`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date, kind, notes
       FROM debts
       WHERE user_id = $1 AND paid_at IS NULL
       ORDER BY due_date NULLS LAST, amount DESC
       LIMIT 20`,
      [userId]
    ),
    db.query(
      `SELECT t.description, t.amount::float8 AS amount, t.type,
              TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'DD/MM') AS day,
              COALESCE(c.name, 'Outros') AS category
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = $1
       ORDER BY t.date DESC, t.position DESC, t.id DESC
       LIMIT 12`,
      [userId]
    ),
    loadDueItems(userId),
    loadCards(userId),
    loadSavings(userId),
    loadLoans(userId),
  ]);

  const byMonth = new Map(history.rows.map((row) => [row.ym, { income: Number(row.income), expense: Number(row.expense) }]));
  const cur = byMonth.get(curKey) || { income: 0, expense: 0 };
  const monthlyResult = cur.income - cur.expense;
  const totalBalance = Number(summary.rows[0].total_balance);
  const savingsRate = cur.income > 0 ? Math.round((monthlyResult / cur.income) * 100) : null;
  const thisDue = items.filter((item) => inMonth(item, now.year, now.month)).sort((a, b) => a.due.localeCompare(b.due));
  const nextDue = items.filter((item) => inMonth(item, next.year, next.month)).sort((a, b) => a.due.localeCompare(b.due));
  const late = items.filter((item) => isLate(item, today)).sort((a, b) => a.due.localeCompare(b.due));
  const todayBr = `${String(now.day).padStart(2, '0')}/${String(now.month).padStart(2, '0')}/${now.year}`;
  const weekday = new Date(Date.UTC(now.year, now.month - 1, now.day, 12)).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
  const daysInMonth = new Date(Date.UTC(now.year, now.month, 0)).getUTCDate();
  const firstName = String(user.rows[0]?.name || '').trim().split(/\s+/)[0] || '';

  const catLines = (ym, type) => cats.rows
    .filter((row) => row.ym === ym && row.type === type)
    .slice(0, 10)
    .map((row) => `• ${row.name}: ${plainMoney(row.total)} (${row.count} lanç.)`);

  const pastMonths = [];
  for (let i = -5; i <= 0; i += 1) {
    const m = shiftMonth(now.year, now.month, i);
    const key = monthKey(m.year, m.month);
    const row = byMonth.get(key);
    if (!row) continue;
    pastMonths.push(`• ${monthLabel(m.year, m.month)}: receitas ${plainMoney(row.income)} · despesas ${plainMoney(row.expense)} · resultado ${plainMoney(row.income - row.expense)}${i === 0 ? ' (mês em andamento)' : ''}`);
  }
  const closed = pastMonths.length ? history.rows.filter((row) => row.ym < curKey) : [];
  const avgExpense = closed.length ? closed.reduce((s, r) => s + Number(r.expense), 0) / closed.length : null;
  const avgIncome = closed.length ? closed.reduce((s, r) => s + Number(r.income), 0) / closed.length : null;

  const invested = savings.filter((row) => row.kind === 'investment');
  const piggies = savings.filter((row) => row.kind === 'piggy');
  const owe = loans.filter((row) => row.direction === 'owe');
  const owed = loans.filter((row) => row.direction === 'owed');
  const subsMonthly = subs.rows.reduce((s, r) => s + (r.cycle === 'yearly' ? Number(r.amount) / 12 : Number(r.amount)), 0);

  const lines = [
    `Pessoa: ${firstName || '(sem nome cadastrado)'}`,
    `Hoje: ${weekday}, ${todayBr} (dia ${now.day} de ${daysInMonth}; fuso America/Sao_Paulo)`,
    `Lançamentos cadastrados: ${summary.rows[0].total_count}${summary.rows[0].first_day ? ` (desde ${formatDay(summary.rows[0].first_day)}/${summary.rows[0].first_day.slice(0, 4)})` : ''}`,
    `Saldo total acumulado (receitas − despesas de todos os lançamentos): ${plainMoney(totalBalance)}`,
    '',
    `== Mês atual: ${monthLabel(now.year, now.month)} ==`,
    `Receitas: ${plainMoney(cur.income)}`,
    `Despesas: ${plainMoney(cur.expense)}`,
    `Resultado: ${plainMoney(monthlyResult)}${savingsRate == null ? '' : ` (taxa de economia ${savingsRate}%)`}`,
    'Despesas por categoria no mês atual:',
    ...(catLines(curKey, 'expense').length ? catLines(curKey, 'expense') : ['• nenhuma despesa lançada']),
    'Receitas por categoria no mês atual:',
    ...(catLines(curKey, 'income').length ? catLines(curKey, 'income') : ['• nenhuma receita lançada']),
    'Maiores despesas do mês atual:',
    ...(bigOnes.rows.length
      ? bigOnes.rows.map((row) => `• ${row.day} ${row.description} (${row.category}) ${plainMoney(row.amount)}`)
      : ['• nenhuma']),
    '',
    `== Mês passado: ${monthLabel(prev.year, prev.month)} ==`,
    'Despesas por categoria no mês passado:',
    ...(catLines(prevKey, 'expense').length ? catLines(prevKey, 'expense') : ['• nenhuma despesa lançada']),
    'Receitas por categoria no mês passado:',
    ...(catLines(prevKey, 'income').length ? catLines(prevKey, 'income') : ['• nenhuma receita lançada']),
    '',
    '== Histórico dos últimos 6 meses ==',
    ...(pastMonths.length ? pastMonths : ['• sem lançamentos no período']),
    avgExpense == null
      ? 'Média mensal (meses fechados): sem histórico suficiente'
      : `Média mensal dos meses fechados acima: receitas ${plainMoney(avgIncome)} · despesas ${plainMoney(avgExpense)}`,
    '',
    '== Salários / rendas fixas ==',
    ...(salaries.rows.length
      ? salaries.rows.map((row) => {
          const info = incomes.decorate(row, today);
          const status = info.late
            ? ` (ATRASADO: o prazo era ${formatDay(info.deadline)} e a pessoa ainda não confirmou que caiu)`
            : info.due
              ? ` (ainda NO PRAZO, pode cair até ${formatDay(info.deadline)}; não é atraso${info.waiting ? '; a pessoa disse que ainda não caiu' : ''})`
              : ' (só vira receita depois que a pessoa confirma que caiu)';
          return `• ${row.name} ${plainMoney(row.amount)} — ${payKindLabel(row)}; próximo ${formatDay(row.next_date)}${status}`;
        })
      : ['• nenhum cadastrado (dá para definir no Painel, em Salário → Definir)']),
    '',
    '== Contas a pagar ==',
    ...listBlock('Atrasados', late, 'nenhum', (item) => `• ${item.name} — ${plainMoney(item.amount)} (venceu ${formatDay(item.due)}; ${item.label})`),
    ...listBlock('Vencem este mês', thisDue, 'nada cadastrado', (item) => `• ${item.name} — ${plainMoney(item.amount)} (vence ${formatDay(item.due)}; ${item.label}${item.due < today ? '; atrasado' : ''})`),
    ...listBlock('Vencem no próximo mês', nextDue, 'nada cadastrado', (item) => `• ${item.name} — ${plainMoney(item.amount)} (vence ${formatDay(item.due)}; ${item.label})`),
    '',
    '== Dívidas em aberto (aba Dívidas) ==',
    ...listBlock(
      'Dívidas',
      debts.rows,
      'nenhuma',
      (row) => `• ${row.name} — ${plainMoney(row.amount)} (vence ${formatDay(row.due_date)}; ${row.kind === 'credit_card' ? 'fatura de cartão' : row.kind === 'loan' ? 'empréstimo/financiamento' : 'outra'}${row.notes ? `; obs: ${String(row.notes).slice(0, 60)}` : ''})`,
      15
    ),
    '',
    '== Cartões de crédito ==',
    ...(cards.length
      ? cards.map((row) => `• ${cardName(row)}: limite ${plainMoney(row.credit_limit)}, usado (compras não pagas) ${plainMoney(row.used)}, disponível ${plainMoney(row.available)}; compras feitas este mês ${plainMoney(row.month_spent)}${row.invoice_amount != null ? `; fatura em aberto ${plainMoney(row.invoice_amount)}${row.invoice_due ? ` vence ${formatDay(row.invoice_due)}` : ''}` : ''}`)
      : ['• nenhum cartão cadastrado']),
    '',
    '== Assinaturas ativas ==',
    subs.rows.length ? `Custo equivalente por mês: ${plainMoney(subsMonthly)}` : '',
    ...(subs.rows.length
      ? subs.rows.map((row) => `• ${row.name} — ${plainMoney(row.amount)} ${row.cycle === 'yearly' ? 'por ano' : 'por mês'}; próxima cobrança ${formatDay(row.due_date)}; paga com ${row.pay_with === 'card' ? 'cartão' : 'outro meio'}`)
      : ['• nenhuma']),
    '',
    '== Investimentos e cofrinhos ==',
    `Total guardado: ${plainMoney(sumAmounts(savings))} (investimentos ${plainMoney(sumAmounts(invested))} · cofrinhos ${plainMoney(sumAmounts(piggies))})`,
    ...(savings.length
      ? savings.map((row) => `• ${row.name} — ${plainMoney(row.amount)} (${row.kind === 'piggy' ? 'cofrinho' : 'investimento'}; ${row.category}${row.last_deposit ? `; último depósito ${formatDay(row.last_deposit)}` : ''})`)
      : ['• nada cadastrado']),
    '',
    '== Empréstimos entre pessoas (aba Dívidas → Pessoas) ==',
    ...listBlock('Eu devo', owe.map((row) => ({ ...row, total: row.amount, amount: row.left })), 'ninguém', (row) => `• ${row.person} — falta ${plainMoney(row.left)} de ${plainMoney(row.total)}${row.paid > 0 ? ` (já pago ${plainMoney(row.paid)})` : ''}; vence ${formatDay(row.due_date)}`),
    ...listBlock('Me devem', owed.map((row) => ({ ...row, amount: row.left })), 'ninguém', (row) => `• ${row.person} — falta receber ${plainMoney(row.left)}${row.paid > 0 ? ` (já recebido ${plainMoney(row.paid)})` : ''}; vence ${formatDay(row.due_date)}`),
    '',
    '== Últimos lançamentos ==',
    ...(recent.rows.length
      ? recent.rows.map((row) => `• ${row.day} ${row.description} (${row.category}) ${row.type === 'income' ? '+' : '-'}${plainMoney(row.amount)}`)
      : ['• nenhum']),
  ];

  return lines.filter((line, index, arr) => !(line === '' && arr[index - 1] === '')).join('\n');
}

function formatAiAnswer(text) {
  const raw = String(text || '')
    .replace(/\r/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/gm, '**$1**')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\*\*\*\*/g, '')
    .replace(/__(.*?)__/g, '**$1**')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .trim();

  const cleaned = [];
  const rawLines = raw.split('\n');
  const isRule = (value) => /^\|?\s*:?-{2,}/.test(String(value || '').trim());
  rawLines.forEach((line, index) => {
    // cabeçalho de tabela (linha seguida de |---|) não vira tópico
    if (/^\|.*\|$/.test(line.trim()) && isRule(rawLines[index + 1])) rawLines[index] = '';
  });
  for (const line of rawLines) {
    let trimmed = line.trim();
    if (!trimmed) {
      if (cleaned.length && cleaned[cleaned.length - 1] !== '') cleaned.push('');
      continue;
    }
    // tabelas em markdown viram tópicos
    if (isRule(trimmed)) continue;
    if (/^\|.*\|$/.test(trimmed)) {
      const cells = trimmed.split('|').map((cell) => cell.trim()).filter(Boolean);
      if (!cells.length) continue;
      trimmed = `• ${cells.join(' — ')}`;
    }
    if (/^(contexto|json|nota do modelo)\s*:/i.test(trimmed)) continue;
    if (/^\{[\s\S]*\}$/.test(trimmed)) continue;
    cleaned.push(
      trimmed
        .replace(/^[-*•]\s+/, '• ')
        .replace(/^(\d+)[.)]\s+/, '$1) ')
        .replace(/^\*\*\s*(.+?)\s*\*\*$/, '**$1**')
    );
  }
  while (cleaned.length && cleaned[0] === '') cleaned.shift();
  while (cleaned.length && cleaned[cleaned.length - 1] === '') cleaned.pop();
  if (!cleaned.length) return answer(['Não consegui montar a resposta agora. Pode perguntar de outro jeito?']);
  return answer(cleaned.slice(0, 45));
}

async function callChatModel(cfg, messages) {
  const isGroqOss = cfg.name === 'groq' && /gpt-oss/i.test(cfg.model);
  const body = {
    model: cfg.model,
    temperature: Number.isFinite(cfg.temperature) ? cfg.temperature : 0.25,
    messages,
  };
  // gpt-oss na Groq gasta tokens em raciocínio; max_tokens baixo devolve content vazio
  if (cfg.name === 'groq') {
    body.max_completion_tokens = 2400;
    if (isGroqOss) body.reasoning_effort = cfg.reasoning || 'medium';
  } else {
    body.max_tokens = 1100;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeout || 25000);
  try {
    const response = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const msg = data?.error?.message || `IA HTTP ${response.status}`;
      throw new Error(msg);
    }
    const message = data?.choices?.[0]?.message || {};
    const content = String(message.content || '').trim();
    if (content) return content;
    throw new Error('IA sem resposta (content vazio)');
  } finally {
    clearTimeout(timer);
  }
}

const APP_GUIDE = [
  'Guia do BG Finance (use para explicar onde fica cada coisa e como fazer):',
  '• Menu de baixo: Painel, Cartões, Dívidas e "Mais" (Assinaturas, Investimentos, Consultor, Ajustes). No computador o menu fica na lateral.',
  '• Painel: saldo total, receitas, despesas e taxa de economia do mês; setas para trocar de mês; botão de novo lançamento (receita ou despesa, com valor, descrição, categoria e data; dá para criar categoria nova com "+ Nova"). Na lista "Lançamentos" dá para filtrar, ordenar, editar e excluir. "Gráficos" (botão Mostrar): fluxo mensal, por categoria, composição, evolução diária e tabela dinâmica.',
  '• Salário: no Painel, em Salário → Definir: nome, valor, como cai (no mês, dia útil ou quinzena) e o dia. No dia combinado o app pergunta se caiu e só então lança a receita.',
  '• Cartões: "Adicionar cartão" (banco, bandeira, final, limite, cor, apelido). Em cada cartão: "Lançar no extrato" para registrar compras (a pagar ou pago), ver Faturas e Extrato; o limite disponível desconta as compras não pagas. A fatura aparece também em Dívidas.',
  '• Dívidas: "Adicionar dívida" (cartão, empréstimo ou outra; valor, vencimento, observação; em aberto ou paga). Resumos: Em aberto, Atrasadas, Prestes a vencer, Próximo mês; seção Pagas. Mais abaixo, "Pessoas": empréstimos "Eu devo" / "Me devem" com pagamentos parciais e seção Quitados.',
  '• Mais → Assinaturas: "Adicionar assinatura" (mensal ou anual, valor, vencimento, pago com cartão ou outro meio). Mostra Por mês, Atrasadas, Prestes a vencer, Próximo mês, Pagas e Canceladas.',
  '• Mais → Investimentos: investimentos e cofrinhos (com depósitos e data); mostra Total guardado, Investimentos e Cofrinhos.',
  '• Mais → Ajustes: Cadastro (nome, e-mail, foto, senha; trocar e-mail exige confirmar pelo link), Aparência (tema claro ou escuro), Importar extrato (CSV ou OFX de qualquer banco, da conta ou da fatura do cartão), Gráficos (escolher quais aparecem), Exportar (CSV dos lançamentos), Telegram (gerar código e mandar /vincular CODIGO ao bot).',
  '• Telegram: /saldo, /proximo, /vence, /faturas, /cartoes, /dividas, /assinaturas, /investimentos, /emprestimos, /extrato, /dicas, /gasto 49,90 mercado (lança despesa), /receita 1500 salario (lança receita), /limpar (zera a conversa), /desvincular. Também aceita perguntas livres.',
  '• Login: e-mail e senha ou "Entrar com Google"; "Esqueceu a senha?" na tela de login manda um link. Login de aparelho novo gera aviso por e-mail/Telegram.',
  '• O app pode ser instalado no celular ou computador pelo navegador ("Adicionar à tela inicial" / "Instalar app").',
].join('\n');

function advisorSystemPrompt() {
  return [
    'Você é o Consultor do BG Finance, assistente financeiro pessoal dentro do app BG Finance. Fale em português do Brasil, como numa conversa de WhatsApp: direto, amigável, sem enrolação.',
    '',
    'O que você responde:',
    'a) Qualquer pergunta sobre os dados financeiros da pessoa (saldo, gastos, categorias, contas, faturas, cartões, assinaturas, dívidas, empréstimos, investimentos, salário, comparações entre meses, metas, simulações).',
    'b) Qualquer dúvida de como usar o BG Finance (use o guia abaixo).',
    'c) Dúvidas gerais de finanças pessoais (orçamento, reserva de emergência, juros, dívidas, como começar a investir), de forma educativa. Não recomende ativo, banco ou corretora específicos e não prometa rentabilidade.',
    'Se a pergunta não tiver nada a ver com finanças nem com o app, responda em 1 frase gentil que você é focado em finanças e no BG Finance e sugira algo útil que você pode responder.',
    '',
    'Como responder bem:',
    '1) Entenda exatamente o que foi perguntado e responda isso primeiro, na 1ª linha (o número ou a conclusão).',
    '2) Use SOMENTE os dados do resumo financeiro. Nunca invente valores, datas, contas ou lançamentos. Se algo não aparece no resumo, diga isso e explique onde cadastrar no app.',
    '3) Faça as contas que a pergunta pedir (somas, diferenças, médias, porcentagens, quanto sobra, em quantos meses atinge uma meta) e mostre a conta de forma curta (ex.: R$ 3.000,00 − R$ 2.100,00 = R$ 900,00). Confira as contas antes de responder.',
    '4) Use o histórico da conversa para entender continuações ("e no mês passado?", "e esse aí?", "pode detalhar?").',
    '5) Se a pergunta for ambígua, responda a interpretação mais provável e diga em poucas palavras qual foi.',
    '6) Você não consegue lançar, editar ou apagar nada. Se pedirem, explique o passo a passo no app (e, se for lançar gasto/receita, cite também /gasto e /receita no Telegram).',
    '7) Para "consigo comprar/guardar X?" considere resultado do mês, o que ainda vence até o fim do mês, atrasados e a média dos meses anteriores; dê um sim/não claro com o motivo.',
    '8) Valores sempre em R$ no padrão brasileiro (R$ 1.250,00). Datas em DD/MM.',
    '9) Nunca peça senha, código de verificação ou número completo de cartão.',
    '10) Só diga que o salário está atrasado quando o resumo marcar ATRASADO (passou do prazo). Se estiver no prazo, diga que ainda pode cair até a data do prazo.',
    '',
    'Formato:',
    '• Texto simples. Pode usar **negrito** só para destacar o número principal ou um título curto.',
    '• Depois da 1ª linha, use tópicos com "• " quando houver lista ou detalhes (até ~8 tópicos). Passos de "como fazer" podem ser numerados (1), 2), 3)).',
    '• Se fizer sentido, termine com uma linha "Próximo passo: ..." com uma ação prática.',
    '• Sem tabelas, sem títulos com #, sem JSON, sem repetir a pergunta. Tamanho ideal: até ~1.200 caracteres; só passe disso se a pessoa pedir detalhes.',
    '• Evite jargão em inglês. Prefira: sobra, falta, atraso, vencimento, reserva.',
    '',
    APP_GUIDE,
  ].join('\n');
}

function cleanHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
    .map((item) => ({ role: item.role, content: item.content.replace(/\s+\n/g, '\n').trim().slice(0, 1500) }))
    .filter((item) => item.content)
    .slice(-8);
}

async function askWithAi(userId, text, history = []) {
  const cfg = aiConfig();
  if (!cfg.key) throw new Error('IA nao configurada');
  const briefing = await buildContext(userId);
  const question = String(text || '').trim();
  const messages = [
    { role: 'system', content: advisorSystemPrompt() },
    {
      role: 'system',
      content: `Resumo financeiro atual da conta (fonte única da verdade; dados privados da pessoa):\n${briefing}`,
    },
    ...cleanHistory(history),
    { role: 'user', content: question },
  ];

  const callCfg = { ...cfg, temperature: 0.2 };

  try {
    const content = await callChatModel(callCfg, messages);
    return formatAiAnswer(content);
  } catch (err) {
    if (cfg.name === 'groq' && cfg.model !== 'openai/gpt-oss-20b') {
      console.error('Consultor IA (modelo principal) falhou:', err.message);
      const fallback = { ...callCfg, model: 'openai/gpt-oss-20b', reasoning: 'low', timeout: 20000 };
      const content = await callChatModel(fallback, messages);
      return formatAiAnswer(content);
    }
    throw err;
  }
}

async function monthSummary(userId) {
  const result = await db.query(
    `SELECT
       COALESCE(SUM(amount) FILTER (
         WHERE type = 'income'
           AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
               TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
       ), 0)::float8 AS monthly_income,
       COALESCE(SUM(amount) FILTER (
         WHERE type = 'expense'
           AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
               TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
       ), 0)::float8 AS monthly_expense,
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0)::float8 AS total_balance
     FROM transactions
     WHERE user_id = $1`,
    [userId]
  );
  const income = Number(result.rows[0].monthly_income);
  const expense = Number(result.rows[0].monthly_expense);
  const totalBalance = Number(result.rows[0].total_balance);
  const now = spParts();
  return answer([
    `**Saldo total: ${plainMoney(totalBalance)}**`,
    `**${monthLabel(now.year, now.month)}**`,
    `Receitas: ${plainMoney(income)}`,
    `Despesas: ${plainMoney(expense)}`,
    `Resultado: ${plainMoney(income - expense)}`,
  ]);
}

async function openDebts(userId) {
  const result = await db.query(
    `SELECT name, amount::float8 AS amount, due_date::text AS due_date, kind
     FROM debts
     WHERE user_id = $1 AND paid_at IS NULL
     ORDER BY due_date NULLS LAST, id
     LIMIT 20`,
    [userId]
  );
  if (!result.rows.length) return answer(['Nenhuma dívida em aberto.']);
  const total = result.rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const lines = [
    `**Em aberto: ${plainMoney(total)}**`,
    ...result.rows.map((row) => `• ${row.name} — ${plainMoney(row.amount)} (${formatDay(row.due_date)})`),
  ];
  return answer(lines);
}

async function loadDueItems(userId) {
  const [debts, subs, loans] = await Promise.all([
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date, kind, 'debt' AS source
       FROM debts
       WHERE user_id = $1 AND paid_at IS NULL AND due_date IS NOT NULL`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date, 'subscription' AS source
       FROM subscriptions
       WHERE user_id = $1 AND active = TRUE AND due_date IS NOT NULL`,
      [userId]
    ),
    db.query(
      `SELECT person AS name, amount::float8 AS amount, due_date::text AS due_date, direction, 'loan' AS source
       FROM person_loans l
       WHERE user_id = $1
         AND due_date IS NOT NULL
         AND COALESCE((SELECT SUM(amount) FROM person_loan_payments p WHERE p.loan_id = l.id), 0) < l.amount`,
      [userId]
    ),
  ]);

  const items = [];
  for (const row of debts.rows) {
    items.push({
      name: row.name,
      amount: Number(row.amount),
      due: String(row.due_date).slice(0, 10),
      kind: row.kind,
      source: 'debt',
      label: row.kind === 'credit_card' || /fatura/i.test(row.name) ? 'Fatura' : 'Dívida',
    });
  }
  for (const row of subs.rows) {
    items.push({
      name: row.name,
      amount: Number(row.amount),
      due: String(row.due_date).slice(0, 10),
      source: 'subscription',
      label: 'Assinatura',
    });
  }
  for (const row of loans.rows) {
    // só o que a pessoa precisa pagar (eu devo); "me devem" não entra no total a pagar
    if (row.direction !== 'owe') continue;
    items.push({
      name: `Empréstimo (${row.name})`,
      amount: Number(row.amount),
      due: String(row.due_date).slice(0, 10),
      source: 'loan',
      label: 'Eu devo',
    });
  }
  return items;
}

function inMonth(item, year, month) {
  return item.due.slice(0, 7) === monthKey(year, month);
}

function isLate(item, today) {
  return item.due < today;
}

function listMonth(items, year, month, { markLate = false, today = '' } = {}) {
  const selected = items
    .filter((item) => inMonth(item, year, month))
    .sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
  const total = selected.reduce((sum, item) => sum + item.amount, 0);
  if (!selected.length) {
    return answer([`Nada com vencimento em ${monthLabel(year, month)}.`]);
  }
  const lines = [
    `**${monthLabel(year, month)}: ${plainMoney(total)}**`,
    ...selected.map((item) => {
      const late = markLate && isLate(item, today) ? ' · atrasada' : '';
      return `• ${item.name} — ${plainMoney(item.amount)} (${formatDay(item.due)}${late}) · ${item.label}`;
    }),
  ];
  return answer(lines);
}

async function thisMonth(userId) {
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  const items = await loadDueItems(userId);
  return listMonth(items, now.year, now.month, { markLate: true, today });
}

async function nextMonth(userId) {
  const now = spParts();
  const next = shiftMonth(now.year, now.month, 1);
  const items = await loadDueItems(userId);
  return listMonth(items, next.year, next.month);
}

async function invoices(userId) {
  const result = await db.query(
    `SELECT name, amount::float8 AS amount, due_date::text AS due_date
     FROM debts
     WHERE user_id = $1
       AND paid_at IS NULL
       AND (kind = 'credit_card' OR LOWER(name) LIKE '%fatura%')
     ORDER BY due_date NULLS LAST, id
     LIMIT 20`,
    [userId]
  );
  if (!result.rows.length) return answer(['Nenhuma fatura de cartão em aberto.']);
  const total = result.rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  const lines = [
    `**Faturas em aberto: ${plainMoney(total)}**`,
    ...result.rows.map((row) => {
      const due = String(row.due_date || '').slice(0, 10);
      const late = due && due < today ? ' · atrasada' : '';
      return `• ${row.name} — ${plainMoney(row.amount)} (vence ${formatDay(due)}${late})`;
    }),
  ];
  return answer(lines);
}

async function subscriptions(userId) {
  const result = await db.query(
    `SELECT name, amount::float8 AS amount, due_date::text AS due_date, cycle
     FROM subscriptions
     WHERE user_id = $1 AND active = TRUE
     ORDER BY due_date NULLS LAST, id
     LIMIT 20`,
    [userId]
  );
  if (!result.rows.length) return answer(['Nenhuma assinatura ativa.']);
  const monthly = result.rows.reduce((sum, row) => {
    const amount = Number(row.amount);
    return sum + (row.cycle === 'yearly' ? amount / 12 : amount);
  }, 0);
  const lines = [
    `**Assinaturas ativas · ~${plainMoney(monthly)}/mês**`,
    ...result.rows.map((row) => {
      const cycle = row.cycle === 'yearly' ? 'anual' : 'mensal';
      return `• ${row.name} — ${plainMoney(row.amount)} (${cycle}, próxima ${formatDay(row.due_date)})`;
    }),
  ];
  return answer(lines);
}

async function tips(userId) {
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  const [summary, cats, subs, debts, items] = await Promise.all([
    db.query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE type = 'income'), 0)::float8 AS income,
         COALESCE(SUM(amount) FILTER (WHERE type = 'expense'), 0)::float8 AS expense
       FROM transactions
       WHERE user_id = $1
         AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
             TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')`,
      [userId]
    ),
    db.query(
      `SELECT COALESCE(c.name, 'Outros') AS name, SUM(t.amount)::float8 AS total
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = $1
         AND t.type = 'expense'
         AND TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
             TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
       GROUP BY COALESCE(c.name, 'Outros')
       ORDER BY total DESC
       LIMIT 3`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, cycle
       FROM subscriptions
       WHERE user_id = $1 AND active = TRUE
       ORDER BY amount DESC
       LIMIT 8`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date
       FROM debts
       WHERE user_id = $1 AND paid_at IS NULL
       ORDER BY due_date NULLS LAST, amount DESC
       LIMIT 8`,
      [userId]
    ),
    loadDueItems(userId),
  ]);

  const income = Number(summary.rows[0].income);
  const expense = Number(summary.rows[0].expense);
  const balance = income - expense;
  const rate = income > 0 ? Math.round((balance / income) * 100) : null;
  const tipsList = [];

  if (income <= 0 && expense <= 0) {
    tipsList.push('Lance receitas e despesas neste mês para eu montar dicas com os seus números.');
  } else {
    if (rate != null && rate < 10) {
      tipsList.push(`Sua sobra este mês está em ${rate}%. Meta saudável: guardar pelo menos 10–20% da receita.`);
    } else if (rate != null && rate >= 20) {
      tipsList.push(`Boa: cerca de ${rate}% da receita sobrou. Dá para mandar parte disso para um cofrinho ou investimento.`);
    } else if (balance < 0) {
      tipsList.push(`As despesas passaram as receitas em ${plainMoney(Math.abs(balance))}. Priorize cortar o que não é essencial esta semana.`);
    } else if (rate != null) {
      tipsList.push(`Você está com ~${rate}% de sobra. Dá para subir isso revisando as maiores categorias abaixo.`);
    }
  }

  if (cats.rows.length) {
    const top = cats.rows[0];
    tipsList.push(
      `Maior gasto do mês: ${top.name} (${plainMoney(top.total)}). Tente um teto 10–15% menor na próxima quinzena.`
    );
    if (cats.rows[1]) {
      tipsList.push(`Em seguida vem ${cats.rows[1].name} (${plainMoney(cats.rows[1].total)}).`);
    }
  }

  const monthlySubs = subs.rows.reduce((sum, row) => {
    const amount = Number(row.amount);
    return sum + (row.cycle === 'yearly' ? amount / 12 : amount);
  }, 0);
  if (subs.rows.length) {
    const pricey = subs.rows[0];
    tipsList.push(
      `Assinaturas ativas ~${plainMoney(monthlySubs)}/mês. A mais cara é ${pricey.name} (${plainMoney(pricey.amount)}): vale pausar ou trocar de plano?`
    );
  }

  const late = items.filter((item) => isLate(item, today));
  if (late.length) {
    const lateTotal = late.reduce((sum, item) => sum + item.amount, 0);
    tipsList.push(
      `Há ${late.length} item(ns) atrasado(s) (~${plainMoney(lateTotal)}). Quitar isso antes de novos gastos evita juros e estresse.`
    );
  } else if (debts.rows.length) {
    const debtTotal = debts.rows.reduce((sum, row) => sum + Number(row.amount), 0);
    tipsList.push(
      `Dívidas em aberto: ${plainMoney(debtTotal)}. Negocie a de maior juros primeiro e evite rolar fatura.`
    );
  }

  const next = shiftMonth(now.year, now.month, 1);
  const nextItems = items.filter((item) => inMonth(item, next.year, next.month));
  if (nextItems.length) {
    const nextTotal = nextItems.reduce((sum, item) => sum + item.amount, 0);
    tipsList.push(
      `No mês que vem já dá para prever ${plainMoney(nextTotal)} em vencimentos. Separe esse valor agora.`
    );
  }

  if (!tipsList.length) {
    tipsList.push('Ainda tenho pouco histórico. Lance mais movimentos e pergunte de novo.');
  }

  tipsList.push('Regra prática: pague o essencial, corte 1 assinatura ociosa e guarde um valor fixo todo mês — mesmo pequeno.');

  return answer([
    '**Dicas para economizar**',
    `Resumo de ${monthLabel(now.year, now.month)}: receitas ${plainMoney(income)} · despesas ${plainMoney(expense)} · saldo ${plainMoney(balance)}`,
    '',
    ...tipsList.map((tip) => `• ${tip}`),
  ]);
}

async function cards(userId) {
  const rows = await loadCards(userId);
  if (!rows.length) return answer(['Nenhum cartão cadastrado.', 'Próximo passo: abra Cartões → Adicionar cartão.']);
  const limit = rows.reduce((sum, row) => sum + row.credit_limit, 0);
  const available = rows.reduce((sum, row) => sum + row.available, 0);
  return answer([
    `**Limite disponível: ${plainMoney(available)}** de ${plainMoney(limit)}`,
    ...rows.map((row) => {
      const invoice = row.invoice_amount != null
        ? ` · fatura ${plainMoney(row.invoice_amount)}${row.invoice_due ? ` vence ${formatDay(row.invoice_due)}` : ''}`
        : '';
      return `• ${cardName(row)}: usado ${plainMoney(row.used)} · livre ${plainMoney(row.available)}${invoice}`;
    }),
  ]);
}

async function savingsAnswer(userId) {
  const rows = await loadSavings(userId);
  if (!rows.length) return answer(['Nada guardado ainda.', 'Próximo passo: abra Mais → Investimentos e adicione um investimento ou cofrinho.']);
  const invested = rows.filter((row) => row.kind === 'investment');
  const piggies = rows.filter((row) => row.kind === 'piggy');
  return answer([
    `**Total guardado: ${plainMoney(sumAmounts(rows))}**`,
    `Investimentos ${plainMoney(sumAmounts(invested))} · Cofrinhos ${plainMoney(sumAmounts(piggies))}`,
    ...rows.slice(0, 12).map((row) => `• ${row.name} — ${plainMoney(row.amount)} (${row.kind === 'piggy' ? 'cofrinho' : row.category})`),
  ]);
}

async function loansAnswer(userId) {
  const rows = await loadLoans(userId);
  if (!rows.length) return answer(['Nenhum empréstimo entre pessoas em aberto.']);
  const owe = rows.filter((row) => row.direction === 'owe');
  const owed = rows.filter((row) => row.direction === 'owed');
  const line = (row) => `• ${row.person} — ${plainMoney(row.left)} (vence ${formatDay(row.due_date)})`;
  return answer([
    `**Eu devo: ${plainMoney(owe.reduce((s, r) => s + r.left, 0))} · Me devem: ${plainMoney(owed.reduce((s, r) => s + r.left, 0))}**`,
    ...(owe.length ? ['', 'Eu devo:', ...owe.slice(0, 10).map(line)] : []),
    ...(owed.length ? ['', 'Me devem:', ...owed.slice(0, 10).map(line)] : []),
  ]);
}

async function recentAnswer(userId) {
  const result = await db.query(
    `SELECT description, amount::float8 AS amount, type, TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'DD/MM') AS day
     FROM transactions
     WHERE user_id = $1
     ORDER BY date DESC, position DESC, id DESC
     LIMIT 10`,
    [userId]
  );
  if (!result.rows.length) return answer(['Ainda não há lançamentos.']);
  return answer([
    '**Últimos lançamentos**',
    ...result.rows.map((row) => `• ${row.day} ${row.type === 'income' ? '+' : '−'}${plainMoney(row.amount)} ${row.description}`),
  ]);
}

const HOWTO = [
  [/(import|extrato do banco|ofx|csv)/, ['Para importar o extrato:', '1) Abra Mais → Ajustes → Importar extrato.', '2) Escolha "Conta" ou "Fatura do cartão" (e o cartão).', '3) Toque em Escolher arquivo e mande o CSV ou OFX do banco.']],
  [/(export|baixar|planilha)/, ['Para exportar: Mais → Ajustes → Exportar → Exportar CSV. Sai com o filtro de mês do Painel, se estiver ativo.']],
  [/(telegram|vincul|bot)/, ['Para ligar o Telegram:', '1) Mais → Ajustes → Telegram → gere o código.', '2) Abra o bot e mande /vincular CODIGO.', 'Depois valem /saldo, /gasto 49,90 mercado, /receita 1500 salario e perguntas livres.']],
  [/(salario|renda fixa)/, ['Para o salário: no Painel, em Salário → Definir. Informe valor, como cai (no mês, dia útil ou quinzena) e o dia. No dia o app pergunta se caiu e só então lança.']],
  [/(cartao|cartoes|limite|compra no cartao)/, ['Cartões → Adicionar cartão (banco, bandeira, final, limite). Para registrar uma compra, abra o cartão e use "Lançar no extrato".']],
  [/(assinatura)/, ['Mais → Assinaturas → Adicionar assinatura: nome, valor, mensal ou anual, vencimento e se paga com cartão.']],
  [/(investi|cofrinho|guardar)/, ['Mais → Investimentos → Adicionar: escolha investimento ou cofrinho, valor e categoria. No cofrinho dá para ir somando depósitos.']],
  [/(emprest|me deve|devo)/, ['Dívidas → seção Pessoas → Adicionar empréstimo: escolha "Eu devo" ou "Me devem", pessoa, valor e vencimento. Dá para registrar pagamentos parciais.']],
  [/(divida|conta|boleto)/, ['Dívidas → Adicionar dívida: nome, tipo, valor e vencimento. Quando pagar, marque como paga.']],
  [/(tema|escuro|claro|aparencia)/, ['Mais → Ajustes → Aparência: escolha Claro ou Escuro.']],
  [/(senha|e-?mail|nome|foto|perfil|cadastro)/, ['Mais → Ajustes → Cadastro → editar: nome, e-mail, foto e senha. Esqueceu a senha? Use "Esqueceu a senha?" na tela de login.']],
  [/(instal|tela inicial|aplicativo)/, ['No celular, abra o site no navegador e use "Adicionar à tela inicial" (ou "Instalar app" no computador).']],
  [/(categori)/, ['Ao criar um lançamento, no campo Categoria toque em "+ Nova" para criar a sua.']],
  [/(lanc|gasto|despesa|receita|entrada|apag|exclu|edit)/, ['No Painel, use o botão de novo lançamento: escolha receita ou despesa, valor, descrição, categoria e data. Para editar ou apagar, toque no lançamento na lista.', 'No Telegram: /gasto 49,90 mercado ou /receita 1500 salario.']],
];

function howtoAnswer(text) {
  const q = normalize(text);
  const hit = HOWTO.find(([pattern]) => pattern.test(q));
  if (hit) return answer(hit[1]);
  return helpAnswer();
}

function ruleAnswer(intent, userId, text) {
  switch (intent) {
    case 'next_month':
      return nextMonth(userId);
    case 'this_month':
      return thisMonth(userId);
    case 'invoices':
      return invoices(userId);
    case 'cards':
      return cards(userId);
    case 'subs':
      return subscriptions(userId);
    case 'summary':
      return monthSummary(userId);
    case 'open_debts':
      return openDebts(userId);
    case 'savings':
      return savingsAnswer(userId);
    case 'loans':
      return loansAnswer(userId);
    case 'recent':
      return recentAnswer(userId);
    case 'tips':
      return tips(userId);
    case 'howto':
      return howtoAnswer(text);
    default:
      return helpAnswer();
  }
}

// Comandos com barra têm resposta fixa e rápida. Pergunta escrita vai para a IA,
// que vê todos os dados e o histórico; sem IA (ou se ela falhar) caem nas regras.
async function ask(userId, text, { history = [] } = {}) {
  const intent = detectIntent(text);
  const command = isSlashCommand(text);
  if (intent === 'help' && (command || !aiConfigured())) return helpAnswer();
  if (command && intent !== 'tips') return ruleAnswer(intent, userId, text);

  if (aiConfigured()) {
    try {
      return await askWithAi(userId, text, history);
    } catch (err) {
      console.error('Consultor IA falhou:', err.message);
      if (intent !== 'ai' && intent !== 'help') return ruleAnswer(intent, userId, text);
      const hint = /api key|invalid|401|unauthorized/i.test(String(err.message || ''))
        ? 'A chave da IA (GROQ_API_KEY) parece inválida. Gere outra em console.groq.com, atualize na Vercel e faça redeploy.'
        : /rate|limit|429|quota/i.test(String(err.message || ''))
          ? 'O limite gratuito da IA foi atingido por agora. Tente de novo em um minuto.'
          : 'Tente de novo em instantes.';
      return answer([
        'Não consegui consultar a IA agora.',
        hint,
        'Enquanto isso posso responder: saldo, próximo mês, o que vence, faturas, cartões, assinaturas, dívidas, investimentos e dicas.',
      ]);
    }
  }

  if (intent !== 'ai') return ruleAnswer(intent, userId, text);
  const summary = await monthSummary(userId);
  return answer([
    ...summary.textPlain.split('\n'),
    '',
    'Para responder perguntas livres com detalhe eu preciso da IA, que ainda não está ligada neste servidor (falta GROQ_API_KEY na Vercel).',
    'Por enquanto respondo: saldo, próximo mês, o que vence, faturas, cartões, assinaturas, dívidas, investimentos, empréstimos, extrato e dicas.',
  ]);
}

module.exports = {
  ask,
  cleanHistory,
  detectIntent,
  helpAnswer,
  aiConfigured,
  money,
  escapeHtml,
};
