-- Additive candidate schema; currently installed only in isolated CI.
-- No raw transaction, signing key, voucher signature or release authority.
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_execution_attempts(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.privy_production_consents(job_id),
 proof_digest text NOT NULL UNIQUE REFERENCES nevo_robinhood.privy_production_consents(proof_digest),
 gas_wallet text NOT NULL CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 nonce bigint NOT NULL CHECK(nonce>=0),
 envelope_digest text NOT NULL UNIQUE CHECK(envelope_digest ~ '^0x[0-9a-f]{64}$'),
 maximum_fee_wei numeric(78,0) NOT NULL CHECK(maximum_fee_wei>0),
 prepared_at bigint NOT NULL CHECK(prepared_at>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(gas_wallet,nonce)
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_execution_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE c nevo_robinhood.privy_production_consents%ROWTYPE; j nevo_robinhood.jobs%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy execution attempt immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL THEN RAISE EXCEPTION 'Privy execution job unavailable'; END IF;
 SELECT * INTO c FROM nevo_robinhood.privy_production_consents WHERE job_id=NEW.job_id;
 IF NOT FOUND OR c.proof_digest IS DISTINCT FROM NEW.proof_digest OR lower(c.consent->>'gasWallet') IS DISTINCT FROM NEW.gas_wallet
 OR NEW.maximum_fee_wei>(c.consent->>'maxGasWei')::numeric OR NEW.prepared_at<c.reviewed_at OR NEW.prepared_at>=c.expires_at
 OR j.payer_agent<>c.payer_agent OR j.worker_agent::text IS DISTINCT FROM c.consent->>'worker' OR j.reward_wei::text IS DISTINCT FROM c.consent->>'rewardWei'
 THEN RAISE EXCEPTION 'Privy execution consent mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence e WHERE e.job_id=NEW.job_id AND e.result_digest=substring(c.evidence_digest from 3) AND e.evidence->>'state'='evidence_verified' AND e.evidence->'paymentAuthorized'='false'::jsonb)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Privy execution evidence or settlement conflict'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_execution_attempt ON nevo_robinhood.privy_execution_attempts;
CREATE TRIGGER guard_privy_execution_attempt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.privy_execution_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_execution_attempt();

-- A hash can be observed at most once per attempt. Terminal observations
-- never release a nonce or reservation, including after a reverted receipt.
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_execution_hashes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.privy_execution_attempts(job_id),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_execution_receipts(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.privy_execution_hashes(job_id),
 tx_hash text NOT NULL UNIQUE REFERENCES nevo_robinhood.privy_execution_hashes(tx_hash),
 status text NOT NULL CHECK(status IN ('settlement_receipt_observed','reverted_receipt_observed')),
 block_number bigint NOT NULL CHECK(block_number>0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 actual_fee_wei numeric(78,0) NOT NULL CHECK(actual_fee_wei>=0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_execution_receipt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.privy_execution_attempts%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy execution receipt immutable'; END IF;
 SELECT * INTO a FROM nevo_robinhood.privy_execution_attempts WHERE job_id=NEW.job_id;
 IF NOT FOUND OR NEW.actual_fee_wei>a.maximum_fee_wei
 OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_hashes h WHERE h.job_id=NEW.job_id AND h.tx_hash=NEW.tx_hash)
 THEN RAISE EXCEPTION 'Privy execution receipt mismatch'; END IF;
 RETURN NEW;
END $guard$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_execution_hash() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN RAISE EXCEPTION 'Privy execution hash immutable'; END $guard$;
DROP TRIGGER IF EXISTS guard_privy_execution_hash ON nevo_robinhood.privy_execution_hashes;
CREATE TRIGGER guard_privy_execution_hash BEFORE UPDATE OR DELETE ON nevo_robinhood.privy_execution_hashes FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_execution_hash();
DROP TRIGGER IF EXISTS guard_privy_execution_receipt ON nevo_robinhood.privy_execution_receipts;
CREATE TRIGGER guard_privy_execution_receipt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.privy_execution_receipts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_execution_receipt();

-- Candidate journal reserves a job against legacy payment paths. It does
-- not bypass the existing guard_privy_review_voucher or enable execution.
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_execution_overlap() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'Job reserved in Privy execution journal'; END IF;
 RETURN NEW;
END $guard$;
DO $triggers$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS guard_privy_execution_overlap ON nevo_robinhood.%I',t);
 EXECUTE format('CREATE TRIGGER guard_privy_execution_overlap BEFORE INSERT OR UPDATE OF job_id ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_execution_overlap()',t);
 END LOOP;
END $triggers$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_execution_job() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=OLD.id) AND
 (NEW.id IS DISTINCT FROM OLD.id OR (NEW.status IS DISTINCT FROM OLD.status AND NOT(OLD.status='pending' AND NEW.status='completed' AND EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_receipts r WHERE r.job_id=OLD.id AND r.status='settlement_receipt_observed'))) OR NEW.task IS DISTINCT FROM OLD.task OR NEW.result IS DISTINCT FROM OLD.result OR NEW.reward_wei IS DISTINCT FROM OLD.reward_wei OR NEW.payer_agent IS DISTINCT FROM OLD.payer_agent OR NEW.worker_agent IS DISTINCT FROM OLD.worker_agent OR NEW.approval_signature IS DISTINCT FROM OLD.approval_signature)
 THEN RAISE EXCEPTION 'Privy reserved job immutable or receipt not confirmed'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_execution_job ON nevo_robinhood.jobs;
CREATE TRIGGER guard_privy_execution_job BEFORE UPDATE ON nevo_robinhood.jobs FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_execution_job();

-- CI candidate accounting view. Only a completed job with a recorded successful
-- receipt enters the confirmed payment ledger. A revert never appears here.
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

-- Optional paid-route accounting survives baseline or Privy schema reinitialization.
DO $fee_view$ BEGIN
 IF to_regprocedure('nevo_robinhood.refresh_protocol_fee_payment_view()') IS NOT NULL THEN
  PERFORM nevo_robinhood.refresh_protocol_fee_payment_view();
 END IF;
END $fee_view$;
