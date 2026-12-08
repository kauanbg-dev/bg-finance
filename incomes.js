const db = require('./database');

const PAY_KINDS = ['monthly', 'business', 'biweekly'];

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

function addDays(iso, delta) {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + Number(delta)));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

function weekday(iso) {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

const holidayCache = new Map();

function holidaySet(year) {
  if (holidayCache.has(year)) return holidayCache.get(year);
  const set = new Set([
    `${year}-01-01`,
    `${year}-04-21`,
    `${year}-05-01`,
    `${year}-09-07`,
    `${year}-10-12`,
    `${year}-11-02`,
    `${year}-11-15`,
    `${year}-11-20`,
    `${year}-12-25`,
  ]);
  const easter = easterSunday(year);
  set.add(addDays(easter, -48));
  set.add(addDays(easter, -47));
  set.add(addDays(easter, -2));
  set.add(addDays(easter, 60));
  holidayCache.set(year, set);
  return set;
}

function isBusinessDay(iso) {
  const day = weekday(iso);
  if (day === 0 || day === 6) return false;
  return !holidaySet(Number(String(iso).slice(0, 4))).has(String(iso).slice(0, 10));
}

function lastDay(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function paydayOn(year, month, payDay) {
  const last = lastDay(year, month);
  const day = Math.min(Math.max(1, Number(payDay) || 1), last);
  return `${year}-${pad(month)}-${pad(day)}`;
}

function nthBusinessDay(year, month, nth) {
  const want = Math.min(Math.max(1, Number(nth) || 5), 10);
  const last = lastDay(year, month);
  let count = 0;
  let fallback = paydayOn(year, month, last);
  for (let day = 1; day <= last; day += 1) {
    const iso = `${year}-${pad(month)}-${pad(day)}`;
    if (!isBusinessDay(iso)) continue;
    count += 1;
    fallback = iso;
    if (count === want) return iso;
  }
  return fallback;
}

function biweeklyDates(year, month, payDay) {
  const last = lastDay(year, month);
  const first = Math.min(Math.max(1, Number(payDay) || 5), Math.min(16, last));
  const second = Math.min(first + 15, last);
  const days = second === first ? [first] : [first, second];
  return days.map((day) => `${year}-${pad(month)}-${pad(day)}`);
}

function shiftMonthKey(year, month, delta) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function occurrenceInMonth(kind, payDay, year, month) {
  if (kind === 'business') return [nthBusinessDay(year, month, payDay)];
  if (kind === 'biweekly') return biweeklyDates(year, month, payDay);
  return [paydayOn(year, month, payDay)];
}

function nextDateFrom(payDay, fromDay, kind = 'monthly') {
  const from = String(fromDay || todaySp()).slice(0, 10);
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  for (let step = 0; step < 28; step += 1) {
    const dates = occurrenceInMonth(kind, payDay, year, month);
    const hit = dates.find((day) => day >= from);
    if (hit) return hit;
    ({ year, month } = shiftMonthKey(year, month, 1));
  }
  return from;
}

function nextAfter(kind, payDay, current) {
  const from = addDays(String(current).slice(0, 10), 1);
  return nextDateFrom(payDay, from, kind);
}

function parseKind(raw) {
  const kind = String(raw || 'monthly').trim();
  return PAY_KINDS.includes(kind) ? kind : 'monthly';
}

function parsePayDay(kind, raw) {
  const payDay = Number(raw);
  if (kind === 'business') {
    if (!Number.isInteger(payDay) || payDay < 1 || payDay > 10) return null;
    return payDay;
  }
  if (kind === 'biweekly') {
    if (!Number.isInteger(payDay) || payDay < 1 || payDay > 16) return null;
    return payDay;
  }
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) return null;
  return payDay;
}

function parseSchedule(body, { fromDay } = {}) {
  const name = String(body.name || 'Salário').trim().replace(/\s+/g, ' ').slice(0, 120) || 'Salário';
  const amount = Number(body.amount);
  const kind = parseKind(body.pay_kind);
  const payDay = parsePayDay(kind, body.pay_day);
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e10) return null;
  if (!payDay) return null;
  const today = fromDay || todaySp();
  return {
    name,
    amount: Math.round(amount * 100) / 100,
    kind,
    payDay,
    nextDate: nextDateFrom(payDay, today, kind),
    active: body.active !== false,
  };
}

