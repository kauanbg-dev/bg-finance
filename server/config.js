// Endereço público do app (links de e-mail, Google e Telegram).
const APP_URL = (
  process.env.APP_URL
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`)
  || (process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`)
  || process.env.RENDER_EXTERNAL_URL
  || `http://localhost:${process.env.PORT || 3000}`
).replace(/\/$/, '');

module.exports = {
  APP_URL,
};
