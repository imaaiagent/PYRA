-- Candidate migration for append-only consent generations. Execute only
-- inside a paused, serialized migration transaction with no active writer.
-- Existing proofs remain unchanged; execution can bind only the latest proof.
ALTER TABLE nevo_robinhood.privy_execution_attempts DROP CONSTRAINT privy_execution_attempts_job_id_fkey;
ALTER TABLE nevo_robinhood.privy_voucher_reservations DROP CONSTRAINT privy_voucher_reservations_job_id_fkey;
ALTER TABLE nevo_robinhood.privy_production_consents DROP CONSTRAINT privy_production_consents_pkey;
ALTER TABLE nevo_robinhood.privy_production_consents ADD PRIMARY KEY(job_id,proof_digest);
CREATE UNIQUE INDEX privy_consent_generation_time_unique ON nevo_robinhood.privy_production_consents(job_id,reviewed_at);
ALTER TABLE nevo_robinhood.privy_execution_attempts ADD CONSTRAINT privy_attempt_consent_generation_fk FOREIGN KEY(job_id,proof_digest) REFERENCES nevo_robinhood.privy_production_consents(job_id,proof_digest);
ALTER TABLE nevo_robinhood.privy_voucher_reservations ADD CONSTRAINT privy_voucher_consent_generation_fk FOREIGN KEY(job_id,proof_digest) REFERENCES nevo_robinhood.privy_production_consents(job_id,proof_digest);

CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_consent_generation() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE prior nevo_robinhood.privy_production_consents%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 SELECT * INTO prior FROM nevo_robinhood.privy_production_consents WHERE job_id=NEW.job_id ORDER BY reviewed_at DESC LIMIT 1;
 IF FOUND THEN
 IF NEW.reviewed_at<prior.expires_at OR NEW.reviewed_block<=prior.reviewed_block OR NEW.reviewed_block_hash=prior.reviewed_block_hash OR NEW.payer_agent<>prior.payer_agent
 OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Consent renewal requires expired unused proof'; END IF;
 END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER guard_privy_consent_generation BEFORE INSERT ON nevo_robinhood.privy_production_consents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_consent_generation();

CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_execution_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE c nevo_robinhood.privy_production_consents%ROWTYPE; j nevo_robinhood.jobs%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy execution attempt immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL THEN RAISE EXCEPTION 'Privy execution job unavailable'; END IF;
 SELECT * INTO c FROM nevo_robinhood.privy_production_consents WHERE job_id=NEW.job_id ORDER BY reviewed_at DESC LIMIT 1;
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

CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_voucher_reservation() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE c nevo_robinhood.privy_production_consents%ROWTYPE; j nevo_robinhood.jobs%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy voucher reservation immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL THEN RAISE EXCEPTION 'Privy voucher job unavailable'; END IF;
 SELECT * INTO c FROM nevo_robinhood.privy_production_consents WHERE job_id=NEW.job_id ORDER BY reviewed_at DESC LIMIT 1;
 IF NOT FOUND OR c.proof_digest IS DISTINCT FROM NEW.proof_digest OR NEW.reserved_at<c.reviewed_at OR NEW.deadline>c.expires_at
 OR NEW.maximum_fee_wei<>(c.consent->>'maxGasWei')::numeric
 OR j.payer_agent<>c.payer_agent OR j.worker_agent::text IS DISTINCT FROM c.consent->>'worker' OR j.reward_wei::text IS DISTINCT FROM c.consent->>'rewardWei'
 THEN RAISE EXCEPTION 'Privy voucher consent mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence e WHERE e.job_id=NEW.job_id AND e.result_digest=substring(c.evidence_digest from 3) AND e.evidence->>'state'='evidence_verified' AND e.evidence->'paymentAuthorized'='false'::jsonb)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.external_job_proposals WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Privy voucher evidence or settlement conflict'; END IF;
 RETURN NEW;
END $guard$;
