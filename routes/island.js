// Ilha (app Android): chave pessoal, resumo do saldo e lançamentos rápidos.
// A chave só abre as rotas /island/*; ela não acessa o resto da conta.
const crypto = require('crypto');
const express = require('express');
const db = require('../database');
const { LIMITS, cleanLabel, findCategoryId, parseDate, roundMoney, validTransaction } = require('../server/helpers');
const { stampPosition } = require('../server/ordering');
const { auth, clientIp, rateLimited, tooMany } = require('../server/session');
const { parseBank, guessCategory } = require('../server/bank-parser');
const { checkExpense, learnedCategory } = require('../server/insights');

const router = express.Router();
const TOKEN_RE = /^Bearer\s+(bgi_[A-Za-z0-9_-]{20,80})$/;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function islandAuth(req, res, next) {
  const match = TOKEN_RE.exec(String(req.headers.authorization || '').trim());
  if (!match) return res.status(401).json({ error: 'Chave da ilha ausente ou inválida' });
  if (rateLimited(`island:${clientIp(req)}`, 120, 60 * 1000)) return tooMany(res);
  try {
    const found = await db.query(
      'SELECT id, user_id FROM api_tokens WHERE token_hash = $1 AND revoked_at IS NULL',
      [hashToken(match[1])]
    );
    const row = found.rows[0];
    if (!row) return res.status(401).json({ error: 'Chave da ilha ausente ou inválida' });
    // só marca o uso uma vez por minuto, pra não escrever no banco a cada pedido
    await db.query(
      `UPDATE api_tokens SET last_used_at = NOW()
       WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')`,
      [row.id]
    );
    req.user = { id: row.user_id };
    return next();
  } catch (err) {
    console.error('Erro ao validar chave da ilha:', err);
    return res.status(500).json({ error: 'Erro ao validar a chave' });
  }
}

// ---- gerenciar a chave (precisa estar logado no app) ----

