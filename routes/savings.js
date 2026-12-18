// Investimentos e cofrinhos.
const express = require('express');
const db = require('../database');
const { LIMITS, cleanDay, cleanLabel, cleanNotes, findCategoryId, saoPauloDay } = require('../server/helpers');
const { placeOwnedRow, stampRow } = require('../server/ordering');
const { auth } = require('../server/session');

const router = express.Router();

router.post('/savings/:id/place', auth, async (req, res) => {
  const id = Number(req.params.id);
  const beforeId = req.body?.before_id == null || req.body?.before_id === '' ? null : Number(req.body.before_id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await placeOwnedRow({
    table: 'savings',
    userId: req.user.id,
    id,
    beforeId: Number.isFinite(beforeId) ? beforeId : null,
    orderSql: 'rank DESC, id DESC',
  });
  if (result.missing) return res.status(404).json({ error: 'Item nao encontrado' });
  return res.json(result);
});

const SAVE_KINDS = {
  investment: ['Renda fixa', 'Ações', 'Fundos', 'Tesouro', 'Cripto', 'Previdência', 'Outros'],
  piggy: ['Viagem', 'Casa', 'Carro', 'Estudos', 'Presentes', 'Emergência', 'Dinheiro guardado', 'Outros'],
};

function cleanPiggyEntries(value) {
  if (!Array.isArray(value)) return undefined;
  const list = [];
  for (const raw of value.slice(0, 240)) {
    const amount = Math.round(Number(raw?.amount) * 100) / 100;
    const deposited_at = cleanDay(raw?.deposited_at);
    // valor negativo é resgate; o saldo do cofrinho nunca pode ficar negativo
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) >= 1e10 || !deposited_at) return null;
    list.push({ amount, deposited_at });
  }
  if (list.reduce((sum, entry) => sum + entry.amount, 0) < -0.004) return null;
  return list;
}

function savingPayload(body) {
  const name = cleanLabel(body.name, LIMITS.name);
  const kind = String(body.kind || '').trim();
  const category = String(body.category || '').trim();
  const amount = Number(body.amount);
  const notes = cleanNotes(body.notes);
  const allowed = SAVE_KINDS[kind];
  const amountOk = Number.isFinite(amount) && amount < 1e10 && (kind === 'piggy' ? amount >= 0 : amount > 0);

  if (!name || notes === false || !allowed || !allowed.includes(category) || !amountOk) {
    return null;
  }

  return { name, kind, category, amount: Math.round(amount * 100) / 100, notes };
}

async function listSavings(userId) {
  const result = await db.query(
    `SELECT s.id, s.name, s.kind, s.category, s.amount, s.notes, s.created_at, s.position,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', e.id,
                    'amount', e.amount,
                    'deposited_at', to_char(e.deposited_at, 'YYYY-MM-DD')
                  )
                  ORDER BY e.deposited_at DESC, e.id DESC
                )
                FROM piggy_entries e
                WHERE e.saving_id = s.id
              ),
              '[]'::json
            ) AS entries
     FROM savings s
     WHERE s.user_id = $1
     ORDER BY s.position DESC, s.kind, s.category, s.id DESC`,
    [userId]
  );
  return result.rows;
}

async function addPiggyEntries(userId, savingId, entries) {
  for (const entry of entries) {
    await db.query(
      `INSERT INTO piggy_entries (user_id, saving_id, amount, deposited_at)
       VALUES ($1, $2, $3, $4)`,
      [userId, savingId, entry.amount, entry.deposited_at]
    );
  }
  await db.query(
    `UPDATE savings
     SET amount = COALESCE((SELECT SUM(amount) FROM piggy_entries WHERE saving_id = $1), 0)
     WHERE id = $1 AND user_id = $2`,
    [savingId, userId]
  );
}

router.get('/savings', auth, async (req, res) => {
  return res.json(await listSavings(req.user.id));
});

