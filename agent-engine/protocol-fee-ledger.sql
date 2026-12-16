-- Additive, candidate revenue accounting only. Does not grant settlement authority.
-- A verified fee is attached to exactly one already-confirmed job payment.
CREATE TABLE IF NOT EXISTS nevo_robinhood.protocol_fee_receipt_links (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 chain_id integer NOT NULL CHECK(chain_id=4663),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 event_index integer NOT NULL CHECK(event_index>=0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 route_address text NOT NULL CHECK(route_address ~ '^0x[0-9a-f]{40}$'),
 route_code_hash text NOT NULL CHECK(route_code_hash ~ '^0x[0-9a-f]{64}$'),
 fee_payer_address text NOT NULL CHECK(fee_payer_address ~ '^0x[0-9a-f]{40}$'),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>=500),
 fee_wei numeric(78,0) NOT NULL CHECK(fee_wei>0 AND fee_wei=trunc(reward_wei/500)),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(chain_id,tx_hash,event_index) REFERENCES nevo_robinhood.revenue_receipts(chain_id,tx_hash,event_index)
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_protocol_fee_receipt_link() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Protocol fee receipt link immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 PERFORM 1 FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.jobs j WHERE j.id=NEW.job_id AND j.status='completed' AND j.reward_wei=NEW.reward_wei)
 OR (SELECT count(*) FROM nevo_robinhood.confirmed_job_payments p WHERE p.job_id=NEW.job_id)<>1
 OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.confirmed_job_payments p WHERE p.job_id=NEW.job_id AND p.tx_hash=NEW.tx_hash)
 OR NOT EXISTS(SELECT 1 FROM nevo_robinhood.revenue_receipts r WHERE r.chain_id=NEW.chain_id AND r.tx_hash=NEW.tx_hash AND r.event_index=NEW.event_index AND r.source='platform_fee' AND r.treasury_address='0x5ebc4d1fb9df0018174acda8ce61fb5102227644' AND r.amount_wei=NEW.fee_wei)
 THEN RAISE EXCEPTION 'Protocol fee receipt binding mismatch'; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_protocol_fee_receipt_link ON nevo_robinhood.protocol_fee_receipt_links;
CREATE TRIGGER guard_protocol_fee_receipt_link BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.protocol_fee_receipt_links FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_protocol_fee_receipt_link();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_linked_protocol_revenue_receipt() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.protocol_fee_receipt_links l WHERE l.chain_id=OLD.chain_id AND l.tx_hash=OLD.tx_hash AND l.event_index=OLD.event_index)
 THEN RAISE EXCEPTION 'Verified protocol revenue receipt immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END; $guard$;
DROP TRIGGER IF EXISTS guard_linked_protocol_revenue_receipt ON nevo_robinhood.revenue_receipts;
CREATE TRIGGER guard_linked_protocol_revenue_receipt BEFORE UPDATE OR DELETE ON nevo_robinhood.revenue_receipts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_linked_protocol_revenue_receipt();
