// Funções pequenas usadas em várias rotas: limites, validação, datas, dinheiro e categoria.
const db = require('../database');

const LIMITS = {
  userName: 80,
  name: 120,
  person: 80,
  notes: 240,
  description: 120,
  category: 40,
  issuer: 80,
  nickname: 40,
};

// formato comum de e-mail (sem IP literal); tamanho máximo do RFC 5321
function isEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > 254) return false;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(email);
}

function emailHint(email) {
  const raw = String(email || '').trim().toLowerCase();
  const at = raw.indexOf('@');
  if (at < 1) return 'invalid';
  return `${raw[0]}***@${raw.slice(at + 1)}`;
}

function cleanLabel(value, max) {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  if (!text || text.length > max) return null;
  return text;
}

// false = passou do limite; null = vazio ok; string = texto
function cleanNotes(value, max = LIMITS.notes) {
  const text = String(value || '').trim();
  if (text.length > max) return false;
  return text || null;
}

// trilha mínima de auditoria: evento + ids, sem senha/token/secret
function audit(event, detail = {}) {
  console.log(`[audit] ${JSON.stringify({ at: new Date().toISOString(), event, ...detail })}`);
}

function readAuth(body) {
  return {
    name: String(body.name || '').trim().replace(/\s+/g, ' '),
    email: String(body.email || '').trim().toLowerCase(),
    password: String(body.password || ''),
  };
}

function parseDate(value) {
  if (!value) return null;
  const raw = String(value);
  // meio-dia em Brasília pra data não pular pro dia anterior quando converte pra UTC
  const isoDay = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00-03:00` : raw;
  const date = new Date(isoDay);
  return Number.isNaN(date.getTime()) ? null : date;
}

function validTransaction(description, amount, type) {
  return (
    Boolean(cleanLabel(description, LIMITS.description)) &&
    Number.isFinite(amount) &&
    amount > 0 &&
    amount < 1e10 &&
    (type === 'income' || type === 'expense')
  );
}

async function findCategoryId(userId, type, body, q = db) {
  if (body.category_id !== undefined && body.category_id !== null && body.category_id !== '') {
    const id = Number(body.category_id);
    if (!Number.isNaN(id)) {
      // só aceita categoria padrão ou do próprio usuário
      const own = await q.query(
        'SELECT 1 FROM categories WHERE id = $1 AND (user_id IS NULL OR user_id = $2)',
        [id, userId]
      );
      if (!own.rows[0]) throw Object.assign(new Error('categoria de outro usuario'), { status: 400 });
      return id;
    }
  }

  const name = String(body.category || '').trim();
  if (!name) return null;

  const result = await q.query(
    `SELECT id
     FROM categories
     WHERE type = $1
       AND LOWER(name) = LOWER($2)
       AND (user_id IS NULL OR user_id = $3)
     ORDER BY user_id NULLS FIRST
     LIMIT 1`,
    [type, name, userId]
  );

  return result.rows[0] ? result.rows[0].id : null;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

function saoPauloDay() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

function cleanDay(value) {
  const day = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [year, month, date] = day.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, date));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null;
  return day;
}

module.exports = {
  LIMITS,
  audit,
  cleanDay,
  cleanLabel,
  cleanNotes,
  emailHint,
  escapeHtml,
  findCategoryId,
  isEmail,
  parseDate,
  readAuth,
  roundMoney,
  saoPauloDay,
  validTransaction,
};
