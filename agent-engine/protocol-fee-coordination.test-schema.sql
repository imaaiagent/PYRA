-- Review candidate, disposable test DB only. Do not apply to production.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'verion_coordination_test' THEN
  RAISE EXCEPTION 'Coordination schema is test-only';
 END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS nevo_robinhood;
CREATE TABLE nevo_robinhood.protocol_fee_coordination_events (
 job_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision > 0),
 event_id text NOT NULL CHECK (event_id ~ '^0x[0-9a-f]{64}$'),
 event jsonb NOT NULL CHECK (jsonb_typeof(event) = 'object'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(job_id, revision),
 UNIQUE(event_id),
 CHECK ((event->>'eventId') IS NOT NULL AND event->>'eventId'=event_id),
 CHECK ((event#>>'{scope,jobId}') IS NOT NULL AND event#>>'{scope,jobId}'=job_id::text)
);
CREATE FUNCTION nevo_robinhood.deny_coordination_history_change()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 RAISE EXCEPTION 'Coordination history is append-only';
END $$;
CREATE TRIGGER immutable_coordination_events
BEFORE UPDATE OR DELETE OR TRUNCATE ON nevo_robinhood.protocol_fee_coordination_events
FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.deny_coordination_history_change();
-- Payloads are immutable fixture artifacts, never signer credentials.
CREATE TABLE nevo_robinhood.protocol_fee_coordination_payloads (
 job_id uuid NOT NULL,
 proof_digest text NOT NULL CHECK (proof_digest ~ '^0x[0-9a-f]{64}$'),
 voucher_digest text NOT NULL CHECK (voucher_digest ~ '^0x[0-9a-f]{64}$'),
 kind text NOT NULL CHECK (kind IN ('authorization','voucher')),
 body jsonb NOT NULL CHECK (jsonb_typeof(body)='object'),
 body_digest text NOT NULL CHECK (body_digest ~ '^0x[0-9a-f]{64}$'),
 PRIMARY KEY(job_id,proof_digest,kind)
);
CREATE TRIGGER immutable_coordination_payloads
BEFORE UPDATE OR DELETE OR TRUNCATE ON nevo_robinhood.protocol_fee_coordination_payloads
FOR EACH STATEMENT EXECUTE FUNCTION nevo_robinhood.deny_coordination_history_change();
COMMIT;
