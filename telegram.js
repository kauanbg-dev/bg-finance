const crypto = require('crypto');
const db = require('./database');
const advisor = require('./advisor');

const TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const ADMIN_CHAT_ID = String(process.env.ADMIN_TELEGRAM_CHAT_ID || '').trim();
const { APP_URL } = require('./server/config');
// sai do JWT_SECRET pra não precisar de mais uma variável na Vercel
const WEBHOOK_SECRET = process.env.JWT_SECRET
  ? crypto.createHmac('sha256', process.env.JWT_SECRET).update('telegram-webhook').digest('hex')
  : '';

let botUsername = '';
let ready = false;
const seenUpdates = new Set();
const chatHits = new Map();
// memória curta da conversa com o consultor (some depois de 30 min parado)
const chatHistory = new Map();
const HISTORY_TTL = 30 * 60 * 1000;

function historyFor(chatId) {
  const entry = chatHistory.get(chatId);
  if (!entry || Date.now() - entry.at > HISTORY_TTL) {
    chatHistory.delete(chatId);
    return [];
  }
  return entry.items;
}

function remember(chatId, question, reply) {
  const items = [...historyFor(chatId), { role: 'user', content: question }, { role: 'assistant', content: reply }].slice(-8);
  chatHistory.set(chatId, { at: Date.now(), items });
  if (chatHistory.size > 500) chatHistory.delete(chatHistory.keys().next().value);
}

function configured() {
  return ready;
}

function username() {
  return botUsername;
}

async function api(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || `Telegram ${method}`);
  return data.result;
}

function secretOk(header) {
  if (!WEBHOOK_SECRET || !header) return false;
  const got = Buffer.from(String(header));
  const expect = Buffer.from(WEBHOOK_SECRET);
  return got.length === expect.length && crypto.timingSafeEqual(got, expect);
}

function tooFast(chatId) {
  const now = Date.now();
  const recent = (chatHits.get(chatId) || []).filter((t) => now - t < 60 * 1000);
  recent.push(now);
  chatHits.set(chatId, recent);
  return recent.length > 20;
}

