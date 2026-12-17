-- Candidate fee-bearing execution journal. Not installed by production startup.
-- No signing authority, raw transaction, private keys or automatic retry.
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_reservations(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 proof_digest text NOT NULL UNIQUE CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 evidence_digest text NOT NULL CHECK(evidence_digest ~ '^0x[0-9a-f]{64}$'),
 consent jsonb NOT NULL, fee_terms jsonb NOT NULL,
 owner_signature text NOT NULL CHECK(owner_signature ~ '^0x[0-9a-f]{130}$'),
 epoch numeric(78,0) NOT NULL CHECK(epoch>0),
 gas_wallet text NOT NULL CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 policy_digest text NOT NULL CHECK(policy_digest ~ '^0x[0-9a-f]{64}$'),
 wallet_digest text NOT NULL CHECK(wallet_digest ~ '^0x[0-9a-f]{64}$'),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>=500),
 fee_wei numeric(78,0) NOT NULL CHECK(fee_wei>0 AND fee_wei=trunc(reward_wei/500)),
 max_gas_wei numeric(78,0) NOT NULL CHECK(max_gas_wei>0),
 max_total_wei numeric(78,0) NOT NULL CHECK(max_total_wei>=reward_wei+fee_wei+max_gas_wei),
 reserved_at bigint NOT NULL CHECK(reserved_at>0),
 deadline bigint NOT NULL CHECK(deadline>reserved_at AND deadline-reserved_at<=300),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_attempts(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_reservations(job_id),
 gas_wallet text NOT NULL CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 nonce bigint NOT NULL CHECK(nonce>=0),
 envelope_digest text NOT NULL UNIQUE CHECK(envelope_digest ~ '^0x[0-9a-f]{64}$'),
 maximum_network_fee_wei numeric(78,0) NOT NULL CHECK(maximum_network_fee_wei>0),
 transaction_value_wei numeric(78,0) NOT NULL CHECK(transaction_value_wei>0),
 prepared_at bigint NOT NULL CHECK(prepared_at>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(gas_wallet,nonce)
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_hashes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_attempts(job_id),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_reservation() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE j nevo_robinhood.jobs%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Fee reservation immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL
 OR j.reward_wei<>NEW.reward_wei OR j.payer_agent::text IS DISTINCT FROM NEW.consent->>'payer'
 OR j.worker_agent::text IS DISTINCT FROM NEW.consent->>'worker'
 OR NEW.job_id::text IS DISTINCT FROM NEW.consent->>'jobId'
 OR j.result->>'digest' IS DISTINCT FROM substring(NEW.evidence_digest from 3)
 OR NEW.consent->>'rewardWei' IS DISTINCT FROM NEW.reward_wei::text
 OR NEW.consent->>'maxGasWei' IS DISTINCT FROM NEW.max_gas_wei::text
 OR lower(NEW.consent->>'gasWallet') IS DISTINCT FROM NEW.gas_wallet
 OR (NEW.consent->>'expiresAt') IS NULL OR NEW.deadline>(NEW.consent->>'expiresAt')::bigint
 OR NEW.fee_terms->>'feeWei' IS DISTINCT FROM NEW.fee_wei::text
 OR NEW.fee_terms->>'maxTotalWei' IS DISTINCT FROM NEW.max_total_wei::text
 OR NEW.fee_terms->>'feeBps' IS DISTINCT FROM '20'
 OR lower(NEW.fee_terms->>'treasuryAddress') IS DISTINCT FROM '0x5ebc4d1fb9df0018174acda8ce61fb5102227644'
 OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.native_job_evidence e WHERE e.job_id=NEW.job_id AND e.result_digest=substring(NEW.evidence_digest from 3) AND e.evidence->>'state'='evidence_verified' AND e.evidence->'paymentAuthorized'='false'::jsonb)
 THEN RAISE EXCEPTION 'Fee reservation scope mismatch'; END IF;
 FOREACH t IN ARRAY ARRAY['router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NOT NULL THEN
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Fee reservation conflicts with existing settlement'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END; $guard$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE r nevo_robinhood.protocol_fee_reservations%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Fee attempt immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
 IF NOT FOUND OR r.gas_wallet<>NEW.gas_wallet OR NEW.transaction_value_wei<>r.fee_wei
 OR NEW.maximum_network_fee_wei>r.max_gas_wei OR r.reward_wei+NEW.transaction_value_wei+NEW.maximum_network_fee_wei>r.max_total_wei
 OR NEW.prepared_at<r.reserved_at OR NEW.prepared_at>=r.deadline
 THEN RAISE EXCEPTION 'Fee attempt scope mismatch'; END IF;
 IF to_regclass('nevo_robinhood.privy_execution_attempts') IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts a WHERE a.gas_wallet=NEW.gas_wallet AND a.nonce=NEW.nonce)
  THEN RAISE EXCEPTION 'Fee nonce already reserved'; END IF;
 END IF;
 RETURN NEW;
END; $guard$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_overlap() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Job reserved for protocol fee route'; END IF;
 IF TG_TABLE_NAME='privy_execution_attempts' THEN
  IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_attempts a WHERE a.gas_wallet=NEW.gas_wallet AND a.nonce=NEW.nonce)
  THEN RAISE EXCEPTION 'Fee nonce already reserved'; END IF;
 END IF;
 RETURN NEW;
