-- Additive, review-only migration. No existing payment data is moved.
CREATE TABLE IF NOT EXISTS nevo_robinhood.router_intents (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 payer_agent numeric(78,0) NOT NULL CHECK(payer_agent>0),
 worker_agent numeric(78,0) NOT NULL CHECK(worker_agent>0 AND worker_agent<>payer_agent),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>0),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 router_address text NOT NULL CHECK(router_address ~ '^0x[0-9a-f]{40}$'),
 router_code_hash text NOT NULL CHECK(router_code_hash ~ '^0x[0-9a-f]{64}$'),
 vault_address text NOT NULL CHECK(vault_address ~ '^0x[0-9a-f]{40}$'),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 typed jsonb NOT NULL,
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','confirmed')),
 tx_hash text UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 confirmed_block bigint CHECK(confirmed_block>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='confirmed')=(tx_hash IS NOT NULL AND confirmed_block IS NOT NULL)),
 CHECK((tx_hash IS NULL)=(confirmed_block IS NULL))
);
ALTER TABLE nevo_robinhood.router_intents ADD COLUMN IF NOT EXISTS observed_from_block bigint CHECK(observed_from_block>0);
ALTER TABLE nevo_robinhood.router_intents ADD COLUMN IF NOT EXISTS gas_bounty_wei numeric(78,0);
-- Reserved intents and legacy confirmed intents have no recorded bounty yet.
-- Replace the previous unnamed check only if it refers to gas_bounty_wei.
DO $gas_check$
DECLARE c record;
BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='nevo_robinhood.router_intents'::regclass AND contype='c' AND conname<>'router_intents_gas_bounty_check' AND pg_get_constraintdef(oid) LIKE '%gas_bounty_wei%' LOOP
  EXECUTE format('ALTER TABLE nevo_robinhood.router_intents DROP CONSTRAINT %I',c.conname);
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='nevo_robinhood.router_intents'::regclass AND conname='router_intents_gas_bounty_check') THEN
  ALTER TABLE nevo_robinhood.router_intents ADD CONSTRAINT router_intents_gas_bounty_check CHECK(gas_bounty_wei IS NULL OR (gas_bounty_wei>=0 AND status='confirmed'));
 END IF;
END $gas_check$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_router_intent() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE j nevo_robinhood.jobs%ROWTYPE;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'router intent cannot be deleted'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-'status'-'tx_hash'-'confirmed_block'-'gas_bounty_wei'-'aa_user_op_hash') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'tx_hash'-'confirmed_block'-'gas_bounty_wei'-'aa_user_op_hash') OR OLD.status<>'reserved' OR NEW.status<>'confirmed' OR NEW.gas_bounty_wei IS NULL THEN
   RAISE EXCEPTION 'router intent is immutable';
  END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL OR j.payer_agent<>NEW.payer_agent OR j.worker_agent<>NEW.worker_agent OR j.reward_wei<>NEW.reward_wei OR NEW.status<>'reserved' OR NEW.observed_from_block IS NULL THEN RAISE EXCEPTION 'router job binding mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE job_id=NEW.job_id) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE job_id=NEW.job_id) OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations WHERE job_id=NEW.job_id) OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations WHERE job_id=NEW.job_id) OR EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'legacy settlement already exists'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_router_intent ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_router_intent BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_router_intent();

-- All settlement paths serialize on the same job row, even if a caller misses
-- the application-level global lock. Existing legacy rows remain unchanged.
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_legacy_router_overlap() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'job reserved for router settlement'; END IF;
 RETURN NEW;
END $guard$;
DO $triggers$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS guard_legacy_router_overlap ON nevo_robinhood.%I',t);
 EXECUTE format('CREATE TRIGGER guard_legacy_router_overlap BEFORE INSERT OR UPDATE OF job_id ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_legacy_router_overlap()',t);
 END LOOP;
