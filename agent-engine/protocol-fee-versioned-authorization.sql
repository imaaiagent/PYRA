-- Additive lifecycle review. This migration cannot run in production.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'verion_coordination_test' THEN RAISE EXCEPTION 'Versioned authorization migration is test-only'; END IF;
END $$;
SELECT pg_advisory_xact_lock(4663,8135);
CREATE TABLE nevo_robinhood.protocol_fee_authorization_versions(
 job_id uuid NOT NULL REFERENCES nevo_robinhood.protocol_fee_generation_authorizations(job_id),
 generation integer NOT NULL CHECK(generation>=3),
 previous_proof_digest text NOT NULL CHECK(previous_proof_digest ~ '^0x[0-9a-f]{64}$'),
 previous_voucher_digest text NOT NULL CHECK(previous_voucher_digest ~ '^0x[0-9a-f]{64}$'),
 proof_digest text NOT NULL UNIQUE CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 epoch numeric(78,0) NOT NULL CHECK(epoch>0),
 deadline bigint NOT NULL CHECK(deadline>0),
 verified_at bigint NOT NULL CHECK(verified_at>0 AND deadline-verified_at BETWEEN 191 AND 300),
 observed_at bigint NOT NULL CHECK(observed_at>0 AND verified_at-observed_at BETWEEN 0 AND 15),
 confirmed_timestamp bigint NOT NULL CHECK(confirmed_timestamp>0 AND confirmed_timestamp<=observed_at),
 observed_block bigint NOT NULL CHECK(observed_block>0),
 observed_block_hash text NOT NULL CHECK(observed_block_hash ~ '^0x[0-9a-f]{64}$'),
 confirmed_block_hash text NOT NULL CHECK(confirmed_block_hash ~ '^0x[0-9a-f]{64}$'),
 package jsonb NOT NULL CHECK(jsonb_typeof(package)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(job_id,generation),
 CHECK(proof_digest<>voucher_digest AND proof_digest NOT IN(previous_proof_digest,previous_voucher_digest) AND voucher_digest NOT IN(previous_proof_digest,previous_voucher_digest))
);
CREATE VIEW nevo_robinhood.protocol_fee_authorization_history AS
 SELECT a.job_id,a.generation,a.proof_digest,a.voucher_digest,p.epoch,p.deadline,a.verified_at,a.package
 FROM nevo_robinhood.protocol_fee_generation_authorizations a JOIN nevo_robinhood.protocol_fee_successor_proposals p USING(job_id)
 UNION ALL
 SELECT job_id,generation,proof_digest,voucher_digest,epoch,deadline,verified_at,package
 FROM nevo_robinhood.protocol_fee_authorization_versions;
CREATE VIEW nevo_robinhood.protocol_fee_current_authorization AS
 SELECT DISTINCT ON(job_id) job_id,generation,proof_digest,voucher_digest,epoch,deadline,verified_at,package
 FROM nevo_robinhood.protocol_fee_authorization_history ORDER BY job_id,generation DESC;
CREATE FUNCTION nevo_robinhood.guard_versioned_authorization() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE p record; r nevo_robinhood.protocol_fee_reservations%ROWTYPE; w nevo_robinhood.protocol_fee_wallet_reviews%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Authorization history immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' AND approval_signature IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Versioned authorization job not pending'; END IF;
 SELECT * INTO p FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=NEW.job_id;
 IF NOT FOUND OR NEW.generation<>p.generation+1 OR NEW.previous_proof_digest<>p.proof_digest
 OR NEW.previous_voucher_digest<>p.voucher_digest OR NEW.confirmed_timestamp<=p.deadline
 OR NEW.epoch<p.epoch OR NEW.deadline<=p.deadline
 THEN RAISE EXCEPTION 'Versioned authorization predecessor mismatch'; END IF;
 SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
 SELECT * INTO w FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=NEW.job_id;
 IF r.job_id IS NULL OR w.job_id IS NULL
 OR NEW.package->>'epoch' IS DISTINCT FROM NEW.epoch::text
 OR NEW.package->>'deadline' IS DISTINCT FROM NEW.deadline::text
 OR NEW.package->>'evidenceDigest' IS DISTINCT FROM r.evidence_digest
 OR NEW.package#>>'{approval,terms,proofDigest}' IS DISTINCT FROM NEW.proof_digest
 OR NEW.package#>>'{approval,terms,voucherDigest}' IS DISTINCT FROM NEW.voucher_digest
 OR NEW.package#>>'{approval,terms,expiresAt}' IS DISTINCT FROM NEW.deadline::text
 OR NEW.package#>>'{approval,terms,nonce}' IS DISTINCT FROM '0'
 OR NEW.package#>>'{ownerReview,expiresAt}' IS DISTINCT FROM NEW.deadline::text
 OR NEW.package#>>'{consent,expiresAt}' IS DISTINCT FROM NEW.deadline::text
 OR NEW.package#>>'{consent,jobId}' IS DISTINCT FROM NEW.job_id::text
 OR ((NEW.package->'consent')-'expiresAt') IS DISTINCT FROM (r.consent-'expiresAt')
 OR NEW.package->'feeTerms' IS DISTINCT FROM r.fee_terms
 OR NEW.package#>'{ownerReview,binding}' IS DISTINCT FROM w.binding
 OR NEW.package#>'{ownerReview,legacy}' IS DISTINCT FROM w.legacy_identity
 THEN RAISE EXCEPTION 'Versioned authorization terms mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_reservations WHERE proof_digest IN(NEW.proof_digest,NEW.voucher_digest) OR voucher_digest IN(NEW.proof_digest,NEW.voucher_digest))
 OR EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_authorization_history WHERE proof_digest IN(NEW.proof_digest,NEW.voucher_digest) OR voucher_digest IN(NEW.proof_digest,NEW.voucher_digest))
 THEN RAISE EXCEPTION 'Versioned authorization digest reused'; END IF;
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','protocol_fee_generation_attempts','protocol_fee_generation_hashes','protocol_fee_generation_outcomes','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NULL THEN
   IF t LIKE 'protocol_fee_%' OR t='confirmed_job_payments' THEN RAISE EXCEPTION 'Missing settlement journal'; END IF;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Versioned authorization requires reconciliation'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END; $guard$;
