// Posição dos itens nas listas (arrastar para reordenar).
const db = require('../database');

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

module.exports = {
  placeOwnedRow,
  stampPosition,
  stampRow,
};
