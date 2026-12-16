-- Staged rehearsal proof only; keep existing Privy voucher denial unchanged.
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_job_consent_rehearsals(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 payer_agent numeric(78,0) NOT NULL REFERENCES nevo_robinhood.standard_privy_wallet_reviews(agent_id),
 epoch numeric(78,0) NOT NULL CHECK(epoch>0),
 evidence_digest text NOT NULL CHECK(evidence_digest ~ '^0x[0-9a-f]{64}$'),
 consent jsonb NOT NULL CHECK(jsonb_typeof(consent)='object'),
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 proof_digest text NOT NULL UNIQUE CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 expires_at bigint NOT NULL CHECK(expires_at>0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_job_consent_rehearsal() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE j nevo_robinhood.jobs%ROWTYPE; b nevo_robinhood.standard_privy_wallet_reviews%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy rehearsal immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL OR j.payer_agent<>NEW.payer_agent THEN RAISE EXCEPTION 'Privy rehearsal job mismatch'; END IF;
 SELECT * INTO b FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=NEW.payer_agent AND review_mode='manual_pilot';
 IF NOT FOUND OR NEW.consent->>'jobId' IS DISTINCT FROM NEW.job_id::text OR NEW.consent->>'payer' IS DISTINCT FROM j.payer_agent::text OR NEW.consent->>'worker' IS DISTINCT FROM j.worker_agent::text OR NEW.consent->>'rewardWei' IS DISTINCT FROM j.reward_wei::text OR lower(NEW.consent->>'owner') IS DISTINCT FROM b.owner OR lower(NEW.consent->>'vault') IS DISTINCT FROM b.vault OR lower(NEW.consent->>'router') IS DISTINCT FROM b.router OR NEW.consent->>'routerCodeHash' IS DISTINCT FROM b.router_code_hash OR lower(NEW.consent->>'gasWallet') IS DISTINCT FROM b.gas_wallet OR NEW.consent->>'expiresAt' IS DISTINCT FROM NEW.expires_at::text THEN RAISE EXCEPTION 'Privy rehearsal identity mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence e WHERE e.job_id=NEW.job_id AND e.result_digest=substring(NEW.evidence_digest from 3) AND e.evidence->>'state'='evidence_verified') OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id) OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE job_id=NEW.job_id AND status IN ('prepared','signed','submitted','uncertain')) OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE job_id=NEW.job_id AND state IN ('prepared','submitted')) THEN RAISE EXCEPTION 'Privy rehearsal evidence or settlement conflict'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_job_consent_rehearsal ON nevo_robinhood.privy_job_consent_rehearsals;
CREATE TRIGGER guard_privy_job_consent_rehearsal BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.privy_job_consent_rehearsals FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_job_consent_rehearsal();
