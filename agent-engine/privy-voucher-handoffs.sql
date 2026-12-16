-- Additive encrypted verifier-to-payment-worker handoff. No plaintext voucher.
CREATE TABLE IF NOT EXISTS nevo_robinhood.privy_voucher_handoffs(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.privy_voucher_reservations(job_id),
 proof_digest text NOT NULL UNIQUE REFERENCES nevo_robinhood.privy_production_consents(proof_digest),
 voucher_digest text NOT NULL UNIQUE CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 key_digest text NOT NULL CHECK(key_digest ~ '^0x[0-9a-f]{64}$'),
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext)=384),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_voucher_handoff() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy handoff immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_voucher_reservations r JOIN nevo_robinhood.jobs j ON j.id=r.job_id WHERE r.job_id=NEW.job_id AND r.proof_digest=NEW.proof_digest AND r.voucher_digest=NEW.voucher_digest AND j.status='pending')
 OR EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_attempts WHERE job_id=NEW.job_id)
 THEN RAISE EXCEPTION 'Privy handoff reservation mismatch'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_voucher_handoff ON nevo_robinhood.privy_voucher_handoffs;
CREATE TRIGGER guard_privy_voucher_handoff BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.privy_voucher_handoffs FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_voucher_handoff();