function rememberUpdate(id) {
  if (seenUpdates.has(id)) return false;
  seenUpdates.add(id);
  if (seenUpdates.size > 400) {
    const first = seenUpdates.values().next().value;
    seenUpdates.delete(first);
  }
  return true;
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function money(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function todaySaoPaulo() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

function parseAmount(raw) {
  let text = String(raw || '').trim().replace(/[R$\s]/g, '');
  if (!text) return NaN;
  if (text.includes(',') && text.includes('.')) text = text.replace(/\./g, '').replace(',', '.');
  else if (text.includes(',')) text = text.replace(',', '.');
  const amount = Number(text);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : NaN;
}

function parseCommand(text) {
  const match = String(text || '').trim().match(/^\/?([A-Za-zÀ-ÿ_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  return { command: match[1].toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, ''), rest: (match[2] || '').trim() };
}

function categoryName(raw, type) {
  const text = String(raw || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  if (/mercado|supermerc|aliment|restaurante|ifood|padaria|bar|almoco|jantar/.test(text)) return 'Alimentação';
  if (/transporte|uber|\b99\b|combust|posto/.test(text)) return 'Transporte';
  if (/assinatura|streaming|spotify|netflix/.test(text)) return 'Assinaturas';
  if (/internet|telefone|celular|luz|energia|agua|conta de/.test(text)) return 'Contas';
  if (/moradia|casa|aluguel|condomin/.test(text)) return 'Moradia';
  if (/saude|farmac|drogaria/.test(text)) return 'Saúde';
  if (/pet|racao|veterin/.test(text)) return 'Pets';
  if (/roupa|shopping|compra/.test(text)) return 'Compras';
  if (/imposto|ipva|iptu|multa/.test(text)) return 'Impostos';
  if (/lazer|cinema|entreten/.test(text)) return 'Lazer';
  if (/educa|curso|escola/.test(text)) return 'Educação';
  if (/trabalho/.test(text)) return 'Trabalho';
  if (/cofrinho|poupanca|dinheiro guardado/.test(text)) return 'Dinheiro guardado';
  if (type === 'income' && /salario|holerite/.test(text)) return 'Salário';
  if (type === 'income' && /freelance/.test(text)) return 'Freelance';
  if (type === 'income' && /invest|rendimento|dividendo/.test(text)) return 'Investimentos';
  if (type === 'income' && /reembolso/.test(text)) return 'Reembolso';
  if (type === 'income' && /beneficio|vr\b|vale|ferias|plr/.test(text)) return 'Benefícios';
  return 'Outros';
}

async function categoryId(userId, type, name) {
  const result = await db.query(
    `SELECT id
     FROM categories
     WHERE type = $1
       AND LOWER(name) = LOWER($2)
       AND (user_id IS NULL OR user_id = $3)
     ORDER BY user_id NULLS LAST
     LIMIT 1`,
    [type, name, userId]
  );
  return result.rows[0] ? result.rows[0].id : null;
}

function fitTelegram(text) {
  const value = String(text || '');
  if (value.length <= 4000) return value;
  const cut = value.slice(0, 3900);
  const end = cut.lastIndexOf('\n');
  return `${cut.slice(0, end > 2000 ? end : cut.length)}\n…`;
}

async function send(chatId, text) {
  const body = fitTelegram(text);
  try {
    await api('sendMessage', {
      chat_id: chatId,
      text: body,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
  } catch (err) {
    // se o HTML vier quebrado, manda como texto puro em vez de não responder
    if (!/parse entities|can't parse/i.test(String(err.message || ''))) throw err;
    await api('sendMessage', {
      chat_id: chatId,
      text: body.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
      disable_web_page_preview: true,
    });
  }
}

function typing(chatId) {
  return api('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
}

async function notifyAdmin(title, user, extra = []) {
  if (!TOKEN || !ADMIN_CHAT_ID || !user || !user.email) return;
  const when = new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  });
  try {
    await send(
      ADMIN_CHAT_ID,
      [
        `<b>${title}</b>`,
        '',
        escapeHtml(user.name || 'Sem nome'),
        escapeHtml(user.email),
        when,
        ...extra.map(escapeHtml),
      ].join('\n')
    );
  } catch (err) {
    console.error('Aviso no Telegram falhou:', err.message);
  }
}

function notifyLogin(user) {
  return notifyAdmin('Login no BG Finance', user);
}

function notifyFailedLogins(user, count, ip) {
  return notifyAdmin('Senha errada várias vezes', user, [`${count} tentativas erradas em 15 minutos`, `IP: ${ip}`]);
}

async function sendNewDeviceAlert(chatId, { device, when, ip, link }) {
  if (!TOKEN || !chatId) return false;
  await send(
    chatId,
    [
      '<b>Novo acesso à sua conta</b>',
      '',
      `Alguém entrou no BG Finance de um aparelho novo: ${escapeHtml(device)}.`,
      `${escapeHtml(when)} · IP ${escapeHtml(ip)}`,
      '',
      `Se foi você, pode ignorar. Se não foi, <a href="${escapeHtml(link)}">troque sua senha agora</a>.`,
    ].join('\n')
  );
  return true;
}

async function sendResetLink(chatId, link) {
  if (!TOKEN || !chatId) return false;
  await send(
    chatId,
    [
      '<b>Redefinir senha</b>',
      '',
      'Alguém pediu para trocar a senha da sua conta no BG Finance.',
      '',
      `<a href="${escapeHtml(link)}">Criar nova senha</a>`,
      '',
      'O link vale 30 minutos. Se não foi você, ignore esta mensagem.',
    ].join('\n')
  );
  return true;
}

function helpText() {
  const bot = botUsername ? `@${botUsername}` : 'o bot';
  return [
    '<b>BG Finance</b>',
    '',
    `No app, abra Ajustes e gere um código. Depois mande para ${escapeHtml(bot)}:`,
    '<code>/vincular CODIGO</code>',
    '',
    '<code>/saldo</code> saldo total e resumo do mês',
    '<code>/dividas</code> o que falta pagar',
    '<code>/proximo</code> quanto pagar no mês que vem',
    '<code>/vence</code> o que vence este mês',
    '<code>/faturas</code> faturas de cartão em aberto',
    '<code>/cartoes</code> limite usado e disponível',
    '<code>/assinaturas</code> assinaturas ativas',
    '<code>/investimentos</code> quanto você tem guardado',
    '<code>/emprestimos</code> quem te deve e a quem você deve',
    '<code>/dicas</code> ideias para economizar',
    '<code>/extrato</code> últimos lançamentos',
    '<code>/gasto 49,90 mercado</code>',
    '<code>/receita 1500 salario</code>',
    '<code>/limpar</code> começa uma conversa nova',
    '<code>/desvincular</code>',
    '',
    'Também dá para perguntar qualquer coisa em português, tipo:',
    '<i>quanto gastei com mercado este mês?</i>',
    '<i>consigo guardar 500 este mês?</i>',
    '<i>como importo o extrato do banco?</i>',
  ].join('\n');
}

function codeHash(code) {
  return crypto.createHash('sha256').update(String(code).trim().toUpperCase()).digest('hex');
}

function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(6), (byte) => alphabet[byte % alphabet.length]).join('');
}

async function linkedUser(chatId) {
  const result = await db.query(
    'SELECT id, name FROM users WHERE telegram_chat_id = $1',
    [chatId]
  );
  return result.rows[0] || null;
}

async function linkChat(chatId, code) {
  const result = await db.query(
    `UPDATE telegram_links
     SET used_at = NOW()
     WHERE code_hash = $1
       AND used_at IS NULL
       AND expires_at > NOW()
     RETURNING user_id`,
    [codeHash(code)]
  );
  const userId = result.rows[0]?.user_id;
  if (!userId) return null;
  await db.query('UPDATE users SET telegram_chat_id = NULL WHERE telegram_chat_id = $1 AND id <> $2', [chatId, userId]);
  await db.query('UPDATE users SET telegram_chat_id = $1 WHERE id = $2', [chatId, userId]);
  const user = await db.query('SELECT name FROM users WHERE id = $1', [userId]);
  return user.rows[0] || { name: '' };
}

async function monthSummary(userId) {
  const result = await db.query(
    `SELECT
       COALESCE(SUM(amount) FILTER (
         WHERE type = 'income'
           AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
               TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
       ), 0) AS monthly_income,
       COALESCE(SUM(amount) FILTER (
         WHERE type = 'expense'
           AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') =
               TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
       ), 0) AS monthly_expense,
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) AS total_balance
     FROM transactions
     WHERE user_id = $1`,
    [userId]
  );
  const income = Number(result.rows[0].monthly_income);
  const expense = Number(result.rows[0].monthly_expense);
  const totalBalance = Number(result.rows[0].total_balance);
  const month = new Date().toLocaleDateString('pt-BR', { month: 'long', timeZone: 'America/Sao_Paulo' });
  return [
    `<b>Saldo total: ${money(totalBalance)}</b>`,
    '',
    `<b>${escapeHtml(month)}</b>`,
    `Receitas: ${money(income)}`,
    `Despesas: ${money(expense)}`,
    `Resultado: ${money(income - expense)}`,
  ].join('\n');
}

async function debtList(userId) {
  const result = await db.query(
    `SELECT name, amount, due_date::text AS due_date
     FROM debts
     WHERE user_id = $1 AND paid_at IS NULL
     ORDER BY due_date NULLS LAST, id
     LIMIT 10`,
    [userId]
  );
  if (!result.rows.length) return 'Nenhuma dívida em aberto.';
  const lines = result.rows.map((debt) => {
    const due = debt.due_date ? debt.due_date.slice(8) + '/' + debt.due_date.slice(5, 7) : 'sem data';
    return `• ${escapeHtml(debt.name)} — ${money(debt.amount)} (${due})`;
  });
  const total = result.rows.reduce((sum, debt) => sum + Number(debt.amount), 0);
  return [`<b>Em aberto: ${money(total)}</b>`, ...lines].join('\n');
}

async function recentLines(userId) {
  const result = await db.query(
    `SELECT description, amount, type, TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'DD/MM') AS day
     FROM transactions
     WHERE user_id = $1
     ORDER BY date DESC, position DESC, id DESC
     LIMIT 5`,
    [userId]
  );
  if (!result.rows.length) return 'Ainda não há lançamentos.';
  return result.rows.map((row) => {
    const sign = row.type === 'income' ? '+' : '−';
    return `${row.day} ${sign}${money(row.amount)} ${escapeHtml(row.description)}`;
  }).join('\n');
}

async function addTransaction(userId, type, rest) {
  const match = rest.match(/^(\S+)\s+(.+)$/);
  if (!match) return 'Use o valor e a descrição. Exemplo: <code>/gasto 49,90 mercado</code>';
  const amount = parseAmount(match[1]);
  const description = match[2].trim().slice(0, 120);
  if (!description || !Number.isFinite(amount) || amount <= 0 || amount >= 1e10) {
    return 'Não entendi o valor. Exemplo: <code>/gasto 49,90 mercado</code>';
  }
  const insights = require('./server/insights');
  const name = categoryName(`${description} ${match[1]}`, type);
  const id = await insights.learnedCategory(userId, type, description) || await categoryId(userId, type, name);
  const created = await db.query(
    `INSERT INTO transactions (description, amount, type, user_id, category_id, date)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [description, amount, type, userId, id, `${todaySaoPaulo()}T12:00:00-03:00`]
  );
  if (created.rows[0]) {
    await db.query('UPDATE transactions SET position = $1 WHERE id = $1 AND position = 0', [created.rows[0].id]);
    // os avisos (limite, padrão...) já chegam no próprio Telegram
    if (type === 'expense') await insights.checkExpense(userId, created.rows[0].id);
  }
  const label = type === 'income' ? 'Receita' : 'Despesa';
  return `${label} lançada: ${money(amount)} em ${escapeHtml(description)}.`;
}

async function handleMessage(message) {
  const chat = message.chat;
  if (!chat || chat.type !== 'private') return;
  const text = message.text;
  if (!text) return;
  if (tooFast(chat.id)) {
    await send(chat.id, 'Muitas mensagens seguidas. Espera um instante.');
    return;
  }

  const parsed = parseCommand(text);
  const slash = text.trim().startsWith('/');
  // sem barra, só vale como comando a palavra sozinha (ou "gasto 50 mercado");
  // "receita do mês passado?" é pergunta para o consultor, não lançamento
  const cmd = parsed && (
    slash
    || !parsed.rest
    || (/^(gasto|despesa|receita|entrada)$/.test(parsed.command) && /^(r\$\s*)?\d/i.test(parsed.rest))
  ) ? parsed.command : '';

  if (cmd === 'start' || cmd === 'ajuda' || cmd === 'help') {
    await send(chat.id, helpText());
    return;
  }

  if (cmd === 'id') {
    await send(chat.id, `Seu chat id: <code>${chat.id}</code>`);
    return;
  }

  if (parsed?.command === 'vincular' || parsed?.command === 'conectar') {
    const code = parsed.rest.split(/\s+/)[0] || '';
    if (!/^[A-Za-z0-9]{6}$/.test(code)) {
      await send(chat.id, 'O código tem 6 caracteres. Gere outro em Ajustes e mande <code>/vincular CODIGO</code>.');
      return;
    }
    const user = await linkChat(chat.id, code);
    await send(chat.id, user ? `Conta ligada${user.name ? `, ${escapeHtml(user.name)}` : ''}. Manda <code>/saldo</code> para ver seu saldo total.` : 'Código inválido ou vencido. Gere outro em Ajustes.');
    return;
  }

  const user = await linkedUser(chat.id);
  if (!user) {
    await send(chat.id, 'Essa conversa ainda não está ligada a uma conta.\n\nNo app, abra Ajustes, gere um código e mande <code>/vincular CODIGO</code>.');
    return;
  }

  if (cmd === 'limpar' || cmd === 'nova' || cmd === 'reset') {
    chatHistory.delete(chat.id);
    await send(chat.id, 'Pronto, conversa nova. Pode perguntar.');
    return;
  }
  if (cmd === 'desvincular' || cmd === 'sair') {
    chatHistory.delete(chat.id);
    await db.query('UPDATE users SET telegram_chat_id = NULL WHERE id = $1', [user.id]);
    await send(chat.id, 'Conta desvinculada deste chat.');
    return;
  }
  if (cmd === 'saldo' || cmd === 'resumo') {
    await send(chat.id, await monthSummary(user.id));
    return;
  }
  if (cmd === 'dividas' || cmd === 'divida') {
    await send(chat.id, await debtList(user.id));
    return;
  }
  if (cmd === 'extrato') {
    await send(chat.id, await recentLines(user.id));
    return;
  }
  if (cmd === 'gasto' || cmd === 'despesa') {
    await send(chat.id, await addTransaction(user.id, 'expense', parsed.rest));
    return;
  }
  if (cmd === 'receita' || cmd === 'entrada') {
    await send(chat.id, await addTransaction(user.id, 'income', parsed.rest));
    return;
  }
  // o resto (comandos do consultor e perguntas livres) vai para o consultor
  await typing(chat.id);
  const result = await advisor.ask(user.id, text, { history: historyFor(chat.id) });
  if (!slash) remember(chat.id, text.trim().slice(0, 600), result.textPlain);
  await send(chat.id, result.textHtml);
}

async function onUpdate(update) {
  if (!update || update.update_id == null || seenUpdates.has(update.update_id)) return;
  rememberUpdate(update.update_id);
  try {
    if (update.message) await handleMessage(update.message);
  } catch (err) {
    seenUpdates.delete(update.update_id);
    throw err;
  }
}

function setup(app, auth) {
  app.get('/telegram', auth, (req, res) => {
    db.query('SELECT telegram_chat_id FROM users WHERE id = $1', [req.user.id])
      .then((result) => res.json({
        configured: configured(),
        username: username(),
        linked: Boolean(result.rows[0]?.telegram_chat_id),
      }))
      .catch((err) => {
        console.error('Erro ao ler Telegram:', err);
        res.status(500).json({ error: 'Erro ao ler Telegram' });
      });
  });

  app.post('/telegram/link', auth, async (req, res) => {
    if (!configured()) return res.status(503).json({ error: 'Bot do Telegram ainda nao configurado' });
    try {
      const recent = await db.query(
        `SELECT COUNT(*)::int AS total
         FROM telegram_links
         WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`,
        [req.user.id]
      );
      if (recent.rows[0].total >= 8) return res.status(429).json({ error: 'Muitos códigos agora. Tenta de novo em uma hora' });

      await db.query(
        'UPDATE telegram_links SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
        [req.user.id]
      );
      const code = newCode();
      await db.query(
        `INSERT INTO telegram_links (user_id, code_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '15 minutes')`,
        [req.user.id, codeHash(code)]
      );
      return res.json({ code, username: username(), expires_in: 900 });
    } catch (err) {
      console.error('Erro ao gerar codigo do Telegram:', err);
      return res.status(500).json({ error: 'Erro ao gerar codigo' });
    }
  });

  app.delete('/telegram', auth, async (req, res) => {
    try {
      await db.query('UPDATE users SET telegram_chat_id = NULL WHERE id = $1', [req.user.id]);
      return res.json({ linked: false });
    } catch (err) {
      console.error('Erro ao desvincular Telegram:', err);
      return res.status(500).json({ error: 'Erro ao desvincular' });
    }
  });

  app.post('/telegram/webhook', async (req, res) => {
    if (!TOKEN || !secretOk(req.get('x-telegram-bot-api-secret-token'))) {
      return res.status(404).json({ error: 'Nao encontrado' });
    }
    // responde só no fim: na Vercel a função pode ser congelada logo depois da resposta
    try {
      await onUpdate(req.body);
    } catch (err) {
      console.error('Erro no webhook do Telegram:', err);
    }
    res.json({ ok: true });
  });
}

async function start() {
  if (!TOKEN) {
    console.log('Telegram desligado (sem TELEGRAM_BOT_TOKEN)');
    return;
  }
  try {
    const me = await api('getMe');
    botUsername = me.username || '';
    ready = true;
    if (APP_URL.startsWith('https://')) {
      await api('setWebhook', {
        url: `${APP_URL}/telegram/webhook`,
        secret_token: WEBHOOK_SECRET,
        allowed_updates: ['message'],
      });
      console.log(`Telegram @${botUsername} ouvindo ${APP_URL}/telegram/webhook`);
    } else {
      console.log(`Telegram @${botUsername} sem webhook: APP_URL precisa ser https`);
    }
  } catch (err) {
    ready = false;
    console.error('Telegram nao iniciou:', err.message);
  }
}

// avisos do app (limite, cobrança duplicada...) para quem ligou o Telegram
async function sendToChat(chatId, text) {
  if (!TOKEN || !chatId) return false;
  await send(chatId, text);
  return true;
}

module.exports = { setup, start, configured, username, sendResetLink, sendNewDeviceAlert, notifyLogin, notifyFailedLogins, sendToChat };
