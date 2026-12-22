// Categorias, lançamentos do painel e importação de extrato.
const express = require('express');
const db = require('../database');
const { LIMITS, cleanLabel, findCategoryId, parseDate, validTransaction } = require('../server/helpers');
const { placeOwnedRow, stampPosition } = require('../server/ordering');
const { auth } = require('../server/session');
const { checkExpense, learn, learnedCategory } = require('../server/insights');

const router = express.Router();

router.get('/categories', auth, async (req, res) => {
  const result = await db.query(
    `SELECT id, name, type, user_id
     FROM categories
     WHERE user_id IS NULL OR user_id = $1
     ORDER BY type ASC, name ASC`,
    [req.user.id]
  );

  return res.json(result.rows);
});

router.post('/categories', auth, async (req, res) => {
  const name = cleanLabel(req.body.name, LIMITS.category);
  const type = String(req.body.type || '').trim();

  if (!name || (type !== 'income' && type !== 'expense')) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  try {
    const result = await db.query(
      `INSERT INTO categories (name, type, user_id)
       VALUES ($1, $2, $3)
       RETURNING id, name, type, user_id`,
      [name, type, req.user.id]
    );

    return res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Categoria ja cadastrada' });
    }

    console.error('Erro ao criar categoria:', err);
    return res.status(500).json({ error: 'Erro ao criar categoria' });
  }
});

router.get('/transactions', auth, async (req, res) => {
  const month = String(req.query.month || '').trim();

  const params = [req.user.id];
  let monthFilter = '';

  if (month) {
    params.push(month);
    monthFilter = `AND TO_CHAR(t.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') = $${params.length}`;
  }

  const result = await db.query(
    `SELECT
       t.id,
       t.description,
       t.amount,
       t.type,
       t.user_id,
       t.category_id,
       c.name AS category_name,
       t.date,
       t.position
     FROM transactions t
     LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.user_id = $1
     ${monthFilter}
     ORDER BY t.date DESC, t.position DESC, t.id DESC`,
    params
  );

  return res.json(result.rows);
});

router.post('/transactions', auth, async (req, res) => {
  const description = String(req.body.description || '').trim();
  const amount = Number(req.body.amount);
  const type = String(req.body.type || '').trim();
  const date = parseDate(req.body.date);

  if (!validTransaction(description, amount, type)) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const chosen = await findCategoryId(req.user.id, type, req.body);
  // escolheu a categoria de propósito (learn: true): o app aprende; não mandou nenhuma: usa o que aprendeu
  if (chosen && req.body.learn === true) await learn(req.user.id, type, description, chosen);
  const categoryId = chosen || await learnedCategory(req.user.id, type, description);
  const result = date
    ? await db.query(
        `INSERT INTO transactions (description, amount, type, user_id, category_id, date)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [description, amount, type, req.user.id, categoryId, date]
      )
    : await db.query(
        `INSERT INTO transactions (description, amount, type, user_id, category_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [description, amount, type, req.user.id, categoryId]
      );
  const createdId = result.rows[0].id;
  await stampPosition(db, createdId);
  const alerts = type === 'expense' ? await checkExpense(req.user.id, createdId) : [];
  return res.status(201).json({ id: createdId, alerts });
});

router.put('/transactions/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const description = String(req.body.description || '').trim();
  const amount = Number(req.body.amount);
  const type = String(req.body.type || '').trim();
  const date = parseDate(req.body.date);

  if (!id || !validTransaction(description, amount, type)) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const categoryId = await findCategoryId(req.user.id, type, req.body);
  const before = await db.query('SELECT category_id FROM transactions WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  const result = date
    ? await db.query(
        `UPDATE transactions
         SET description = $1,
             amount = $2,
             type = $3,
             category_id = $4,
             date = $5
         WHERE id = $6 AND user_id = $7`,
        [description, amount, type, categoryId, date, id, req.user.id]
      )
    : await db.query(
        `UPDATE transactions
         SET description = $1,
             amount = $2,
             type = $3,
             category_id = $4
         WHERE id = $5 AND user_id = $6`,
        [description, amount, type, categoryId, id, req.user.id]
      );

  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Transacao nao encontrada' });
  }
  // trocou a categoria: as próximas compras desse lugar já entram nela
  if (categoryId && before.rows[0]?.category_id !== categoryId) await learn(req.user.id, type, description, categoryId);

  return res.json({ updated: result.rowCount });
});

