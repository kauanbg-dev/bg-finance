// Consultor do app (a lógica fica em advisor.js).
const express = require('express');
const advisor = require('../advisor');
const { auth } = require('../server/session');

const router = express.Router();

router.get('/advisor/status', auth, (req, res) => {
  res.json({ ai: advisor.aiConfigured() });
});

router.post('/advisor/ask', auth, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Escreva uma pergunta' });
  if (message.length > 600) return res.status(400).json({ error: 'Pergunta muito longa' });
  const history = advisor.cleanHistory(req.body?.history);
  try {
    const result = await advisor.ask(req.user.id, message, { history });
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

module.exports = router;
