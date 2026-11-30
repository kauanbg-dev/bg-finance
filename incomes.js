const db = require('./database');

function pad(n) {
  return String(n).padStart(2, '0');
}

function todaySp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function paydayOn(year, month, payDay) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Math.max(1, Number(payDay) || 1), last);
  return `${year}-${pad(month)}-${pad(day)}`;
}

function shiftMonthKey(year, month, delta) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function nextDateFrom(payDay, fromDay) {
  const [year, month] = String(fromDay).slice(0, 10).split('-').map(Number);
  const thisMonth = paydayOn(year, month, payDay);
  if (thisMonth >= fromDay) return thisMonth;
  const next = shiftMonthKey(year, month, 1);
  return paydayOn(next.year, next.month, payDay);
}

function advanceDate(payDay, current) {
  const [year, month] = String(current).slice(0, 10).split('-').map(Number);
  const next = shiftMonthKey(year, month, 1);
  return paydayOn(next.year, next.month, payDay);
}

function parseSchedule(body, { fromDay } = {}) {
  const name = String(body.name || 'Salário').trim().replace(/\s+/g, ' ').slice(0, 120) || 'Salário';
  const amount = Number(body.amount);
  const payDay = Number(body.pay_day);
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e10) return null;
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) return null;
  const today = fromDay || todaySp();
  const nextDate = String(body.next_date || '').slice(0, 10);
  return {
    name,
    amount: Math.round(amount * 100) / 100,
    payDay,
    nextDate: /^\d{4}-\d{2}-\d{2}$/.test(nextDate) ? nextDate : nextDateFrom(payDay, today),
    active: body.active !== false,
  };
}

async function salaryCategoryId(userId) {
  const result = await db.query(
    `SELECT id
     FROM categories
     WHERE type = 'income'
       AND LOWER(name) = 'salário'
       AND (user_id IS NULL OR user_id = $1)
     ORDER BY user_id NULLS FIRST
     LIMIT 1`,
    [userId]
  );
  return result.rows[0]?.id || null;
}

async function alreadyPosted(userId, name, amount, day) {
  const result = await db.query(
    `SELECT 1
     FROM transactions
     WHERE user_id = $1
       AND type = 'income'
       AND LOWER(description) = LOWER($2)
       AND amount = $3
       AND TO_CHAR(date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') = $4
     LIMIT 1`,
    [userId, name, amount, day]
  );
  return Boolean(result.rows[0]);
}

async function insertIncome(userId, name, amount, day, categoryId) {
  const date = `${day}T12:00:00-03:00`;
  const result = await db.query(
    `INSERT INTO transactions (description, amount, type, user_id, category_id, date)
     VALUES ($1, $2, 'income', $3, $4, $5)
     RETURNING id`,
    [name, amount, userId, categoryId, date]
  );
  const id = result.rows[0].id;
  await db.query('UPDATE transactions SET position = $1 WHERE id = $1 AND position = 0', [id]);
  return id;
}

async function postDue(userId, { today = todaySp(), maxMonths = 24 } = {}) {
  const rows = await db.query(
    `SELECT id, name, amount::float8 AS amount, pay_day, next_date::text AS next_date
     FROM income_schedules
     WHERE user_id = $1 AND active = TRUE
     ORDER BY next_date, id`,
    [userId]
  );
  const categoryId = await salaryCategoryId(userId);
  const posted = [];
  for (const row of rows.rows) {
    let next = String(row.next_date || '').slice(0, 10);
    let lastPosted = null;
    let steps = 0;
    while (next && next <= today && steps < maxMonths) {
      steps += 1;
      if (!(await alreadyPosted(userId, row.name, Number(row.amount), next))) {
        await insertIncome(userId, row.name, Number(row.amount), next, categoryId);
        posted.push({ id: row.id, name: row.name, amount: Number(row.amount), date: next });
      }
      lastPosted = next;
      next = advanceDate(row.pay_day, next);
    }
    if (lastPosted) {
      await db.query(
        `UPDATE income_schedules
         SET next_date = $1, last_posted_on = $2
         WHERE id = $3 AND user_id = $4`,
        [next, lastPosted, row.id, userId]
      );
    }
  }
  return posted;
}

async function list(userId) {
  const posted = await postDue(userId);
  const result = await db.query(
    `SELECT id, name, amount::float8 AS amount, pay_day, next_date::text AS next_date,
            last_posted_on::text AS last_posted_on, active
     FROM income_schedules
     WHERE user_id = $1
     ORDER BY active DESC, next_date, id`,
    [userId]
  );
  return { items: result.rows, posted };
}

module.exports = {
  todaySp,
  nextDateFrom,
  parseSchedule,
  postDue,
  list,
};
