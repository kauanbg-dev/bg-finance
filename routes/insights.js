// Limites do mês por categoria, avisos e sugestão de categoria pelo nome do lugar.
const express = require('express');
const db = require('../database');
const { auth } = require('../server/session');
const { learnedCategory } = require('../server/insights');

const router = express.Router();
const TZ = 'America/Sao_Paulo';

// limites com o quanto já foi gasto no mês (padrão: mês atual)
router.get('/budgets', auth, async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : null;
  const result = await db.query(
    `SELECT b.category_id, c.name, b.amount::float8 AS amount,
            COALESCE((SELECT SUM(t.amount) FROM transactions t
                      WHERE t.user_id = b.user_id AND t.type = 'expense' AND t.category_id = b.category_id
                        AND TO_CHAR(t.date AT TIME ZONE '${TZ}', 'YYYY-MM') = COALESCE($2, TO_CHAR(NOW() AT TIME ZONE '${TZ}', 'YYYY-MM'))), 0)::float8 AS spent
     FROM category_budgets b JOIN categories c ON c.id = b.category_id
     WHERE b.user_id = $1
     ORDER BY c.name`,
    [req.user.id, month]
  );
  return res.json(result.rows);
});

// define ou muda o limite; valor vazio ou 0 tira o limite
router.put('/budgets/:categoryId', auth, async (req, res) => {
  const categoryId = Number(req.params.categoryId);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  if (!Number.isInteger(categoryId) || categoryId <= 0) return res.status(400).json({ error: 'Categoria inválida' });
  const cat = await db.query(
    `SELECT id FROM categories WHERE id = $1 AND type = 'expense' AND (user_id IS NULL OR user_id = $2)`,
    [categoryId, req.user.id]
  );
  if (!cat.rows[0]) return res.status(400).json({ error: 'Categoria inválida' });
  if (!Number.isFinite(amount) || amount <= 0) {
    await db.query('DELETE FROM category_budgets WHERE user_id = $1 AND category_id = $2', [req.user.id, categoryId]);
    return res.json({ removed: true });
  }
  if (amount >= 1e9) return res.status(400).json({ error: 'Valor inválido' });
  await db.query(
    `INSERT INTO category_budgets (user_id, category_id, amount) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, category_id) DO UPDATE SET amount = EXCLUDED.amount`,
    [req.user.id, categoryId, amount]
  );
  return res.json({ category_id: categoryId, amount });
});

// avisos ainda não lidos dos últimos 45 dias
router.get('/alerts', auth, async (req, res) => {
  const result = await db.query(
    `SELECT id, kind, message, transaction_id, created_at FROM alerts
     WHERE user_id = $1 AND read_at IS NULL AND created_at > NOW() - INTERVAL '45 days'
     ORDER BY created_at DESC LIMIT 20`,
    [req.user.id]
  );
  return res.json(result.rows);
});

router.post('/alerts/read', auth, async (req, res) => {
  const id = Number(req.body?.id);
  const result = Number.isInteger(id) && id > 0
    ? await db.query('UPDATE alerts SET read_at = NOW() WHERE id = $1 AND user_id = $2 AND read_at IS NULL', [id, req.user.id])
    : await db.query('UPDATE alerts SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  return res.json({ read: result.rowCount });
});

// o formulário pergunta: "UBER TRIP" já tem categoria aprendida?
router.get('/categories/guess', auth, async (req, res) => {
  const type = req.query.type === 'income' ? 'income' : 'expense';
  const id = await learnedCategory(req.user.id, type, String(req.query.description || '').slice(0, 120));
  return res.json({ category_id: id });
});

module.exports = router;