CREATE TRIGGER guard_versioned_authorization BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_authorization_versions FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_versioned_authorization();
CREATE TRIGGER guard_versioned_authorization_truncate BEFORE TRUNCATE ON nevo_robinhood.protocol_fee_authorization_versions FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_versioned_authorization();
-- Old workers must fail closed after any versioned authorization is appended.
-- No new worker dispatch authority is introduced by this migration.
CREATE FUNCTION nevo_robinhood.fence_superseded_generation2() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_authorization_versions WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Generation 2 superseded; dispatch fenced'; END IF;
 RETURN NEW;
END; $guard$;
CREATE TRIGGER a01_fence_superseded_generation2 BEFORE INSERT ON nevo_robinhood.protocol_fee_generation_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.fence_superseded_generation2();
CREATE TRIGGER a01_fence_superseded_generation2 BEFORE INSERT ON nevo_robinhood.protocol_fee_generation_vouchers FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.fence_superseded_generation2();
ALTER TABLE nevo_robinhood.protocol_fee_generation_attempts ENABLE ALWAYS TRIGGER a01_fence_superseded_generation2;
ALTER TABLE nevo_robinhood.protocol_fee_generation_vouchers ENABLE ALWAYS TRIGGER a01_fence_superseded_generation2;
ALTER TABLE nevo_robinhood.protocol_fee_authorization_versions ENABLE ALWAYS TRIGGER guard_versioned_authorization;
ALTER TABLE nevo_robinhood.protocol_fee_authorization_versions ENABLE ALWAYS TRIGGER guard_versioned_authorization_truncate;
REVOKE ALL ON nevo_robinhood.protocol_fee_authorization_versions,nevo_robinhood.protocol_fee_authorization_history,nevo_robinhood.protocol_fee_current_authorization FROM PUBLIC;
COMMIT;
