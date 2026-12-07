require('dotenv').config();

const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = require('./database');
const telegram = require('./telegram');
const advisor = require('./advisor');
const incomes = require('./incomes');
const { passwordProblem } = require('./frontend/password-policy');

const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => {
  const ready = req.app.locals.ready;
  if (typeof ready !== 'function') return next();
  ready().then(() => next()).catch(next);
});

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  hsts: {
    maxAge: 15552000,
    includeSubDomains: true,
    preload: false,
  },
}));

// no Render o TLS termina no proxy; se alguém chegar em http, manda pra https
function forceHttps(req, res, next) {
  const live = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER_EXTERNAL_URL);
  if (!live) return next();
  if (req.secure || req.get('x-forwarded-proto') === 'https') return next();
  const host = req.get('host');
  if (!host) return next();
  return res.redirect(301, `https://${host}${req.originalUrl}`);
}
app.use(forceHttps);

const APP_URL = (
  process.env.APP_URL
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
  || (process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`)
  || process.env.RENDER_EXTERNAL_URL
  || `http://localhost:${process.env.PORT || 3000}`
).replace(/\/$/, '');
const corsOrigins = new Set([APP_URL, 'http://localhost:3000', 'http://127.0.0.1:3000']);
if (process.env.VERCEL_URL) corsOrigins.add(`https://${process.env.VERCEL_URL}`);
if (process.env.VERCEL_PROJECT_PRODUCTION_URL) corsOrigins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
app.use(cors({
  origin(origin, cb) {
    if (!origin || corsOrigins.has(String(origin).replace(/\/$/, ''))) return cb(null, true);
    return cb(null, false);
  },
  credentials: true,
}));
app.use(require('compression')());
app.use(express.json({ limit: '1mb' }));
app.use(guardTraffic);
app.use((req, res, next) => {
  const appPage = req.path === '/' || req.path === '/index.html';
  if (!appPage || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  const preview = String(req.query.preview || '') === '1';
  const token = cookieValue(req, SESSION_COOKIE);
  let signedIn = false;
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      signedIn = true;
      refreshSession(res, payload);
    } catch {
      signedIn = false;
    }
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(path.join(__dirname, 'frontend', (signedIn || preview) ? 'index.html' : 'login.html'));
});
app.use(express.static(path.join(__dirname, 'frontend'), {
  etag: true,
  lastModified: true,
  index: false,
  setHeaders(res, filePath) {
    if (/\.(html|js)$/i.test(filePath) || /[\\/]sw\.js$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store');
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  },
}));

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET nao definida no .env');
}

const BCRYPT_ROUNDS = 12;
// login com e-mail que não existe compara contra isso, pra demorar o mesmo tanto que senha errada
const FAKE_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_ROUNDS);
const SESSION_COOKIE = 'bg_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_JWT = '7d';
// rate limit em memória mesmo. só funciona porque o Render roda um processo só
const attempts = new Map();
const failedLogins = new Map();
const FAILED_LOGIN_ALERT = 5;
const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

function tooMany(res) {
  res.set('Retry-After', '60');
  return res.status(429).json({ error: 'Muitas tentativas. Tente de novo em alguns minutos.' });
}

function rateLimited(key, max, windowMs) {
  const now = Date.now();
  const bucket = attempts.get(key);
  if (!bucket || now - bucket.start >= windowMs) {
    attempts.set(key, { start: now, count: 1 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > max;
}

function guardTraffic(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const ip = clientIp(req);
  const route = req.path;
  const authRoute = route === '/auth/login' || route === '/login'
    || route === '/auth/register' || route === '/register'
    || route === '/auth/forgot' || route === '/auth/reset' || route === '/auth/verify/resend';
  if (authRoute && rateLimited(`auth:${ip}`, 40, 15 * 60 * 1000)) return tooMany(res);
  if (route === '/telegram/webhook' && rateLimited(`tg:${ip}`, 120, 60 * 1000)) return tooMany(res);
  if (!authRoute && route !== '/telegram/webhook') {
    const hasSession = Boolean(cookieValue(req, SESSION_COOKIE) || /^Bearer\s+\S+/i.test(String(req.headers.authorization || '')));
    if (hasSession && rateLimited(`api:${ip}`, 240, 60 * 1000)) return tooMany(res);
    if (!hasSession && rateLimited(`api-unauth:${ip}`, 60, 60 * 1000)) return tooMany(res);
  }
  next();
}

function cookieValue(req, name) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const cut = part.indexOf('=');
    if (cut < 0) continue;
    if (part.slice(0, cut).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(cut + 1).trim());
    } catch {
      return part.slice(cut + 1).trim();
    }
  }
  return '';
}

function sessionCookie() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER_EXTERNAL_URL),
    sameSite: 'lax',
    maxAge: SESSION_MS,
    path: '/',
  };
}

function signSession(user) {
  return jwt.sign(
    { id: user.id, email: user.email, ver: user.ver ?? user.token_version ?? 1 },
    JWT_SECRET,
    { expiresIn: SESSION_JWT }
  );
}

function issueSession(res, token) {
  res.cookie(SESSION_COOKIE, token, sessionCookie());
}

// renova a cada request, então quem abre o app toda semana nunca cai
function refreshSession(res, payload) {
  if (!payload?.id) return;
  issueSession(res, signSession(payload));
}

function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, { ...sessionCookie(), maxAge: 0 });
}

setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [key, bucket] of attempts) {
    if (bucket.start < cutoff) attempts.delete(key);
  }
  for (const [key, entry] of failedLogins) {
    if (entry.start < cutoff) failedLogins.delete(key);
  }
}, 10 * 60 * 1000).unref();

function noteFailedLogin(user, ip) {
  const now = Date.now();
  let entry = failedLogins.get(user.id);
  if (!entry || now - entry.start >= FAILED_LOGIN_WINDOW_MS) {
    entry = { start: now, count: 0, alerted: false };
    failedLogins.set(user.id, entry);
  }
  entry.count += 1;
  if (entry.count >= FAILED_LOGIN_ALERT && !entry.alerted) {
    entry.alerted = true;
    telegram.notifyFailedLogins(user, entry.count, ip);
  }
}

async function auth(req, res, next) {
  const header = req.headers.authorization;
  const token = (header && header.split(' ')[1]) || cookieValue(req, SESSION_COOKIE);

  if (!token) {
    return res.status(401).json({ error: 'Token ausente' });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const result = await db.query('SELECT token_version FROM users WHERE id = $1', [payload.id]);
    if (!result.rows[0] || Number(result.rows[0].token_version) !== Number(payload.ver)) {
      return res.status(403).json({ error: 'Token invalido' });
    }
    req.user = payload;
    refreshSession(res, payload);
    next();
  } catch {
    return res.status(403).json({ error: 'Token invalido' });
  }
}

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

async function stampPosition(runner, id) {
  if (!id) return;
  await runner.query('UPDATE transactions SET position = $1 WHERE id = $1 AND position = 0', [id]);
}

async function stampRow(table, id) {
  if (!id || !/^(debts|subscriptions|savings|card_charges)$/.test(table)) return;
  await db.query(`UPDATE ${table} SET position = $1 WHERE id = $1 AND position = 0`, [id]);
}

