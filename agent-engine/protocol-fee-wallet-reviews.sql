-- Candidate, explicitly installed only in isolated review environments.
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_wallet_reviews(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 agent_id numeric(78,0) NOT NULL CHECK(agent_id>0),
 binding jsonb NOT NULL,
 legacy_identity jsonb NOT NULL,
 review_digest text NOT NULL UNIQUE CHECK(review_digest ~ '^0x[0-9a-f]{64}$'),
 owner_signature text NOT NULL CHECK(owner_signature ~ '^0x[0-9a-f]{130}$'),
 reviewed_at bigint NOT NULL CHECK(reviewed_at>0),
 expires_at bigint NOT NULL CHECK(expires_at>reviewed_at AND expires_at-reviewed_at<=300),
 provider_block bigint NOT NULL CHECK(provider_block>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS fee_review_wallet_unique ON nevo_robinhood.protocol_fee_wallet_reviews ((binding->>'walletId'));
CREATE UNIQUE INDEX IF NOT EXISTS fee_review_policy_unique ON nevo_robinhood.protocol_fee_wallet_reviews ((binding->>'policyId'));
CREATE UNIQUE INDEX IF NOT EXISTS fee_review_signer_unique ON nevo_robinhood.protocol_fee_wallet_reviews ((binding->>'signerId'));
CREATE UNIQUE INDEX IF NOT EXISTS fee_review_gas_wallet_unique ON nevo_robinhood.protocol_fee_wallet_reviews ((lower(binding->>'gasWallet')));
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_fee_wallet_review() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE j nevo_robinhood.jobs%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Fee wallet review immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL OR j.payer_agent<>NEW.agent_id
 OR NEW.binding->>'jobId' IS DISTINCT FROM NEW.job_id::text
 OR NEW.binding->>'agentId' IS DISTINCT FROM NEW.agent_id::text
 OR NEW.binding->>'rewardWei' IS DISTINCT FROM j.reward_wei::text
 OR NEW.binding->>'feeWei' IS DISTINCT FROM trunc(j.reward_wei/500)::text
 OR NEW.binding->>'walletId' IS NULL OR NEW.binding->>'policyId' IS NULL OR NEW.binding->>'signerId' IS NULL
 OR NEW.binding->>'gasWallet' IS NULL OR NEW.binding->>'walletId'=NEW.legacy_identity->>'walletId'
 OR NEW.binding->>'policyId'=NEW.legacy_identity->>'policyId'
 OR NEW.binding->>'signerId'=NEW.legacy_identity->>'signerId'
 OR lower(NEW.binding->>'gasWallet')=lower(NEW.legacy_identity->>'gasWallet')
 THEN RAISE EXCEPTION 'Fee wallet review scope mismatch'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_fee_wallet_review ON nevo_robinhood.protocol_fee_wallet_reviews;
CREATE TRIGGER guard_fee_wallet_review BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_wallet_reviews FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_fee_wallet_review();