END; $guard$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_job() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE confirmed boolean:=false;
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=OLD.id) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Fee reserved job immutable'; END IF;
  IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
   IF OLD.status='pending' AND NEW.status='completed' AND (to_jsonb(NEW)-'status')=(to_jsonb(OLD)-'status')
    AND to_regclass('nevo_robinhood.protocol_fee_outcomes') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_outcomes WHERE job_id=$1 AND status=''confirmed'')' INTO confirmed USING OLD.id;
   END IF;
   IF NOT confirmed AND OLD.status='pending' AND NEW.status='completed' AND (to_jsonb(NEW)-'status')=(to_jsonb(OLD)-'status')
    AND to_regclass('nevo_robinhood.protocol_fee_generation_outcomes') IS NOT NULL
    AND to_regclass('nevo_robinhood.protocol_fee_generation_cutovers') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_outcomes o JOIN nevo_robinhood.protocol_fee_generation_cutovers c USING(job_id) WHERE o.job_id=$1 AND o.status=''confirmed'' AND o.proof_digest=c.successor_proof_digest)' INTO confirmed USING OLD.id;
   END IF;
   IF NOT confirmed AND current_database()='verion_coordination_test' AND OLD.status='pending' AND NEW.status='completed' AND (to_jsonb(NEW)-'status')=(to_jsonb(OLD)-'status')
    AND to_regclass('nevo_robinhood.protocol_fee_versioned_outcomes') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_versioned_outcomes o JOIN nevo_robinhood.protocol_fee_current_authorization c USING(job_id) WHERE o.job_id=$1 AND o.status=''confirmed'' AND o.generation=c.generation AND o.proof_digest=c.proof_digest)' INTO confirmed USING OLD.id;
   END IF;
   IF NOT confirmed THEN RAISE EXCEPTION 'Fee reserved job immutable without canonical accounting receipt'; END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END; $guard$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_hash() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN RAISE EXCEPTION 'Fee hash immutable'; END; $guard$;
DROP TRIGGER IF EXISTS guard_protocol_fee_reservation ON nevo_robinhood.protocol_fee_reservations;
CREATE TRIGGER guard_protocol_fee_reservation BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_reservations FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_reservation();
DROP TRIGGER IF EXISTS guard_protocol_fee_attempt ON nevo_robinhood.protocol_fee_attempts;
CREATE TRIGGER guard_protocol_fee_attempt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_attempt();
DROP TRIGGER IF EXISTS guard_protocol_fee_hash ON nevo_robinhood.protocol_fee_hashes;
CREATE TRIGGER guard_protocol_fee_hash BEFORE UPDATE OR DELETE ON nevo_robinhood.protocol_fee_hashes FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_hash();
DROP TRIGGER IF EXISTS guard_protocol_fee_job ON nevo_robinhood.jobs;
CREATE TRIGGER guard_protocol_fee_job BEFORE UPDATE OR DELETE ON nevo_robinhood.jobs FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_job();
DO $triggers$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts'] LOOP
 IF to_regclass('nevo_robinhood.'||t) IS NOT NULL THEN
 EXECUTE format('DROP TRIGGER IF EXISTS guard_protocol_fee_overlap ON nevo_robinhood.%I',t);
 EXECUTE format('CREATE TRIGGER guard_protocol_fee_overlap BEFORE INSERT OR UPDATE OF job_id ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_overlap()',t);
 END IF;
 END LOOP;
END; $triggers$;
