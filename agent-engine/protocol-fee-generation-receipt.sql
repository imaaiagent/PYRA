-- Isolated successor receipt journal. No production accounting or payment.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'verion_coordination_test' THEN RAISE EXCEPTION 'Generation receipt journal is test-only'; END IF;
END $$;
SELECT pg_advisory_xact_lock(4663,8135);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_generation_hashes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_generation_attempts(job_id),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 envelope_digest text NOT NULL CHECK(envelope_digest ~ '^0x[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_generation_outcomes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_generation_hashes(job_id),
 tx_hash text NOT NULL UNIQUE REFERENCES nevo_robinhood.protocol_fee_generation_hashes(tx_hash),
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
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_generation_receipt() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.protocol_fee_generation_attempts%ROWTYPE; h nevo_robinhood.protocol_fee_generation_hashes%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Generation receipt immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO a FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=NEW.job_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Generation attempt missing'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_hashes WHERE job_id=NEW.job_id OR tx_hash=NEW.tx_hash)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.confirmed_job_payments WHERE job_id=NEW.job_id OR tx_hash=NEW.tx_hash)
 THEN RAISE EXCEPTION 'Generation receipt conflicts with legacy settlement'; END IF;
 IF TG_TABLE_NAME='protocol_fee_generation_hashes' THEN
  IF NEW.envelope_digest<>a.envelope_digest THEN RAISE EXCEPTION 'Generation hash envelope mismatch'; END IF;
 ELSE
  SELECT * INTO h FROM nevo_robinhood.protocol_fee_generation_hashes WHERE job_id=NEW.job_id;
  IF NOT FOUND OR h.tx_hash<>NEW.tx_hash OR NEW.proof_digest<>a.proof_digest
   OR NEW.actual_network_fee_wei>a.maximum_network_fee_wei
   OR (NEW.status='confirmed' AND NEW.fee_wei<>a.transaction_value_wei)
  THEN RAISE EXCEPTION 'Generation outcome mismatch'; END IF;
 END IF;
 RETURN NEW;
END; $guard$;
DO $guard$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['protocol_fee_generation_hashes','protocol_fee_generation_outcomes'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS guard_generation_receipt ON nevo_robinhood.%I',t);
  EXECUTE format('CREATE TRIGGER guard_generation_receipt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_generation_receipt()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS guard_generation_receipt_truncate ON nevo_robinhood.%I',t);
  EXECUTE format('CREATE TRIGGER guard_generation_receipt_truncate BEFORE TRUNCATE ON nevo_robinhood.%I FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_generation_receipt()',t);
  EXECUTE format('REVOKE ALL ON nevo_robinhood.%I FROM PUBLIC',t);
 END LOOP;
END $guard$;
-- Shadow projection only. Do not mix synthetic receipts into the original
-- confirmed_job_payments view, job rows, or revenue receipts.
CREATE OR REPLACE VIEW nevo_robinhood.protocol_fee_generation_accounting_review AS
 SELECT a.job_id,a.generation,h.tx_hash,o.status AS receipt_status,
 CASE WHEN o.status='confirmed' THEN 'completed' ELSE 'pending' END AS proposed_job_status,
 COALESCE(o.fee_wei,0) AS proposed_protocol_revenue_wei,
 o.actual_network_fee_wei
 FROM nevo_robinhood.protocol_fee_generation_attempts a
 LEFT JOIN nevo_robinhood.protocol_fee_generation_hashes h USING(job_id)
 LEFT JOIN nevo_robinhood.protocol_fee_generation_outcomes o USING(job_id);
REVOKE ALL ON nevo_robinhood.protocol_fee_generation_accounting_review FROM PUBLIC;
COMMIT;
