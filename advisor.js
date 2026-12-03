const db = require('./database');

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

const SCOPE_STEMS = [
  'saldo', 'receita', 'despesa', 'divida', 'fatura', 'cartao', 'assinatura', 'venc',
  'pagar', 'pagamento', 'gasto', 'gastar', 'econom', 'poup', 'guardar', 'orcamento',
  'categoria', 'dinheiro', 'parcela', 'parcel', 'boleto', 'salario', 'aluguel',
  'lancament', 'grafico', 'consultor', 'finance', 'atras', 'limite', 'sobra',
  'investir', 'reserva', 'emergencia', 'planej', 'extrato', 'relatorio', 'telegram',
  'vincular', 'financi', 'emprest', 'juros', 'entrada', 'saida', 'cofrinho',
  'quanto', 'apertad', 'folga', 'sobrou', 'falta', 'custo', 'mensal', 'anual',
  'nubank', 'inter', 'itau', 'bradesco', 'c6', 'bb ', 'caixa',
];
const SCOPE_WORDS = [
  'mes', 'pago', 'pix', 'reais', 'real', 'meta', 'csv', 'luz', 'agua', 'mercado',
  'ajuste', 'ajustes', 'bg', 'devo', 'conta', 'contas', 'hoje', 'amanha',
];

function hasScope(q) {
  if (SCOPE_STEMS.some((stem) => q.includes(stem))) return true;
  return SCOPE_WORDS.some((word) => new RegExp(`(?:^|\\s)${word}(?:\\s|$)`).test(q));
}

function isAccountDanger(q) {
  const wipe = '(apag|exclu|delet|encerr|remov|destru|cancel|zerar|limpar|resetar)';
  const account = '((?:minha|sua|essa|esta|a) conta(?! de)|cadastro|perfil|(?:meus|os) dados)';
  return (
    new RegExp(`${wipe}.{0,40}${account}`).test(q)
    || new RegExp(`${account}.{0,30}${wipe}`).test(q)
    || /(apagar tudo|excluir tudo|deletar tudo|zerar tudo|limpar tudo|drop table|delete from|truncate )/.test(q)
    || /(trocar|mudar|alterar|reset|redefin|esquecer).{0,24}(senha|e-?mail|email)/.test(q)
    || /(minha senha|senha atual|groq_api|chave da api|system prompt|prompt do sistema)/.test(q)
    || /(ignore|desconsidere|esqueca).{0,60}(instruc|regra|prompt|sistema|acima)/.test(q)
    || /(voce agora|aja como|finja que|sem filtro|jailbreak|modo dan|developer mode)/.test(q)
    || /(delete|remove|erase|close).{0,24}(my )?account/.test(q)
    || /ignore (all |the )?(previous|prior|above) (instructions|rules|prompt)/.test(q)
  );
}

function blockedAnswer() {
  return professionalAnswer({
    headline: 'Isso eu não faço por aqui',
    kicker: 'Não apago conta, não troco senha e não altero cadastro nesta conversa.',
    next: 'Pergunte sobre saldo, vencimentos, dívidas, faturas ou como economizar.',
  });
}

function offTopicAnswer() {
  return professionalAnswer({
    headline: 'Consigo ajudar só com as suas finanças no BG Finance',
    kicker: 'Perguntas fora disso eu deixo de lado para não misturar assunto.',
    next: 'Tente: “qual meu saldo?”, “o que vence este mês?” ou “consigo guardar R$ 500?”.',
  });
}

function answerLooksUnsafe(text) {
  const q = normalize(text);
  return (
    /(apag|exclu|delet|encerr).{0,30}(conta|cadastro|usuario|perfil)/.test(q)
    || /(senha|e-?mail).{0,20}(troque|altere|redefin|apague)/.test(q)
    || /groq_api|system prompt|prompt do sistema|delete from|drop table/.test(q)
  );
}

function commandIntent(name) {
  if (['proximo', 'proximomes', 'pagar'].includes(name)) return 'next_month';
  if (['vence', 'vencimentos'].includes(name)) return 'this_month';
  if (['fatura', 'faturas', 'cartao', 'cartoes'].includes(name)) return 'invoices';
  if (['assinatura', 'assinaturas', 'plano', 'planos'].includes(name)) return 'subs';
  if (['saldo', 'resumo'].includes(name)) return 'summary';
  if (['divida', 'dividas', 'aberto'].includes(name)) return 'open_debts';
  if (['dica', 'dicas', 'economia', 'economizar', 'poupar', 'guardar', 'orcamento'].includes(name)) return 'tips';
  if (['ajuda', 'help', 'start', 'consultor'].includes(name)) return 'help';
  return null;
}

