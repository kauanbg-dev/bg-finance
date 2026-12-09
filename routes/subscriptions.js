// Assinaturas.
const express = require('express');
const db = require('../database');
const { LIMITS, cleanLabel, cleanNotes, parseDate } = require('../server/helpers');
const { placeOwnedRow, stampRow } = require('../server/ordering');
const { auth } = require('../server/session');

const router = express.Router();

router.post('/subscriptions/:id/place', auth, async (req, res) => {
  const id = Number(req.params.id);
  const beforeId = req.body?.before_id == null || req.body?.before_id === '' ? null : Number(req.body.before_id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await placeOwnedRow({
    table: 'subscriptions',
    userId: req.user.id,
    id,
    beforeId: Number.isFinite(beforeId) ? beforeId : null,
    orderSql: 'rank DESC, id DESC',
  });
  if (result.missing) return res.status(404).json({ error: 'Assinatura nao encontrada' });
  return res.json(result);
});

const SUB_CYCLES = ['monthly', 'yearly'];

function cleanPaidDates(value) {
  let list = value;
  if (list == null || list === '') return [];
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const item of list.slice(0, 240)) {
    const day = parseDate(String(item || '').slice(0, 10));
    if (!day) return null;
    if (!out.includes(day)) out.push(day);
  }
  return out;
}

function subscriptionPayload(body) {
  const name = cleanLabel(body.name, LIMITS.name);
  const cycle = String(body.cycle || '').trim();
  const amount = Number(body.amount);
  const notes = cleanNotes(body.notes);
  const dueRaw = String(body.due_date || '').trim();
  const due = dueRaw ? parseDate(dueRaw) : null;
  const billedRaw = String(body.billed_due || '').trim();
  const billed = billedRaw ? parseDate(billedRaw) : null;
  const payWith = body.pay_with === 'card' ? 'card' : 'other';
  const paidDates = cleanPaidDates(body.paid_dates);

  if (
    !name ||
    notes === false ||
    !SUB_CYCLES.includes(cycle) ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount >= 1e10 ||
    (dueRaw && !due) ||
    (billedRaw && !billed) ||
    !paidDates
  ) {
    return null;
  }

  return {
    name,
    cycle,
    amount,
    notes,
    dueDate: due,
    active: body.active !== false,
    payWith,
    billedDue: billed,
    paidDates: JSON.stringify(paidDates),
  };
}

router.get('/subscriptions', auth, async (req, res) => {
  const result = await db.query(
    `SELECT id, name, cycle, amount, due_date::text AS due_date, notes, active, pay_with, billed_due::text AS billed_due, paid_dates, created_at
     FROM subscriptions
     WHERE user_id = $1
     ORDER BY active DESC, position DESC, due_date NULLS LAST, id DESC`,
    [req.user.id]
  );
  return res.json(result.rows);
});

router.post('/subscriptions', auth, async (req, res) => {
  const sub = subscriptionPayload(req.body || {});
  if (!sub) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    `INSERT INTO subscriptions (user_id, name, cycle, amount, due_date, notes, active, pay_with, billed_due, paid_dates)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, name, cycle, amount, due_date::text AS due_date, notes, active, pay_with, billed_due::text AS billed_due, paid_dates, created_at`,
    [req.user.id, sub.name, sub.cycle, sub.amount, sub.dueDate, sub.notes, sub.active, sub.payWith, sub.billedDue, sub.paidDates]
  );
  await stampRow('subscriptions', result.rows[0].id);
  return res.status(201).json(result.rows[0]);
});

router.put('/subscriptions/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const sub = subscriptionPayload(req.body || {});
  if (!id || !sub) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    `UPDATE subscriptions
     SET name = $1, cycle = $2, amount = $3, due_date = $4, notes = $5, active = $6, pay_with = $7, billed_due = $8, paid_dates = $9
     WHERE id = $10 AND user_id = $11
     RETURNING id, name, cycle, amount, due_date::text AS due_date, notes, active, pay_with, billed_due::text AS billed_due, paid_dates, created_at`,
    [sub.name, sub.cycle, sub.amount, sub.dueDate, sub.notes, sub.active, sub.payWith, sub.billedDue, sub.paidDates, id, req.user.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Assinatura nao encontrada' });
  return res.json(result.rows[0]);
});

router.delete('/subscriptions/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM subscriptions WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Assinatura nao encontrada' });
  return res.json({ deleted: result.rowCount });
});

module.exports = router;
