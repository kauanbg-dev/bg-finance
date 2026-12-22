// Lê o texto de uma notificação de banco e diz se é compra/recebimento, o valor e o lugar.
// Usado pela rota /phone/notification (MacroDroid manda o título e o texto da notificação).

const AMOUNT = /R\$\s*((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})/;
const SKIP = /oferta|empr[ée]stimo|promo[çc]|simul|cashback|convite|ganhe|aproveite|desconto/i;
const IN = /receb|dep[óo]sito|te enviou|enviou[^.]{0,40}(?:para|pra) voc[êe]|estorno|reembolso|cr[ée]dito em conta|caiu na sua conta/i;
const OUT = /compra|d[ée]bito|pagou|pagamento|\bpago\b|saque|voc[êe] enviou|enviad[oa]|fez um pix|transfer[êe]ncia|boleto/i;
// compra no débito: precisa falar de compra E de débito, e não pode falar de crédito/fatura/parcela
const DEBIT = /compra[^.]{0,60}d[ée]bito|d[ée]bito[^.]{0,60}compra|cart[ãa]o de d[ée]bito/i;
const CREDIT = /cr[ée]dito|fatura|parcel/i;
const AFTER = /^\W*(?:(?:aprovada|realizad[ao]|efetuad[ao])\s+)?(?:(?:em|no|na|para|pra|com)\s+|[-–]\s*)([^.,;:\n]{2,30})/i;
const CAPS = /^\s+([A-Z0-9*][^.,;:\n]{2,30})/;
const BEFORE = /(?:de|da|do)\s+([^.,:;\n0-9R$]{2,30})[:,.\s]*$/i;

function parseBank(title, text) {
  title = String(title || '');
  text = String(text || '');
  const full = `${title} ${text}`;
  if (SKIP.test(full)) return null;
  const m = AMOUNT.exec(full);
  if (!m) return null;
  const type = IN.test(full) ? 'income' : OUT.test(full) ? 'expense' : null;
  if (!type) return null;

  const cents = Number(m[1].replace(/\./g, '').replace(',', ''));
  const after = full.slice(m.index + m[0].length);
  const before = full.slice(0, m.index);
  let desc = (AFTER.exec(after) || CAPS.exec(after) || BEFORE.exec(before) || [])[1] || title;
  // tira o que não é o nome do lugar: "débito em UBER" -> "UBER", "DROGASIL - cartão final 1234" -> "DROGASIL"
  desc = desc
    .replace(/^(?:cr[ée]dito|d[ée]bito)\s+(?:em|no|na)\s+/i, '')
    .replace(/\s*(?:-|–|para o|no|com o)?\s*cart[ãa]o\b.*$/i, '')
    .trim() || title.trim();
  if (desc.length > 30) desc = desc.slice(0, 30).trim();

  return {
    type,
    amount: cents / 100,
    description: desc,
    debit: type === 'expense' && DEBIT.test(full) && !CREDIT.test(full),
  };
}

// categoria do BG Finance pelo nome do lugar
function guessCategory(desc) {
  const s = String(desc || '').toLowerCase();
  if (/mercado|super|atacad|padaria|a[cç]ougue|hortifruti|ifood|restaur|lanch|pizza|burger/.test(s)) return 'Alimentação';
  if (/uber|\b99\b|posto|combust|estacion|metr[oô]|[oô]nibus|bilhete/.test(s)) return 'Transporte';
  if (/farm|drog|hospital|cl[ií]nica|dent/.test(s)) return 'Saúde';
  if (/cinema|netflix|spotify|\bbar\b|show/.test(s)) return 'Lazer';
  if (/luz|energia|[aá]gua|internet|vivo|claro|\btim\b/.test(s)) return 'Contas';
  return 'Outros';
}

module.exports = { parseBank, guessCategory };