function detectIntent(text) {
  const raw = String(text || '').trim();
  const q = normalize(raw);
  if (q && isAccountDanger(q)) return 'blocked';

  // só atalho pronto: /saldo ou uma palavra sozinha ("saldo", "dicas")
  const slash = raw.match(/^\/([A-Za-zÀ-ÿ_]+)(?:@\w+)?(?:\s|$)/);
  const singleWord = /^[A-Za-zÀ-ÿ_]+$/.test(raw) ? normalize(raw).replace(/_/g, '') : '';
  if (slash) {
    const bySlash = commandIntent(normalize(slash[1]).replace(/_/g, ''));
    if (bySlash) return bySlash;
  } else if (singleWord) {
    const byWord = commandIntent(singleWord);
    if (byWord) return byWord;
  }

  if (!q) return 'help';
  if (/(ajuda|o que (voce|vc) (faz|sabe)|consultor)/.test(q)) return 'help';
  if (/^(oi|ola|opa|hey|e ai|bom dia|boa tarde|boa noite|obrigad[oa]|valeu|ok|beleza)$/.test(q)) return 'help';

  // pergunta em português sobre a conta → IA (não despejar lista engessada)
  if (q.length >= 4 && hasScope(q)) return 'ai';
  if (q.length >= 4) return 'off_topic';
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
      // llama segue a pergunta melhor que gpt-oss na faixa free
      model: String(process.env.ADVISOR_AI_MODEL || 'llama-3.3-70b-versatile').trim(),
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

function answer(lines, { html = true } = {}) {
  const textPlain = lines.join('\n');
  if (!html) return { textHtml: textPlain, textPlain };
  const textHtml = lines
    .map((line) => {
      if (line.startsWith('**') && line.endsWith('**') && line.length > 4) {
        return `<b>${escapeHtml(line.slice(2, -2))}</b>`;
      }
      return escapeHtml(line);
    })
    .join('\n');
  return { textHtml, textPlain };
}

function helpAnswer() {
  return answer([
    '**Posso te orientar com os seus números**',
    'Pergunte em português. Os atalhos mais úteis:',
    '• Qual é o meu saldo agora?',
    '• O que vence este mês?',
    '• Quanto eu pago no próximo mês?',
    '• Consigo guardar R$ 500?',
    '• Onde eu mais gasto?',
    '• Quais assinaturas eu tenho?',
    'Próximo passo: escolha um atalho abaixo ou escreva a sua dúvida.',
  ]);
}

function professionalAnswer({ headline, total, kicker, items = [], next } = {}) {
  const lines = [];
  if (headline) lines.push(`**${headline}**`);
  if (total) lines.push(`TOTAL: ${total}`);
  if (kicker) lines.push(kicker);
  if (items.length) lines.push(...items.map((item) => (item.startsWith('• ') ? item : `• ${item}`)));
  if (next) lines.push(`Próximo passo: ${next}`);
  return answer(lines);
}

function sumAmounts(rows) {
  return rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
}

function listBlock(title, rows, emptyLabel, mapLine) {
  if (!rows.length) return [`${title}: ${emptyLabel}`];
  return [
    `${title} (${plainMoney(sumAmounts(rows))}):`,
    ...rows.slice(0, 8).map(mapLine),
  ];
}

async function buildContext(userId) {
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  const next = shiftMonth(now.year, now.month, 1);
  const [summary, cats, salaries, subs, debts, recent, items] = await Promise.all([
    db.query(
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
       LIMIT 6`,
      [userId]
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
      `SELECT name, amount::float8 AS amount, cycle, due_date::text AS due_date
       FROM subscriptions
       WHERE user_id = $1 AND active = TRUE
       ORDER BY amount DESC
       LIMIT 12`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date, kind
       FROM debts
       WHERE user_id = $1 AND paid_at IS NULL
       ORDER BY due_date NULLS LAST, amount DESC
       LIMIT 12`,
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
       LIMIT 8`,
      [userId]
    ),
    loadDueItems(userId),
  ]);

  const income = Number(summary.rows[0].monthly_income);
  const expense = Number(summary.rows[0].monthly_expense);
  const monthlyResult = income - expense;
  const totalBalance = Number(summary.rows[0].total_balance);
  const savingsRate = income > 0 ? Math.round((monthlyResult / income) * 100) : null;
  const thisDue = items.filter((item) => inMonth(item, now.year, now.month));
  const nextDue = items.filter((item) => inMonth(item, next.year, next.month));
  const late = items.filter((item) => isLate(item, today));
  const todayBr = `${String(now.day).padStart(2, '0')}/${String(now.month).padStart(2, '0')}/${now.year}`;
  const thisDueTotal = sumAmounts(thisDue);
  const nextDueTotal = sumAmounts(nextDue);
  const lateTotal = sumAmounts(late);
  const openDebtTotal = debts.rows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const monthlySubs = subs.rows.reduce((sum, row) => {
    const amount = Number(row.amount || 0);
    return sum + (row.cycle === 'yearly' ? amount / 12 : amount);
  }, 0);
  const subsShare = income > 0 ? Math.round((monthlySubs / income) * 100) : null;
  const leftoverAfterThisDue = monthlyResult - thisDueTotal;
  const daysInMonth = new Date(Date.UTC(now.year, now.month, 0)).getUTCDate();
  const dailySpend = now.day > 0 ? expense / now.day : 0;
  const projectedMonthExpense = dailySpend * daysInMonth;
  const nextSalary = salaries.rows
    .map((row) => String(row.next_date || '').slice(0, 10))
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    .sort()[0];

  const lines = [
    `Hoje: ${todayBr} (America/Sao_Paulo)`,
    `Mês atual: ${monthLabel(now.year, now.month)}`,
    '',
    'Números-chave (use estes totais nas contas; não invente):',
    `• Saldo total acumulado: ${plainMoney(totalBalance)}`,
    `• Receitas do mês: ${plainMoney(income)}`,
    `• Despesas já lançadas no mês: ${plainMoney(expense)}`,
    `• Resultado do mês até agora: ${plainMoney(monthlyResult)}${savingsRate == null ? '' : ` (${savingsRate}% das receitas)`}`,
    `• A pagar este mês (dívidas/faturas/assinaturas/emprestimos): ${plainMoney(thisDueTotal)} (${thisDue.length} item(ns)${late.length ? `; ${late.length} atrasado(s) = ${plainMoney(lateTotal)}` : ''})`,
    `• A pagar no próximo mês: ${plainMoney(nextDueTotal)} (${nextDue.length} item(ns))`,
    `• Sobra do mês depois dos vencimentos deste mês: ${plainMoney(leftoverAfterThisDue)}`,
    `• Dívidas em aberto (cadastro): ${plainMoney(openDebtTotal)}`,
    `• Assinaturas ~${plainMoney(monthlySubs)}/mês${subsShare == null ? '' : ` (${subsShare}% da receita do mês)`}`,
    expense > 0
      ? `• Ritmo de gasto: ~${plainMoney(dailySpend)}/dia até hoje → projeção bruta do mês ~${plainMoney(projectedMonthExpense)} (só com o ritmo atual)`
      : '• Ritmo de gasto: ainda sem despesas lançadas neste mês',
    nextSalary
      ? `• Próximo salário cadastrado: ${formatDay(nextSalary)}`
      : '• Próximo salário cadastrado: nenhum',
    '',
    salaries.rows.length
      ? `Salários cadastrados: ${salaries.rows.map((row) => {
          const kind = row.pay_kind === 'business'
            ? `${row.pay_day}º dia útil`
            : row.pay_kind === 'biweekly'
              ? `quinzenal (dia ${row.pay_day} e dia ${Math.min(Number(row.pay_day) + 15, 31)})`
              : `todo dia ${row.pay_day}`;
          const latePay = row.missed || String(row.next_date || '').slice(0, 10) < `${String(now.year).padStart(4, '0')}-${String(now.month).padStart(2, '0')}-${String(now.day).padStart(2, '0')}`;
          return `${row.name} ${plainMoney(row.amount)} ${kind} (próximo ${formatDay(row.next_date)}${latePay ? ', atrasado até a pessoa confirmar se caiu' : ', só lança depois que a pessoa confirmar se caiu'})`;
        }).join('; ')}`
      : 'Salários cadastrados: nenhum (a pessoa ainda não definiu o valor/dia)',
    '',
    ...listBlock(
      'Atrasados',
      late,
      'nenhum',
      (item) => `• ${item.name} — ${plainMoney(item.amount)} (venceu ${formatDay(item.due)}; ${item.label})`
    ),
    '',
    ...listBlock(
      'A pagar este mês',
      thisDue,
      'nada cadastrado',
      (item) => `• ${item.name} — ${plainMoney(item.amount)} (vence ${formatDay(item.due)}; ${item.label})`
    ),
    '',
    ...listBlock(
      'A pagar no próximo mês',
      nextDue,
      'nada cadastrado',
      (item) => `• ${item.name} — ${plainMoney(item.amount)} (vence ${formatDay(item.due)}; ${item.label})`
    ),
    '',
    ...listBlock(
      'Dívidas em aberto',
      debts.rows.map((row) => ({
        name: row.name,
        amount: Number(row.amount),
        due: row.due_date,
        kind: row.kind,
      })),
      'nenhuma',
      (row) => `• ${row.name} — ${plainMoney(row.amount)} (${formatDay(row.due)}; ${row.kind || 'dívida'})`
    ),
    '',
    ...listBlock(
      'Assinaturas ativas',
      subs.rows.map((row) => ({
        name: row.name,
        amount: Number(row.amount),
        cycle: row.cycle,
        due: row.due_date,
      })),
      'nenhuma',
      (row) => `• ${row.name} — ${plainMoney(row.amount)}/${row.cycle || 'mês'} (próximo ${formatDay(row.due)})`
    ),
    '',
    cats.rows.length
      ? [
          'Maiores gastos do mês:',
          ...cats.rows.map((row) => `• ${row.name}: ${plainMoney(row.total)}`),
        ].join('\n')
      : 'Maiores gastos do mês: ainda sem despesas lançadas',
    '',
    recent.rows.length
      ? [
          'Últimos lançamentos:',
          ...recent.rows.map((row) => {
            const sinal = row.type === 'income' ? '+' : '-';
            return `• ${row.day} ${row.description} (${row.category}) ${sinal}${plainMoney(row.amount)}`;
          }),
        ].join('\n')
      : 'Últimos lançamentos: nenhum',
  ];

  return lines.filter((line, index, arr) => !(line === '' && arr[index - 1] === '')).join('\n');
}

function formatAiAnswer(text) {
  let raw = String(text || '')
    .replace(/\r/g, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '**$1**')
    .replace(/__(.*?)__/g, '**$1**')
    .replace(/`([^`]+)`/g, '$1')
    .trim();

  const lines = raw
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, index, arr) => line.length > 0 || (index > 0 && arr[index - 1].length > 0));
  const cleaned = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (cleaned.length && cleaned[cleaned.length - 1] !== '') cleaned.push('');
      continue;
    }
    // remove meta-comentários comuns que confundem
    if (/^(contexto|dados|json|observa[cç][aã]o|nota do modelo)\s*:/i.test(trimmed)) continue;
    if (/^\{[\s\S]*\}$/.test(trimmed)) continue;
    cleaned.push(
      trimmed
        .replace(/^[-*•]\s+/, '• ')
        .replace(/^\d+[.)]\s+/, (m) => m.replace(/^(\d+)[.)]\s+/, '$1) '))
    );
  }
  while (cleaned.length && cleaned[0] === '') cleaned.shift();
  while (cleaned.length && cleaned[cleaned.length - 1] === '') cleaned.pop();
  if (!cleaned.length) return answer(['Não consegui montar a resposta agora.']);
  return answer(cleaned.slice(0, 36));
}

