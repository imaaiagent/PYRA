-- Review-only migration. Apply after agent-aa-attempts.sql in isolated test DB.
CREATE TABLE IF NOT EXISTS nevo_robinhood.agent_aa_outcomes (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.agent_aa_attempts(job_id),
 user_op_hash text NOT NULL UNIQUE CHECK(user_op_hash ~ '^0x[0-9a-f]{64}$'),
 tx_hash text NOT NULL CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 block_number bigint NOT NULL CHECK(block_number>0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 status text NOT NULL CHECK(status IN ('confirmed','execution_failed')),
 actual_gas_wei numeric(78,0) NOT NULL CHECK(actual_gas_wei>=0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_aa_outcome() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE a nevo_robinhood.agent_aa_attempts%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'AA outcome immutable'; END IF;
 SELECT * INTO a FROM nevo_robinhood.agent_aa_attempts WHERE job_id=NEW.job_id;
 IF NOT FOUND OR a.user_op_hash<>NEW.user_op_hash OR NEW.actual_gas_wei>a.maximum_gas_wei THEN RAISE EXCEPTION 'AA outcome binding mismatch'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_aa_outcome ON nevo_robinhood.agent_aa_outcomes;
CREATE TRIGGER guard_aa_outcome BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.agent_aa_outcomes FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_aa_outcome();