async function placeOwnedRow({ table, userId, id, beforeId, copyDate, dateCol, extraSql = '', extraParams = [], orderSql, date = null }) {
  if (!/^(transactions|debts|subscriptions|savings|card_charges)$/.test(table)) return { placed: false };
  const dateBit = copyDate && dateCol ? `, ${dateCol} AS slot_date` : '';
  const rows = await db.query(
    `SELECT id, COALESCE(NULLIF(position, 0), id) AS rank${dateBit}
     FROM ${table}
     WHERE user_id = $1 ${extraSql}
     ORDER BY ${orderSql}`,
    [userId, ...extraParams]
  );
  const list = rows.rows;
  const from = list.findIndex((row) => Number(row.id) === id);
  if (from < 0) return { placed: false, missing: true };
  const [moved] = list.splice(from, 1);
  let to = beforeId == null ? list.length : list.findIndex((row) => Number(row.id) === beforeId);
  if (to < 0) to = list.length;
  list.splice(to, 0, moved);
  const neighbor = list[to + 1] || list[to - 1] || moved;
  const nextDate = date || neighbor.slot_date;
  if (copyDate && dateCol && nextDate) {
    await db.query(
      `UPDATE ${table} SET ${dateCol} = $1 WHERE id = $2 AND user_id = $3`,
      [nextDate, id, userId]
    );
  }
  if (list.length) {
    // regrava tudo de 1000 em 1000. lista grande fica pesado, mas por enquanto ninguém tem tanta linha assim
    const tuples = list.map((row, index) => `(${Number(row.id)}::int, ${(list.length - index) * 1000}::int)`).join(', ');
    await db.query(
      `UPDATE ${table} AS t
       SET position = v.position
       FROM (VALUES ${tuples}) AS v(id, position)
       WHERE t.id = v.id AND t.user_id = $1`,
      [userId]
    );
  }
  return { placed: true };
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

async function findCategoryId(userId, type, body) {
  if (body.category_id !== undefined && body.category_id !== null && body.category_id !== '') {
    const id = Number(body.category_id);
    if (!Number.isNaN(id)) {
      // só aceita categoria padrão ou do próprio usuário
      const own = await db.query(
        'SELECT 1 FROM categories WHERE id = $1 AND (user_id IS NULL OR user_id = $2)',
        [id, userId]
      );
      if (!own.rows[0]) throw Object.assign(new Error('categoria de outro usuario'), { status: 400 });
      return id;
    }
  }

  const name = String(body.category || '').trim();
  if (!name) return null;

  const result = await db.query(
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

async function register(req, res) {
  const { name, email, password } = readAuth(req.body);

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Preencha nome, email e senha' });
  }

  if (name.length < 2 || name.length > LIMITS.userName) {
    return res.status(400).json({ error: 'Nome precisa ter entre 2 e 80 caracteres' });
  }

  if (!isEmail(email)) {
    return res.status(400).json({ error: 'Digite um e-mail valido' });
  }

  if (rateLimited(`register:${clientIp(req)}`, 5, 15 * 60 * 1000)) {
    return tooMany(res);
  }

  const problem = passwordProblem(password, { name, email });
  if (problem) {
    return res.status(400).json({ error: problem });
  }

  try {
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const created = await db.query(
      'INSERT INTO users (name, email, password, email_verified_at) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, email, hash, MAIL_READY ? null : new Date()]
    );

    audit('register_ok', { userId: created.rows[0].id, ip: clientIp(req), email: emailHint(email) });

    if (!MAIL_READY) return res.json({ ok: true, verify: false });

    try {
      await sendVerification(created.rows[0].id, email, name);
    } catch (mailErr) {
      console.error('E-mail de confirmacao falhou:', mailErr.message);
    }
    return res.json({ ok: true, verify: true });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Email ja cadastrado' });
    }

    console.error('Erro ao cadastrar usuario:', err);
    return res.status(500).json({ error: 'Erro ao cadastrar usuario' });
  }
}

const RESET_TTL_MINUTES = 30;
const VERIFY_TTL_HOURS = 24;
const MAIL_READY = Boolean(process.env.BREVO_API_KEY || process.env.RESEND_API_KEY);

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseSender(value) {
  const match = String(value || '').match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1] || 'BG Finance', email: match[2] };
  return { name: 'BG Finance', email: String(value || '').trim() };
}

async function deliverEmail({ to, subject, html }) {
  if (process.env.BREVO_API_KEY) {
    const sender = parseSender(process.env.MAIL_FROM);
    if (!isEmail(sender.email)) {
      throw new Error('MAIL_FROM ausente ou invalido. No Brevo, use um remetente verificado.');
    }
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender, to: [{ email: to }], subject, htmlContent: html }),
    });
    if (!response.ok) throw new Error(`Brevo respondeu ${response.status}: ${await response.text()}`);
    return true;
  }

  if (process.env.RESEND_API_KEY) {
    const from = process.env.MAIL_FROM || 'BG Finance <onboarding@resend.dev>';
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, html }),
    });
    if (!response.ok) throw new Error(`Resend respondeu ${response.status}: ${await response.text()}`);
    return true;
  }

  return false;
}