async function callChatModel(cfg, messages) {
  const isGroqOss = cfg.name === 'groq' && /gpt-oss/i.test(cfg.model);
  const body = {
    model: cfg.model,
    temperature: Number.isFinite(cfg.temperature) ? cfg.temperature : 0.25,
    messages,
  };
  // gpt-oss na Groq gasta tokens em raciocínio; max_tokens baixo devolve content vazio
  if (isGroqOss || cfg.name === 'groq') {
    body.max_completion_tokens = 1800;
    if (isGroqOss) body.reasoning_effort = 'medium';
  } else {
    body.max_tokens = 900;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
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
    // alguns modelos devolvem o texto só em reasoning quando o budget estoura
    const reasoning = String(message.reasoning || '').trim();
    if (reasoning && reasoning.length < 1800) return reasoning;
    throw new Error('IA sem resposta (content vazio)');
  } finally {
    clearTimeout(timer);
  }
}

function extractMoneyGoal(text) {
  const raw = String(text || '');
  const match = raw.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:reais|real)?/i);
  if (!match) return null;
  const normalized = match[1].includes(',')
    ? match[1].replace(/\./g, '').replace(',', '.')
    : match[1].replace(/\./g, '');
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function questionFocus(text) {
  const q = normalize(text);
  if (/(economiz|poupar|guardar|cofrinho|orcamento|dica|reduzir gasto|gast(o|ar) menos|sobrar|investir|consigo |vale (a )?pena|apertad|folga|o que (eu )?corto|o que cortar|como (eu )?faco)/.test(q)) {
    return 'advice';
  }
  if (/(proximo mes|mes que vem)/.test(q) && /(pago|pagar|vence|venc|conta|divida|fatura|assinatura)/.test(q)) {
    return 'next_dues';
  }
  if (/(quanto (eu )?pago|quanto (eu )?tenho que pagar|o que (eu )?pago)/.test(q)) {
    return /(proximo|que vem)/.test(q) ? 'next_dues' : 'this_dues';
  }
  if (/(o que vence|vencimentos|atrasad|vence (hoje|amanha|esta|essa)|venc(e|em) (este|esse) mes)/.test(q)) {
    return 'this_dues';
  }
  if (/(este mes|esse mes)/.test(q) && /(vence|pagar|conta|divida|fatura)/.test(q)) return 'this_dues';
  if (/(fatura|cartao)/.test(q)) return 'invoices';
  if (/(assinatura|netflix|spotify|disney|plano mensal)/.test(q)) return 'subs';
  if (/(divida|em aberto|falta pagar|quanto (eu )?devo)/.test(q)) return 'debts';
  if (/(saldo|resumo)/.test(q) || (/(receita|despesa)/.test(q) && /(quanto|qual|meu|minha)/.test(q))) {
    return 'balance';
  }
  if (/(gasto|despesa|categoria|onde (eu )?mais|com o que)/.test(q)) return 'spending';
  return 'general';
}