router.post('/transactions/:id/move', auth, async (req, res) => {
  const id = Number(req.params.id);
  const dir = req.body?.dir === 'up' ? 'up' : req.body?.dir === 'down' ? 'down' : '';
  if (!id || !dir) return res.status(400).json({ error: 'Dados invalidos' });

  const current = await db.query(
    `SELECT id, position, TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day
     FROM transactions
     WHERE id = $1 AND user_id = $2`,
    [id, req.user.id]
  );
  const row = current.rows[0];
  if (!row) return res.status(404).json({ error: 'Transacao nao encontrada' });

  const siblings = await db.query(
    `SELECT id, date, COALESCE(NULLIF(position, 0), id) AS rank
     FROM transactions
     WHERE user_id = $1
     ORDER BY date DESC, COALESCE(NULLIF(position, 0), id) DESC, id DESC`,
    [req.user.id]
  );
  const list = siblings.rows;
  const index = list.findIndex((item) => Number(item.id) === id);
  const swapWith = dir === 'up' ? list[index - 1] : list[index + 1];
  if (index < 0 || !swapWith) return res.json({ moved: false });

  const me = list[index];
  const a = Number(me.rank);
  const b = Number(swapWith.rank);
  const nextA = b === a ? b + (dir === 'up' ? 1 : -1) : b;
  await db.query(
    `UPDATE transactions AS t
     SET date = v.date, position = v.position
     FROM (VALUES
       ($1::int, $2::timestamptz, $3::int),
       ($4::int, $5::timestamptz, $6::int)
     ) AS v(id, date, position)
     WHERE t.id = v.id AND t.user_id = $7`,
    [me.id, swapWith.date, nextA, swapWith.id, me.date, a, req.user.id]
  );
  return res.json({ moved: true });
});

router.post('/transactions/:id/place', auth, async (req, res) => {
  const id = Number(req.params.id);
  const beforeId = req.body?.before_id == null || req.body?.before_id === '' ? null : Number(req.body.before_id);
  const rawDate = String(req.body?.date || '').slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await placeOwnedRow({
    table: 'transactions',
    userId: req.user.id,
    id,
    beforeId: Number.isFinite(beforeId) ? beforeId : null,
    copyDate: true,
    dateCol: 'date',
    date,
    orderSql: 'date DESC, rank DESC, id DESC',
  });
  if (result.missing) return res.status(404).json({ error: 'Transacao nao encontrada' });
  return res.json(result);
});

function mapBankCategory(raw, type) {
  const text = String(raw || '').toLowerCase();
  if (/mercado|supermerc|aliment|restaurante|ifood|padaria|bar/.test(text)) return 'Alimentação';
  if (/transporte|uber|combust|posto/.test(text)) return 'Transporte';
  if (/assinatura|streaming|spotify|netflix/.test(text)) return 'Assinaturas';
  if (/internet|telefone|celular|luz|energia|água|agua|conta de/.test(text)) return 'Contas';
  if (/moradia|casa|aluguel|condomin/.test(text)) return 'Moradia';
  if (/saude|saúde|farmac|drogaria/.test(text)) return 'Saúde';
  if (/pet|racao|ração|veterin/.test(text)) return 'Pets';
  if (/roupa|shopping|compra/.test(text)) return 'Compras';
  if (/imposto|ipva|iptu|multa/.test(text)) return 'Impostos';
  if (/lazer|entreten/.test(text)) return 'Lazer';
  if (/educa|curso|escola/.test(text)) return 'Educação';
  if (/trabalho/.test(text)) return 'Trabalho';
  if (/cofrinho|poupanca|poupança|dinheiro guardado/.test(text)) return 'Dinheiro guardado';
  if (type === 'income' && /salario|salário|holerite/.test(text)) return 'Salário';
  if (type === 'income' && /invest|rendimento|dividendo/.test(text)) return 'Investimentos';
  if (type === 'income' && /reembolso/.test(text)) return 'Reembolso';
  return 'Outros';
}

