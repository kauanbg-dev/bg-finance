// Dados da conta (/me) e preferências (/settings).
const bcrypt = require('bcryptjs');
const express = require('express');
const db = require('../database');
const { passwordProblem } = require('../frontend/password-policy');
const { LIMITS, isEmail } = require('../server/helpers');
const { MAIL_READY, sendEmailChange } = require('../server/mail');
const { BCRYPT_ROUNDS, auth, clearSession, issueSession, signSession } = require('../server/session');

const router = express.Router();

function validAvatar(value) {
  return (
    typeof value === 'string' &&
    value.length > 32 &&
    value.length <= 150000 &&
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

router.get('/me', auth, async (req, res) => {
  const result = await db.query(
    'SELECT id, name, email, created_at, avatar FROM users WHERE id = $1',
    [req.user.id]
  );

  if (!result.rows[0]) {
    return res.status(404).json({ error: 'Usuario nao encontrado' });
  }

  return res.json(result.rows[0]);
});

router.put('/me', auth, async (req, res) => {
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

router.delete('/me', auth, async (req, res) => {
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

const CHART_KEYS = ['flow', 'category', 'mix', 'daily'];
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

router.get('/settings', auth, async (req, res) => {
  const result = await db.query('SELECT settings FROM users WHERE id = $1', [req.user.id]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Usuario nao encontrado' });
  return res.json(chartSettings(result.rows[0].settings));
});

router.put('/settings', auth, async (req, res) => {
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

module.exports = router;
