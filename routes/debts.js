// Dívidas.
const express = require('express');
const db = require('../database');
const { placeOwnedRow, stampRow } = require('../server/ordering');
const { auth } = require('../server/session');
const { debtPayload, debtsForUser, ownedCard } = require('../server/wallet');

const router = express.Router();

router.post('/debts/:id/place', auth, async (req, res) => {
  const id = Number(req.params.id);
  const beforeId = req.body?.before_id == null || req.body?.before_id === '' ? null : Number(req.body.before_id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await placeOwnedRow({
    table: 'debts',
    userId: req.user.id,
    id,
    beforeId: Number.isFinite(beforeId) ? beforeId : null,
    orderSql: 'rank DESC, id DESC',
  });
  if (result.missing) return res.status(404).json({ error: 'Divida nao encontrada' });
  return res.json(result);
});

router.get('/debts', auth, async (req, res) => {
  return res.json(await debtsForUser(req.user.id));
});

router.post('/debts', auth, async (req, res) => {
  const debt = debtPayload(req.body || {});
  if (!debt) return res.status(400).json({ error: 'Dados invalidos' });

  if (!(await ownedCard(req.user.id, debt.cardId))) return res.status(400).json({ error: 'Cartao nao encontrado' });
  const result = await db.query(
    `INSERT INTO debts (user_id, name, kind, amount, due_date, notes, paid_at, card_id)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN NOW() ELSE NULL END, $8)
     RETURNING id, name, kind, amount, due_date::text AS due_date, notes, paid_at, card_id, created_at, position`,
    [req.user.id, debt.name, debt.kind, debt.amount, debt.dueDate, debt.notes, debt.paid, debt.cardId]
  );
  await stampRow('debts', result.rows[0].id);
  return res.status(201).json(result.rows[0]);
});

router.put('/debts/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const debt = debtPayload(req.body || {});
  if (!id || !debt) return res.status(400).json({ error: 'Dados invalidos' });

  if (!(await ownedCard(req.user.id, debt.cardId))) return res.status(400).json({ error: 'Cartao nao encontrado' });
  const result = await db.query(
    `UPDATE debts
     SET name = $1,
         kind = $2,
         amount = $3,
         due_date = $4,
         notes = $5,
         paid_at = CASE
           WHEN $6 THEN COALESCE(paid_at, NOW())
           ELSE NULL
         END,
         card_id = $7
     WHERE id = $8 AND user_id = $9
     RETURNING id, name, kind, amount, due_date::text AS due_date, notes, paid_at, card_id, created_at`,
    [debt.name, debt.kind, debt.amount, debt.dueDate, debt.notes, debt.paid, debt.cardId, id, req.user.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Divida nao encontrada' });
  return res.json(result.rows[0]);
});

router.delete('/debts/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM debts WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Divida nao encontrada' });
  return res.json({ deleted: result.rowCount });
});

module.exports = router;
