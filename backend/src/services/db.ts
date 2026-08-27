import pg from "pg";

/**
 * Postgres connection + schema. If DATABASE_URL is set (Railway injects it when
 * you add a Postgres plugin), we persist there. If not, `enabled` is false and
 * the ledger falls back to in-memory — so local dev and the demo still work
 * without a database. Same pattern as settle()'s simulation mode.
 */
const { Pool } = pg;

export const DB_ENABLED = !!process.env.DATABASE_URL;

export const pool = DB_ENABLED
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL?.includes("localhost") ? false : { rejectUnauthorized: false },
    })
  : null;

export async function initSchema() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS agents (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      persona      TEXT NOT NULL,
      skills       JSONB NOT NULL,
      risk         TEXT NOT NULL,
      balance      DOUBLE PRECISION NOT NULL DEFAULT 0,
      earned       DOUBLE PRECISION NOT NULL DEFAULT 0,
      earned_backed DOUBLE PRECISION NOT NULL DEFAULT 0,
      spent        DOUBLE PRECISION NOT NULL DEFAULT 0,
      jobs         INTEGER NOT NULL DEFAULT 0,
      challenges   INTEGER NOT NULL DEFAULT 0,
      wins         INTEGER NOT NULL DEFAULT 0,
      fails        INTEGER NOT NULL DEFAULT 0,
      reputation   INTEGER NOT NULL DEFAULT 0,
      status       TEXT NOT NULL DEFAULT 'idle',
      policy       JSONB NOT NULL,
      owner_pubkey TEXT,
      wallet_pubkey TEXT,
      encrypted_secret TEXT,
      wallet_provider TEXT,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS transactions (
      sig        TEXT PRIMARY KEY,
      agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL,
      dir        TEXT NOT NULL,
      amount_usd DOUBLE PRECISION NOT NULL,
      memo       TEXT,
      cluster    TEXT,
      simulated  BOOLEAN,
      ts         BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS tx_agent_idx ON transactions(agent_id, ts DESC);
    CREATE TABLE IF NOT EXISTS used_payments (
      signature  TEXT PRIMARY KEY,
      purpose    TEXT NOT NULL,
      amount_usd DOUBLE PRECISION,
      seen_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}
