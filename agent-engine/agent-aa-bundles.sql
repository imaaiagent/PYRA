-- Opt-in isolated migration. Apply after agent-aa-outcomes.sql.
-- Transaction identity is unique for direct relay; each AA operation has its own identity.
ALTER TABLE nevo_robinhood.router_intents ADD COLUMN IF NOT EXISTS aa_user_op_hash text;
DO $migration$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='nevo_robinhood.router_intents'::regclass AND conname='router_aa_identity_check') THEN
  ALTER TABLE nevo_robinhood.router_intents ADD CONSTRAINT router_aa_identity_check CHECK(aa_user_op_hash IS NULL OR (aa_user_op_hash ~ '^0x[0-9a-f]{64}$' AND status='confirmed' AND gas_bounty_wei IS NOT NULL AND gas_bounty_wei=0));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='nevo_robinhood.router_intents'::regclass AND conname='router_aa_identity_fk') THEN
  ALTER TABLE nevo_robinhood.router_intents ADD CONSTRAINT router_aa_identity_fk FOREIGN KEY(aa_user_op_hash) REFERENCES nevo_robinhood.agent_aa_attempts(user_op_hash);
 END IF;
END $migration$;
CREATE UNIQUE INDEX IF NOT EXISTS router_direct_tx_unique ON nevo_robinhood.router_intents(tx_hash) WHERE aa_user_op_hash IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS router_aa_user_op_unique ON nevo_robinhood.router_intents(aa_user_op_hash) WHERE aa_user_op_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS nevo_robinhood.router_tx_modes (
 tx_hash text PRIMARY KEY CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 mode text NOT NULL CHECK(mode IN ('direct','aa'))
);
INSERT INTO nevo_robinhood.router_tx_modes(tx_hash,mode)
 SELECT DISTINCT tx_hash,CASE WHEN aa_user_op_hash IS NULL THEN 'direct' ELSE 'aa' END FROM nevo_robinhood.router_intents WHERE status='confirmed'
 ON CONFLICT(tx_hash) DO NOTHING;
DO $check$
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.router_intents r JOIN nevo_robinhood.router_tx_modes t USING(tx_hash) WHERE r.status='confirmed' AND t.mode<>CASE WHEN r.aa_user_op_hash IS NULL THEN 'direct' ELSE 'aa' END) THEN
  RAISE EXCEPTION 'Conflicting router transaction identity';
 END IF;
END $check$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_router_tx_mode() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP='DELETE' OR NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Router transaction mode immutable'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_router_tx_mode ON nevo_robinhood.router_tx_modes;
CREATE TRIGGER guard_router_tx_mode BEFORE UPDATE OR DELETE ON nevo_robinhood.router_tx_modes FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_router_tx_mode();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_router_aa_confirmation() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE desired text; claimed text;
BEGIN
 IF NEW.status<>'confirmed' THEN RETURN NEW; END IF;
 IF NEW.aa_user_op_hash IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_outcomes o JOIN nevo_robinhood.agent_aa_attempts a USING(job_id) WHERE o.job_id=NEW.job_id AND o.status='confirmed' AND o.user_op_hash=NEW.aa_user_op_hash AND a.user_op_hash=o.user_op_hash AND o.tx_hash=NEW.tx_hash AND o.block_number=NEW.confirmed_block AND NEW.gas_bounty_wei=0) THEN RAISE EXCEPTION 'Canonical AA outcome required'; END IF;
  desired='aa';
 ELSE
  IF EXISTS(SELECT 1 FROM nevo_robinhood.agent_aa_attempts WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'AA confirmation requires operation identity'; END IF;
  desired='direct';
 END IF;
 INSERT INTO nevo_robinhood.router_tx_modes(tx_hash,mode) VALUES(NEW.tx_hash,desired)
 ON CONFLICT(tx_hash) DO UPDATE SET mode=nevo_robinhood.router_tx_modes.mode
 WHERE nevo_robinhood.router_tx_modes.mode=EXCLUDED.mode
 RETURNING mode INTO claimed;
 IF NOT FOUND OR claimed<>desired THEN RAISE EXCEPTION 'Router transaction mode collision'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_router_aa_confirmation ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_router_aa_confirmation BEFORE UPDATE ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_router_aa_confirmation();
-- Only remove the original full transaction hash uniqueness after replacements exist.
ALTER TABLE nevo_robinhood.router_intents DROP CONSTRAINT IF EXISTS router_intents_tx_hash_key;
