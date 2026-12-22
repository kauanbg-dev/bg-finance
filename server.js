require('dotenv').config();

const cors = require('cors');
const express = require('express');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
const path = require('path');
const advisor = require('./advisor');
const db = require('./database');
const telegram = require('./telegram');
const { APP_URL } = require('./server/config');
const { MAIL_READY } = require('./server/mail');
const { JWT_SECRET, SESSION_COOKIE, auth, cookieValue, guardTraffic, refreshSession } = require('./server/session');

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

// na Vercel o TLS termina no proxy; se alguém chegar em http, manda pra https
function forceHttps(req, res, next) {
  const live = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  if (!live) return next();
  if (req.secure || req.get('x-forwarded-proto') === 'https') return next();
  const host = req.get('host');
  if (!host) return next();
  return res.redirect(301, `https://${host}${req.originalUrl}`);
}
app.use(forceHttps);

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

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'frontend', 'index.html'));
});

// rotas por assunto: cada uma fica num arquivo da pasta routes/
app.use(require('./routes/auth'));
app.use(require('./routes/account'));
app.use(require('./routes/transactions'));
app.use(require('./routes/insights'));
app.use(require('./routes/island'));
app.use(require('./routes/debts'));
app.use(require('./routes/cards'));
app.use(require('./routes/subscriptions'));
app.use(require('./routes/salary'));
app.use(require('./routes/savings'));
app.use(require('./routes/loans'));
app.use(require('./routes/advisor'));
telegram.setup(app, auth);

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