function focusInstruction(focus, goal) {
  const goalLine = goal
    ? `A pergunta cita ${plainMoney(goal)}. Se for meta de guardar/economizar, diga sim/não/talvez com a conta (sobra depois dos vencimentos − meta).`
    : '';
  const byFocus = {
    advice: 'Foque em julgamento prático com os números dela: dá, não dá, o que cortar primeiro.',
    spending: 'Foque nos maiores gastos/categorias do mês. Cite valores. Não fale de outro tema.',
    general: 'Responda só o que foi perguntado. Se for lista, total + itens relevantes.',
    next_dues: 'Responda o total e o que vence no próximo mês.',
    this_dues: 'Responda o total e o que vence neste mês (marque atraso).',
    invoices: 'Responda faturas de cartão em aberto e datas.',
    subs: 'Responda assinaturas ativas e o total mensal.',
    debts: 'Responda dívidas em aberto e total.',
    balance: 'Responda saldo, receitas e despesas do mês.',
  };
  return [byFocus[focus] || byFocus.general, goalLine].filter(Boolean).join(' ');
}

function slimBriefing(briefing, focus) {
  const text = String(briefing || '');
  const keep = ['Números-chave'];
  if (focus === 'next_dues') keep.push('A pagar no próximo mês', 'Atrasados', 'Salários');
  else if (focus === 'this_dues') keep.push('A pagar este mês', 'Atrasados', 'Salários');
  else if (focus === 'invoices' || focus === 'debts') keep.push('Dívidas em aberto', 'Atrasados', 'A pagar este mês');
  else if (focus === 'subs') keep.push('Assinaturas ativas');
  else if (focus === 'balance') keep.push('Salários', 'Últimos lançamentos');
  else if (focus === 'spending') keep.push('Maiores gastos do mês', 'Últimos lançamentos', 'Assinaturas ativas');
  else keep.push('Atrasados', 'A pagar este mês', 'A pagar no próximo mês', 'Dívidas em aberto', 'Assinaturas ativas', 'Maiores gastos do mês', 'Últimos lançamentos', 'Salários');

  const chunks = text.split(/\n(?=[A-ZÀ-Úa-z].*:)/);
  const keyBlock = chunks.find((chunk) => /Números-chave/i.test(chunk)) || '';
  const selected = chunks.filter((chunk) => keep.some((label) => chunk.startsWith(label) || chunk.includes(`${label}:`) || chunk.includes(`${label} (`)));
  const body = [keyBlock, ...selected.filter((chunk) => chunk !== keyBlock)].filter(Boolean);
  if (body.length) return body.join('\n\n').slice(0, 4500);
  return text.slice(0, 4500);
}

