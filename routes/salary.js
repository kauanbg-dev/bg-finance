// Salário e rendas fixas (o cálculo das datas fica em incomes.js).
const express = require('express');
const db = require('../database');
const incomes = require('../incomes');
const { auth } = require('../server/session');

const router = express.Router();

router.get('/incomes', auth, async (req, res) => {
  try {
    return res.json(await incomes.list(req.user.id));
  } catch (err) {
    console.error('Erro ao listar salarios:', err);
    return res.status(500).json({ error: 'Nao foi possivel carregar o salario' });
  }
});

router.post('/incomes', auth, async (req, res) => {
  const payload = incomes.parseSchedule(req.body || {});
  if (!payload) return res.status(400).json({ error: 'Informe o valor e o jeito que o salario cai' });
  const result = await db.query(
    `INSERT INTO income_schedules (user_id, name, amount, pay_day, pay_kind, next_date, active, missed)
     VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)
     RETURNING id, name, amount::float8 AS amount, pay_day, pay_kind, next_date::text AS next_date,
               last_posted_on::text AS last_posted_on, missed, active`,
    [req.user.id, payload.name, payload.amount, payload.payDay, payload.kind, payload.nextDate, payload.active]
  );
  return res.status(201).json(incomes.decorate(result.rows[0]));
});

router.put('/incomes/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const payload = incomes.parseSchedule(req.body || {});
  if (!id || !payload) return res.status(400).json({ error: 'Informe o valor e o jeito que o salario cai' });
  const result = await db.query(
    `UPDATE income_schedules
     SET name = $1, amount = $2, pay_day = $3, pay_kind = $4, next_date = $5, active = $6, missed = FALSE
     WHERE id = $7 AND user_id = $8
     RETURNING id, name, amount::float8 AS amount, pay_day, pay_kind, next_date::text AS next_date,
               last_posted_on::text AS last_posted_on, missed, active`,
    [payload.name, payload.amount, payload.payDay, payload.kind, payload.nextDate, payload.active, id, req.user.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Salario nao encontrado' });
  return res.json(incomes.decorate(result.rows[0]));
});

router.post('/incomes/:id/confirm', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  try {
    const result = await incomes.confirm(req.user.id, id, req.body?.received === true);
    if (!result) return res.status(404).json({ error: 'Salario nao encontrado' });
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    return res.json(result);
  } catch (err) {
    console.error('Erro ao confirmar salario:', err);
    return res.status(500).json({ error: 'Nao foi possivel confirmar o salario' });
  }
});

router.delete('/incomes/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await db.query('DELETE FROM income_schedules WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (!result.rowCount) return res.status(404).json({ error: 'Salario nao encontrado' });
  return res.json({ deleted: 1 });
});

module.exports = router;
