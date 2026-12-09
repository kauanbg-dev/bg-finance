// Cartões, compras do extrato e pagamento da fatura.
const express = require('express');
const db = require('../database');
const { placeOwnedRow } = require('../server/ordering');
const { auth } = require('../server/session');
const {
  CARD_SELECT,
  CHARGE_SELECT,
  adjustCardInvoice,
  cardPayload,
  cardsForUser,
  chargePayload,
  walletSnapshot,
} = require('../server/wallet');

const router = express.Router();

router.post('/cards/:cardId/charges/:id/place', auth, async (req, res) => {
  const cardId = Number(req.params.cardId);
  const id = Number(req.params.id);
  const beforeId = req.body?.before_id == null || req.body?.before_id === '' ? null : Number(req.body.before_id);
  if (!cardId || !id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await placeOwnedRow({
    table: 'card_charges',
    userId: req.user.id,
    id,
    beforeId: Number.isFinite(beforeId) ? beforeId : null,
    extraSql: 'AND card_id = $2',
    extraParams: [cardId],
    orderSql: 'rank DESC, id DESC',
  });
  if (result.missing) return res.status(404).json({ error: 'Lancamento nao encontrado' });
  return res.json(result);
});

router.get('/cards', auth, async (req, res) => {
  return res.json(await cardsForUser(req.user.id));
});

router.post('/cards', auth, async (req, res) => {
  const card = cardPayload(req.body || {});
  if (!card) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    `INSERT INTO cards (user_id, issuer, brand, last4, credit_limit, color, nickname)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${CARD_SELECT}`,
    [req.user.id, card.issuer, card.brand, card.last4, card.creditLimit, card.color, card.nickname]
  );
  return res.status(201).json({ ...result.rows[0], charges: [] });
});

router.put('/cards/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const card = cardPayload(req.body || {});
  if (!id || !card) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    `UPDATE cards
     SET issuer = $1, brand = $2, last4 = $3, credit_limit = $4, color = $5, nickname = $6
     WHERE id = $7 AND user_id = $8
     RETURNING ${CARD_SELECT}`,
    [card.issuer, card.brand, card.last4, card.creditLimit, card.color, card.nickname, id, req.user.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Cartao nao encontrado' });
  const full = await cardsForUser(req.user.id);
  return res.json(full.find((item) => item.id === id) || { ...result.rows[0], charges: [] });
});

router.delete('/cards/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM cards WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Cartao nao encontrado' });
  return res.json({ deleted: result.rowCount });
});

router.post('/cards/:id/charges', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const charge = chargePayload(req.body || {});
  if (!cardId || !charge) return res.status(400).json({ error: 'Dados invalidos' });

  const client = await db.pool.connect();
  // devolve a conexão antes do walletSnapshot: com poucas conexões no pool, pedir outra travava até o 504
  let released = false;
  try {
    await client.query('BEGIN');
    const owned = await client.query('SELECT id, issuer FROM cards WHERE id = $1 AND user_id = $2', [cardId, req.user.id]);
    const card = owned.rows[0];
    if (!card) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cartao nao encontrado' });
    }
    const result = await client.query(
      `INSERT INTO card_charges (user_id, card_id, description, amount, spent_at, paid_at)
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN NOW() ELSE NULL END)
       RETURNING ${CHARGE_SELECT}`,
      [req.user.id, cardId, charge.description, charge.amount, charge.spentAt, charge.paid]
    );
    await client.query('UPDATE card_charges SET position = $1 WHERE id = $1 AND position = 0', [result.rows[0].id]);
    if (!charge.paid) await adjustCardInvoice(client, req.user.id, card, charge.amount);
    await client.query('COMMIT');
    client.release();
    released = true;
    const snap = await walletSnapshot(req.user.id);
    return res.status(201).json({ ...result.rows[0], ...snap });
  } catch (err) {
    if (!released) await client.query('ROLLBACK').catch(() => {});
    console.error('Erro ao lancar no cartao:', err);
    return res.status(500).json({ error: 'Erro ao lancar no cartao' });
  } finally {
    if (!released) client.release();
  }
});

