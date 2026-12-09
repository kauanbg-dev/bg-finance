// Cartões, faturas e dívidas: validação, consultas e ajuste da fatura.
const db = require('../database');
const { LIMITS, cleanLabel, cleanNotes, parseDate, roundMoney } = require('./helpers');

const DEBT_KINDS = ['credit_card', 'loan', 'other'];

function debtPayload(body) {
  const name = cleanLabel(body.name, LIMITS.name);
  const kind = String(body.kind || '').trim();
  const amount = Number(body.amount);
  const notes = cleanNotes(body.notes);
  const dueRaw = String(body.due_date || '').trim();
  const due = dueRaw ? parseDate(dueRaw) : null;

  if (
    !name ||
    notes === false ||
    !DEBT_KINDS.includes(kind) ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount >= 1e10 ||
    (dueRaw && !due)
  ) {
    return null;
  }

  const cardRaw = body.card_id;
  const cardId = cardRaw === null || cardRaw === undefined || cardRaw === '' ? null : Number(cardRaw);
  if (cardId !== null && (!Number.isInteger(cardId) || cardId <= 0)) return null;

  return {
    name,
    kind,
    amount,
    notes,
    dueDate: due,
    paid: body.paid === true,
    cardId: kind === 'credit_card' ? cardId : null,
  };
}

async function ownedCard(userId, cardId) {
  if (!cardId) return true;
  const owned = await db.query('SELECT id FROM cards WHERE id = $1 AND user_id = $2', [cardId, userId]);
  return Boolean(owned.rows[0]);
}

async function debtsForUser(userId) {
  const result = await db.query(
    `SELECT id, name, kind, amount::float8 AS amount, due_date::text AS due_date, notes, paid_at, card_id, created_at, position
     FROM debts
     WHERE user_id = $1
     ORDER BY (paid_at IS NULL) DESC, position DESC, due_date NULLS LAST, id DESC`,
    [userId]
  );
  return result.rows;
}

async function walletSnapshot(userId) {
  const [cards, debts] = await Promise.all([cardsForUser(userId), debtsForUser(userId)]);
  return { cards, debts };
}

const CARD_BRANDS = ['visa', 'mastercard', 'elo', 'amex'];