router.post('/savings', auth, async (req, res) => {
  const item = savingPayload(req.body || {});
  if (!item) return res.status(400).json({ error: 'Dados invalidos' });
  const listed = item.kind === 'piggy' ? cleanPiggyEntries(req.body?.entries) : undefined;
  if (listed === null) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    `INSERT INTO savings (user_id, name, kind, category, amount, notes)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [req.user.id, item.name, item.kind, item.category, item.amount, item.notes]
  );
  const id = result.rows[0].id;
  await stampRow('savings', id);
  if (item.kind === 'piggy') {
    const entries = listed || (item.amount > 0 ? [{ amount: item.amount, deposited_at: cleanDay(req.body?.deposited_at) || saoPauloDay() }] : []);
    if (entries.length) await addPiggyEntries(req.user.id, id, entries);
  }
  const saved = (await listSavings(req.user.id)).find((row) => row.id === id);
  return res.status(201).json(saved);
});

router.put('/savings/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const item = savingPayload(req.body || {});
  if (!id || !item) return res.status(400).json({ error: 'Dados invalidos' });

  const current = await db.query('SELECT kind, amount FROM savings WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (!current.rows[0]) return res.status(404).json({ error: 'Item nao encontrado' });
  const amount = item.kind === 'piggy' ? current.rows[0].amount : item.amount;
  await db.query(
    `UPDATE savings
     SET name = $1, kind = $2, category = $3, amount = $4, notes = $5
     WHERE id = $6 AND user_id = $7`,
    [item.name, item.kind, item.category, amount, item.notes, id, req.user.id]
  );
  if (item.kind === 'piggy') {
    const count = await db.query('SELECT COUNT(*)::int AS n FROM piggy_entries WHERE saving_id = $1', [id]);
    if (count.rows[0].n === 0 && Number(amount) > 0) {
      await addPiggyEntries(req.user.id, id, [{ amount: Number(amount), deposited_at: saoPauloDay() }]);
    }
  } else {
    await db.query('DELETE FROM piggy_entries WHERE saving_id = $1 AND user_id = $2', [id, req.user.id]);
  }
  const saved = (await listSavings(req.user.id)).find((row) => row.id === id);
  return res.json(saved);
});

router.delete('/savings/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM savings WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Item nao encontrado' });
  return res.json({ deleted: result.rowCount });
});

router.post('/savings/:id/entries', auth, async (req, res) => {
  const id = Number(req.params.id);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const depositedAt = cleanDay(req.body?.deposited_at);
  if (!id || !Number.isFinite(amount) || amount === 0 || Math.abs(amount) >= 1e10 || !depositedAt) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const current = await db.query(
    `SELECT id, amount::float8 AS amount FROM savings WHERE id = $1 AND user_id = $2 AND kind = 'piggy'`,
    [id, req.user.id]
  );
  if (!current.rows[0]) return res.status(404).json({ error: 'Cofrinho nao encontrado' });
  if (amount < 0 && Number(current.rows[0].amount) + amount < -0.004) {
    return res.status(400).json({ error: 'Valor maior que o saldo do cofrinho' });
  }
  await addPiggyEntries(req.user.id, id, [{ amount, deposited_at: depositedAt }]);
  const saved = (await listSavings(req.user.id)).find((row) => row.id === id);
  return res.status(201).json(saved);
});

router.delete('/savings/:id/entries/:entryId', auth, async (req, res) => {
  const id = Number(req.params.id);
  const entryId = Number(req.params.entryId);
  if (!id || !entryId) return res.status(400).json({ error: 'Dados invalidos' });

  const left = await db.query(
    `SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.id <> $1), 0)::float8 AS left
     FROM piggy_entries e
     JOIN savings s ON s.id = e.saving_id
     WHERE e.saving_id = $2 AND s.user_id = $3 AND s.kind = 'piggy'`,
    [entryId, id, req.user.id]
  );
  if (Number(left.rows[0]?.left) < -0.004) {
    return res.status(400).json({ error: 'Esse depósito já foi resgatado. Exclua o resgate antes.' });
  }

  const result = await db.query(
    `DELETE FROM piggy_entries e
     USING savings s
     WHERE e.id = $1 AND e.saving_id = $2 AND s.id = e.saving_id AND s.user_id = $3 AND s.kind = 'piggy'`,
    [entryId, id, req.user.id]
  );
  if (result.rowCount === 0) return res.status(404).json({ error: 'Deposito nao encontrado' });
  await db.query(
    `UPDATE savings
     SET amount = COALESCE((SELECT SUM(amount) FROM piggy_entries WHERE saving_id = $1), 0)
     WHERE id = $1 AND user_id = $2`,
    [id, req.user.id]
  );
  return res.json({ deleted: result.rowCount });
});

// resgate: tira do cofrinho e lança como receita no painel, tudo junto
router.post('/savings/:id/withdraw', auth, async (req, res) => {
  const id = Number(req.params.id);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const day = cleanDay(req.body?.date) || saoPauloDay();
  if (!id || !Number.isFinite(amount) || amount <= 0 || amount >= 1e10) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const client = await db.pool.connect();
  let transaction = null;
  try {
    await client.query('BEGIN');
    const current = await client.query(
      `SELECT id, name, amount::float8 AS amount FROM savings
       WHERE id = $1 AND user_id = $2 AND kind = 'piggy'
       FOR UPDATE`,
      [id, req.user.id]
    );
    const piggy = current.rows[0];
    if (!piggy) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cofrinho nao encontrado' });
    }
    if (amount > Number(piggy.amount) + 0.004) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Valor maior que o saldo do cofrinho' });
    }
    await client.query(
      `INSERT INTO piggy_entries (user_id, saving_id, amount, deposited_at) VALUES ($1, $2, $3, $4)`,
      [req.user.id, id, -amount, day]
    );
    await client.query(
      `UPDATE savings
       SET amount = COALESCE((SELECT SUM(amount) FROM piggy_entries WHERE saving_id = $1), 0)
       WHERE id = $1 AND user_id = $2`,
      [id, req.user.id]
    );
    const categoryId = await findCategoryId(req.user.id, 'income', { category: 'Resgate' }, client);
    const created = await client.query(
      `INSERT INTO transactions (description, amount, type, user_id, category_id, date)
       VALUES ($1, $2, 'income', $3, $4, $5)
       RETURNING id`,
      [`Resgate: ${piggy.name}`.slice(0, 120), amount, req.user.id, categoryId, `${day}T12:00:00-03:00`]
    );
    await client.query('UPDATE transactions SET position = $1 WHERE id = $1 AND position = 0', [created.rows[0].id]);
    transaction = created.rows[0].id;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  const saved = (await listSavings(req.user.id)).find((row) => row.id === id);
  return res.status(201).json({ saving: saved, transaction_id: transaction });
});

module.exports = router;