function firstNameHtml(name) {
  return (String(name || '').split(' ')[0] || 'Oi').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

async function sendResetEmail(to, name, link) {
  const firstName = firstNameHtml(name);
  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#0f172a;padding:32px;color:#e5e7eb">
      <div style="max-width:480px;margin:0 auto;background:#111c31;border-radius:16px;padding:28px;border:1px solid #1f2a44">
        <h2 style="margin:0 0 12px;color:#93c5fd">BG Finance</h2>
        <p>${firstName}, recebemos um pedido para redefinir a senha da sua conta.</p>
        <p style="margin:24px 0">
          <a href="${link}" style="background:#3b82f6;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">Criar nova senha</a>
        </p>
        <p style="color:#9ca3af;font-size:13px">O link vale por ${RESET_TTL_MINUTES} minutos e só pode ser usado uma vez. Se não foi você, ignore este e-mail: sua senha continua a mesma.</p>
      </div>
    </div>`;

  const sent = await deliverEmail({ to, subject: 'Redefinir sua senha do BG Finance', html });
  if (!sent) throw new Error('Nenhum provedor de e-mail configurado (BREVO_API_KEY ou RESEND_API_KEY)');
}

async function sendVerification(userId, to, name) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('DELETE FROM email_verifications WHERE user_id = $1', [userId]);
  await db.query(
    `INSERT INTO email_verifications (user_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + ($3 || ' hours')::interval)`,
    [userId, hashToken(token), String(VERIFY_TTL_HOURS)]
  );

  const link = `${APP_URL}/auth/verify?token=${token}`;
  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#0f172a;padding:32px;color:#e5e7eb">
      <div style="max-width:480px;margin:0 auto;background:#111c31;border-radius:16px;padding:28px;border:1px solid #1f2a44">
        <h2 style="margin:0 0 12px;color:#93c5fd">BG Finance</h2>
        <p>${firstNameHtml(name)}, falta só confirmar seu e-mail para começar a usar sua conta.</p>
        <p style="margin:24px 0">
          <a href="${link}" style="background:#3b82f6;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">Confirmar e-mail</a>
        </p>
        <p style="color:#9ca3af;font-size:13px">O link vale por ${VERIFY_TTL_HOURS} horas. Se você não criou uma conta no BG Finance, ignore este e-mail.</p>
      </div>
    </div>`;

  const sent = await deliverEmail({ to, subject: 'Confirme seu e-mail no BG Finance', html });
  if (!sent) throw new Error('Nenhum provedor de e-mail configurado (BREVO_API_KEY ou RESEND_API_KEY)');
}

// não queima o token no 1º clique: antivírus de e-mail abre o link antes da pessoa
async function verifyEmail(req, res) {
  const token = String(req.query.token || '');
  if (!token || rateLimited(`verify:${clientIp(req)}`, 20, 15 * 60 * 1000)) {
    return res.redirect('/verified.html?status=invalid');
  }

  try {
    const result = await db.query(
      `UPDATE users u
       SET email_verified_at = COALESCE(u.email_verified_at, NOW())
       FROM email_verifications v
       WHERE v.token_hash = $1 AND v.expires_at > NOW() AND v.user_id = u.id
       RETURNING u.email`,
      [hashToken(token)]
    );
    const row = result.rows[0];
    if (!row) return res.redirect('/verified.html?status=invalid');
    return res.redirect(`/verified.html?status=ok&email=${encodeURIComponent(row.email)}`);
  } catch (err) {
    console.error('Erro ao confirmar e-mail:', err);
    return res.redirect('/verified.html?status=invalid');
  }
}

async function resendVerification(req, res) {
  const email = String(req.body.email || '').trim().toLowerCase();

  if (!isEmail(email)) {
    return res.status(400).json({ error: 'Digite um e-mail valido' });
  }

  if (rateLimited(`verify-resend:${clientIp(req)}`, 5, 15 * 60 * 1000) || rateLimited(`verify-resend:${email}`, 3, 15 * 60 * 1000)) {
    return tooMany(res);
  }

  if (!MAIL_READY) return res.json({ ok: true });

  try {
    const result = await db.query(
      'SELECT id, name FROM users WHERE email = $1 AND email_verified_at IS NULL',
      [email]
    );
    const user = result.rows[0];
    if (user) await sendVerification(user.id, email, user.name);
    return res.json({ ok: true });
  } catch (err) {
    console.error('Erro ao reenviar confirmacao de e-mail:', err);
    return res.status(500).json({ error: 'Nao foi possivel enviar o e-mail agora. Tente mais tarde.' });
  }
}

function emailCard(body) {
  return `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#0f172a;padding:32px;color:#e5e7eb">
      <div style="max-width:480px;margin:0 auto;background:#111c31;border-radius:16px;padding:28px;border:1px solid #1f2a44">
        <h2 style="margin:0 0 12px;color:#93c5fd">BG Finance</h2>
        ${body}
      </div>
    </div>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

async function sendEmailChange(userId, newEmail, name) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('DELETE FROM email_changes WHERE user_id = $1', [userId]);
  await db.query(
    `INSERT INTO email_changes (user_id, new_email, token_hash, expires_at)
     VALUES ($1, $2, $3, NOW() + ($4 || ' hours')::interval)`,
    [userId, newEmail, hashToken(token), String(VERIFY_TTL_HOURS)]
  );

  const link = `${APP_URL}/auth/email-change?token=${token}`;
  const html = emailCard(`
        <p>${firstNameHtml(name)}, recebemos um pedido para usar este e-mail na sua conta do BG Finance.</p>
        <p style="margin:24px 0">
          <a href="${link}" style="background:#3b82f6;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">Confirmar novo e-mail</a>
        </p>
        <p style="color:#9ca3af;font-size:13px">O link vale por ${VERIFY_TTL_HOURS} horas. Até lá, a conta continua com o e-mail antigo. Se não foi você, ignore este e-mail.</p>`);

  const sent = await deliverEmail({ to: newEmail, subject: 'Confirme seu novo e-mail no BG Finance', html });
  if (!sent) throw new Error('Nenhum provedor de e-mail configurado (BREVO_API_KEY ou RESEND_API_KEY)');
}

async function confirmEmailChange(req, res) {
  const invalid = '/verified.html?status=invalid&kind=change';
  const token = String(req.query.token || '');
  if (!token || rateLimited(`email-change:${clientIp(req)}`, 20, 15 * 60 * 1000)) {
    return res.redirect(invalid);
  }

  try {
    const pending = await db.query(
      `SELECT c.user_id, c.new_email, u.email AS old_email, u.name
       FROM email_changes c
       JOIN users u ON u.id = c.user_id
       WHERE c.token_hash = $1 AND c.expires_at > NOW()`,
      [hashToken(token)]
    );
    const row = pending.rows[0];
    if (!row) return res.redirect(invalid);

    if (row.old_email !== row.new_email) {
      await db.query(
        `UPDATE users
         SET email = $1, email_verified_at = NOW(), token_version = token_version + 1
         WHERE id = $2`,
        [row.new_email, row.user_id]
      );
      deliverEmail({
        to: row.old_email,
        subject: 'O e-mail da sua conta no BG Finance mudou',
        html: emailCard(`
        <p>${firstNameHtml(row.name)}, o e-mail da sua conta no BG Finance foi trocado para <strong>${escapeHtml(row.new_email)}</strong>.</p>
        <p style="color:#9ca3af;font-size:13px">Se não foi você, responda este e-mail o quanto antes.</p>`),
      }).catch((err) => console.error('Aviso ao e-mail antigo falhou:', err.message));
    }
    return res.redirect(`/verified.html?status=ok&kind=change&email=${encodeURIComponent(row.new_email)}`);
  } catch (err) {
    if (err.code !== '23505') console.error('Erro ao confirmar troca de e-mail:', err);
    return res.redirect(invalid);
  }
}

async function forgotPassword(req, res) {
  const email = String(req.body.email || '').trim().toLowerCase();
  const generic = { ok: true, message: 'Se esse e-mail estiver cadastrado, enviaremos um link para redefinir a senha.' };

  if (!isEmail(email)) {
    return res.status(400).json({ error: 'Digite um e-mail valido' });
  }

  if (rateLimited(`forgot:${clientIp(req)}`, 5, 15 * 60 * 1000) || rateLimited(`forgot:${email}`, 3, 15 * 60 * 1000)) {
    return tooMany(res);
  }

  try {
    const result = await db.query('SELECT id, name, telegram_chat_id FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user) return res.json(generic);

    const token = crypto.randomBytes(32).toString('base64url');
    await db.query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    await db.query(
      `INSERT INTO password_resets (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + ($3 || ' minutes')::interval)`,
      [user.id, hashToken(token), String(RESET_TTL_MINUTES)]
    );

    const link = `${APP_URL}/reset.html?token=${token}`;
    let delivered = false;
    try {
      await sendResetEmail(email, user.name, link);
      delivered = true;
    } catch (mailErr) {
      console.error('E-mail de redefinicao falhou:', mailErr.message);
    }
    if (user.telegram_chat_id) {
      try {
        await telegram.sendResetLink(user.telegram_chat_id, link);
        delivered = true;
      } catch (tgErr) {
        console.error('Telegram de redefinicao falhou:', tgErr.message);
      }
    }
    if (!delivered) {
      return res.status(500).json({
        error: 'Nao foi possivel enviar o link. No Render, defina BREVO_API_KEY e MAIL_FROM, ou vincule o Telegram em Ajustes.',
      });
    }
    audit('password_reset_requested', { userId: user.id, ip: clientIp(req), email: emailHint(email) });
    return res.json(generic);
  } catch (err) {
    console.error('Erro ao solicitar redefinicao de senha:', err);
    return res.status(500).json({ error: 'Nao foi possivel enviar o e-mail agora. Tente mais tarde.' });
  }
}

async function resetPassword(req, res) {
  const token = String(req.body.token || '');
  const password = String(req.body.password || '');

  if (!token) {
    return res.status(400).json({ error: 'Link invalido ou expirado. Peca um novo.' });
  }

  if (rateLimited(`reset:${clientIp(req)}`, 8, 15 * 60 * 1000)) {
    return tooMany(res);
  }

  try {
    const pending = await db.query(
      `SELECT u.name, u.email
       FROM password_resets r
       JOIN users u ON u.id = r.user_id
       WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > NOW()`,
      [hashToken(token)]
    );
    if (!pending.rows[0]) {
      return res.status(400).json({ error: 'Link invalido ou expirado. Peca um novo.' });
    }
    const problem = passwordProblem(password, pending.rows[0]);
    if (problem) {
      return res.status(400).json({ error: problem });
    }

    const result = await db.query(
      `UPDATE password_resets
       SET used_at = NOW()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
       RETURNING user_id`,
      [hashToken(token)]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(400).json({ error: 'Link invalido ou expirado. Peca um novo.' });
    }

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await db.query(
      `UPDATE users
       SET password = $1, token_version = token_version + 1, email_verified_at = COALESCE(email_verified_at, NOW())
       WHERE id = $2`,
      [hash, row.user_id]
    );
    await db.query('DELETE FROM password_resets WHERE user_id = $1', [row.user_id]);
    audit('password_reset_ok', { userId: row.user_id, ip: clientIp(req) });
    return res.json({ ok: true });
  } catch (err) {
    console.error('Erro ao redefinir senha:', err);
    return res.status(500).json({ error: 'Erro ao redefinir senha' });
  }
}

async function login(req, res) {
  const { email, password } = readAuth(req.body);
  const ip = clientIp(req);

  if (!isEmail(email)) {
    return res.status(400).json({ error: 'Digite um e-mail valido' });
  }

  if (
    rateLimited(`login-ip:${ip}`, 20, 15 * 60 * 1000)
    || rateLimited(`login:${ip}:${email}`, 8, 15 * 60 * 1000)
  ) {
    return tooMany(res);
  }

  try {
    const result = await db.query(
      'SELECT id, name, email, password, token_version, email_verified_at, telegram_chat_id FROM users WHERE email = $1',
      [email]
    );

    const user = result.rows[0];

    const valid = await bcrypt.compare(password, user ? user.password : FAKE_HASH);
    if (!user) {
      audit('login_failed', { reason: 'unknown_user', ip, email: emailHint(email) });
      return res.status(401).json({ error: 'Credenciais invalidas' });
    }

    if (!valid) {
      noteFailedLogin(user, ip);
      audit('login_failed', { reason: 'bad_password', userId: user.id, ip });
      return res.status(401).json({ error: 'Credenciais invalidas' });
    }

    failedLogins.delete(user.id);

    if (MAIL_READY && !user.email_verified_at) {
      audit('login_blocked', { reason: 'unverified_email', userId: user.id, ip });
      return res.status(403).json({ error: 'Confirme seu e-mail antes de entrar' });
    }

    finishLogin(req, res, user, 'password');
    return res.json({ ok: true });
  } catch (err) {
    console.error('Erro ao fazer login:', err);
    return res.status(500).json({ error: 'Erro no servidor' });
  }
}

const DEVICE_COOKIE = 'bg_device';
const DEVICE_MS = 2 * 365 * 24 * 60 * 60 * 1000;

function deviceLabel(userAgent) {
  const ua = String(userAgent || '');
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
      : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
        : /Firefox\//.test(ua) ? 'Firefox'
          : /Chrome\//.test(ua) ? 'Chrome'
            : /Safari\//.test(ua) ? 'Safari'
              : 'Navegador';
  const system = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
      : /Android/.test(ua) ? 'Android'
        : /Windows/.test(ua) ? 'Windows'
          : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
            : /Linux/.test(ua) ? 'Linux'
              : 'sistema desconhecido';
  return `${browser} no ${system}`;
}

function deviceId(req, res) {
  let id = cookieValue(req, DEVICE_COOKIE);
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(id)) id = crypto.randomBytes(24).toString('base64url');
  res.cookie(DEVICE_COOKIE, id, { ...sessionCookie(), maxAge: DEVICE_MS });
  return id;
}

async function checkNewDevice(user, device, ip, userAgent) {
  const ua = String(userAgent || '').slice(0, 300);
  const hash = hashToken(device);
  const before = await db.query('SELECT COUNT(*)::int AS total FROM user_devices WHERE user_id = $1', [user.id]);
  const added = await db.query(
    `INSERT INTO user_devices (user_id, device_hash, user_agent, ip)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, device_hash) DO NOTHING
     RETURNING id`,
    [user.id, hash, ua, ip]
  );
  if (!added.rows[0]) {
    await db.query(
      'UPDATE user_devices SET last_seen = NOW(), ip = $3, user_agent = $4 WHERE user_id = $1 AND device_hash = $2',
      [user.id, hash, ip, ua]
    );
    return;
  }
  // primeiro aparelho da conta não conta como "novo", não tem com o que comparar
  if (!before.rows[0].total) return;

  const label = deviceLabel(ua);
  const when = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const link = `${APP_URL}/forgot.html?email=${encodeURIComponent(user.email)}`;
  if (user.telegram_chat_id) {
    telegram.sendNewDeviceAlert(user.telegram_chat_id, { device: label, when, ip, link })
      .catch((err) => console.error('Aviso de aparelho novo no Telegram falhou:', err.message));
  }
  if (MAIL_READY) {
    deliverEmail({
      to: user.email,
      subject: 'Novo acesso à sua conta no BG Finance',
      html: emailCard(`
        <p>${firstNameHtml(user.name)}, alguém entrou na sua conta de um aparelho novo.</p>
        <p style="margin:16px 0;padding:12px 14px;background:#0f172a;border-radius:10px;font-size:14px">
          <strong>${escapeHtml(label)}</strong><br>${escapeHtml(when)} · IP ${escapeHtml(ip)}
        </p>
        <p>Se foi você, pode ignorar este e-mail.</p>
        <p style="margin:24px 0">
          <a href="${link}" style="background:#ef4444;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">Não fui eu, trocar senha</a>
        </p>`),
    }).catch((err) => console.error('Aviso de aparelho novo por e-mail falhou:', err.message));
  }
}

function finishLogin(req, res, user, method = 'password') {
  issueSession(res, signSession(user));
  telegram.notifyLogin(user);
  const ip = clientIp(req);
  audit('login_ok', { userId: user.id, ip, method });
  const device = deviceId(req, res);
  checkNewDevice(user, device, ip, req.get('user-agent'))
    .catch((err) => console.error('Checagem de aparelho novo falhou:', err.message));
}

const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_CLIENT_SECRET = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
const GOOGLE_READY = Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);
const GOOGLE_STATE_COOKIE = 'bg_google_state';
const GOOGLE_REDIRECT = `${APP_URL}/auth/google/callback`;

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function startGoogle(req, res) {
  if (!GOOGLE_READY) return res.redirect('/login.html?google=off');
  const state = crypto.randomBytes(24).toString('base64url');
  res.cookie(GOOGLE_STATE_COOKIE, state, { ...sessionCookie(), maxAge: 10 * 60 * 1000 });
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_REDIRECT,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

async function googleUser(sub, email, name) {
  const fields = 'id, name, email, token_version, telegram_chat_id';
  const bySub = await db.query(`SELECT ${fields} FROM users WHERE google_sub = $1`, [sub]);
  if (bySub.rows[0]) return bySub.rows[0];

  const filler = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), BCRYPT_ROUNDS);
  // conta não confirmada com esse e-mail pode ter sido criada por outra pessoa,
  // então troca a senha e derruba as sessões antes de ligar no Google
  const linked = await db.query(
    `UPDATE users
     SET google_sub = $1,
         password = CASE WHEN email_verified_at IS NULL THEN $3 ELSE password END,
         token_version = CASE WHEN email_verified_at IS NULL THEN token_version + 1 ELSE token_version END,
         email_verified_at = COALESCE(email_verified_at, NOW())
     WHERE email = $2 AND google_sub IS NULL
     RETURNING ${fields}`,
    [sub, email, filler]
  );
  if (linked.rows[0]) return linked.rows[0];

  const created = await db.query(
    `INSERT INTO users (name, email, password, email_verified_at, google_sub)
     VALUES ($1, $2, $3, NOW(), $4)
     RETURNING ${fields}`,
    [(name || email.split('@')[0]).slice(0, 80), email, filler, sub]
  );
  return created.rows[0];
}

async function googleCallback(req, res) {
  const fail = (reason) => res.redirect(`/login.html?google=${reason}`);
  const expected = cookieValue(req, GOOGLE_STATE_COOKIE);
  res.clearCookie(GOOGLE_STATE_COOKIE, { ...sessionCookie(), maxAge: 0 });

  if (!GOOGLE_READY) return fail('off');
  if (req.query.error) return fail('cancelado');
  if (!req.query.code || !sameSecret(req.query.state, expected)) return fail('erro');
  if (rateLimited(`google:${clientIp(req)}`, 20, 15 * 60 * 1000)) return fail('erro');

  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(req.query.code),
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: GOOGLE_REDIRECT,
        grant_type: 'authorization_code',
      }),
    });
    const tokens = await response.json().catch(() => ({}));
    if (!response.ok || !tokens.id_token) {
      console.error('Google recusou o codigo de login:', tokens.error || response.status);
      return fail('erro');
    }

    // veio direto do endpoint do Google por TLS, dá pra só ler o payload sem validar assinatura
    let profile;
    try {
      profile = JSON.parse(Buffer.from(String(tokens.id_token).split('.')[1], 'base64url').toString('utf8'));
    } catch {
      return fail('erro');
    }
    const issuerOk = profile.iss === 'accounts.google.com' || profile.iss === 'https://accounts.google.com';
    if (!issuerOk || profile.aud !== GOOGLE_CLIENT_ID || !profile.sub) return fail('erro');

    const email = String(profile.email || '').trim().toLowerCase();
    const verified = profile.email_verified === true || profile.email_verified === 'true';
    if (!email || !verified) return fail('email');

    const user = await googleUser(String(profile.sub), email, String(profile.name || '').trim().slice(0, LIMITS.userName));
    finishLogin(req, res, user, 'google');
    return res.redirect('/');
  } catch (err) {
    console.error('Erro no login com Google:', err);
    return fail('erro');
  }
}

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'frontend', 'index.html'));
});

app.post('/auth/register', register);
app.post('/register', register);
app.post('/auth/login', login);
app.post('/login', login);
app.post('/auth/forgot', forgotPassword);
app.post('/auth/reset', resetPassword);
app.get('/auth/verify', verifyEmail);
app.post('/auth/verify/resend', resendVerification);
app.get('/auth/email-change', confirmEmailChange);
app.get('/auth/providers', (req, res) => res.json({ google: GOOGLE_READY }));
app.get('/auth/google', startGoogle);
app.get('/auth/google/callback', googleCallback);
// sobe o token_version: derruba esse token e os dos outros aparelhos também (não tem sessão por aparelho)
app.post('/auth/logout', async (req, res) => {
  const header = req.headers.authorization;
  const token = (header && header.split(' ')[1]) || cookieValue(req, SESSION_COOKIE);
  let payload = null;
  try {
    payload = token && jwt.verify(token, JWT_SECRET);
  } catch {
    // token vencido ou inválido, só limpa o cookie
  }
  if (payload?.id) {
    await db.query(
      'UPDATE users SET token_version = token_version + 1 WHERE id = $1 AND token_version = $2',
      [payload.id, payload.ver]
    );
    audit('logout', { userId: payload.id, ip: clientIp(req) });
  }
  clearSession(res);
  return res.json({ ok: true });
});

function validAvatar(value) {
  return (
    typeof value === 'string' &&
    value.length > 32 &&
    value.length <= 150000 &&
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

app.get('/me', auth, async (req, res) => {
  const result = await db.query(
    'SELECT id, name, email, created_at, avatar FROM users WHERE id = $1',
    [req.user.id]
  );

  if (!result.rows[0]) {
    return res.status(404).json({ error: 'Usuario nao encontrado' });
  }

  return res.json(result.rows[0]);
});

app.put('/me', auth, async (req, res) => {
  const body = req.body || {};
  const hasAvatar = Object.prototype.hasOwnProperty.call(body, 'avatar');
  const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
  const hasEmail = Object.prototype.hasOwnProperty.call(body, 'email');
  const newPassword = String(body.newPassword || '');
  const currentPassword = String(body.currentPassword || '');

  if (!hasAvatar && !hasName && !hasEmail && !newPassword) {
    return res.status(400).json({ error: 'Nada para atualizar' });
  }

  if (hasAvatar) {
    const avatar = body.avatar;
    if (avatar !== null && avatar !== '' && !validAvatar(avatar)) {
      return res.status(400).json({ error: 'Foto invalida. Use uma imagem menor.' });
    }
  }

  let name;
  if (hasName) {
    name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > LIMITS.userName) {
      return res.status(400).json({ error: 'Nome precisa ter entre 2 e 80 caracteres' });
    }
  }

  let email;
  if (hasEmail) {
    email = String(body.email || '').trim().toLowerCase();
    if (!isEmail(email)) {
      return res.status(400).json({ error: 'Digite um e-mail valido' });
    }
  }

  try {
    const found = await db.query(
      'SELECT id, name, email, password, avatar, token_version, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    const user = found.rows[0];
    if (!user) return res.status(404).json({ error: 'Usuario nao encontrado' });

    const emailChanged = Boolean(email && email !== user.email);
    const needsSecret = emailChanged || Boolean(newPassword);
    if (needsSecret) {
      if (!currentPassword) return res.status(400).json({ error: 'Informe a senha atual' });
      const valid = await bcrypt.compare(currentPassword, user.password);
      if (!valid) return res.status(400).json({ error: 'Senha atual incorreta' });
    }

    if (newPassword) {
      const problem = passwordProblem(newPassword, { name: name || user.name, email: email || user.email });
      if (problem) return res.status(400).json({ error: problem });
      if (newPassword === currentPassword) {
        return res.status(400).json({ error: 'A nova senha precisa ser diferente da atual' });
      }
    }

    const confirmFirst = emailChanged && MAIL_READY;
    if (confirmFirst) {
      const taken = await db.query('SELECT 1 FROM users WHERE email = $1', [email]);
      if (taken.rows[0]) return res.status(400).json({ error: 'Email ja cadastrado' });
      try {
        await sendEmailChange(user.id, email, name || user.name);
      } catch (mailErr) {
        console.error('E-mail de troca falhou:', mailErr.message);
        return res.status(500).json({ error: 'Nao foi possivel enviar o e-mail de confirmacao agora. Tente mais tarde.' });
      }
    }
    const directEmail = emailChanged && !confirmFirst;
    const pending = confirmFirst ? { pending_email: email } : {};

    const sets = [];
    const values = [];
    let i = 1;
    if (hasAvatar) {
      sets.push(`avatar = $${i++}`);
      values.push(body.avatar || null);
    }
    if (hasName) {
      sets.push(`name = $${i++}`);
      values.push(name);
    }
    if (directEmail) {
      sets.push(`email = $${i++}`);
      values.push(email);
    }
    if (newPassword) {
      sets.push(`password = $${i++}`);
      values.push(await bcrypt.hash(newPassword, BCRYPT_ROUNDS));
      sets.push('token_version = token_version + 1');
    }
    if (!sets.length) {
      return res.json({
        id: user.id,
        name: user.name,
        email: user.email,
        created_at: user.created_at,
        avatar: user.avatar,
        ...pending,
      });
    }

    values.push(req.user.id);
    const result = await db.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${i}
       RETURNING id, name, email, created_at, avatar, token_version`,
      values
    );
    const saved = result.rows[0];
    if (!saved) return res.status(404).json({ error: 'Usuario nao encontrado' });

    if (directEmail || newPassword) {
      issueSession(res, signSession(saved));
    }

    return res.json({
      id: saved.id,
      name: saved.name,
      email: saved.email,
      created_at: saved.created_at,
      avatar: saved.avatar,
      ...pending,
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Email ja cadastrado' });
    }
    console.error('Erro ao atualizar cadastro:', err);
    return res.status(500).json({ error: 'Erro ao atualizar cadastro' });
  }
});

