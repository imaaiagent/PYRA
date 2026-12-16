-- Separate from legacy vault operators: these wallets only pay gas for router vouchers.
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_gas_wallets (
 agent_id numeric(78,0) PRIMARY KEY CHECK(agent_id>0),
 owner text NOT NULL CHECK(owner ~ '^0x[0-9a-f]{40}$'),
 vault text NOT NULL CHECK(vault ~ '^0x[0-9a-f]{40}$'),
 router text NOT NULL CHECK(router ~ '^0x[0-9a-f]{40}$'),
 router_code_hash text NOT NULL CHECK(router_code_hash ~ '^0x[0-9a-f]{64}$'),
 request_id text NOT NULL UNIQUE CHECK(request_id ~ '^0x[0-9a-f]{64}$'),
 key_ring text NOT NULL CHECK(key_ring ~ '^projects/[a-z0-9-]{1,63}/locations/[a-z0-9-]{1,63}/keyRings/[A-Za-z0-9_-]{1,63}$'),
 expires_at bigint NOT NULL,
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','provisioned')),
 gas_wallet text UNIQUE CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 key_ref text UNIQUE CHECK(key_ref ~ '^verion-[A-Za-z0-9_-]{43}$'),
 key_version_resource text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((state='requested' AND gas_wallet IS NULL AND key_ref IS NULL AND key_version_resource IS NULL) OR
 (state='provisioned' AND gas_wallet IS NOT NULL AND gas_wallet<>owner AND gas_wallet<>vault AND gas_wallet<>router AND key_ref IS NOT NULL AND key_version_resource=key_ring||'/cryptoKeys/'||key_ref||'/cryptoKeyVersions/1' AND key_version_resource IS NOT NULL))
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_gas_wallet() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'standard gas wallet identity is immutable'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'requested' THEN RAISE EXCEPTION 'standard gas wallet must start requested'; END IF;
 ELSE
  IF (to_jsonb(NEW)-'expires_at'-'signature'-'state'-'gas_wallet'-'key_ref'-'key_version_resource') IS DISTINCT FROM (to_jsonb(OLD)-'expires_at'-'signature'-'state'-'gas_wallet'-'key_ref'-'key_version_resource') OR OLD.state='provisioned' OR NEW.expires_at<OLD.expires_at THEN RAISE EXCEPTION 'standard gas wallet identity is immutable'; END IF;
 END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_gas_wallet ON nevo_robinhood.standard_gas_wallets;
CREATE TRIGGER guard_standard_gas_wallet BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_gas_wallets FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_gas_wallet();
