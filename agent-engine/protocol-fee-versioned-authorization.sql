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
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','protocol_fee_generation_attempts','protocol_fee_generation_hashes','protocol_fee_generation_outcomes','protocol_fee_versioned_attempts','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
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
-- Append-only encrypted handoffs. A prior voucher is history, not an
-- executable authorization; the current version must match on every write.
CREATE TABLE nevo_robinhood.protocol_fee_versioned_vouchers(
 job_id uuid NOT NULL,
 generation integer NOT NULL,
 proof_digest text NOT NULL CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 key_digest text NOT NULL CHECK(key_digest ~ '^0x[0-9a-f]{64}$'),
 packet jsonb NOT NULL CHECK(jsonb_typeof(packet)='object'),
 issued_at bigint NOT NULL CHECK(issued_at>0),
 PRIMARY KEY(job_id,generation),
 FOREIGN KEY(job_id,generation) REFERENCES nevo_robinhood.protocol_fee_authorization_versions(job_id,generation)
);
-- One attempt for the entire job, not one per version. A durable attempt
-- is terminal for renewal until a separate reconciliation release.
CREATE TABLE nevo_robinhood.protocol_fee_versioned_attempts(
 job_id uuid PRIMARY KEY,
 generation integer NOT NULL,
 proof_digest text NOT NULL CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 envelope_digest text NOT NULL UNIQUE CHECK(envelope_digest ~ '^0x[0-9a-f]{64}$'),
 gas_wallet text NOT NULL CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 nonce bigint NOT NULL CHECK(nonce=0),
 maximum_network_fee_wei numeric(78,0) NOT NULL CHECK(maximum_network_fee_wei>0),
 transaction_value_wei numeric(78,0) NOT NULL CHECK(transaction_value_wei>0),
 prepared_at bigint NOT NULL CHECK(prepared_at>0),
 UNIQUE(gas_wallet,nonce),
 FOREIGN KEY(job_id,generation) REFERENCES nevo_robinhood.protocol_fee_versioned_vouchers(job_id,generation)
);
CREATE FUNCTION nevo_robinhood.guard_versioned_dispatch() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a record; r nevo_robinhood.protocol_fee_reservations%ROWTYPE; v nevo_robinhood.protocol_fee_versioned_vouchers%ROWTYPE; t text; conflict boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Versioned dispatch journal immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' AND approval_signature IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Versioned dispatch job not pending'; END IF;
 SELECT * INTO a FROM nevo_robinhood.protocol_fee_current_authorization WHERE job_id=NEW.job_id;
 IF NOT FOUND OR a.generation<>NEW.generation OR a.proof_digest<>NEW.proof_digest OR a.voucher_digest<>NEW.voucher_digest
 THEN RAISE EXCEPTION 'Versioned dispatch not current'; END IF;
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_hashes','protocol_fee_outcomes','protocol_fee_receipt_links','confirmed_job_payments','protocol_fee_generation_attempts','protocol_fee_generation_hashes','protocol_fee_generation_outcomes','protocol_fee_versioned_attempts','router_intents','payment_intents','local_settlement_attempts','native_settlement_reservations','settlement_reservations','external_job_proposals','privy_production_consents','privy_voucher_reservations','privy_execution_attempts','standard_job_consents','agent_aa_attempts','privy_voucher_handoffs','privy_execution_hashes','privy_execution_receipts','router_relay_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NULL THEN
   IF t LIKE 'protocol_fee_%' OR t='confirmed_job_payments' THEN RAISE EXCEPTION 'Missing settlement journal'; END IF;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM nevo_robinhood.%I WHERE job_id=$1)',t) INTO conflict USING NEW.job_id;
   IF conflict THEN RAISE EXCEPTION 'Versioned dispatch requires reconciliation'; END IF;
  END IF;
 END LOOP;
 IF TG_TABLE_NAME='protocol_fee_versioned_vouchers' THEN
  IF NEW.issued_at<a.verified_at OR a.deadline-NEW.issued_at<=60
  OR NEW.packet->>'version' IS DISTINCT FROM '1'
  OR NEW.packet->>'jobId' IS DISTINCT FROM NEW.job_id::text
  OR NEW.packet->>'proofDigest' IS DISTINCT FROM NEW.proof_digest
  OR NEW.packet->>'voucherDigest' IS DISTINCT FROM NEW.voucher_digest
  OR NEW.packet->>'keyDigest' IS DISTINCT FROM NEW.key_digest
  OR length(NEW.packet->>'ciphertext') IS DISTINCT FROM 512
  OR NOT COALESCE((NEW.packet->>'ciphertext') ~ '^[A-Za-z0-9+/]+$',false)
  OR (NEW.packet-ARRAY['version','jobId','proofDigest','voucherDigest','keyDigest','ciphertext'])<>'{}'::jsonb
  THEN RAISE EXCEPTION 'Versioned voucher mismatch'; END IF;
 ELSE
  SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
  SELECT * INTO v FROM nevo_robinhood.protocol_fee_versioned_vouchers WHERE job_id=NEW.job_id AND generation=NEW.generation;
  IF r.job_id IS NULL OR v.job_id IS NULL OR v.proof_digest<>NEW.proof_digest OR v.voucher_digest<>NEW.voucher_digest
  OR NEW.prepared_at<v.issued_at OR a.deadline-NEW.prepared_at<=35 OR r.gas_wallet<>NEW.gas_wallet
  OR NEW.transaction_value_wei<>r.fee_wei OR NEW.maximum_network_fee_wei>r.max_gas_wei
  OR r.reward_wei+NEW.transaction_value_wei+NEW.maximum_network_fee_wei>r.max_total_wei
  THEN RAISE EXCEPTION 'Versioned attempt mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce)
  OR EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce)
  THEN RAISE EXCEPTION 'Versioned nonce already reserved'; END IF;
  IF to_regclass('nevo_robinhood.privy_execution_attempts') IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce)
   THEN RAISE EXCEPTION 'Versioned nonce already reserved'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END; $guard$;
