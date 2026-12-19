-- Additive migration candidate. Only disposable integration DB until the
-- generation-aware worker and accounting paths have been reviewed.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'verion_coordination_test' THEN
  RAISE EXCEPTION 'Generation migration is test-only';
 END IF;
END $guard$;
SELECT pg_advisory_xact_lock(4663,8135);
-- One first-successor proposal per existing legacy reservation. This is not
-- an active reservation, retirement, or payment authorization.
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_successor_proposals(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_reservations(job_id),
 generation integer NOT NULL CHECK(generation=2),
 previous_proof_digest text NOT NULL CHECK(previous_proof_digest ~ '^0x[0-9a-f]{64}$'),
 previous_voucher_digest text NOT NULL CHECK(previous_voucher_digest ~ '^0x[0-9a-f]{64}$'),
 proof_digest text NOT NULL UNIQUE CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 epoch numeric(78,0) NOT NULL CHECK(epoch>0),
 deadline bigint NOT NULL CHECK(deadline>0),
 observed_at bigint NOT NULL CHECK(observed_at>0 AND deadline-observed_at BETWEEN 191 AND 300),
 confirmed_timestamp bigint NOT NULL CHECK(confirmed_timestamp>0 AND confirmed_timestamp<=observed_at),
 observed_block bigint NOT NULL CHECK(observed_block>0),
 status text NOT NULL DEFAULT 'review_only' CHECK(status='review_only'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(proof_digest<>voucher_digest AND proof_digest NOT IN(previous_proof_digest,previous_voucher_digest) AND voucher_digest NOT IN(previous_proof_digest,previous_voucher_digest))
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_fee_successor_proposal() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE r nevo_robinhood.protocol_fee_reservations%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Successor proposal immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' AND approval_signature IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Successor job not pending'; END IF;
 SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
 IF NOT FOUND OR r.proof_digest<>NEW.previous_proof_digest OR r.voucher_digest<>NEW.previous_voucher_digest OR NEW.confirmed_timestamp<r.deadline OR NEW.epoch<r.epoch
 OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_wallet_reviews WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Successor history mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_reservations WHERE proof_digest IN(NEW.proof_digest,NEW.voucher_digest) OR voucher_digest IN(NEW.proof_digest,NEW.voucher_digest))
 OR EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_successor_proposals WHERE proof_digest IN(NEW.proof_digest,NEW.voucher_digest) OR voucher_digest IN(NEW.proof_digest,NEW.voucher_digest))
 THEN RAISE EXCEPTION 'Successor digest already journaled'; END IF;
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NULL THEN
   IF t IN('protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments') THEN RAISE EXCEPTION 'Missing settlement journal'; END IF;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Successor conflicts with settlement evidence'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_fee_successor_proposal ON nevo_robinhood.protocol_fee_successor_proposals;
CREATE TRIGGER guard_fee_successor_proposal BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_successor_proposals FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_fee_successor_proposal();
DROP TRIGGER IF EXISTS guard_fee_successor_truncate ON nevo_robinhood.protocol_fee_successor_proposals;
CREATE TRIGGER guard_fee_successor_truncate BEFORE TRUNCATE ON nevo_robinhood.protocol_fee_successor_proposals FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_fee_successor_proposal();
-- Read-only metadata projection, not used by legacy or future execution paths.
CREATE OR REPLACE VIEW nevo_robinhood.protocol_fee_generation_review AS
 SELECT job_id,1 AS generation,proof_digest,voucher_digest,epoch,deadline,'legacy_reservation'::text AS status FROM nevo_robinhood.protocol_fee_reservations
 UNION ALL
 SELECT job_id,generation,proof_digest,voucher_digest,epoch,deadline,status FROM nevo_robinhood.protocol_fee_successor_proposals;
COMMIT;
