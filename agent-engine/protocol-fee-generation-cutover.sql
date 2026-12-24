-- Test-only cutover migration. A cutover is a fence, NOT permission to pay.
-- Existing reservation, wallet, attempt and accounting rows remain untouched.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'verion_coordination_test' THEN
  RAISE EXCEPTION 'Generation cutover is test-only';
 END IF;
END $guard$;
SELECT pg_advisory_xact_lock(4663,8135);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_generation_cutovers(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_successor_proposals(job_id),
 generation integer NOT NULL CHECK(generation=2),
 previous_proof_digest text NOT NULL CHECK(previous_proof_digest ~ '^0x[0-9a-f]{64}$'),
 successor_proof_digest text NOT NULL CHECK(successor_proof_digest ~ '^0x[0-9a-f]{64}$'),
 successor_voucher_digest text NOT NULL CHECK(successor_voucher_digest ~ '^0x[0-9a-f]{64}$'),
 cutover_at bigint NOT NULL CHECK(cutover_at>0),
 state text NOT NULL DEFAULT 'blocked_pending_worker_upgrade' CHECK(state='blocked_pending_worker_upgrade'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_fee_generation_cutover() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE p nevo_robinhood.protocol_fee_successor_proposals%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Generation cutover immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' AND approval_signature IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Generation cutover job not pending'; END IF;
 SELECT * INTO p FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=NEW.job_id;
 IF NOT FOUND OR p.generation<>NEW.generation OR p.previous_proof_digest<>NEW.previous_proof_digest
 OR p.proof_digest<>NEW.successor_proof_digest OR p.voucher_digest<>NEW.successor_voucher_digest
 OR NEW.cutover_at<p.observed_at OR NEW.cutover_at-p.observed_at>15 OR p.deadline-NEW.cutover_at<=190
 THEN RAISE EXCEPTION 'Generation cutover scope mismatch'; END IF;
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NULL THEN
   IF t IN('protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments') THEN RAISE EXCEPTION 'Missing settlement journal'; END IF;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Generation cutover conflicts with settlement evidence'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_fee_generation_cutover ON nevo_robinhood.protocol_fee_generation_cutovers;
CREATE TRIGGER guard_fee_generation_cutover BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_generation_cutovers FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_fee_generation_cutover();
DROP TRIGGER IF EXISTS guard_fee_generation_cutover_truncate ON nevo_robinhood.protocol_fee_generation_cutovers;
CREATE TRIGGER guard_fee_generation_cutover_truncate BEFORE TRUNCATE ON nevo_robinhood.protocol_fee_generation_cutovers FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_fee_generation_cutover();
-- This guard is independent of worker version or caller-supplied timestamp.
-- Never allow an old attempt after cutover, even with a backdated prepared_at.
CREATE OR REPLACE FUNCTION nevo_robinhood.fence_legacy_fee_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_cutovers WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Legacy fee attempt fenced by generation cutover'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS fence_legacy_fee_attempt ON nevo_robinhood.protocol_fee_attempts;
CREATE TRIGGER fence_legacy_fee_attempt BEFORE INSERT ON nevo_robinhood.protocol_fee_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.fence_legacy_fee_attempt();
COMMIT;
