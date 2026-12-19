-- Review-only accounting schema. Apply only after the fee execution journal and
-- fee ledger schemas in isolated tests. No signing, broadcast, or retry.
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_outcomes(
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.protocol_fee_hashes(job_id),
 tx_hash text NOT NULL UNIQUE REFERENCES nevo_robinhood.protocol_fee_hashes(tx_hash),
 status text NOT NULL CHECK(status IN ('confirmed','reverted')),
 block_number bigint NOT NULL CHECK(block_number>0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 actual_network_fee_wei numeric(78,0) NOT NULL CHECK(actual_network_fee_wei>=0),
 fee_wei numeric(78,0) NOT NULL CHECK(fee_wei>=0),
 event_index integer CHECK(event_index>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((status='confirmed' AND fee_wei>0 AND event_index IS NOT NULL) OR (status='reverted' AND fee_wei=0 AND event_index IS NULL))
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_outcome() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.protocol_fee_attempts%ROWTYPE; r nevo_robinhood.protocol_fee_reservations%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Fee outcome immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id AND status='pending' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Fee outcome job not pending'; END IF;
 SELECT * INTO a FROM nevo_robinhood.protocol_fee_attempts WHERE job_id=NEW.job_id;
 SELECT * INTO r FROM nevo_robinhood.protocol_fee_reservations WHERE job_id=NEW.job_id;
 IF a.job_id IS NULL OR r.job_id IS NULL OR NEW.actual_network_fee_wei>a.maximum_network_fee_wei OR NEW.actual_network_fee_wei>r.max_gas_wei
 OR (NEW.status='confirmed' AND NEW.fee_wei<>r.fee_wei)
 OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_hashes h WHERE h.job_id=NEW.job_id AND h.tx_hash=NEW.tx_hash)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.confirmed_job_payments p WHERE p.job_id=NEW.job_id OR p.tx_hash=NEW.tx_hash)
 THEN RAISE EXCEPTION 'Fee outcome journal mismatch'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_protocol_fee_outcome ON nevo_robinhood.protocol_fee_outcomes;
CREATE TRIGGER guard_protocol_fee_outcome BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_outcomes FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_outcome();
-- Preserve the standard ledger branches. Called only when this optional
-- accounting schema is installed. No fee row appears until job completion.
CREATE OR REPLACE FUNCTION nevo_robinhood.refresh_protocol_fee_payment_view() RETURNS void LANGUAGE plpgsql AS $view$
DECLARE stmt text;
BEGIN
 stmt:=$sql$CREATE OR REPLACE VIEW nevo_robinhood.confirmed_job_payments AS
 SELECT job_id,tx_hash,created_at FROM nevo_robinhood.payment_intents WHERE status='confirmed'
 UNION ALL
 SELECT a.job_id,a.tx_hash,a.created_at FROM nevo_robinhood.local_settlement_attempts a WHERE a.state='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=a.job_id OR p.tx_hash=a.tx_hash)
 UNION ALL
 SELECT r.job_id,r.tx_hash,r.created_at FROM nevo_robinhood.router_intents r WHERE r.status='confirmed' AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=r.job_id OR p.tx_hash=r.tx_hash) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=r.job_id OR a.tx_hash=r.tx_hash)$sql$;
 IF to_regclass('nevo_robinhood.privy_execution_receipts') IS NOT NULL THEN
 stmt:=stmt||$sql$
 UNION ALL SELECT r.job_id,r.tx_hash,r.created_at FROM nevo_robinhood.privy_execution_receipts r JOIN nevo_robinhood.jobs j ON j.id=r.job_id
 WHERE r.status='settlement_receipt_observed' AND j.status='completed'
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=r.job_id OR p.tx_hash=r.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=r.job_id OR a.tx_hash=r.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents i WHERE i.job_id=r.job_id OR i.tx_hash=r.tx_hash)$sql$;
 END IF;
 stmt:=stmt||$sql$
 UNION ALL SELECT o.job_id,o.tx_hash,o.created_at FROM nevo_robinhood.protocol_fee_outcomes o JOIN nevo_robinhood.jobs j ON j.id=o.job_id
 WHERE o.status='confirmed' AND j.status='completed'
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts a WHERE a.job_id=o.job_id OR a.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents i WHERE i.job_id=o.job_id OR i.tx_hash=o.tx_hash)$sql$;
 IF to_regclass('nevo_robinhood.privy_execution_receipts') IS NOT NULL THEN
 stmt:=stmt||$sql$ AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_receipts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)$sql$;
 END IF;
 IF to_regclass('nevo_robinhood.protocol_fee_generation_outcomes') IS NOT NULL THEN
 stmt:=stmt||$sql$
 UNION ALL SELECT o.job_id,o.tx_hash,o.created_at FROM nevo_robinhood.protocol_fee_generation_outcomes o JOIN nevo_robinhood.jobs j ON j.id=o.job_id
 JOIN nevo_robinhood.protocol_fee_generation_cutovers c ON c.job_id=o.job_id AND c.successor_proof_digest=o.proof_digest
 WHERE o.status='confirmed' AND j.status='completed'
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)$sql$;
 IF to_regclass('nevo_robinhood.privy_execution_receipts') IS NOT NULL THEN
 stmt:=stmt||$sql$ AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_receipts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)$sql$;
 END IF;
 END IF;
 IF current_database()='verion_coordination_test' AND to_regclass('nevo_robinhood.protocol_fee_versioned_outcomes') IS NOT NULL THEN
 stmt:=stmt||$sql$
 UNION ALL SELECT o.job_id,o.tx_hash,o.created_at FROM nevo_robinhood.protocol_fee_versioned_outcomes o JOIN nevo_robinhood.jobs j ON j.id=o.job_id
 JOIN nevo_robinhood.protocol_fee_versioned_attempts a ON a.job_id=o.job_id AND a.generation=o.generation AND a.proof_digest=o.proof_digest
 JOIN nevo_robinhood.protocol_fee_current_authorization c ON c.job_id=o.job_id AND c.generation=o.generation AND c.proof_digest=o.proof_digest
 WHERE o.status='confirmed' AND j.status='completed'
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.payment_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.local_settlement_attempts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_intents p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)
 AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_generation_outcomes p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)$sql$;
 IF to_regclass('nevo_robinhood.privy_execution_receipts') IS NOT NULL THEN
 stmt:=stmt||$sql$ AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.privy_execution_receipts p WHERE p.job_id=o.job_id OR p.tx_hash=o.tx_hash)$sql$;
 END IF;
 END IF;
 EXECUTE stmt;
END; $view$;
SELECT nevo_robinhood.refresh_protocol_fee_payment_view();
