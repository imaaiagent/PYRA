-- Candidate migration only. Never installed automatically.
-- One immutable claim per app and agent; ambiguous provider outcomes cannot
-- be re-claimed. No payment, signer or funding authority is stored here.
CREATE TABLE IF NOT EXISTS nevo_robinhood.agent_wallet_bootstrap_claims (
  external_id text PRIMARY KEY CHECK (external_id ~ '^[a-f0-9]{64}$'),
  app_id text NOT NULL,
  agent_id numeric(78,0) NOT NULL CHECK (agent_id > 0),
  owner_address text NOT NULL CHECK (owner_address ~ '^0x[0-9a-f]{40}$'),
  policy_id text NOT NULL,
  request_digest text NOT NULL UNIQUE CHECK (request_digest ~ '^0x[0-9a-f]{64}$'),
  request_id uuid NOT NULL UNIQUE,
  expires_at bigint NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, agent_id)
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.agent_wallet_bootstrap_observations (
  external_id text PRIMARY KEY REFERENCES nevo_robinhood.agent_wallet_bootstrap_claims(external_id),
  state text NOT NULL CHECK (state IN ('observed','uncertain')),
  wallet_id text UNIQUE,
  wallet_address text UNIQUE,
  observed_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state='observed' AND wallet_id IS NOT NULL AND wallet_address ~ '^0x[0-9a-f]{40}$') OR (state='uncertain' AND wallet_id IS NULL AND wallet_address IS NULL))
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_bootstrap_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Wallet bootstrap journal is immutable'; END $$;
DROP TRIGGER IF EXISTS guard_bootstrap_claim ON nevo_robinhood.agent_wallet_bootstrap_claims;
CREATE TRIGGER guard_bootstrap_claim BEFORE UPDATE OR DELETE ON nevo_robinhood.agent_wallet_bootstrap_claims FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_bootstrap_immutable();
DROP TRIGGER IF EXISTS guard_bootstrap_observation ON nevo_robinhood.agent_wallet_bootstrap_observations;
CREATE TRIGGER guard_bootstrap_observation BEFORE UPDATE OR DELETE ON nevo_robinhood.agent_wallet_bootstrap_observations FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_bootstrap_immutable();