app.delete('/me', auth, async (req, res) => {
  const password = String(req.body?.password || '');
  if (!password) return res.status(400).json({ error: 'Informe a senha' });

  const result = await db.query('SELECT password FROM users WHERE id = $1', [req.user.id]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Usuario nao encontrado' });

  const valid = await bcrypt.compare(password, result.rows[0].password);
  if (!valid) return res.status(400).json({ error: 'Senha incorreta' });

  await db.query('DELETE FROM users WHERE id = $1', [req.user.id]);
  clearSession(res);
  return res.json({ deleted: true });
});

app.get('/categories', auth, async (req, res) => {
  const result = await db.query(
    `SELECT id, name, type, user_id
     FROM categories
     WHERE user_id IS NULL OR user_id = $1
     ORDER BY type ASC, name ASC`,
    [req.user.id]
  );

  return res.json(result.rows);
});

app.post('/categories', auth, async (req, res) => {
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

const BUDGET_MAX = 10000000;

app.get('/budgets', auth, async (req, res) => {
  const result = await db.query(
    `SELECT b.category_id, c.name AS category_name, b.amount
     FROM budgets b
     JOIN categories c ON c.id = b.category_id
     WHERE b.user_id = $1
     ORDER BY c.name ASC`,
    [req.user.id]
  );
  return res.json(result.rows);
});

app.put('/budgets/:categoryId', auth, async (req, res) => {
  const categoryId = Number(req.params.categoryId);
  const amount = roundMoney(Number(req.body?.amount));
  if (!Number.isInteger(categoryId) || categoryId <= 0 || !(amount > 0) || amount > BUDGET_MAX) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const category = await db.query(
    `SELECT id, name FROM categories
     WHERE id = $1 AND type = 'expense' AND (user_id IS NULL OR user_id = $2)`,
    [categoryId, req.user.id]
  );
  if (!category.rows[0]) return res.status(404).json({ error: 'Categoria nao encontrada' });

  const result = await db.query(
    `INSERT INTO budgets (user_id, category_id, amount)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, category_id) DO UPDATE SET amount = EXCLUDED.amount
     RETURNING category_id, amount`,
    [req.user.id, categoryId, amount]
  );
  return res.json({ ...result.rows[0], category_name: category.rows[0].name });
});

app.delete('/budgets/:categoryId', auth, async (req, res) => {
  const categoryId = Number(req.params.categoryId);
  if (!Number.isInteger(categoryId) || categoryId <= 0) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await db.query('DELETE FROM budgets WHERE user_id = $1 AND category_id = $2', [req.user.id, categoryId]);
  if (!result.rowCount) return res.status(404).json({ error: 'Limite nao encontrado' });
  return res.json({ deleted: 1 });
});

app.get('/transactions', auth, async (req, res) => {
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

app.post('/transactions', auth, async (req, res) => {
  const description = String(req.body.description || '').trim();
  const amount = Number(req.body.amount);
  const type = String(req.body.type || '').trim();
  const date = parseDate(req.body.date);

  if (!validTransaction(description, amount, type)) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const categoryId = await findCategoryId(req.user.id, type, req.body);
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
  return res.status(201).json({ id: createdId });
});

app.put('/transactions/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const description = String(req.body.description || '').trim();
  const amount = Number(req.body.amount);
  const type = String(req.body.type || '').trim();
  const date = parseDate(req.body.date);

  if (!id || !validTransaction(description, amount, type)) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const categoryId = await findCategoryId(req.user.id, type, req.body);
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

  return res.json({ updated: result.rowCount });
});

app.post('/transactions/:id/move', auth, async (req, res) => {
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

app.post('/transactions/:id/place', auth, async (req, res) => {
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

app.post('/debts/:id/place', auth, async (req, res) => {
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

app.post('/subscriptions/:id/place', auth, async (req, res) => {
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

app.post('/savings/:id/place', auth, async (req, res) => {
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

app.post('/cards/:cardId/charges/:id/place', auth, async (req, res) => {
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

app.post('/imports/statement', auth, async (req, res) => {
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
      const categoryId = await findCategoryId(req.user.id, type, { category });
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

const CHART_KEYS = ['flow', 'category', 'mix', 'daily'];
const DEBT_KINDS = ['credit_card', 'loan', 'other'];

function chartSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const chartsSrc = src.charts && typeof src.charts === 'object' ? src.charts : {};
  const charts = {};
  for (const key of CHART_KEYS) charts[key] = chartsSrc[key] !== false;
  const status = src.onboarding && (src.onboarding.status === 'done' || src.onboarding.status === 'skipped')
    ? src.onboarding.status
    : null;
  return { charts, onboarding: { status } };
}

app.get('/settings', auth, async (req, res) => {
  const result = await db.query('SELECT settings FROM users WHERE id = $1', [req.user.id]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Usuario nao encontrado' });
  return res.json(chartSettings(result.rows[0].settings));
});

app.put('/settings', auth, async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const incomingCharts = body.charts && typeof body.charts === 'object' ? body.charts : null;
  const incomingOnboard = body.onboarding && typeof body.onboarding === 'object' ? body.onboarding : null;
  if (!incomingCharts && !incomingOnboard) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const current = await db.query('SELECT settings FROM users WHERE id = $1', [req.user.id]);
  if (!current.rows[0]) return res.status(404).json({ error: 'Usuario nao encontrado' });

  const next = chartSettings(current.rows[0].settings);
  if (incomingCharts) {
    for (const key of CHART_KEYS) {
      if (typeof incomingCharts[key] === 'boolean') next.charts[key] = incomingCharts[key];
    }
  }
  if (incomingOnboard && (incomingOnboard.status === 'done' || incomingOnboard.status === 'skipped')) {
    next.onboarding = { status: incomingOnboard.status };
  }

  const payload = { charts: next.charts };
  if (next.onboarding.status) payload.onboarding = { status: next.onboarding.status };

  const saved = await db.query(
    `UPDATE users SET settings = $1::jsonb WHERE id = $2 RETURNING settings`,
    [JSON.stringify(payload), req.user.id]
  );
  return res.json(chartSettings(saved.rows[0].settings));
});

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

app.get('/debts', auth, async (req, res) => {
  return res.json(await debtsForUser(req.user.id));
});

app.post('/debts', auth, async (req, res) => {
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

app.put('/debts/:id', auth, async (req, res) => {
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

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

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

app.get('/cards', auth, async (req, res) => {
  return res.json(await cardsForUser(req.user.id));
});

app.post('/cards', auth, async (req, res) => {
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

app.put('/cards/:id', auth, async (req, res) => {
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

app.delete('/cards/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM cards WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Cartao nao encontrado' });
  return res.json({ deleted: result.rowCount });
});

app.post('/cards/:id/charges', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const charge = chargePayload(req.body || {});
  if (!cardId || !charge) return res.status(400).json({ error: 'Dados invalidos' });

  const client = await db.pool.connect();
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
    const snap = await walletSnapshot(req.user.id);
    return res.status(201).json({ ...result.rows[0], ...snap });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao lancar no cartao:', err);
    return res.status(500).json({ error: 'Erro ao lancar no cartao' });
  } finally {
    client.release();
  }
});

app.put('/cards/:id/charges/:chargeId', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const chargeId = Number(req.params.chargeId);
  const charge = chargePayload(req.body || {});
  if (!cardId || !chargeId || !charge) return res.status(400).json({ error: 'Dados invalidos' });

  const client = await db.pool.connect();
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
    const snap = await walletSnapshot(req.user.id);
    return res.json({ ...result.rows[0], ...snap });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao editar lancamento do cartao:', err);
    return res.status(500).json({ error: 'Erro ao editar lancamento do cartao' });
  } finally {
    client.release();
  }
});

app.delete('/cards/:id/charges/:chargeId', auth, async (req, res) => {
  const cardId = Number(req.params.id);
  const chargeId = Number(req.params.chargeId);
  if (!cardId || !chargeId) return res.status(400).json({ error: 'Dados invalidos' });

  const client = await db.pool.connect();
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
    const snap = await walletSnapshot(req.user.id);
    return res.json({ deleted: result.rowCount, ...snap });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao excluir lancamento do cartao:', err);
    return res.status(500).json({ error: 'Erro ao excluir lancamento do cartao' });
  } finally {
    client.release();
  }
});

app.post('/cards/:id/settle', auth, async (req, res) => {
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

app.delete('/debts/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM debts WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Divida nao encontrada' });
  return res.json({ deleted: result.rowCount });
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

app.get('/incomes', auth, async (req, res) => {
  try {
    return res.json(await incomes.list(req.user.id));
  } catch (err) {
    console.error('Erro ao listar salarios:', err);
    return res.status(500).json({ error: 'Nao foi possivel carregar o salario' });
  }
});

app.post('/incomes', auth, async (req, res) => {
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

app.put('/incomes/:id', auth, async (req, res) => {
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

app.post('/incomes/:id/confirm', auth, async (req, res) => {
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

app.delete('/incomes/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });
  const result = await db.query('DELETE FROM income_schedules WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (!result.rowCount) return res.status(404).json({ error: 'Salario nao encontrado' });
  return res.json({ deleted: 1 });
});

app.get('/subscriptions', auth, async (req, res) => {
  const result = await db.query(
    `SELECT id, name, cycle, amount, due_date::text AS due_date, notes, active, pay_with, billed_due::text AS billed_due, paid_dates, created_at
     FROM subscriptions
     WHERE user_id = $1
     ORDER BY active DESC, position DESC, due_date NULLS LAST, id DESC`,
    [req.user.id]
  );
  return res.json(result.rows);
});

app.post('/subscriptions', auth, async (req, res) => {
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

app.put('/subscriptions/:id', auth, async (req, res) => {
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

app.delete('/subscriptions/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM subscriptions WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Assinatura nao encontrada' });
  return res.json({ deleted: result.rowCount });
});

const SAVE_KINDS = {
  investment: ['Renda fixa', 'Ações', 'Fundos', 'Tesouro', 'Cripto', 'Previdência', 'Outros'],
  piggy: ['Viagem', 'Casa', 'Carro', 'Estudos', 'Presentes', 'Emergência', 'Dinheiro guardado', 'Outros'],
};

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

function cleanPiggyEntries(value) {
  if (!Array.isArray(value)) return undefined;
  const list = [];
  for (const raw of value.slice(0, 240)) {
    const amount = Math.round(Number(raw?.amount) * 100) / 100;
    const deposited_at = cleanDay(raw?.deposited_at);
    if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e10 || !deposited_at) return null;
    list.push({ amount, deposited_at });
  }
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

app.get('/savings', auth, async (req, res) => {
  return res.json(await listSavings(req.user.id));
});

app.post('/savings', auth, async (req, res) => {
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

app.put('/savings/:id', auth, async (req, res) => {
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

app.delete('/savings/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM savings WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Item nao encontrado' });
  return res.json({ deleted: result.rowCount });
});

app.post('/savings/:id/entries', auth, async (req, res) => {
  const id = Number(req.params.id);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const depositedAt = cleanDay(req.body?.deposited_at);
  if (!id || !Number.isFinite(amount) || amount <= 0 || amount >= 1e10 || !depositedAt) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const current = await db.query(
    `SELECT id FROM savings WHERE id = $1 AND user_id = $2 AND kind = 'piggy'`,
    [id, req.user.id]
  );
  if (!current.rows[0]) return res.status(404).json({ error: 'Cofrinho nao encontrado' });
  await addPiggyEntries(req.user.id, id, [{ amount, deposited_at: depositedAt }]);
  const saved = (await listSavings(req.user.id)).find((row) => row.id === id);
  return res.status(201).json(saved);
});

app.delete('/savings/:id/entries/:entryId', auth, async (req, res) => {
  const id = Number(req.params.id);
  const entryId = Number(req.params.entryId);
  if (!id || !entryId) return res.status(400).json({ error: 'Dados invalidos' });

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

const LOAN_DIRECTIONS = ['owe', 'owed'];

function loanPayload(body) {
  const person = cleanLabel(body.person, LIMITS.person);
  const direction = String(body.direction || '').trim();
  const amount = Math.round(Number(body.amount) * 100) / 100;
  const notes = cleanNotes(body.notes);
  const dueRaw = String(body.due_date || '').trim();
  const dueDate = dueRaw ? cleanDay(dueRaw) : null;

  if (
    !person ||
    notes === false ||
    !LOAN_DIRECTIONS.includes(direction) ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount >= 1e10 ||
    (dueRaw && !dueDate)
  ) {
    return null;
  }
  return { person, direction, amount, notes, dueDate };
}

async function listLoans(userId) {
  const result = await db.query(
    `SELECT l.id, l.person, l.direction, l.amount::float8 AS amount, l.due_date::text AS due_date, l.notes, l.created_at,
            COALESCE(
              json_agg(json_build_object('id', p.id, 'amount', p.amount::float8, 'paid_on', p.paid_on::text)
                       ORDER BY p.paid_on DESC, p.id DESC)
                FILTER (WHERE p.id IS NOT NULL),
              '[]'
            ) AS payments
     FROM person_loans l
     LEFT JOIN person_loan_payments p ON p.loan_id = l.id
     WHERE l.user_id = $1
     GROUP BY l.id
     ORDER BY l.due_date NULLS LAST, l.id DESC`,
    [userId]
  );
  return result.rows;
}

async function paidOnLoan(loanId) {
  const result = await db.query(
    'SELECT COALESCE(SUM(amount), 0)::float8 AS paid FROM person_loan_payments WHERE loan_id = $1',
    [loanId]
  );
  return result.rows[0].paid;
}

app.get('/loans', auth, async (req, res) => {
  return res.json(await listLoans(req.user.id));
});

app.post('/loans', auth, async (req, res) => {
  const loan = loanPayload(req.body || {});
  if (!loan) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    `INSERT INTO person_loans (user_id, person, direction, amount, due_date, notes)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [req.user.id, loan.person, loan.direction, loan.amount, loan.dueDate, loan.notes]
  );
  const id = result.rows[0].id;
  return res.status(201).json((await listLoans(req.user.id)).find((row) => row.id === id));
});

app.put('/loans/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  const loan = loanPayload(req.body || {});
  if (!id || !loan) return res.status(400).json({ error: 'Dados invalidos' });

  const owned = await db.query('SELECT id FROM person_loans WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (!owned.rows[0]) return res.status(404).json({ error: 'Emprestimo nao encontrado' });
  if (loan.amount + 0.005 < (await paidOnLoan(id))) {
    return res.status(400).json({ error: 'O valor não pode ser menor que o que já foi devolvido' });
  }
  await db.query(
    `UPDATE person_loans
     SET person = $1, direction = $2, amount = $3, due_date = $4, notes = $5
     WHERE id = $6 AND user_id = $7`,
    [loan.person, loan.direction, loan.amount, loan.dueDate, loan.notes, id, req.user.id]
  );
  return res.json((await listLoans(req.user.id)).find((row) => row.id === id));
});

app.delete('/loans/:id', auth, async (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query('DELETE FROM person_loans WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (result.rowCount === 0) return res.status(404).json({ error: 'Emprestimo nao encontrado' });
  return res.json({ deleted: result.rowCount });
});

app.post('/loans/:id/payments', auth, async (req, res) => {
  const id = Number(req.params.id);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  const paidOn = cleanDay(req.body?.paid_on);
  if (!id || !Number.isFinite(amount) || amount <= 0 || amount >= 1e10 || !paidOn) {
    return res.status(400).json({ error: 'Dados invalidos' });
  }

  const owned = await db.query(
    'SELECT amount::float8 AS amount FROM person_loans WHERE id = $1 AND user_id = $2',
    [id, req.user.id]
  );
  if (!owned.rows[0]) return res.status(404).json({ error: 'Emprestimo nao encontrado' });
  const left = Math.round((owned.rows[0].amount - (await paidOnLoan(id))) * 100) / 100;
  if (amount > left + 0.005) {
    return res.status(400).json({ error: 'Valor maior do que o que falta' });
  }
  await db.query(
    'INSERT INTO person_loan_payments (user_id, loan_id, amount, paid_on) VALUES ($1, $2, $3, $4)',
    [req.user.id, id, amount, paidOn]
  );
  return res.status(201).json((await listLoans(req.user.id)).find((row) => row.id === id));
});

app.delete('/loans/:id/payments/:paymentId', auth, async (req, res) => {
  const id = Number(req.params.id);
  const paymentId = Number(req.params.paymentId);
  if (!id || !paymentId) return res.status(400).json({ error: 'Dados invalidos' });

  const result = await db.query(
    'DELETE FROM person_loan_payments WHERE id = $1 AND loan_id = $2 AND user_id = $3',
    [paymentId, id, req.user.id]
  );
  if (result.rowCount === 0) return res.status(404).json({ error: 'Devolucao nao encontrada' });
  return res.json({ deleted: result.rowCount });
});

telegram.setup(app, auth);

app.get('/advisor/status', auth, (req, res) => {
  res.json({ ai: advisor.aiConfigured() });
});

app.post('/advisor/ask', auth, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Escreva uma pergunta' });
  if (message.length > 400) return res.status(400).json({ error: 'Pergunta muito longa' });
  try {
    const result = await advisor.ask(req.user.id, message);
    return res.json({
      answer: result.textPlain,
      intent: advisor.detectIntent(message),
      ai: advisor.aiConfigured(),
    });
  } catch (err) {
    console.error('Erro no consultor:', err);
    return res.status(500).json({ error: 'Nao foi possivel consultar agora' });
  }
});

app.delete('/transactions/:id', auth, async (req, res) => {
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

app.get('/cron/sweep', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.get('authorization') !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Nao autorizado' });
  }
  await sweepStale();
  return res.json({ ok: true });
});

// o express 5 já joga pra cá qualquer erro de rota async, então as rotas não precisam de try/catch
// JSON quebrado ou corpo grande demais chegam com status 4xx do body-parser
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(`${req.method} ${req.path} quebrou:`, err);
  res.status(status).json({ error: status >= 500 ? 'Erro no servidor' : 'Requisicao invalida' });
});

const UNVERIFIED_DAYS = 7;

async function sweepStale() {
  try {
    await db.query('DELETE FROM email_verifications WHERE expires_at < NOW()');
    await db.query('DELETE FROM email_changes WHERE expires_at < NOW()');
    await db.query('DELETE FROM password_resets WHERE expires_at < NOW()');
    if (!MAIL_READY) return;
    const gone = await db.query(
      `DELETE FROM users
       WHERE email_verified_at IS NULL AND created_at < NOW() - ($1 || ' days')::interval`,
      [String(UNVERIFIED_DAYS)]
    );
    if (gone.rowCount) console.log(`Contas nao confirmadas removidas: ${gone.rowCount}`);
  } catch (err) {
    console.error('Limpeza de contas e links falhou:', err.message);
  }
}

const PORT = process.env.PORT || 3000;

let booted = null;
function boot() {
  if (!booted) {
    booted = db.initDatabase()
      .then(() => telegram.start())
      .then(() => sweepStale())
      .catch((err) => {
        booted = null;
        throw err;
      });
  }
  return booted;
}
app.locals.ready = boot;
module.exports = app;

if (!process.env.VERCEL) {
  boot()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`Servidor rodando na porta ${PORT}`);
        console.log(MAIL_READY ? 'E-mail de senha: provedor configurado' : 'E-mail de senha: sem BREVO_API_KEY nem RESEND_API_KEY');
        console.log(MAIL_READY ? 'Confirmacao de e-mail no cadastro: ligada' : 'Confirmacao de e-mail no cadastro: desligada (sem provedor de e-mail)');
        console.log(
          advisor.aiConfigured()
            ? 'Consultor IA: ligado'
            : 'Consultor IA: desligado (sem GROQ_API_KEY / OPENAI_API_KEY / AI_GATEWAY_API_KEY)'
        );
        console.log(`APP_URL: ${APP_URL}`);
      });
      setInterval(sweepStale, 12 * 60 * 60 * 1000).unref();
    })
    .catch((err) => {
      console.error('Erro ao iniciar banco:', err);
      process.exit(1);
    });
}