// último dia em que o salário ainda está no prazo: no "Nº dia útil" é o próprio dia;
// em dia fixo ou quinzena, se cair em fim de semana ou feriado, vai para o próximo dia útil
function payDeadline(kind, nextDate) {
  let day = String(nextDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || parseKind(kind) === 'business') return day;
  for (let step = 0; step < 10 && !isBusinessDay(day); step += 1) day = addDays(day, 1);
  return day;
}

// só fica atrasado depois que passa o prazo; antes disso, quem respondeu "ainda não" fica aguardando
function decorate(row, today = todaySp()) {
  const next = String(row.next_date || '').slice(0, 10);
  const active = row.active !== false;
  const deadline = payDeadline(row.pay_kind, next);
  const due = Boolean(active && next && next <= today);
  const late = Boolean(due && deadline && deadline < today);
  return { ...row, pay_kind: row.pay_kind || 'monthly', deadline, due, late, waiting: Boolean(due && !late && row.missed) };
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

function scheduleSelect() {
  return `SELECT id, name, amount::float8 AS amount, pay_day, pay_kind, next_date::text AS next_date,
            last_posted_on::text AS last_posted_on, missed, active
     FROM income_schedules`;
}

async function getSchedule(userId, id) {
  const result = await db.query(
    `${scheduleSelect()}
     WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return result.rows[0] || null;
}

async function confirm(userId, id, received) {
  const row = await getSchedule(userId, id);
  if (!row || row.active === false) return null;
  const today = todaySp();
  const due = String(row.next_date || '').slice(0, 10);
  if (!due || due > today) return { error: 'Esse salario ainda nao venceu', status: 400 };
  const kind = parseKind(row.pay_kind);
  if (received) {
    const categoryId = await salaryCategoryId(userId);
    const posted = [];
    if (!(await alreadyPosted(userId, row.name, Number(row.amount), due))) {
      await insertIncome(userId, row.name, Number(row.amount), due, categoryId);
      posted.push({ id: row.id, name: row.name, amount: Number(row.amount), date: due });
    }
    const next = nextAfter(kind, row.pay_day, due);
    const saved = await db.query(
      `UPDATE income_schedules
       SET next_date = $1, last_posted_on = $2, missed = FALSE
       WHERE id = $3 AND user_id = $4
       RETURNING id, name, amount::float8 AS amount, pay_day, pay_kind, next_date::text AS next_date,
                 last_posted_on::text AS last_posted_on, missed, active`,
      [next, due, id, userId]
    );
    return { item: decorate(saved.rows[0], today), posted };
  }
  const saved = await db.query(
    `UPDATE income_schedules
     SET missed = TRUE
     WHERE id = $1 AND user_id = $2
     RETURNING id, name, amount::float8 AS amount, pay_day, pay_kind, next_date::text AS next_date,
               last_posted_on::text AS last_posted_on, missed, active`,
    [id, userId]
  );
  return { item: decorate(saved.rows[0], today), posted: [] };
}

async function list(userId) {
  const result = await db.query(
    `${scheduleSelect()}
     WHERE user_id = $1
     ORDER BY active DESC, next_date, id`,
    [userId]
  );
  const today = todaySp();
  const items = result.rows.map((row) => decorate(row, today));
  return { items, due: items.filter((item) => item.due) };
}

module.exports = {
  PAY_KINDS,
  todaySp,
  nextDateFrom,
  parseSchedule,
  payDeadline,
  list,
  confirm,
  decorate,
};