router.get('/island/token', auth, async (req, res) => {
  const result = await db.query(
    `SELECT created_at, last_used_at FROM api_tokens
     WHERE user_id = $1 AND label = 'ilha' AND revoked_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [req.user.id]
  );
  const row = result.rows[0];
  return res.json({ active: Boolean(row), created_at: row?.created_at || null, last_used_at: row?.last_used_at || null });
});

// cada tipo de chave tem a sua: 'ilha' (ilha e MacroDroid, gerada em Ajustes) e 'app' (app Android do BG Finance,
// criada sozinha pelo app). Gerar uma nova só desliga a anterior do mesmo tipo.
async function newToken(userId, label) {
  const recent = await db.query(
    `SELECT COUNT(*)::int AS total FROM api_tokens
     WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`,
    [userId]
  );
  if (recent.rows[0].total >= 8) return null;
  await db.query('UPDATE api_tokens SET revoked_at = NOW() WHERE user_id = $1 AND label = $2 AND revoked_at IS NULL', [userId, label]);
  const token = `bgi_${crypto.randomBytes(24).toString('base64url')}`;
  await db.query('INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, $3)', [userId, hashToken(token), label]);
  return token;
}
const TOO_MANY_KEYS = { error: 'Muitas chaves agora. Tenta de novo em uma hora' };

router.post('/island/token', auth, async (req, res) => {
  const token = await newToken(req.user.id, 'ilha');
  if (!token) return res.status(429).json(TOO_MANY_KEYS);
  return res.status(201).json({ token });
});

router.delete('/island/token', auth, async (req, res) => {
  await db.query(`UPDATE api_tokens SET revoked_at = NOW() WHERE user_id = $1 AND label = 'ilha' AND revoked_at IS NULL`, [req.user.id]);
  return res.json({ active: false });
});

// app Android do BG Finance: o próprio app pede a chave (o usuário já está logado dentro dele)
router.post('/app/token', auth, async (req, res) => {
  const token = await newToken(req.user.id, 'app');
  if (!token) return res.status(429).json(TOO_MANY_KEYS);
  return res.status(201).json({ token });
});

// ---- usado pela ilha (chave no cabeçalho Authorization) ----

router.get('/island/summary', islandAuth, async (req, res) => {
  const totals = await db.query(
    `SELECT
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) AS balance,
       COALESCE(SUM(CASE WHEN type = 'income' AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') = TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') THEN amount ELSE 0 END), 0) AS month_income,
       COALESCE(SUM(CASE WHEN type = 'expense' AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') = TO_CHAR(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') THEN amount ELSE 0 END), 0) AS month_expense
     FROM transactions WHERE user_id = $1`,
    [req.user.id]
  );
  const recent = await db.query(
    `SELECT t.id, t.description, t.amount, t.type, c.name AS category, t.date
     FROM transactions t
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.user_id = $1
     ORDER BY t.date DESC, t.position DESC, t.id DESC
     LIMIT 5`,
    [req.user.id]
  );
  const cats = await db.query(
    `SELECT DISTINCT type, name FROM categories WHERE user_id IS NULL OR user_id = $1 ORDER BY type, name`,
    [req.user.id]
  );
  const t = totals.rows[0];
  const categories = { income: [], expense: [] };
  cats.rows.forEach((row) => categories[row.type]?.push(row.name));
  return res.json({
    balance: roundMoney(t.balance),
    month: { income: roundMoney(t.month_income), expense: roundMoney(t.month_expense) },
    recent: recent.rows.map((r) => ({ id: r.id, description: r.description, amount: Number(r.amount), type: r.type, category: r.category, date: r.date })),
    categories,
  });
});

router.post('/island/transactions', islandAuth, async (req, res) => {
  const description = String(req.body.description || '').trim();
  const amount = Number(req.body.amount);
  const type = String(req.body.type || '').trim();
  const date = parseDate(req.body.date);
  const clientId = String(req.body.client_id || '').trim().slice(0, 64);

  if (!validTransaction(description, amount, type)) return res.status(400).json({ error: 'Dados invalidos' });
  if (clientId && !/^[\w.-]{6,64}$/.test(clientId)) return res.status(400).json({ error: 'Dados invalidos' });

  if (clientId) {
    const dup = await db.query('SELECT transaction_id FROM island_entries WHERE user_id = $1 AND client_id = $2', [req.user.id, clientId]);
    if (dup.rows[0]) return res.status(200).json({ id: dup.rows[0].transaction_id, duplicate: true });
  }

  const categoryId = await findCategoryId(req.user.id, type, req.body) || await learnedCategory(req.user.id, type, description);
  const result = date
    ? await db.query(
        `INSERT INTO transactions (description, amount, type, user_id, category_id, date)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [cleanLabel(description, LIMITS.description), roundMoney(amount), type, req.user.id, categoryId, date]
      )
    : await db.query(
        `INSERT INTO transactions (description, amount, type, user_id, category_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [cleanLabel(description, LIMITS.description), roundMoney(amount), type, req.user.id, categoryId]
      );
  const id = result.rows[0].id;
  await stampPosition(db, id);
  if (clientId) {
    await db.query(
      'INSERT INTO island_entries (user_id, client_id, transaction_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [req.user.id, clientId, id]
    );
  }
  const alerts = type === 'expense' ? await checkExpense(req.user.id, id, { auto: true }) : [];
  return res.status(201).json({ id, alerts: alerts.map((a) => a.message) });
});

// desfaz um lançamento que a própria ilha criou (ex.: compra no débito lançada sozinha e reconhecida errado).
// Só apaga o que veio da ilha com esse client_id; nada mais da conta.
router.delete('/island/transactions/:clientId', islandAuth, async (req, res) => {
  const clientId = String(req.params.clientId || '').trim();
  if (!/^[\w.-]{6,64}$/.test(clientId)) return res.status(400).json({ error: 'Dados invalidos' });

  const found = await db.query(
    'SELECT transaction_id FROM island_entries WHERE user_id = $1 AND client_id = $2',
    [req.user.id, clientId]
  );
  const row = found.rows[0];
  if (!row) return res.status(404).json({ error: 'Lançamento não encontrado' });

  // apagar a transação apaga a linha de island_entries junto (ON DELETE CASCADE)
  const result = await db.query('DELETE FROM transactions WHERE id = $1 AND user_id = $2', [row.transaction_id, req.user.id]);
  return res.json({ deleted: result.rowCount });
});

// ---- MacroDroid (ou outro app de automação) manda a notificação do banco ----
// Corpo: title e text da notificação (formulário ou JSON). Só compra no débito vira lançamento;
// o resto é respondido com launched:false e nada é guardado.
const MACRO_TEXT = /\[(?:notification|not_|app_name|nt_)[^\]]*\]/i;

router.post('/phone/notification', express.urlencoded({ extended: false, limit: '20kb' }), islandAuth, async (req, res) => {
  const title = String(req.body?.title || '').slice(0, 300);
  const text = String(req.body?.text || '').slice(0, 2000);
  if (!title && !text) return res.status(400).json({ error: 'Mande title e text da notificação' });
  if (MACRO_TEXT.test(title + text)) {
    return res.status(400).json({ error: 'O MacroDroid mandou o nome da variável, não o texto. Use o botão "..." para inserir o título e o texto da notificação.' });
  }

  const found = parseBank(title, text);
  if (!found) return res.json({ launched: false, reason: 'Não parece uma compra' });
  if (!found.debit) return res.json({ launched: false, reason: 'Não é compra no débito' });

  // o mesmo aviso chegando de novo em até 10 minutos (o banco reposta) não lança em dobro
  const hash = crypto.createHash('sha256').update(`${req.user.id}|${title}|${text}`).digest('hex').slice(0, 24);
  const dup = await db.query(
    `SELECT transaction_id FROM island_entries
     WHERE user_id = $1 AND client_id LIKE $2 AND created_at > NOW() - INTERVAL '10 minutes'`,
    [req.user.id, `n-${hash}-%`]
  );
  if (dup.rows[0]) return res.json({ launched: false, duplicate: true, id: dup.rows[0].transaction_id, reason: 'Já lançado' });

  const learnedId = await learnedCategory(req.user.id, 'expense', found.description);
  const category = learnedId
    ? (await db.query('SELECT name FROM categories WHERE id = $1', [learnedId])).rows[0]?.name || guessCategory(found.description)
    : guessCategory(found.description);
  const categoryId = learnedId || await findCategoryId(req.user.id, 'expense', { category });
  const description = cleanLabel(found.description, LIMITS.description) || 'Compra no débito';
  const amount = roundMoney(found.amount);
  if (!validTransaction(description, amount, 'expense')) return res.json({ launched: false, reason: 'Valor inválido' });

  const result = await db.query(
    `INSERT INTO transactions (description, amount, type, user_id, category_id)
     VALUES ($1, $2, 'expense', $3, $4) RETURNING id`,
    [description, amount, req.user.id, categoryId]
  );
  const id = result.rows[0].id;
  await stampPosition(db, id);
  const clientId = `n-${hash}-${Date.now().toString(36)}`;
  await db.query(
    'INSERT INTO island_entries (user_id, client_id, transaction_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [req.user.id, clientId, id]
  );
  const money = amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const alerts = await checkExpense(req.user.id, id, { auto: true });
  return res.status(201).json({
    launched: true, id, client_id: clientId, amount, description, category, alerts: alerts.map((a) => a.message),
    message: `Lançado no BG Finance: ${money} em ${description} (${category})`,
  });
});

module.exports = router;
