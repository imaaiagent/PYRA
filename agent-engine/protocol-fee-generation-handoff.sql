-- Isolated encrypted verifier-to-payment handoff. No live signing authority.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'verion_coordination_test' THEN RAISE EXCEPTION 'Generation handoff is test-only'; END IF;
END $$;
SELECT pg_advisory_xact_lock(4663,8135);
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_generation_vouchers(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_generation_authorizations(job_id),
 proof_digest text NOT NULL CHECK(proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 key_digest text NOT NULL CHECK(key_digest ~ '^0x[0-9a-f]{64}$'),
 packet jsonb NOT NULL CHECK(jsonb_typeof(packet)='object'),
 issued_at bigint NOT NULL CHECK(issued_at>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_generation_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.protocol_fee_generation_authorizations%ROWTYPE; p nevo_robinhood.protocol_fee_successor_proposals%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Generation voucher immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 SELECT * INTO a FROM nevo_robinhood.protocol_fee_generation_authorizations WHERE job_id=NEW.job_id;
 SELECT * INTO p FROM nevo_robinhood.protocol_fee_successor_proposals WHERE job_id=NEW.job_id;
 IF a.job_id IS NULL OR p.job_id IS NULL OR a.proof_digest<>NEW.proof_digest OR a.voucher_digest<>NEW.voucher_digest
 OR NEW.issued_at<a.verified_at OR p.deadline-NEW.issued_at<=60
 OR NEW.packet->>'version' IS DISTINCT FROM '1'
 OR NEW.packet->>'jobId' IS DISTINCT FROM NEW.job_id::text
 OR NEW.packet->>'proofDigest' IS DISTINCT FROM NEW.proof_digest
 OR NEW.packet->>'voucherDigest' IS DISTINCT FROM NEW.voucher_digest
 OR NEW.packet->>'keyDigest' IS DISTINCT FROM NEW.key_digest
 OR length(NEW.packet->>'ciphertext') IS DISTINCT FROM 512
 OR NOT COALESCE((NEW.packet->>'ciphertext') ~ '^[A-Za-z0-9+/]+$',false)
 OR (NEW.packet-ARRAY['version','jobId','proofDigest','voucherDigest','keyDigest','ciphertext'])<>'{}'::jsonb
 OR EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_attempts WHERE job_id=NEW.job_id)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Generation voucher scope mismatch'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_generation_voucher ON nevo_robinhood.protocol_fee_generation_vouchers;
CREATE TRIGGER guard_generation_voucher BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_generation_vouchers FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_generation_voucher();
DROP TRIGGER IF EXISTS guard_generation_voucher_truncate ON nevo_robinhood.protocol_fee_generation_vouchers;
CREATE TRIGGER guard_generation_voucher_truncate BEFORE TRUNCATE ON nevo_robinhood.protocol_fee_generation_vouchers FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.guard_generation_voucher();
REVOKE ALL ON nevo_robinhood.protocol_fee_generation_vouchers FROM PUBLIC;
-- Once handoff is installed, the attempt path must have a matching voucher.
CREATE OR REPLACE FUNCTION nevo_robinhood.require_generation_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_vouchers v WHERE v.job_id=NEW.job_id AND v.proof_digest=NEW.proof_digest AND v.voucher_digest=NEW.voucher_digest AND v.issued_at<=NEW.prepared_at)
 THEN RAISE EXCEPTION 'Generation attempt requires journaled voucher'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS require_generation_voucher ON nevo_robinhood.protocol_fee_generation_attempts;
CREATE TRIGGER require_generation_voucher BEFORE INSERT ON nevo_robinhood.protocol_fee_generation_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.require_generation_voucher();
COMMIT;
