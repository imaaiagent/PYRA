-- Production consent evidence only. This table grants no voucher or signing authority.
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_production_consents(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 payer_agent numeric(78,0) NOT NULL REFERENCES nevo_robinhood.standard_privy_wallet_reviews(agent_id),
 epoch numeric(78,0) NOT NULL CHECK(epoch>0),
 evidence_digest text NOT NULL CHECK(evidence_digest ~ '^0x[0-9a-f]{64}$'),
 consent jsonb NOT NULL CHECK(jsonb_typeof(consent)='object'),
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 proof_digest text NOT NULL UNIQUE CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 policy_digest text NOT NULL CHECK(policy_digest ~ '^0x[0-9a-f]{64}$'),
 wallet_digest text NOT NULL CHECK(wallet_digest ~ '^0x[0-9a-f]{64}$'),
 reviewed_block bigint NOT NULL CHECK(reviewed_block>0),
 reviewed_block_hash text NOT NULL CHECK(reviewed_block_hash ~ '^0x[0-9a-f]{64}$'),
 reviewed_at bigint NOT NULL CHECK(reviewed_at>0),
 expires_at bigint NOT NULL CHECK(expires_at>reviewed_at AND expires_at-reviewed_at<=604800),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_production_consent() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE j nevo_robinhood.jobs%ROWTYPE; b nevo_robinhood.standard_privy_wallet_reviews%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Production consent immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL OR j.payer_agent<>NEW.payer_agent THEN RAISE EXCEPTION 'Production consent job mismatch'; END IF;
 SELECT * INTO b FROM nevo_robinhood.standard_privy_wallet_reviews WHERE agent_id=NEW.payer_agent AND review_mode='manual_pilot';
 IF NOT FOUND OR NEW.policy_digest IS DISTINCT FROM b.policy_digest OR NEW.wallet_digest IS DISTINCT FROM b.wallet_digest
 OR NEW.consent->>'chainId' IS DISTINCT FROM '4663'
 OR NEW.consent->>'jobId' IS DISTINCT FROM NEW.job_id::text
 OR NEW.consent->>'payer' IS DISTINCT FROM j.payer_agent::text
 OR NEW.consent->>'worker' IS DISTINCT FROM j.worker_agent::text
 OR NEW.consent->>'rewardWei' IS DISTINCT FROM j.reward_wei::text
 OR lower(NEW.consent->>'owner') IS DISTINCT FROM b.owner
 OR lower(NEW.consent->>'vault') IS DISTINCT FROM b.vault
 OR lower(NEW.consent->>'router') IS DISTINCT FROM b.router
 OR NEW.consent->>'routerCodeHash' IS DISTINCT FROM b.router_code_hash
 OR lower(NEW.consent->>'gasWallet') IS DISTINCT FROM b.gas_wallet
 OR NEW.consent->>'expiresAt' IS DISTINCT FROM NEW.expires_at::text
 OR COALESCE(NEW.consent->>'maxGasWei','') !~ '^[1-9][0-9]{0,77}$'
 THEN RAISE EXCEPTION 'Production consent identity mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence e WHERE e.job_id=NEW.job_id AND e.result_digest=substring(NEW.evidence_digest from 3) AND e.evidence->>'state'='evidence_verified' AND e.evidence->>'resultDigest'=e.result_digest AND e.evidence->'paymentAuthorized'='false'::jsonb)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.native_settlement_reservations WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.settlement_reservations WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Production consent evidence or settlement conflict'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_production_consent ON nevo_robinhood.privy_production_consents;
CREATE TRIGGER guard_privy_production_consent BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.privy_production_consents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_production_consent();