DO $guard$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['protocol_fee_versioned_vouchers','protocol_fee_versioned_attempts'] LOOP
  EXECUTE format('CREATE TRIGGER guard_versioned_dispatch BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_versioned_dispatch()',t);
  EXECUTE format('CREATE TRIGGER guard_versioned_dispatch_truncate BEFORE TRUNCATE ON nevo_robinhood.%I FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_versioned_dispatch()',t);
  EXECUTE format('ALTER TABLE nevo_robinhood.%I ENABLE ALWAYS TRIGGER guard_versioned_dispatch',t);
  EXECUTE format('ALTER TABLE nevo_robinhood.%I ENABLE ALWAYS TRIGGER guard_versioned_dispatch_truncate',t);
  EXECUTE format('REVOKE ALL ON nevo_robinhood.%I FROM PUBLIC',t);
 END LOOP;
END $guard$;
CREATE FUNCTION nevo_robinhood.fence_versioned_nonce() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE gas_wallet=NEW.gas_wallet AND nonce=NEW.nonce)
 THEN RAISE EXCEPTION 'Versioned nonce already reserved'; END IF;
 RETURN NEW;
END; $guard$;
DO $guard$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['protocol_fee_attempts','protocol_fee_generation_attempts','privy_execution_attempts'] LOOP
  IF to_regclass('nevo_robinhood.'||t) IS NOT NULL THEN
   EXECUTE format('CREATE TRIGGER a02_fence_versioned_nonce BEFORE INSERT ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.fence_versioned_nonce()',t);
   EXECUTE format('ALTER TABLE nevo_robinhood.%I ENABLE ALWAYS TRIGGER a02_fence_versioned_nonce',t);
  END IF;
 END LOOP;
END $guard$;
CREATE TABLE nevo_robinhood.protocol_fee_versioned_hashes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_versioned_attempts(job_id),
 generation integer NOT NULL CHECK(generation>=3),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 envelope_digest text NOT NULL CHECK(envelope_digest ~ '^0x[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE nevo_robinhood.protocol_fee_versioned_outcomes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_versioned_hashes(job_id),
 generation integer NOT NULL CHECK(generation>=3),
 tx_hash text NOT NULL UNIQUE REFERENCES nevo_robinhood.protocol_fee_versioned_hashes(tx_hash),
 proof_digest text NOT NULL CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 status text NOT NULL CHECK(status IN ('confirmed','reverted')),
 block_number bigint NOT NULL CHECK(block_number>0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 actual_network_fee_wei numeric(78,0) NOT NULL CHECK(actual_network_fee_wei>=0),
 fee_wei numeric(78,0) NOT NULL CHECK(fee_wei>=0),
 event_index integer CHECK(event_index>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((status='confirmed' AND fee_wei>0 AND event_index IS NOT NULL) OR (status='reverted' AND fee_wei=0 AND event_index IS NULL))
);
CREATE FUNCTION nevo_robinhood.guard_versioned_receipt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.protocol_fee_versioned_attempts%ROWTYPE; h nevo_robinhood.protocol_fee_versioned_hashes%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Versioned receipt immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Versioned receipt job not pending'; END IF;
 SELECT * INTO a FROM nevo_robinhood.protocol_fee_versioned_attempts WHERE job_id=NEW.job_id;
 IF NOT FOUND OR a.generation<>NEW.generation THEN RAISE EXCEPTION 'Versioned receipt attempt mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=NEW.job_id OR tx_hash=NEW.tx_hash)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_hashes WHERE job_id=NEW.job_id OR tx_hash=NEW.tx_hash)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.confirmed_job_payments WHERE job_id=NEW.job_id OR tx_hash=NEW.tx_hash)
 THEN RAISE EXCEPTION 'Versioned receipt conflicts with prior settlement'; END IF;
 IF TG_TABLE_NAME='protocol_fee_versioned_hashes' THEN
  IF NEW.envelope_digest<>a.envelope_digest THEN RAISE EXCEPTION 'Versioned hash envelope mismatch'; END IF;
 ELSE
  SELECT * INTO h FROM nevo_robinhood.protocol_fee_versioned_hashes WHERE job_id=NEW.job_id;
  IF NOT FOUND OR h.tx_hash<>NEW.tx_hash OR h.generation<>NEW.generation OR NEW.proof_digest<>a.proof_digest
  OR NEW.actual_network_fee_wei>a.maximum_network_fee_wei
  OR (NEW.status='confirmed' AND NEW.fee_wei<>a.transaction_value_wei)
  THEN RAISE EXCEPTION 'Versioned outcome mismatch'; END IF;
 END IF;
 RETURN NEW;
END; $guard$;
DO $guard$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['protocol_fee_versioned_hashes','protocol_fee_versioned_outcomes'] LOOP
  EXECUTE format('CREATE TRIGGER guard_versioned_receipt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_versioned_receipt()',t);
  EXECUTE format('CREATE TRIGGER guard_versioned_receipt_truncate BEFORE TRUNCATE ON nevo_robinhood.%I FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_versioned_receipt()',t);
  EXECUTE format('ALTER TABLE nevo_robinhood.%I ENABLE ALWAYS TRIGGER guard_versioned_receipt',t);
  EXECUTE format('ALTER TABLE nevo_robinhood.%I ENABLE ALWAYS TRIGGER guard_versioned_receipt_truncate',t);
  EXECUTE format('REVOKE ALL ON nevo_robinhood.%I FROM PUBLIC',t);
 END LOOP;
END $guard$;
COMMIT;
