// Envio de e-mail (Brevo ou Resend) e os modelos de mensagem.
const crypto = require('crypto');
const db = require('../database');
const { APP_URL } = require('./config');
const { isEmail } = require('./helpers');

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

function emailCard(body) {
  return `
    <div style="font-family:Segoe UI,Arial,sans-serif;background:#0f172a;padding:32px;color:#e5e7eb">
      <div style="max-width:480px;margin:0 auto;background:#111c31;border-radius:16px;padding:28px;border:1px solid #1f2a44">
        <h2 style="margin:0 0 12px;color:#93c5fd">BG Finance</h2>
        ${body}
      </div>
    </div>`;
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

module.exports = {
  MAIL_READY,
  RESET_TTL_MINUTES,
  deliverEmail,
  emailCard,
  firstNameHtml,
  hashToken,
  sendEmailChange,
  sendResetEmail,
  sendVerification,
};
