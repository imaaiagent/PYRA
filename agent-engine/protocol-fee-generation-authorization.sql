-- Review-only successor authorization storage. No active execution path.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'verion_coordination_test' THEN
  RAISE EXCEPTION 'Generation authorization migration is test-only';
 END IF;
END $guard$;
SELECT pg_advisory_xact_lock(4663,8135);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_generation_authorizations(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_generation_cutovers(job_id),
 generation integer NOT NULL CHECK(generation=2),
 proof_digest text NOT NULL UNIQUE CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 package jsonb NOT NULL CHECK(jsonb_typeof(package)='object'),
 verified_at bigint NOT NULL CHECK(verified_at>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_fee_generation_authorization() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE p nevo_robinhood.protocol_fee_successor_proposals%ROWTYPE; c nevo_robinhood.protocol_fee_generation_cutovers%ROWTYPE; r nevo_robinhood.protocol_fee_reservations%ROWTYPE; w nevo_robinhood.protocol_fee_wallet_reviews%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Generation authorization immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' AND approval_signature IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Generation authorization job not pending'; END IF;
 SELECT * INTO p FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=NEW.job_id;
 SELECT * INTO c FROM nevo_robinhood.protocol_fee_generation_cutovers WHERE job_id=NEW.job_id;
 SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
 SELECT * INTO w FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=NEW.job_id;
 IF p.job_id IS NULL OR c.job_id IS NULL OR r.job_id IS NULL OR w.job_id IS NULL OR c.generation<>NEW.generation
 OR c.successor_proof_digest<>NEW.proof_digest OR c.successor_voucher_digest<>NEW.voucher_digest
 OR p.proof_digest<>NEW.proof_digest OR p.voucher_digest<>NEW.voucher_digest
 OR NEW.verified_at<c.cutover_at OR NEW.verified_at-p.observed_at>15 OR p.deadline-NEW.verified_at<=190
 OR NEW.package->>'epoch' IS DISTINCT FROM p.epoch::text
 OR NEW.package->>'deadline' IS DISTINCT FROM p.deadline::text
 OR NEW.package->>'evidenceDigest' IS DISTINCT FROM r.evidence_digest
 OR NEW.package#>>'{approval,terms,proofDigest}' IS DISTINCT FROM NEW.proof_digest
 OR NEW.package#>>'{approval,terms,voucherDigest}' IS DISTINCT FROM NEW.voucher_digest
 OR NEW.package#>>'{approval,terms,expiresAt}' IS DISTINCT FROM p.deadline::text
 OR NEW.package#>>'{ownerReview,expiresAt}' IS DISTINCT FROM p.deadline::text
 OR NEW.package#>>'{consent,expiresAt}' IS DISTINCT FROM p.deadline::text
 OR NEW.package#>>'{consent,jobId}' IS DISTINCT FROM NEW.job_id::text
 OR ((NEW.package->'consent')-'expiresAt') IS DISTINCT FROM (r.consent-'expiresAt')
 OR NEW.package->'feeTerms' IS DISTINCT FROM r.fee_terms
 OR NEW.package#>'{ownerReview,binding}' IS DISTINCT FROM w.binding
 OR NEW.package#>'{ownerReview,legacy}' IS DISTINCT FROM w.legacy_identity
 THEN RAISE EXCEPTION 'Generation authorization scope mismatch'; END IF;
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NULL THEN
   IF t IN('protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments') THEN RAISE EXCEPTION 'Missing settlement journal'; END IF;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Generation authorization conflicts with settlement evidence'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_fee_generation_authorization ON nevo_robinhood.protocol_fee_generation_authorizations;
CREATE TRIGGER guard_fee_generation_authorization BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_generation_authorizations FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_fee_generation_authorization();
DROP TRIGGER IF EXISTS guard_fee_generation_authorization_truncate ON nevo_robinhood.protocol_fee_generation_authorizations;
CREATE TRIGGER guard_fee_generation_authorization_truncate BEFORE TRUNCATE ON nevo_robinhood.protocol_fee_generation_authorizations FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_fee_generation_authorization();
REVOKE ALL ON nevo_robinhood.protocol_fee_generation_authorizations FROM PUBLIC;
COMMIT;
