-- Opt-in migration for review/testing only; not called by production initializer.
CREATE TABLE IF NOT EXISTS nevo_robinhood.agent_aa_attempts (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.router_intents(job_id),
 sender text NOT NULL CHECK(sender ~ '^0x[0-9a-f]{40}$'),
 nonce numeric(78,0) NOT NULL CHECK(nonce>=0),
 user_op_hash text NOT NULL UNIQUE CHECK(user_op_hash ~ '^0x[0-9a-f]{64}$'),
 operation jsonb NOT NULL CHECK(jsonb_typeof(operation)='object'),
 maximum_gas_wei numeric(78,0) NOT NULL CHECK(maximum_gas_wei>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sender,nonce)
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_aa_attempt() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'AA attempt immutable'; END IF;
 PERFORM 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id AND status='reserved' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reserved router intent required'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.router_relay_attempts WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'Legacy relay exists'; END IF;
 IF NEW.operation->>'sender' IS DISTINCT FROM NEW.sender OR NEW.operation->>'signature' IS NULL THEN RAISE EXCEPTION 'Operation binding missing'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_aa_attempt ON nevo_robinhood.agent_aa_attempts;
CREATE TRIGGER guard_aa_attempt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.agent_aa_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_aa_attempt();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_relay_aa_overlap() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id AND status='reserved' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reserved router intent required'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'AA attempt exists'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_relay_aa_overlap ON nevo_robinhood.router_relay_attempts;
CREATE TRIGGER guard_relay_aa_overlap BEFORE INSERT ON nevo_robinhood.router_relay_attempts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_relay_aa_overlap();
