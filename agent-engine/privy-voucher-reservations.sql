-- Additive v2 candidate, CI only until a separately verified migration.
-- Reserve the authorization before asking a verifier to sign. A lost
-- verifier response is not permission to issue another voucher.
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_voucher_reservations(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.privy_production_consents(job_id),
 proof_digest text NOT NULL UNIQUE REFERENCES nevo_robinhood.privy_production_consents(proof_digest),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 reserved_at bigint NOT NULL CHECK(reserved_at>0),
 deadline bigint NOT NULL CHECK(deadline>reserved_at AND deadline-reserved_at<=300),
 maximum_fee_wei numeric(78,0) NOT NULL CHECK(maximum_fee_wei>0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_voucher_reservation() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE c nevo_robinhood.privy_production_consents%ROWTYPE; j nevo_robinhood.jobs%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy voucher reservation immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL THEN RAISE EXCEPTION 'Privy voucher job unavailable'; END IF;
 SELECT * INTO c FROM nevo_robinhood.privy_production_consents WHERE job_id=NEW.job_id;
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
DROP TRIGGER IF EXISTS guard_privy_voucher_reservation ON nevo_robinhood.privy_voucher_reservations;
CREATE TRIGGER guard_privy_voucher_reservation BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.privy_voucher_reservations FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_voucher_reservation();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_voucher_reserved_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations r WHERE r.job_id=NEW.job_id AND r.proof_digest=NEW.proof_digest AND NEW.prepared_at>=r.reserved_at AND NEW.prepared_at<r.deadline AND NEW.maximum_fee_wei<=r.maximum_fee_wei)
 THEN RAISE EXCEPTION 'Privy pre-voucher reservation required'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_voucher_reserved_attempt ON nevo_robinhood.privy_execution_attempts;
CREATE TRIGGER guard_privy_voucher_reserved_attempt BEFORE INSERT ON nevo_robinhood.privy_execution_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_voucher_reserved_attempt();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_voucher_overlap() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'Job reserved before Privy voucher issuance'; END IF;
 RETURN NEW;
END $guard$;
DO $triggers$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS guard_privy_voucher_overlap ON nevo_robinhood.%I',t);
 EXECUTE format('CREATE TRIGGER guard_privy_voucher_overlap BEFORE INSERT OR UPDATE OF job_id ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_voucher_overlap()',t);
 END LOOP;
END $triggers$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_voucher_job() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations WHERE job_id=OLD.id) AND
 (NEW.id IS DISTINCT FROM OLD.id OR NEW.payer_agent IS DISTINCT FROM OLD.payer_agent OR NEW.worker_agent IS DISTINCT FROM OLD.worker_agent OR NEW.reward_wei IS DISTINCT FROM OLD.reward_wei OR NEW.task IS DISTINCT FROM OLD.task OR NEW.result IS DISTINCT FROM OLD.result OR NEW.approval_signature IS DISTINCT FROM OLD.approval_signature OR (NEW.status IS DISTINCT FROM OLD.status AND NOT(OLD.status='pending' AND NEW.status='completed' AND EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_receipts r WHERE r.job_id=OLD.id AND r.status='settlement_receipt_observed'))))
 THEN RAISE EXCEPTION 'Privy voucher reserved job immutable'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_voucher_job ON nevo_robinhood.jobs;
CREATE TRIGGER guard_privy_voucher_job BEFORE UPDATE ON nevo_robinhood.jobs FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_voucher_job();