router.post('/imports/statement', auth, async (req, res) => {
  const source = req.body?.source === 'card' ? 'card' : req.body?.source === 'account' ? 'account' : '';
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 800) : [];
  if (!source || !rows.length) return res.status(400).json({ error: 'Arquivo sem lancamentos' });

  let card = null;
  if (source === 'card') {
    const cardId = Number(req.body?.card_id);
    if (!Number.isInteger(cardId) || cardId <= 0) return res.status(400).json({ error: 'Escolha o cartao da fatura' });
    const owned = await db.query('SELECT id, issuer FROM cards WHERE id = $1 AND user_id = $2', [cardId, req.user.id]);
    card = owned.rows[0];
    if (!card) return res.status(400).json({ error: 'Cartao nao encontrado' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    let added = 0;
    let skipped = 0;
    const invoiceTotals = new Map();

    for (const row of rows) {
      const description = String(row.description || '').trim().slice(0, 120);
      const signed = Number(row.amount);
      const day = String(row.date || '').slice(0, 10);
      const date = parseDate(day);
      if (!description || !date || !Number.isFinite(signed) || signed === 0) {
        skipped += 1;
        continue;
      }

      const type = source === 'card'
        ? (signed < 0 ? 'income' : 'expense')
        : (signed < 0 ? 'expense' : 'income');
      const amount = Math.round(Math.abs(signed) * 100) / 100;
      if (!validTransaction(description, amount, type)) {
        skipped += 1;
        continue;
      }

      if (source === 'card') {
        if (type !== 'expense') {
          skipped += 1;
          continue;
        }
        const duplicate = await client.query(
          `SELECT 1
           FROM card_charges
           WHERE user_id = $1 AND card_id = $2 AND description = $3 AND amount = $4
             AND spent_at = $5::date
           LIMIT 1`,
          [req.user.id, card.id, description, amount, day]
        );
        if (duplicate.rows[0]) {
          skipped += 1;
          continue;
        }
        await client.query(
          `INSERT INTO card_charges (user_id, card_id, description, amount, spent_at, paid_at)
           VALUES ($1, $2, $3, $4, $5, NULL)`,
          [req.user.id, card.id, description, amount, day]
        );
        added += 1;
        const month = day.slice(0, 7);
        invoiceTotals.set(month, (invoiceTotals.get(month) || 0) + amount);
        continue;
      }

      const duplicate = await client.query(
        `SELECT 1
         FROM transactions
         WHERE user_id = $1
           AND description = $2
           AND amount = $3
           AND type = $4
           AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') = $5
         LIMIT 1`,
        [req.user.id, description, amount, type, day]
      );
      if (duplicate.rows[0]) {
        skipped += 1;
        continue;
      }

      const category = mapBankCategory(`${row.category || ''} ${description}`, type);
      // usa a conexão da transação: pedir outra ao pool podia travar
      const categoryId = await learnedCategory(req.user.id, type, description, client)
        || await findCategoryId(req.user.id, type, { category }, client);
      const inserted = await client.query(
        `INSERT INTO transactions (description, amount, type, user_id, category_id, date)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [description, amount, type, req.user.id, categoryId, date]
      );
      await stampPosition(client, inserted.rows[0].id);
      added += 1;
    }

    let debts = 0;
    for (const [month, total] of invoiceTotals) {
      const [year, mon] = month.split('-');
      const name = `Fatura ${card.issuer} ${mon}/${year}`;
      const rounded = Math.round(total * 100) / 100;
      const existing = await client.query(
        `SELECT id, amount::float8 AS amount FROM debts
         WHERE user_id = $1 AND kind = 'credit_card' AND card_id = $2 AND paid_at IS NULL
           AND name = $3
         LIMIT 1`,
        [req.user.id, card.id, name]
      );
      if (existing.rows[0]) {
        await client.query(
          `UPDATE debts SET amount = $1, notes = $2 WHERE id = $3`,
          [Math.round((Number(existing.rows[0].amount) + rounded) * 100) / 100, 'Importada da fatura', existing.rows[0].id]
        );
      } else {
        await client.query(
          `INSERT INTO debts (user_id, name, kind, amount, notes, card_id)
           VALUES ($1, $2, 'credit_card', $3, $4, $5)`,
          [req.user.id, name, rounded, 'Importada da fatura', card.id]
        );
      }
      debts += 1;
    }

    await client.query('COMMIT');
    return res.json({ added, skipped, debts });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao importar extrato:', err);
    return res.status(500).json({ error: 'Erro ao importar arquivo' });
  } finally {
    client.release();
  }
});

router.delete('/transactions/:id', auth, async (req, res) => {
  const id = Number(req.params.id);

  if (!id) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const result = await db.query(
    'DELETE FROM transactions WHERE id = $1 AND user_id = $2',
    [id, req.user.id]
  );

  if (result.rowCount === 0) {
    return res.status(404).json({ error: 'Transacao nao encontrada' });
  }

  return res.json({ deleted: result.rowCount });
});

module.exports = router;