function cardPayload(body) {
  const issuer = cleanLabel(body.issuer, LIMITS.issuer);
  const brand = String(body.brand || '').trim();
  const last4 = String(body.last4 || '').replace(/\D/g, '');
  const creditLimit = Number(body.credit_limit);
  const color = String(body.color || '').trim().toLowerCase();
  const nicknameRaw = String(body.nickname || '').trim().replace(/\s+/g, ' ');
  const nickname = nicknameRaw ? cleanLabel(nicknameRaw, LIMITS.nickname) : null;

  if (
    !issuer ||
    (nicknameRaw && !nickname) ||
    !CARD_BRANDS.includes(brand) ||
    !/^\d{4}$/.test(last4) ||
    !Number.isFinite(creditLimit) ||
    creditLimit <= 0 ||
    creditLimit >= 1e10 ||
    (color && !/^#[0-9a-f]{6}$/.test(color))
  ) {
    return null;
  }

  return { issuer, brand, last4, creditLimit, color: color || null, nickname };
}

function chargePayload(body) {
  const description = cleanLabel(body.description, LIMITS.description);
  const amount = Number(body.amount);
  const spentRaw = String(body.spent_at || '').trim();
  const spent = spentRaw ? parseDate(spentRaw) : null;

  if (
    !description ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount >= 1e10 ||
    !spent
  ) {
    return null;
  }

  return { description, amount, spentAt: spent, paid: body.paid === true };
}

const CARD_SELECT = `id, issuer, nickname, brand, last4, color, credit_limit::float8 AS credit_limit, created_at`;
const CHARGE_SELECT = `id, card_id, description, amount::float8 AS amount, spent_at::text AS spent_at, paid_at, created_at, position`;

function spMonth() {
  return new Date().toLocaleString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
}

function futureInvoice(due, month) {
  const day = String(due || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return day.slice(0, 7) > month;
}

async function adjustCardInvoice(client, userId, card, delta) {
  const value = roundMoney(delta);
  if (!card || !value) return false;
  const month = spMonth();
  const listed = await client.query(
    `SELECT id, name, amount::float8 AS amount, due_date::text AS due_date, notes, paid_at, card_id
     FROM debts
     WHERE user_id = $1 AND kind = 'credit_card' AND (card_id = $2 OR card_id IS NULL)
     ORDER BY (card_id = $2) DESC, (paid_at IS NULL) DESC, due_date NULLS LAST, id DESC`,
    [userId, card.id]
  );
  const linked = listed.rows.filter((row) => Number(row.card_id) === Number(card.id));
  const unlinked = listed.rows.filter((row) => !row.card_id);
  const issuer = String(card.issuer || '').toLowerCase();
  const named = unlinked.filter((row) => issuer && String(row.name || '').toLowerCase().includes(issuer));
  const pool = linked.length ? linked : named.length ? named : unlinked.length === 1 ? unlinked : [];
  const open = pool.filter((row) => !row.paid_at);
  const paid = pool.filter((row) => row.paid_at);

  if (value < 0) {
    let left = -value;
    let changed = false;
    open.sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
    for (const debt of open) {
      if (left <= 0.009) break;
      const current = roundMoney(debt.amount);
      const take = Math.min(current, left);
      if (take <= 0.009) continue;
      const next = roundMoney(current - take);
      left = roundMoney(left - take);
      if (next <= 0.009) {
        await client.query(
          'UPDATE debts SET paid_at = COALESCE(paid_at, NOW()), card_id = $1 WHERE id = $2 AND user_id = $3',
          [card.id, debt.id, userId]
        );
      } else {
        await client.query(
          'UPDATE debts SET amount = $1, paid_at = NULL, card_id = $2 WHERE id = $3 AND user_id = $4',
          [next, card.id, debt.id, userId]
        );
      }
      changed = true;
    }
    return changed;
  }

  const current = open.find((debt) => !futureInvoice(debt.due_date, month)) || open[0];
  if (current) {
    await client.query(
      'UPDATE debts SET amount = $1, paid_at = NULL, card_id = $2 WHERE id = $3 AND user_id = $4',
      [roundMoney(Number(current.amount) + value), card.id, current.id, userId]
    );
    return true;
  }

  const lastPaid = paid
    .filter((debt) => !futureInvoice(debt.due_date, month))
    .sort((a, b) => String(b.paid_at || '').localeCompare(String(a.paid_at || '')))[0];
  if (lastPaid) {
    await client.query(
      'UPDATE debts SET amount = $1, paid_at = NULL, card_id = $2 WHERE id = $3 AND user_id = $4',
      [value, card.id, lastPaid.id, userId]
    );
    return true;
  }

  const [year, mon] = month.split('-');
  await client.query(
    `INSERT INTO debts (user_id, name, kind, amount, notes, card_id)
     VALUES ($1, $2, 'credit_card', $3, $4, $5)`,
    [userId, `Fatura ${card.issuer} ${mon}/${year}`, value, 'Fatura do cartão', card.id]
  );
  return true;
}

async function cardsForUser(userId) {
  const cards = await db.query(
    `SELECT ${CARD_SELECT} FROM cards WHERE user_id = $1 ORDER BY id DESC`,
    [userId]
  );
  const charges = await db.query(
    `SELECT ${CHARGE_SELECT} FROM card_charges WHERE user_id = $1 ORDER BY position DESC, spent_at DESC, id DESC`,
    [userId]
  );
  const byId = new Map(cards.rows.map((card) => [card.id, { ...card, charges: [] }]));
  charges.rows.forEach((charge) => {
    const card = byId.get(charge.card_id);
    if (card) card.charges.push(charge);
  });
  return [...byId.values()];
}

module.exports = {
  CARD_SELECT,
  CHARGE_SELECT,
  adjustCardInvoice,
  cardPayload,
  cardsForUser,
  chargePayload,
  debtPayload,
  debtsForUser,
  ownedCard,
  walletSnapshot,
};
