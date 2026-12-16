-- Review-only registry. Not a settlement identity or permission to create keys.
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_privy_wallet_reviews (
 agent_id numeric(78,0) PRIMARY KEY CHECK(agent_id>0),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 vault text NOT NULL CHECK(vault ~ '^0x[0-9a-f]{40}$'),
 router text NOT NULL CHECK(router ~ '^0x[0-9a-f]{40}$'),
 router_code_hash text NOT NULL CHECK(router_code_hash ~ '^0x[0-9a-f]{64}$'),
 gas_wallet text NOT NULL UNIQUE CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$' AND gas_wallet NOT IN (owner,vault,router)),
 app_id text NOT NULL CHECK(app_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 wallet_id text NOT NULL CHECK(wallet_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 policy_id text NOT NULL CHECK(policy_id ~ '^[A-Za-z0-9_-]{1,128}$'),
 policy_digest text NOT NULL CHECK(policy_digest ~ '^0x[0-9a-f]{64}$'),
 external_id text NOT NULL UNIQUE CHECK(external_id ~ '^verion_[A-Za-z0-9_-]{43}$'),
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 expires_at bigint NOT NULL CHECK(expires_at>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(app_id,wallet_id),
 CHECK(owner<>vault AND owner<>router AND vault<>router)
);
-- The external_id column is a deterministic internal review reference.
-- For manually created wallets it is NOT an observed provider external ID.
ALTER TABLE nevo_robinhood.standard_privy_wallet_reviews ADD COLUMN IF NOT EXISTS review_mode text NOT NULL DEFAULT 'local_fixture' CHECK(review_mode IN ('local_fixture','manual_pilot'));
ALTER TABLE nevo_robinhood.standard_privy_wallet_reviews ADD COLUMN IF NOT EXISTS wallet_digest text CHECK(wallet_digest ~ '^0x[0-9a-f]{64} RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy wallet review immutable'; END IF;
 IF NEW.review_mode='manual_pilot' AND (NEW.wallet_digest IS NULL OR NEW.runtime_signer_id IS NULL OR NEW.policy_owner_id IS NULL OR NEW.runtime_signer_id=NEW.policy_owner_id) THEN RAISE EXCEPTION 'Manual Privy review metadata missing'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets w WHERE w.agent_id=NEW.agent_id OR w.gas_wallet=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests w WHERE w.agent_id=NEW.agent_id OR w.operator_address=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents r WHERE r.payer_agent=NEW.agent_id AND r.status='reserved')
 OR EXISTS(SELECT 1 FROM nevo_robinhood.jobs j WHERE j.payer_agent=NEW.agent_id AND j.status='approved')
 THEN RAISE EXCEPTION 'Privy wallet review conflicts with existing settlement identity or activity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_wallet_review ON nevo_robinhood.standard_privy_wallet_reviews;
CREATE TRIGGER guard_privy_wallet_review BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_privy_wallet_reviews FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_wallet_review();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_other_identity() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE wallet text;
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 wallet=CASE WHEN TG_TABLE_NAME='standard_gas_wallets' THEN to_jsonb(NEW)->>'gas_wallet' ELSE to_jsonb(NEW)->>'operator_address' END;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.agent_id OR r.gas_wallet=wallet)
 THEN RAISE EXCEPTION 'Privy review conflicts with existing provider identity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.standard_gas_wallets;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.standard_gas_wallets FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.signer_provision_requests;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.signer_provision_requests FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.payer_agent)
 THEN RAISE EXCEPTION 'Privy wallet review is not execution authorization'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_voucher ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_privy_review_voucher BEFORE INSERT ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_voucher();
);
ALTER TABLE nevo_robinhood.standard_privy_wallet_reviews ADD COLUMN IF NOT EXISTS runtime_signer_id text CHECK(runtime_signer_id ~ '^[A-Za-z0-9_-]{1,128} RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy wallet review immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets w WHERE w.agent_id=NEW.agent_id OR w.gas_wallet=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests w WHERE w.agent_id=NEW.agent_id OR w.operator_address=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents r WHERE r.payer_agent=NEW.agent_id AND r.status='reserved')
 OR EXISTS(SELECT 1 FROM nevo_robinhood.jobs j WHERE j.payer_agent=NEW.agent_id AND j.status='approved')
 THEN RAISE EXCEPTION 'Privy wallet review conflicts with existing settlement identity or activity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_wallet_review ON nevo_robinhood.standard_privy_wallet_reviews;
CREATE TRIGGER guard_privy_wallet_review BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_privy_wallet_reviews FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_wallet_review();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_other_identity() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE wallet text;
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 wallet=CASE WHEN TG_TABLE_NAME='standard_gas_wallets' THEN to_jsonb(NEW)->>'gas_wallet' ELSE to_jsonb(NEW)->>'operator_address' END;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.agent_id OR r.gas_wallet=wallet)
 THEN RAISE EXCEPTION 'Privy review conflicts with existing provider identity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.standard_gas_wallets;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.standard_gas_wallets FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.signer_provision_requests;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.signer_provision_requests FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.payer_agent)
 THEN RAISE EXCEPTION 'Privy wallet review is not execution authorization'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_voucher ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_privy_review_voucher BEFORE INSERT ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_voucher();
);
ALTER TABLE nevo_robinhood.standard_privy_wallet_reviews ADD COLUMN IF NOT EXISTS policy_owner_id text CHECK(policy_owner_id ~ '^[A-Za-z0-9_-]{1,128} RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy wallet review immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets w WHERE w.agent_id=NEW.agent_id OR w.gas_wallet=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests w WHERE w.agent_id=NEW.agent_id OR w.operator_address=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents r WHERE r.payer_agent=NEW.agent_id AND r.status='reserved')
 OR EXISTS(SELECT 1 FROM nevo_robinhood.jobs j WHERE j.payer_agent=NEW.agent_id AND j.status='approved')
 THEN RAISE EXCEPTION 'Privy wallet review conflicts with existing settlement identity or activity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_wallet_review ON nevo_robinhood.standard_privy_wallet_reviews;
CREATE TRIGGER guard_privy_wallet_review BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_privy_wallet_reviews FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_wallet_review();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_other_identity() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE wallet text;
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 wallet=CASE WHEN TG_TABLE_NAME='standard_gas_wallets' THEN to_jsonb(NEW)->>'gas_wallet' ELSE to_jsonb(NEW)->>'operator_address' END;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.agent_id OR r.gas_wallet=wallet)
 THEN RAISE EXCEPTION 'Privy review conflicts with existing provider identity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.standard_gas_wallets;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.standard_gas_wallets FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.signer_provision_requests;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.signer_provision_requests FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.payer_agent)
 THEN RAISE EXCEPTION 'Privy wallet review is not execution authorization'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_voucher ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_privy_review_voucher BEFORE INSERT ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_voucher();
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_wallet_review() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Privy wallet review immutable'; END IF;
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets w WHERE w.agent_id=NEW.agent_id OR w.gas_wallet=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.signer_provision_requests w WHERE w.agent_id=NEW.agent_id OR w.operator_address=NEW.gas_wallet)
 OR EXISTS(SELECT 1 FROM nevo_robinhood.router_intents r WHERE r.payer_agent=NEW.agent_id AND r.status='reserved')
 OR EXISTS(SELECT 1 FROM nevo_robinhood.jobs j WHERE j.payer_agent=NEW.agent_id AND j.status='approved')
 THEN RAISE EXCEPTION 'Privy wallet review conflicts with existing settlement identity or activity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_wallet_review ON nevo_robinhood.standard_privy_wallet_reviews;
CREATE TRIGGER guard_privy_wallet_review BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_privy_wallet_reviews FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_wallet_review();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_other_identity() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE wallet text;
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 wallet=CASE WHEN TG_TABLE_NAME='standard_gas_wallets' THEN to_jsonb(NEW)->>'gas_wallet' ELSE to_jsonb(NEW)->>'operator_address' END;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.agent_id OR r.gas_wallet=wallet)
 THEN RAISE EXCEPTION 'Privy review conflicts with existing provider identity'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.standard_gas_wallets;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.standard_gas_wallets FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
DROP TRIGGER IF EXISTS guard_privy_review_other_identity ON nevo_robinhood.signer_provision_requests;
CREATE TRIGGER guard_privy_review_other_identity BEFORE INSERT OR UPDATE ON nevo_robinhood.signer_provision_requests FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_other_identity();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_privy_review_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM pg_advisory_xact_lock(4663,8135);
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_privy_wallet_reviews r WHERE r.agent_id=NEW.payer_agent)
 THEN RAISE EXCEPTION 'Privy wallet review is not execution authorization'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_privy_review_voucher ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_privy_review_voucher BEFORE INSERT ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_privy_review_voucher();
