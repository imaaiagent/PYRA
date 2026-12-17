-- Disposable Generation 2 execution journal. No live settlement authority.
BEGIN;
DO $guard$ BEGIN
 IF current_database() <> 'verion_coordination_test' THEN
  RAISE EXCEPTION 'Generation execution journal is test-only';
 END IF;
END $guard$;
SELECT pg_advisory_xact_lock(4663,8135);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_generation_attempts(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_generation_authorizations(job_id),
 generation integer NOT NULL CHECK(generation=2),
 proof_digest text NOT NULL CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 envelope_digest text NOT NULL UNIQUE CHECK(envelope_digest ~ '^0x[0-9a-f]{64}$'),
 gas_wallet text NOT NULL CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 nonce bigint NOT NULL CHECK(nonce=0),
 maximum_network_fee_wei numeric(78,0) NOT NULL CHECK(maximum_network_fee_wei>0),
 transaction_value_wei numeric(78,0) NOT NULL CHECK(transaction_value_wei>0),
 prepared_at bigint NOT NULL CHECK(prepared_at>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(gas_wallet,nonce)
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_generation_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.protocol_fee_generation_authorizations%ROWTYPE; p nevo_robinhood.protocol_fee_successor_proposals%ROWTYPE; r nevo_robinhood.protocol_fee_reservations%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Generation attempt immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' AND approval_signature IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Generation attempt job not pending'; END IF;
 SELECT * INTO a FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=NEW.job_id;
 SELECT * INTO p FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=NEW.job_id;
 SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
 IF a.job_id IS NULL OR p.job_id IS NULL OR r.job_id IS NULL
 OR a.proof_digest<>NEW.proof_digest OR a.voucher_digest<>NEW.voucher_digest
 OR a.generation<>NEW.generation OR r.gas_wallet<>NEW.gas_wallet
 OR NEW.transaction_value_wei<>r.fee_wei OR NEW.maximum_network_fee_wei>r.max_gas_wei
 OR r.reward_wei+NEW.transaction_value_wei+NEW.maximum_network_fee_wei>r.max_total_wei
 OR NEW.prepared_at<a.verified_at OR p.deadline-NEW.prepared_at<=35
 THEN RAISE EXCEPTION 'Generation attempt scope mismatch'; END IF;
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NULL THEN
   IF t IN('protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments') THEN RAISE EXCEPTION 'Missing settlement journal'; END IF;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Generation attempt conflicts with settlement evidence'; END IF;
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce) THEN RAISE EXCEPTION 'Generation nonce already reserved'; END IF;
 IF to_regclass('nevo_robinhood.privy_execution_attempts') IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce) THEN RAISE EXCEPTION 'Generation nonce already reserved'; END IF;
 END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_generation_attempt ON nevo_robinhood.protocol_fee_generation_attempts;
CREATE TRIGGER guard_generation_attempt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_generation_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_generation_attempt();
DROP TRIGGER IF EXISTS guard_generation_attempt_truncate ON nevo_robinhood.protocol_fee_generation_attempts;
CREATE TRIGGER guard_generation_attempt_truncate BEFORE TRUNCATE ON nevo_robinhood.protocol_fee_generation_attempts FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_generation_attempt();
-- Cross-generation wallet nonce exclusion in both directions.
CREATE OR REPLACE FUNCTION nevo_robinhood.fence_generation_nonce() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce)
 THEN RAISE EXCEPTION 'Generation nonce already reserved'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS fence_generation_nonce ON nevo_robinhood.protocol_fee_attempts;
CREATE TRIGGER fence_generation_nonce BEFORE INSERT ON nevo_robinhood.protocol_fee_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.fence_generation_nonce();
DO $guard$ BEGIN
 IF to_regclass('nevo_robinhood.privy_execution_attempts') IS NOT NULL THEN
  EXECUTE 'DROP TRIGGER IF EXISTS fence_generation_nonce ON nevo_robinhood.privy_execution_attempts';
  EXECUTE 'CREATE TRIGGER fence_generation_nonce BEFORE INSERT ON nevo_robinhood.privy_execution_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.fence_generation_nonce()';
 END IF;
END $guard$;
REVOKE ALL ON nevo_robinhood.protocol_fee_generation_attempts FROM PUBLIC;
COMMIT;