END $triggers$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_router_job() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE r nevo_robinhood.router_intents%ROWTYPE;
BEGIN
 SELECT * INTO r FROM nevo_robinhood.router_intents WHERE job_id=OLD.id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.payer_agent IS DISTINCT FROM OLD.payer_agent OR NEW.worker_agent IS DISTINCT FROM OLD.worker_agent OR NEW.reward_wei IS DISTINCT FROM OLD.reward_wei OR NEW.task IS DISTINCT FROM OLD.task OR NEW.result IS DISTINCT FROM OLD.result OR NEW.approval_signature IS DISTINCT FROM OLD.approval_signature OR (NEW.status IS DISTINCT FROM OLD.status AND NOT(OLD.status='pending' AND NEW.status='completed' AND r.status='confirmed')) THEN
  RAISE EXCEPTION 'router job is immutable or not confirmed';
 END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_router_job ON nevo_robinhood.jobs;
CREATE TRIGGER guard_router_job BEFORE UPDATE ON nevo_robinhood.jobs FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_router_job();
-- Restore the installed Privy ledger extension after jobs.sql recreates
-- the baseline view. Keep all historical settlement sources in one view.
DO $payment_view$
BEGIN
 IF to_regclass('nevo_robinhood.privy_execution_receipts') IS NULL THEN
 CREATE OR REPLACE VIEW nevo_robinhood.confirmed_job_payments AS
 SELECT job_id,tx_hash,created_at FROM nevo_robinhood.payment_intents WHERE status='confirmed'
 UNION ALL
 SELECT a.job_id,a.tx_hash,a.created_at FROM nevo_robinhood.local_settlement_attempts a WHERE a.state='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=a.job_id OR p.tx_hash=a.tx_hash)
 UNION ALL
 SELECT r.job_id,r.tx_hash,r.created_at FROM nevo_robinhood.router_intents r WHERE r.status='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=r.job_id OR p.tx_hash=r.tx_hash) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=r.job_id OR a.tx_hash=r.tx_hash);
 ELSE
 CREATE OR REPLACE VIEW nevo_robinhood.confirmed_job_payments AS
 SELECT job_id,tx_hash,created_at FROM nevo_robinhood.payment_intents WHERE status='confirmed'
 UNION ALL
 SELECT a.job_id,a.tx_hash,a.created_at FROM nevo_robinhood.local_settlement_attempts a WHERE a.state='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=a.job_id OR p.tx_hash=a.tx_hash)
 UNION ALL
 SELECT r.job_id,r.tx_hash,r.created_at FROM nevo_robinhood.router_intents r WHERE r.status='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=r.job_id OR p.tx_hash=r.tx_hash) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=r.job_id OR a.tx_hash=r.tx_hash)
 UNION ALL
 SELECT r.job_id,r.tx_hash,r.created_at FROM nevo_robinhood.privy_execution_receipts r JOIN nevo_robinhood.jobs j ON j.id=r.job_id
 WHERE r.status='settlement_receipt_observed' AND j.status='completed'
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=r.job_id OR p.tx_hash=r.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=r.job_id OR a.tx_hash=r.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents i WHERE i.job_id=r.job_id OR i.tx_hash=r.tx_hash);
 END IF;
END $payment_view$;

-- One immutable signed transaction per pilot job; never replace or retry with a new nonce.
CREATE TABLE IF NOT EXISTS nevo_robinhood.router_relay_attempts (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.router_intents(job_id),
 relayer text NOT NULL CHECK(relayer ~ '^0x[0-9a-f]{40}$'),
 nonce bigint NOT NULL CHECK(nonce>=0),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 raw_tx text NOT NULL CHECK(raw_tx ~ '^0x[0-9a-f]+$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(relayer,nonce)
);

-- Signed relay attempts are append-only, including across worker restarts.
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_router_relay_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 RAISE EXCEPTION 'router relay attempt is immutable';
END $guard$;
DROP TRIGGER IF EXISTS guard_router_relay_attempt ON nevo_robinhood.router_relay_attempts;
CREATE TRIGGER guard_router_relay_attempt BEFORE UPDATE OR DELETE ON nevo_robinhood.router_relay_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_router_relay_attempt();

-- Optional paid-route accounting survives baseline or Privy schema reinitialization.
DO $fee_view$ BEGIN
 IF to_regprocedure('nevo_robinhood.refresh_protocol_fee_payment_view()') IS NOT NULL THEN
  PERFORM nevo_robinhood.refresh_protocol_fee_payment_view();
 END IF;
END $fee_view$;