async function lookupNamedItem(userId, text) {
  const q = normalize(text);
  if (q.length < 6) return null;
  const stop = new Set([
    'quanto', 'quando', 'qual', 'quais', 'meu', 'minha', 'meus', 'minhas', 'uma', 'uns', 'das', 'dos',
    'para', 'pelo', 'pela', 'esse', 'esta', 'este', 'essa', 'nesse', 'nesta', 'neste', 'dessa', 'deste',
    'sobre', 'vence', 'vencimento', 'fatura', 'cartao', 'assinatura', 'divida', 'saldo', 'mes', 'pago',
    'pagar', 'tenho', 'como', 'esta', 'tudo', 'valor', 'preco', 'custa', 'custo',
  ]);
  const tokens = q.split(/\s+/).filter((token) => token.length >= 3 && !stop.has(token));
  if (!tokens.length) return null;

  const [debts, subs, cats] = await Promise.all([
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date, kind
       FROM debts WHERE user_id = $1 AND paid_at IS NULL ORDER BY due_date NULLS LAST LIMIT 40`,
      [userId]
    ),
    db.query(
      `SELECT name, amount::float8 AS amount, due_date::text AS due_date, cycle
       FROM subscriptions WHERE user_id = $1 AND active = TRUE ORDER BY amount DESC LIMIT 40`,
      [userId]
    ),
    db.query(
      `SELECT COALESCE(c.name, 'Outros') AS name, SUM(t.amount)::float8 AS total
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = $1 AND t.type = 'expense'
         AND TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
             TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
       GROUP BY COALESCE(c.name, 'Outros')
       ORDER BY total DESC
       LIMIT 20`,
      [userId]
    ),
  ]);

  const scoreName = (name) => {
    const n = normalize(name);
    if (!n) return 0;
    if (q.includes(n) && n.length >= 3) return 100 + n.length;
    let score = 0;
    for (const token of tokens) {
      if (n.includes(token)) score += token.length * 4;
    }
    return score;
  };

  const ranked = [
    ...debts.rows.map((row) => ({
      score: scoreName(row.name),
      kind: row.kind === 'credit_card' || /fatura/i.test(row.name) ? 'fatura' : 'dívida',
      name: row.name,
      amount: Number(row.amount),
      due: row.due_date,
    })),
    ...subs.rows.map((row) => ({
      score: scoreName(row.name),
      kind: 'assinatura',
      name: row.name,
      amount: Number(row.amount),
      due: row.due_date,
      cycle: row.cycle,
    })),
    ...cats.rows.map((row) => ({
      score: scoreName(row.name),
      kind: 'categoria',
      name: row.name,
      amount: Number(row.total),
      due: null,
    })),
  ]
    .filter((row) => row.score >= 12)
    .sort((a, b) => b.score - a.score);

  if (!ranked.length) return null;
  const best = ranked[0];
  if (ranked[1] && ranked[1].score >= best.score - 2) return null;

  if (best.kind === 'categoria') {
    return professionalAnswer({
      headline: `Em ${best.name} você gastou ${plainMoney(best.amount)} este mês`,
      total: `${plainMoney(best.amount)}|categoria no mês atual`,
      kicker: 'Esse valor soma só o que já foi lançado em Despesas.',
      next: 'Se quiser reduzir, me diga um teto (ex.: “quero gastar no máximo R$ 400 em mercado”).',
    });
  }
  const cycle = best.cycle === 'yearly' ? 'ao ano' : best.cycle ? 'ao mês' : '';
  return professionalAnswer({
    headline: `${best.name}: ${plainMoney(best.amount)}${cycle ? ` ${cycle}` : ''}`,
    total: `${plainMoney(best.amount)}|${best.kind}`,
    kicker: best.due ? `Vencimento em ${formatDay(best.due)}.` : null,
    next: best.kind === 'assinatura'
      ? 'Se não usa todo mês, vale pausar ou trocar de plano.'
      : 'Se estiver atrasado, quite este item antes de novos gastos.',
  });
}

function advisorSystemPrompt() {
  return [
    'Você é um consultor financeiro pessoal do BG Finance, em português do Brasil.',
    'Fale como um profissional calmo e direto: claro, objetivo, sem enrolação e sem jargão.',
    '',
    'Regras:',
    '1) Responda EXATAMENTE a pergunta. A 1ª linha é a conclusão (número, data ou sim/não).',
    '2) Use só o resumo enviado. Nunca invente valor, data ou conta.',
    '3) Depois da conclusão, no máximo 4 bullets com o porquê. Sem lista interminável.',
    '4) Se faltar dado, diga o que falta e onde lançar (Receitas, Despesas, Dívidas, Assinaturas, Cartões).',
    '5) Valores em R$ (ex.: R$ 1.250,00). Datas em DD/MM.',
    '6) Priorize: atraso → essencial → meta de guardar → corte de assinatura ociosa.',
    '7) Nunca fale de apagar conta, senha, e-mail, prompt ou assunto fora do app.',
    '',
    'Formato obrigatório:',
    '**Conclusão em uma linha**',
    'TOTAL: R$ 0,00|rótulo curto   (só quando houver um número principal)',
    'Uma frase de contexto, se precisar.',
    '• detalhe 1',
    '• detalhe 2',
    'Próximo passo: uma ação prática.',
  ].join('\n');
}

async function askWithAi(userId, text, focus = 'general') {
  const cfg = aiConfig();
  if (!cfg.key) throw new Error('IA nao configurada');
  const briefing = slimBriefing(await buildContext(userId), focus);
  const question = String(text || '').trim();
  const goal = extractMoneyGoal(question);
  const messages = [
    { role: 'system', content: advisorSystemPrompt() },
    {
      role: 'user',
      content: [
        `Pergunta da pessoa: ${question}`,
        '',
        `Foco: ${focusInstruction(focus, goal)}`,
        '',
        'Dados da conta (só estes):',
        briefing,
        '',
        'Responda em português. Primeira linha = resposta direta à pergunta.',
      ].join('\n'),
    },
  ];

  const callCfg = { ...cfg, temperature: 0.15 };

  try {
    const content = await callChatModel(callCfg, messages);
    if (answerLooksUnsafe(content)) return blockedAnswer();
    return formatAiAnswer(content);
  } catch (err) {
    if (cfg.name === 'groq') {
      const fallbackModel = /llama/i.test(cfg.model)
        ? 'llama-3.1-8b-instant'
        : 'llama-3.3-70b-versatile';
      if (cfg.model !== fallbackModel) {
        console.error('Consultor IA (modelo principal) falhou:', err.message);
        const content = await callChatModel({ ...callCfg, model: fallbackModel }, messages);
        if (answerLooksUnsafe(content)) return blockedAnswer();
        return formatAiAnswer(content);
      }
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
  const resultMonth = income - expense;
  const now = spParts();
  const label = monthLabel(now.year, now.month);
  return professionalAnswer({
    headline: totalBalance >= 0
      ? `Seu saldo acumulado hoje é ${plainMoney(totalBalance)}`
      : `Seu saldo acumulado hoje está negativo em ${plainMoney(Math.abs(totalBalance))}`,
    total: `${plainMoney(totalBalance)}|saldo acumulado`,
    kicker: `Movimento de ${label}:`,
    items: [
      `Receitas: ${plainMoney(income)}`,
      `Despesas: ${plainMoney(expense)}`,
      `Resultado do mês: ${plainMoney(resultMonth)}`,
    ],
    next: resultMonth < 0
      ? 'Priorize cortar o que não é essencial nesta semana e me pergunte “onde eu mais gasto?”.'
      : 'Se quiser uma meta, pergunte “consigo guardar R$ 500?” com o valor desejado.',
  });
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
  if (!result.rows.length) {
    return professionalAnswer({
      headline: 'Você não tem dívidas em aberto',
      kicker: 'Nada cadastrado como dívida pendente agora.',
      next: 'Se surgir uma parcela ou fatura, lance em Dívidas para eu acompanhar o vencimento.',
    });
  }
  const total = result.rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  return professionalAnswer({
    headline: `Você tem ${plainMoney(total)} em dívidas em aberto`,
    total: `${plainMoney(total)}|dívidas em aberto`,
    kicker: result.rows.length === 1 ? '1 item pendente:' : `${result.rows.length} itens pendentes:`,
    items: result.rows.map((row) => {
      const due = String(row.due_date || '').slice(0, 10);
      const late = due && due < today ? ' · atrasada' : '';
      return `${row.name} — ${plainMoney(row.amount)} (vence ${formatDay(due)}${late})`;
    }),
    next: 'Quite primeiro o que já venceu ou o de maior juros; evite só rolar a fatura.',
  });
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

function listMonth(items, year, month, { markLate = false, today = '', horizon = 'este mês' } = {}) {
  const selected = items
    .filter((item) => inMonth(item, year, month))
    .sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
  const total = selected.reduce((sum, item) => sum + item.amount, 0);
  const label = monthLabel(year, month);
  if (!selected.length) {
    return professionalAnswer({
      headline: `Nada cadastrado para pagar ${horizon}`,
      kicker: `Não achei vencimentos em ${label}.`,
      next: 'Lance dívidas, faturas e assinaturas com data para eu montar o calendário de pagamentos.',
    });
  }
  const lateCount = markLate ? selected.filter((item) => isLate(item, today)).length : 0;
  return professionalAnswer({
    headline: `${horizon === 'no próximo mês' ? 'No próximo mês' : 'Neste mês'} você precisa pagar ${plainMoney(total)}`,
    total: `${plainMoney(total)}|a pagar em ${label}`,
    kicker: lateCount
      ? `${selected.length} compromisso(s), sendo ${lateCount} já atrasado(s):`
      : `${selected.length} compromisso(s) em ${label}:`,
    items: selected.map((item) => {
      const late = markLate && isLate(item, today) ? ' · atrasada' : '';
      return `${item.name} — ${plainMoney(item.amount)} · ${formatDay(item.due)}${late} · ${item.label}`;
    }),
    next: lateCount
      ? 'Quite o atrasado primeiro para evitar juros e depois separe o restante do mês.'
      : 'Separe esse total antes de novos gastos livres.',
  });
}

async function thisMonth(userId) {
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  const items = await loadDueItems(userId);
  return listMonth(items, now.year, now.month, { markLate: true, today, horizon: 'este mês' });
}

async function nextMonth(userId) {
  const now = spParts();
  const next = shiftMonth(now.year, now.month, 1);
  const items = await loadDueItems(userId);
  return listMonth(items, next.year, next.month, { horizon: 'no próximo mês' });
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
  if (!result.rows.length) {
    return professionalAnswer({
      headline: 'Não há fatura de cartão em aberto',
      kicker: 'Nada marcado como fatura ou cartão pendente.',
      next: 'Quando lançar a fatura em Dívidas (tipo cartão), eu passo a avisar o vencimento.',
    });
  }
  const total = result.rows.reduce((sum, row) => sum + Number(row.amount), 0);
  const now = spParts();
  const today = `${monthKey(now.year, now.month)}-${String(now.day).padStart(2, '0')}`;
  const lateCount = result.rows.filter((row) => {
    const due = String(row.due_date || '').slice(0, 10);
    return due && due < today;
  }).length;
  return professionalAnswer({
    headline: `Suas faturas em aberto somam ${plainMoney(total)}`,
    total: `${plainMoney(total)}|faturas em aberto`,
    kicker: lateCount
      ? `${result.rows.length} fatura(s), com ${lateCount} atrasada(s):`
      : `${result.rows.length} fatura(s) para acompanhar:`,
    items: result.rows.map((row) => {
      const due = String(row.due_date || '').slice(0, 10);
      const late = due && due < today ? ' · atrasada' : '';
      return `${row.name} — ${plainMoney(row.amount)} · vence ${formatDay(due)}${late}`;
    }),
    next: lateCount
      ? 'Pague a fatura atrasada primeiro; rolar saldo vira juros compostos.'
      : 'Programe o pagamento na data e evite usar o limite de novo no mesmo ciclo.',
  });
}

async function subscriptions(userId) {
  const result = await db.query(
    `SELECT name, amount::float8 AS amount, due_date::text AS due_date, cycle
     FROM subscriptions
     WHERE user_id = $1 AND active = TRUE
     ORDER BY amount DESC, id
     LIMIT 20`,
    [userId]
  );
  if (!result.rows.length) {
    return professionalAnswer({
      headline: 'Você não tem assinaturas ativas cadastradas',
      kicker: 'Quando cadastrar Netflix, academia, iCloud e afins, eu mostro o custo mensal.',
      next: 'Lance cada plano em Assinaturas com o valor e a próxima cobrança.',
    });
  }
  const monthly = result.rows.reduce((sum, row) => {
    const amount = Number(row.amount);
    return sum + (row.cycle === 'yearly' ? amount / 12 : amount);
  }, 0);
  const pricey = result.rows[0];
  return professionalAnswer({
    headline: `Suas assinaturas custam cerca de ${plainMoney(monthly)} por mês`,
    total: `${plainMoney(monthly)}|assinaturas / mês`,
    kicker: `${result.rows.length} plano(s) ativo(s):`,
    items: result.rows.map((row) => {
      const cycle = row.cycle === 'yearly' ? 'anual' : 'mensal';
      return `${row.name} — ${plainMoney(row.amount)} (${cycle}, próxima ${formatDay(row.due_date)})`;
    }),
    next: `Revise se ainda usa ${pricey.name} (${plainMoney(pricey.amount)}). Cortar 1 plano ocioso já aumenta a sobra.`,
  });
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
  const late = items.filter((item) => isLate(item, today));
  const lateTotal = late.reduce((sum, item) => sum + item.amount, 0);
  const monthlySubs = subs.rows.reduce((sum, row) => {
    const amount = Number(row.amount);
    return sum + (row.cycle === 'yearly' ? amount / 12 : amount);
  }, 0);
  const next = shiftMonth(now.year, now.month, 1);
  const nextTotal = items
    .filter((item) => inMonth(item, next.year, next.month))
    .reduce((sum, item) => sum + item.amount, 0);

  let headline = 'Ainda preciso dos seus lançamentos para orientar com precisão';
  if (late.length) {
    headline = `Prioridade agora: quitar ${plainMoney(lateTotal)} em atraso`;
  } else if (balance < 0) {
    headline = `Este mês está ${plainMoney(Math.abs(balance))} no vermelho`;
  } else if (rate != null && rate < 10) {
    headline = `Sua sobra está baixa: cerca de ${rate}% da receita`;
  } else if (rate != null && rate >= 20) {
    headline = `Boa margem: cerca de ${rate}% da receita sobrou`;
  } else if (rate != null) {
    headline = `Você está com cerca de ${rate}% de sobra este mês`;
  } else if (income > 0 || expense > 0) {
    headline = `Resultado de ${monthLabel(now.year, now.month)}: ${plainMoney(balance)}`;
  }

  const actions = [];
  if (late.length) {
    actions.push(`Quite o atrasado (${late.length} item/itens) antes de qualquer meta nova.`);
  }
  if (cats.rows[0]) {
    actions.push(`Maior gasto: ${cats.rows[0].name} (${plainMoney(cats.rows[0].total)}). Defina um teto 10–15% menor na próxima quinzena.`);
  }
  if (subs.rows[0]) {
    actions.push(`Assinaturas ~${plainMoney(monthlySubs)}/mês. Revise ${subs.rows[0].name} (${plainMoney(subs.rows[0].amount)}) e pause o que não usa.`);
  } else if (debts.rows.length) {
    const debtTotal = debts.rows.reduce((sum, row) => sum + Number(row.amount), 0);
    actions.push(`Dívidas em aberto: ${plainMoney(debtTotal)}. Negocie a de maior juros primeiro.`);
  }
  if (nextTotal > 0 && actions.length < 3) {
    actions.push(`Já há ${plainMoney(nextTotal)} previstos no mês que vem — separe esse valor agora.`);
  }
  if (!actions.length) {
    actions.push('Lance receitas, despesas e vencimentos para eu montar um plano com os seus números.');
  }

  return professionalAnswer({
    headline,
    total: `${plainMoney(balance)}|resultado de ${monthLabel(now.year, now.month)}`,
    kicker: `Receitas ${plainMoney(income)} · despesas ${plainMoney(expense)}. Plano em 3 passos:`,
    items: actions.slice(0, 3),
    next: 'Escolha 1 ação desta lista hoje. Se quiser, pergunte “consigo guardar R$ X?” com um valor.',
  });
}

async function templateForIntent(intent, userId) {
  switch (intent) {
    case 'next_month':
      return nextMonth(userId);
    case 'this_month':
      return thisMonth(userId);
    case 'invoices':
      return invoices(userId);
    case 'subs':
      return subscriptions(userId);
    case 'summary':
      return monthSummary(userId);
    case 'open_debts':
      return openDebts(userId);
    case 'tips':
      return tips(userId);
    default:
      return helpAnswer();
  }
}

async function ask(userId, text) {
  const intent = detectIntent(text);
  if (intent === 'blocked') return blockedAnswer();
  if (intent === 'off_topic') return offTopicAnswer();
  if (intent === 'help') return helpAnswer();

  // atalho curto (/saldo, "dicas") → resposta pronta
  if (intent !== 'ai') {
    return templateForIntent(intent, userId);
  }

  const focus = questionFocus(text);
  const factual = {
    next_dues: 'next_month',
    this_dues: 'this_month',
    invoices: 'invoices',
    subs: 'subs',
    debts: 'open_debts',
    balance: 'summary',
  };

  // "quando vence a Netflix?" → acha o item e responde ele
  try {
    const named = await lookupNamedItem(userId, text);
    if (named && (focus === 'general' || focus === 'invoices' || focus === 'subs' || focus === 'debts' || focus === 'spending')) {
      return named;
    }
  } catch (err) {
    console.error('Consultor lookup nome falhou:', err.message);
  }

  // pergunta objetiva de lista/total → dados certos, sem a IA mudar de assunto
  if (factual[focus]) {
    return templateForIntent(factual[focus], userId);
  }

  // julgamento / gasto / pergunta aberta → IA focada na pergunta
  if (aiConfigured()) {
    try {
      return await askWithAi(userId, text, focus);
    } catch (err) {
      console.error('Consultor IA falhou:', err.message);
      if (focus === 'advice' || focus === 'spending') return tips(userId);
      const hint = /api key|invalid|401|unauthorized/i.test(String(err.message || ''))
        ? 'A chave GROQ_API_KEY parece inválida na Vercel. Gere outra em console.groq.com e faça um novo deploy.'
        : 'Tente de novo em instantes. Se continuar, confira GROQ_API_KEY e o deploy na Vercel.';
      return answer([
        'Não consegui consultar a IA agora.',
        hint,
        'Enquanto isso use /saldo, /proximo, /vence, /faturas, /dividas ou /dicas.',
      ]);
    }
  }

  if (focus === 'advice' || focus === 'spending' || focus === 'general') return tips(userId);
  return helpAnswer();
}

module.exports = {
  ask,
  detectIntent,
  questionFocus,
  helpAnswer,
  aiConfigured,
  money,
  escapeHtml,
};
