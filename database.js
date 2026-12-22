require('dotenv').config();

const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL nao definida no .env');
}

// o pg 9 vai deixar o sslmode=require sem checar o certificado, então já pede verify-full (some o aviso do log também)
const dbUrl = process.env.DATABASE_URL.replace(/([?&]sslmode=)(prefer|require|verify-ca)\b/, '$1verify-full');

const pool = new Pool({
  connectionString: dbUrl,
  // obs: se a URL tiver ?sslmode=..., o pg usa o da URL e ignora isso aqui
  ssl: { rejectUnauthorized: true },
  // na Vercel cada função é curta; poucas conexões bastam e o Neon (pooled) aguenta.
  // mais de 1 evita travar quando uma rota segura a conexão numa transação e pede outra
  max: process.env.VERCEL ? 3 : 10,
  idleTimeoutMillis: process.env.VERCEL ? 5000 : 10000,
});

pool.on('connect', () => {
  console.log('Conectado no PostgreSQL');
});

pool.on('error', (err) => {
  console.error('Erro no pool PostgreSQL:', err);
});

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255),
      email VARCHAR(255) UNIQUE NOT NULL,
      password VARCHAR(255) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_chat_id BIGINT`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_chat_id_key ON users (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255)`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL`);
  // o DEFAULT só preenche quem já existia antes da coluna, aí as contas antigas continuam entrando
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NOW()`);
  await pool.query(`ALTER TABLE users ALTER COLUMN email_verified_at DROP DEFAULT`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_links (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash CHAR(64) NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS debts (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      kind VARCHAR(20) NOT NULL CHECK (kind IN ('credit_card', 'loan', 'other')),
      amount NUMERIC(12,2) NOT NULL,
      due_date DATE,
      notes VARCHAR(240),
      paid_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS cards (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      issuer VARCHAR(80) NOT NULL,
      brand VARCHAR(20) NOT NULL CHECK (brand IN ('visa', 'mastercard', 'elo', 'amex')),
      last4 VARCHAR(4) NOT NULL,
      credit_limit NUMERIC(12,2) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS card_charges (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      description VARCHAR(120) NOT NULL,
      amount NUMERIC(12,2) NOT NULL,
      spent_at DATE NOT NULL,
      paid_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`ALTER TABLE cards ADD COLUMN IF NOT EXISTS color VARCHAR(7)`);
  await pool.query(`ALTER TABLE cards ADD COLUMN IF NOT EXISTS nickname VARCHAR(40)`);
  await pool.query(`ALTER TABLE debts ADD COLUMN IF NOT EXISTS card_id INTEGER REFERENCES cards(id) ON DELETE SET NULL`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS income_schedules (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      amount NUMERIC(12,2) NOT NULL,
      pay_day INTEGER NOT NULL CHECK (pay_day BETWEEN 1 AND 31),
      next_date DATE NOT NULL,
      last_posted_on DATE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`ALTER TABLE income_schedules ADD COLUMN IF NOT EXISTS pay_kind VARCHAR(20) NOT NULL DEFAULT 'monthly'`);
  await pool.query(`ALTER TABLE income_schedules ADD COLUMN IF NOT EXISTS missed BOOLEAN NOT NULL DEFAULT FALSE`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      cycle VARCHAR(20) NOT NULL CHECK (cycle IN ('monthly', 'yearly')),
      amount NUMERIC(12,2) NOT NULL,
      due_date DATE,
      notes VARCHAR(240),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      pay_with VARCHAR(20) NOT NULL DEFAULT 'other',
      billed_due DATE,
      paid_dates TEXT NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS pay_with VARCHAR(20) NOT NULL DEFAULT 'other'`);
  await pool.query(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS billed_due DATE`);
  await pool.query(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS paid_dates TEXT NOT NULL DEFAULT '[]'`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS savings (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      kind VARCHAR(20) NOT NULL CHECK (kind IN ('investment', 'piggy')),
      category VARCHAR(40) NOT NULL,
      amount NUMERIC(12,2) NOT NULL,
      notes VARCHAR(240),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS piggy_entries (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      saving_id INTEGER NOT NULL REFERENCES savings(id) ON DELETE CASCADE,
      amount NUMERIC(12,2) NOT NULL,
      deposited_at DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS person_loans (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      person VARCHAR(80) NOT NULL,
      direction VARCHAR(10) NOT NULL CHECK (direction IN ('owe', 'owed')),
      amount NUMERIC(12,2) NOT NULL,
      due_date DATE,
      notes VARCHAR(240),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS person_loan_payments (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      loan_id INTEGER NOT NULL REFERENCES person_loans(id) ON DELETE CASCADE,
      amount NUMERIC(12,2) NOT NULL,
      paid_on DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    INSERT INTO piggy_entries (user_id, saving_id, amount, deposited_at)
    SELECT s.user_id, s.id, s.amount, (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date
    FROM savings s
    WHERE s.kind = 'piggy'
      AND s.amount > 0
      AND NOT EXISTS (SELECT 1 FROM piggy_entries e WHERE e.saving_id = s.id)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      type VARCHAR(20) NOT NULL CHECK (type IN ('income', 'expense')),
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, name, type)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS transactions (
      id SERIAL PRIMARY KEY,
      description TEXT NOT NULL,
      amount NUMERIC(10,2) NOT NULL,
      type VARCHAR(20) NOT NULL CHECK (type IN ('income', 'expense')),
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      date TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS position INTEGER`);
  await pool.query(`UPDATE transactions SET position = id WHERE position IS NULL`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN position SET DEFAULT 0`);
  await pool.query(`ALTER TABLE transactions ALTER COLUMN position SET NOT NULL`);

  for (const table of ['debts', 'subscriptions', 'savings', 'card_charges']) {
    await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS position INTEGER`);
    await pool.query(`UPDATE ${table} SET position = id WHERE position IS NULL`);
    await pool.query(`ALTER TABLE ${table} ALTER COLUMN position SET DEFAULT 0`);
    await pool.query(`ALTER TABLE ${table} ALTER COLUMN position SET NOT NULL`);
  }

  // chave pessoal da ilha (app Android): só o hash fica no banco; dá acesso apenas a /island/*
  await pool.query(`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash CHAR(64) NOT NULL UNIQUE,
      label VARCHAR(40) NOT NULL DEFAULT 'ilha',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens (user_id)`);

  // limite de gasto por categoria no mês
  await pool.query(`
    CREATE TABLE IF NOT EXISTS category_budgets (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
      PRIMARY KEY (user_id, category_id)
    );
  `);

  // categoria que aprende: "uber trip" -> Transporte, a partir do que a pessoa escolheu ou corrigiu
  await pool.query(`
    CREATE TABLE IF NOT EXISTS merchant_rules (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      merchant_key VARCHAR(60) NOT NULL,
      type VARCHAR(20) NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, merchant_key, type)
    );
  `);

  // avisos: limite, cobrança duplicada, aumento de preço, gasto fora do padrão (key evita repetir o mesmo aviso)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS alerts (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind VARCHAR(20) NOT NULL,
      key VARCHAR(120) NOT NULL,
      message TEXT NOT NULL,
      transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      read_at TIMESTAMPTZ,
      UNIQUE (user_id, key)
    );
  `);

  // login com Google no app Android: o Google não deixa logar dentro do app, então o login é feito no Chrome
  // e volta para o app com um código que vale uma vez só, por 2 minutos (só o hash fica aqui)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_login_codes (
      code_hash CHAR(64) PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      used_at TIMESTAMPTZ
    );
  `);

  // evita lançamento em dobro quando a ilha reenvia depois de uma falha de rede
  await pool.query(`
    CREATE TABLE IF NOT EXISTS island_entries (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id VARCHAR(64) NOT NULL,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, client_id)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash CHAR(64) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_verifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash CHAR(64) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_devices (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_hash CHAR(64) NOT NULL,
      user_agent VARCHAR(300),
      ip VARCHAR(64),
      first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, device_hash)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_changes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      new_email VARCHAR(255) NOT NULL,
      token_hash CHAR(64) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const renames = [
    ['Salario', 'Salário', 'income'],
    ['Alimentacao', 'Alimentação', 'expense'],
    ['Saude', 'Saúde', 'expense'],
    ['Educacao', 'Educação', 'expense'],
  ];
  for (const [from, to, type] of renames) {
    await pool.query(
      `UPDATE categories
       SET name = $1
       WHERE user_id IS NULL AND type = $2 AND name = $3
         AND NOT EXISTS (
           SELECT 1 FROM categories c
           WHERE c.user_id IS NULL AND c.type = $2 AND c.name = $1
         )`,
      [to, type, from]
    );
  }

  await pool.query(`
    INSERT INTO categories (name, type, user_id)
    SELECT name, type, NULL
    FROM (
      VALUES
        ('Salário', 'income'),
        ('Freelance', 'income'),
        ('Investimentos', 'income'),
        ('Benefícios', 'income'),
        ('Reembolso', 'income'),
        ('Extra', 'income'),
        ('Resgate', 'income'),
        ('Outros', 'income'),
        ('Alimentação', 'expense'),
        ('Moradia', 'expense'),
        ('Contas', 'expense'),
        ('Transporte', 'expense'),
        ('Saúde', 'expense'),
        ('Educação', 'expense'),
        ('Lazer', 'expense'),
        ('Assinaturas', 'expense'),
        ('Compras', 'expense'),
        ('Pets', 'expense'),
        ('Cuidados', 'expense'),
        ('Impostos', 'expense'),
        ('Trabalho', 'expense'),
        ('Dinheiro guardado', 'expense'),
        ('Outros', 'expense')
    ) AS defaults(name, type)
    WHERE NOT EXISTS (
      SELECT 1
      FROM categories c
      WHERE c.user_id IS NULL
        AND c.name = defaults.name
        AND c.type = defaults.type
    );
  `);
}

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
  initDatabase,
};
