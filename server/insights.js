// Inteligência dos gastos: categoria que aprende pelo nome do lugar e avisos depois de cada despesa
// (limite do mês, cobrança duplicada, assinatura/conta mais cara e gasto fora do padrão).
const db = require('../database');

const TZ = 'America/Sao_Paulo';

// "UBER *TRIP 1234 SAO PAULO" e "Uber trip" viram a mesma chave
function merchantKey(description) {
  return String(description || '')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[0-9*#/\\._:;,()-]+/g, ' ')
    .replace(/\b(?:sao paulo|sp|rj|br|ltda|me|eireli|s a|sa|com|www|pag|pagamento|compra|debito|credito)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

async function learnedCategory(userId, type, description, q = db) {
  const key = merchantKey(description);
  if (key.length < 3) return null;
  const found = await q.query(
    `SELECT r.category_id FROM merchant_rules r
     JOIN categories c ON c.id = r.category_id AND (c.user_id IS NULL OR c.user_id = $1)
     WHERE r.user_id = $1 AND r.type = $2 AND r.merchant_key = $3`,
    [userId, type, key]
  );
  return found.rows[0]?.category_id || null;
}

// guarda a escolha da pessoa ("Outros" não ensina nada)
async function learn(userId, type, description, categoryId, q = db) {
  const key = merchantKey(description);
  if (key.length < 3 || !categoryId) return;
  const cat = await q.query('SELECT name FROM categories WHERE id = $1', [categoryId]);
  if (!cat.rows[0] || /^outros$/i.test(cat.rows[0].name)) return;
  await q.query(
    `INSERT INTO merchant_rules (user_id, merchant_key, type, category_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, merchant_key, type) DO UPDATE SET category_id = EXCLUDED.category_id, updated_at = NOW()`,
    [userId, key, type, categoryId]
  );
}

const money = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function addAlert(list, userId, kind, key, message, txId) {
  const r = await db.query(
    `INSERT INTO alerts (user_id, kind, key, message, transaction_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, key) DO NOTHING RETURNING id, kind, message, created_at`,
    [userId, kind, key, message, txId]
  );
  if (r.rows[0]) list.push(r.rows[0]);
}

// Roda depois de lançar uma despesa. auto = veio do celular/ilha/importação (aí vale olhar duplicada).
async function checkExpense(userId, txId, { auto = false } = {}) {
  const created = [];
  const tx = (await db.query(
    `SELECT t.id, t.description, t.amount::float8 AS amount, t.category_id, c.name AS category, t.date,
            TO_CHAR(t.date AT TIME ZONE '${TZ}', 'YYYY-MM') AS month
     FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.id = $1 AND t.user_id = $2 AND t.type = 'expense'`,
    [txId, userId]
  )).rows[0];
  if (!tx) return created;
  const key = merchantKey(tx.description);

  if (tx.category_id) {
    const spent = (await db.query(
      `SELECT COALESCE(SUM(amount), 0)::float8 AS total FROM transactions
       WHERE user_id = $1 AND type = 'expense' AND category_id = $2
         AND TO_CHAR(date AT TIME ZONE '${TZ}', 'YYYY-MM') = $3`,
      [userId, tx.category_id, tx.month]
    )).rows[0].total;
    const before = spent - tx.amount;

    // 1. limite do mês
    const budget = (await db.query(
      'SELECT amount::float8 AS amount FROM category_budgets WHERE user_id = $1 AND category_id = $2',
      [userId, tx.category_id]
    )).rows[0]?.amount;
    if (budget) {
      const pct = Math.round((spent / budget) * 100);
      if (before < budget && spent >= budget) {
        await addAlert(created, userId, 'budget', `budget100:${tx.category_id}:${tx.month}`,
          `${tx.category}: você passou do limite do mês. Já foram ${money(spent)} de ${money(budget)} (${pct}%).`, tx.id);
      } else if (before < budget * 0.8 && spent >= budget * 0.8) {
        await addAlert(created, userId, 'budget', `budget80:${tx.category_id}:${tx.month}`,
          `${tx.category}: você já usou ${pct}% do limite do mês (${money(spent)} de ${money(budget)}).`, tx.id);
      }
    }

    // 4. gasto fora do padrão: bem acima da média dos 3 meses anteriores
    const history = (await db.query(
      `SELECT TO_CHAR(date AT TIME ZONE '${TZ}', 'YYYY-MM') AS m, SUM(amount)::float8 AS total
       FROM transactions
       WHERE user_id = $1 AND type = 'expense' AND category_id = $2
         AND date >= (DATE_TRUNC('month', $3::timestamptz AT TIME ZONE '${TZ}') - INTERVAL '3 months') AT TIME ZONE '${TZ}'
         AND date < DATE_TRUNC('month', $3::timestamptz AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}'
       GROUP BY 1`,
      [userId, tx.category_id, tx.date]
    )).rows;
    if (history.length >= 2) {
      const avg = history.reduce((s, h) => s + h.total, 0) / history.length;
      if (avg >= 50 && before <= avg * 1.5 && spent > avg * 1.5) {
        const over = Math.round(((spent - avg) / avg) * 100);
        await addAlert(created, userId, 'pattern', `pattern:${tx.category_id}:${tx.month}`,
          `${tx.category} este mês: ${money(spent)}, ${over}% acima da sua média (${money(avg)}).`, tx.id);
      }
    }
  }

  if (key.length >= 3) {
    // 2. cobrança duplicada: mesmo lugar e mesmo valor em menos de 24h (só no que entrou sozinho)
    if (auto) {
      const twins = (await db.query(
        `SELECT id, description FROM transactions
         WHERE user_id = $1 AND type = 'expense' AND id <> $2 AND amount = $3
           AND date BETWEEN $4::timestamptz - INTERVAL '24 hours' AND $4::timestamptz + INTERVAL '24 hours'`,
        [userId, tx.id, tx.amount, tx.date]
      )).rows.filter((t) => merchantKey(t.description) === key);
      if (twins.length) {
        await addAlert(created, userId, 'duplicate', `dup:${tx.id}`,
          `Possível cobrança duplicada: ${money(tx.amount)} em ${tx.description} apareceu ${twins.length + 1} vezes em 24h. Confira e apague se não foi você.`, tx.id);
      }
    }

    // 3. conta/assinatura mais cara: o mesmo valor se repetiu nos meses anteriores e agora subiu
    const same = (await db.query(
      `SELECT TO_CHAR(date AT TIME ZONE '${TZ}', 'YYYY-MM') AS m, amount::float8 AS amount, description
       FROM transactions
       WHERE user_id = $1 AND type = 'expense' AND id <> $2
         AND date >= $3::timestamptz - INTERVAL '100 days' AND date < $3::timestamptz - INTERVAL '15 days'
       ORDER BY date DESC`,
      [userId, tx.id, tx.date]
    )).rows.filter((t) => merchantKey(t.description) === key);
    const months = [...new Map(same.map((t) => [t.m, t.amount])).values()];
    if (months.length >= 2 && months[0] === months[1]) {
      const old = months[0];
      if (tx.amount > old * 1.02 && tx.amount - old >= 1) {
        await addAlert(created, userId, 'price', `price:${key}:${tx.month}`,
          `${tx.description} ficou mais caro: ${money(old)} → ${money(tx.amount)} (+${money(tx.amount - old)}).`, tx.id);
      }
    }
  }

  if (created.length) await sendTelegram(userId, created);
  return created;
}

async function sendTelegram(userId, alerts) {
  try {
    const telegram = require('../telegram');
    const chat = (await db.query('SELECT telegram_chat_id FROM users WHERE id = $1', [userId])).rows[0]?.telegram_chat_id;
    if (chat && telegram.sendToChat) {
      await telegram.sendToChat(chat, alerts.map((a) => `⚠️ ${a.message.replace(/&/g, '&amp;').replace(/</g, '&lt;')}`).join('\n\n'));
    }
  } catch (err) {
    console.error('Aviso no Telegram falhou:', err.message);
  }
}

// nunca deixa um erro aqui derrubar o lançamento que já foi feito
async function safeCheck(userId, txId, opts) {
  try {
    return await checkExpense(userId, txId, opts);
  } catch (err) {
    console.error('Checagem de avisos falhou:', err.message);
    return [];
  }
}

module.exports = { merchantKey, learnedCategory, learn, checkExpense: safeCheck };