router.put('/cards/:id/charges/:chargeId', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const chargeId = Number(req.params.chargeId);
  const charge = chargePayload(req.body || {});
  if (!cardId || !chargeId || !charge) return res.status(400).json({ error: 'Dados invalidos' });

  const client = await db.pool.connect();
  // devolve a conexão antes do walletSnapshot: com poucas conexões no pool, pedir outra travava até o 504
  let released = false;
  try {
    await client.query('BEGIN');
    const owned = await client.query('SELECT id, issuer FROM cards WHERE id = $1 AND user_id = $2', [cardId, req.user.id]);
    const card = owned.rows[0];
    if (!card) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cartao nao encontrado' });
    }
    const previous = await client.query(
      `SELECT amount::float8 AS amount, paid_at
       FROM card_charges
       WHERE id = $1 AND card_id = $2 AND user_id = $3`,
      [chargeId, cardId, req.user.id]
    );
    if (!previous.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Lancamento nao encontrado' });
    }
    let delta = 0;
    if (!previous.rows[0].paid_at) delta -= Number(previous.rows[0].amount);
    if (!charge.paid) delta += charge.amount;
    const result = await client.query(
      `UPDATE card_charges
       SET description = $1,
           amount = $2,
           spent_at = $3,
           paid_at = CASE WHEN $4 THEN COALESCE(paid_at, NOW()) ELSE NULL END
       WHERE id = $5 AND card_id = $6 AND user_id = $7
       RETURNING ${CHARGE_SELECT}`,
      [charge.description, charge.amount, charge.spentAt, charge.paid, chargeId, cardId, req.user.id]
    );
    if (delta) await adjustCardInvoice(client, req.user.id, card, delta);
    await client.query('COMMIT');
    client.release();
    released = true;
    const snap = await walletSnapshot(req.user.id);
    return res.json({ ...result.rows[0], ...snap });
  } catch (err) {
    if (!released) await client.query('ROLLBACK').catch(() => {});
    console.error('Erro ao editar lancamento do cartao:', err);
    return res.status(500).json({ error: 'Erro ao editar lancamento do cartao' });
  } finally {
    if (!released) client.release();
  }
});

router.delete('/cards/:id/charges/:chargeId', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const chargeId = Number(req.params.chargeId);
  if (!cardId || !chargeId) return res.status(400).json({ error: 'Dados invalidos' });

  const client = await db.pool.connect();
  // devolve a conexão antes do walletSnapshot: com poucas conexões no pool, pedir outra travava até o 504
  let released = false;
  try {
    await client.query('BEGIN');
    const owned = await client.query('SELECT id, issuer FROM cards WHERE id = $1 AND user_id = $2', [cardId, req.user.id]);
    const card = owned.rows[0];
    const previous = await client.query(
      `SELECT amount::float8 AS amount, paid_at
       FROM card_charges
       WHERE id = $1 AND card_id = $2 AND user_id = $3`,
      [chargeId, cardId, req.user.id]
    );
    if (!card || !previous.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Lancamento nao encontrado' });
    }
    const result = await client.query(
      'DELETE FROM card_charges WHERE id = $1 AND card_id = $2 AND user_id = $3',
      [chargeId, cardId, req.user.id]
    );
    if (!previous.rows[0].paid_at) {
      await adjustCardInvoice(client, req.user.id, card, -Number(previous.rows[0].amount));
    }
    await client.query('COMMIT');
    client.release();
    released = true;
    const snap = await walletSnapshot(req.user.id);
    return res.json({ deleted: result.rowCount, ...snap });
  } catch (err) {
    if (!released) await client.query('ROLLBACK').catch(() => {});
    console.error('Erro ao excluir lancamento do cartao:', err);
    return res.status(500).json({ error: 'Erro ao excluir lancamento do cartao' });
  } finally {
    if (!released) client.release();
  }
});

router.post('/cards/:id/settle', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const amount = Number(req.body?.amount);
  const paid = req.body?.paid === true;
  if (!cardId || !Number.isFinite(amount) || amount <= 0 || amount >= 1e10) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query('SELECT id FROM cards WHERE id = $1 AND user_id = $2', [cardId, req.user.id]);
    if (!owned.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Cartao nao encontrado' });
    }
    const rows = await client.query(
      `SELECT id, amount::float8 AS amount
       FROM card_charges
       WHERE card_id = $1 AND user_id = $2 AND paid_at IS ${paid ? 'NULL' : 'NOT NULL'}
       ORDER BY ${paid ? 'spent_at ASC, id ASC' : 'paid_at DESC, id DESC'}`,
      [cardId, req.user.id]
    );
    let left = amount;
    const ids = [];
    for (const row of rows.rows) {
      if (Number(row.amount) - left > 0.009) break;
      ids.push(row.id);
      left -= Number(row.amount);
    }
    if (ids.length) {
      await client.query(
        `UPDATE card_charges
         SET paid_at = ${paid ? 'COALESCE(paid_at, NOW())' : 'NULL'}
         WHERE user_id = $1 AND id = ANY($2::int[])`,
        [req.user.id, ids]
      );
    }
    await client.query('COMMIT');
    return res.json({ settled: ids.length, amount: Math.round((amount - left) * 100) / 100 });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao quitar fatura do cartao:', err);
    return res.status(500).json({ error: 'Erro ao quitar fatura do cartao' });
  } finally {
    client.release();
  }
});

module.exports = router;
