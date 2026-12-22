// Cadastro, login, Google, confirmação de e-mail, troca e recuperação de senha.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../database');
const telegram = require('../telegram');
const { passwordProblem } = require('../frontend/password-policy');
const { APP_URL } = require('../server/config');
const { LIMITS, audit, emailHint, escapeHtml, isEmail, readAuth } = require('../server/helpers');
const {
  MAIL_READY,
  RESET_TTL_MINUTES,
  deliverEmail,
  emailCard,
  firstNameHtml,
  hashToken,
  sendResetEmail,
  sendVerification,
} = require('../server/mail');
const {
  BCRYPT_ROUNDS,
  FAKE_HASH,
  JWT_SECRET,
  SESSION_COOKIE,
  clearSession,
  clientIp,
  cookieValue,
  failedLogins,
  issueSession,
  noteFailedLogin,
  rateLimited,
  sessionCookie,
  signSession,
  tooMany,
} = require('../server/session');

const router = express.Router();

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
      console.error('E-mail de redefinicao falhou (confira BREVO_API_KEY e MAIL_FROM na Vercel):', mailErr.message);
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
        // o motivo exato fica no log da Vercel ("E-mail de redefinicao falhou: ..."); quem pediu só precisa saber que não foi
        error: 'Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos.',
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
// o login com Google começou no app Android (aberto no Chrome); no fim volta para o app
const GOOGLE_APP_COOKIE = 'bg_google_app';
const APP_PACKAGE = 'dev.bgfinance.app';

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function startGoogle(req, res) {
  if (!GOOGLE_READY) return res.redirect('/login.html?google=off');
  const state = crypto.randomBytes(24).toString('base64url');
  res.cookie(GOOGLE_STATE_COOKIE, state, { ...sessionCookie(), maxAge: 10 * 60 * 1000 });
  if (req.query.app === '1') res.cookie(GOOGLE_APP_COOKIE, '1', { ...sessionCookie(), maxAge: 10 * 60 * 1000 });
  else res.clearCookie(GOOGLE_APP_COOKIE, { ...sessionCookie(), maxAge: 0 });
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
  const fromApp = cookieValue(req, GOOGLE_APP_COOKIE) === '1';
  res.clearCookie(GOOGLE_APP_COOKIE, { ...sessionCookie(), maxAge: 0 });
  // vindo do app, o erro também volta para o app (a tela de login dele mostra a mensagem)
  const fail = (reason) => (fromApp
    ? backToApp(res, `error=${encodeURIComponent(reason)}`)
    : res.redirect(`/login.html?google=${reason}`));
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
    if (fromApp) {
      // não loga no Chrome: gera um código de uso único que o app troca pela sessão em /auth/app-login
      const code = crypto.randomBytes(32).toString('base64url');
      const hash = crypto.createHash('sha256').update(code).digest('hex');
      await db.query('DELETE FROM app_login_codes WHERE created_at < NOW() - INTERVAL \'1 hour\'');
      await db.query('INSERT INTO app_login_codes (code_hash, user_id) VALUES ($1, $2)', [hash, user.id]);
      return backToApp(res, `code=${code}`);
    }
    finishLogin(req, res, user, 'google');
    return res.redirect('/');
  } catch (err) {
    console.error('Erro no login com Google:', err);
    return fail('erro');
  }
}

// página do Chrome que devolve para o app (intent só abre o app do BG Finance, nenhum outro)
function backToApp(res, query) {
  const link = `intent://login?${query}#Intent;scheme=bgfinance;package=${APP_PACKAGE};end`;
  const safe = escapeHtml(link);
  res.set('Cache-Control', 'no-store');
  return res.type('html').send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=${safe}">
<title>Voltando para o BG Finance</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center">
<main style="padding:24px;max-width:360px"><h1 style="font-size:20px">Pronto!</h1>
<p style="color:#94a3b8">Toque no botão para voltar ao app do BG Finance.</p>
<a href="${safe}" style="display:block;margin-top:18px;padding:14px;border-radius:14px;background:#3b82f6;color:#fff;font-weight:700;text-decoration:none">Voltar para o app</a>
</main></body></html>`);
}

// o app abre isso na própria janela com o código que veio do Chrome: vale uma vez, por 2 minutos
async function appLogin(req, res) {
  const code = String(req.query.code || '');
  if (!/^[\w-]{30,60}$/.test(code)) return res.redirect('/login.html?google=erro');
  if (rateLimited(`app-login:${clientIp(req)}`, 20, 15 * 60 * 1000)) return res.redirect('/login.html?google=erro');
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  const used = await db.query(
    `UPDATE app_login_codes SET used_at = NOW()
     WHERE code_hash = $1 AND used_at IS NULL AND created_at > NOW() - INTERVAL '2 minutes'
     RETURNING user_id`,
    [hash]
  );
  const userId = used.rows[0]?.user_id;
  if (!userId) return res.redirect('/login.html?google=expirado');
  const found = await db.query('SELECT id, name, email, token_version, telegram_chat_id FROM users WHERE id = $1', [userId]);
  if (!found.rows[0]) return res.redirect('/login.html?google=erro');
  finishLogin(req, res, found.rows[0], 'google');
  return res.redirect('/');
}

router.post('/auth/register', register);
router.post('/register', register);
router.post('/auth/login', login);
router.post('/login', login);
router.post('/auth/forgot', forgotPassword);
router.post('/auth/reset', resetPassword);
router.get('/auth/verify', verifyEmail);
router.post('/auth/verify/resend', resendVerification);
router.get('/auth/email-change', confirmEmailChange);
router.get('/auth/providers', (req, res) => res.json({ google: GOOGLE_READY }));
router.get('/auth/google', startGoogle);
router.get('/auth/google/callback', googleCallback);
router.get('/auth/app-login', appLogin);
// sobe o token_version: derruba esse token e os dos outros aparelhos também (não tem sessão por aparelho)
router.post('/auth/logout', async (req, res) => {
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

module.exports = router;
