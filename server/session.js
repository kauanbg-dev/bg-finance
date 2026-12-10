// Sessão e segurança: JWT, cookies, limite de tentativas e o middleware auth.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../database');
const telegram = require('../telegram');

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
// rate limit em memória: na Vercel cada instância tem o seu, então ele segura rajadas, não é um limite exato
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
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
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

module.exports = {
  BCRYPT_ROUNDS,
  FAKE_HASH,
  JWT_SECRET,
  SESSION_COOKIE,
  auth,
  clearSession,
  clientIp,
  cookieValue,
  failedLogins,
  guardTraffic,
  issueSession,
  noteFailedLogin,
  rateLimited,
  refreshSession,
  sessionCookie,
  signSession,
  tooMany,
};
