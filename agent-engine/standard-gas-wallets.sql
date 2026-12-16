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

-- One immutable owner authorization per standard settlement job.
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_job_consents (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 payer_agent numeric(78,0) NOT NULL REFERENCES nevo_robinhood.standard_gas_wallets(agent_id),
 consent jsonb NOT NULL CHECK(jsonb_typeof(consent)='object'),
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 expires_at bigint NOT NULL CHECK(expires_at>0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_job_consent() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE j nevo_robinhood.jobs%ROWTYPE; w nevo_robinhood.standard_gas_wallets%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'standard job consent immutable'; END IF;
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.payer_agent<>NEW.payer_agent OR j.approval_signature IS NOT NULL THEN RAISE EXCEPTION 'standard consent job mismatch'; END IF;
 SELECT * INTO w FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=NEW.payer_agent AND state='provisioned';
 IF NOT FOUND OR NEW.consent->>'jobId' IS DISTINCT FROM NEW.job_id::text OR NEW.consent->>'payer' IS DISTINCT FROM j.payer_agent::text OR NEW.consent->>'worker' IS DISTINCT FROM j.worker_agent::text OR NEW.consent->>'rewardWei' IS DISTINCT FROM j.reward_wei::text OR lower(NEW.consent->>'owner') IS DISTINCT FROM w.owner OR lower(NEW.consent->>'vault') IS DISTINCT FROM w.vault OR lower(NEW.consent->>'router') IS DISTINCT FROM w.router OR NEW.consent->>'routerCodeHash' IS DISTINCT FROM w.router_code_hash OR lower(NEW.consent->>'gasWallet') IS DISTINCT FROM w.gas_wallet OR NEW.consent->>'expiresAt' IS DISTINCT FROM NEW.expires_at::text THEN RAISE EXCEPTION 'standard consent wallet mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'existing voucher requires review'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_job_consent ON nevo_robinhood.standard_job_consents;
CREATE TRIGGER guard_standard_job_consent BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_job_consents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_job_consent();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_router_consent() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_gas_wallets WHERE agent_id=NEW.payer_agent) AND NOT EXISTS(
 SELECT 1 FROM nevo_robinhood.standard_job_consents c JOIN nevo_robinhood.standard_gas_wallets w ON w.agent_id=c.payer_agent WHERE c.job_id=NEW.job_id AND c.payer_agent=NEW.payer_agent AND w.state='provisioned' AND lower(c.consent->>'owner')=NEW.owner AND lower(c.consent->>'router')=NEW.router_address AND lower(c.consent->>'vault')=NEW.vault_address AND c.consent->>'routerCodeHash'=NEW.router_code_hash AND c.consent->>'worker'=NEW.worker_agent::text AND c.consent->>'rewardWei'=NEW.reward_wei::text AND c.expires_at>= (NEW.typed->'message'->>'deadline')::bigint) THEN RAISE EXCEPTION 'standard job consent required'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_router_consent ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_standard_router_consent BEFORE INSERT ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_router_consent();

-- Local settlement receipt accounting; independent of the legacy fixed bounty.
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_gas_receipts (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.standard_job_consents(job_id),
 tx_hash text NOT NULL UNIQUE CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'),
 gas_wallet text NOT NULL CHECK(gas_wallet ~ '^0x[0-9a-f]{40}$'),
 block_number bigint NOT NULL CHECK(block_number>0),
 block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'),
 outcome text NOT NULL CHECK(outcome IN ('confirmed','failed')),
 gas_used numeric(78,0) NOT NULL CHECK(gas_used>0),
 gas_price_wei numeric(78,0) NOT NULL CHECK(gas_price_wei>0),
 actual_gas_wei numeric(78,0) NOT NULL CHECK(actual_gas_wei=gas_used*gas_price_wei),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_gas_receipt() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'standard gas receipt immutable'; END IF;
 IF NOT EXISTS(SELECT 1 FROM nevo_robinhood.router_relay_attempts a JOIN nevo_robinhood.router_intents r USING(job_id) JOIN nevo_robinhood.standard_job_consents c USING(job_id)
 WHERE a.job_id=NEW.job_id AND a.tx_hash=NEW.tx_hash AND a.relayer=NEW.gas_wallet AND lower(c.consent->>'gasWallet')=NEW.gas_wallet AND NEW.actual_gas_wei<=(c.consent->>'maxGasWei')::numeric
 AND ((NEW.outcome='confirmed' AND r.status='confirmed' AND r.tx_hash=NEW.tx_hash AND r.confirmed_block=NEW.block_number AND r.gas_bounty_wei=0) OR (NEW.outcome='failed' AND r.status='reserved'))) THEN RAISE EXCEPTION 'standard gas receipt binding mismatch'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_gas_receipt ON nevo_robinhood.standard_gas_receipts;
CREATE TRIGGER guard_standard_gas_receipt BEFORE INSERT OR UPDATE OR DELETE ON nevo_robinhood.standard_gas_receipts FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_gas_receipt();

-- Isolated budget reservation rehearsal; no execution authority is granted.
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_budgets (
 budget_id text PRIMARY KEY CHECK(budget_id ~ '^0x[0-9a-f]{64}$'),
 payer_agent numeric(78,0) NOT NULL REFERENCES nevo_robinhood.standard_gas_wallets(agent_id),
 epoch numeric(78,0) NOT NULL CHECK(epoch>0),
 budget jsonb NOT NULL CHECK(jsonb_typeof(budget)='object'),
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(payer_agent,epoch)
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_budget_revocations (
 budget_id text PRIMARY KEY REFERENCES nevo_robinhood.standard_budgets(budget_id),
 signature text NOT NULL CHECK(signature ~ '^0x[0-9a-f]{130}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nevo_robinhood.standard_budget_reservations (
 job_id uuid PRIMARY KEY REFERENCES nevo_robinhood.jobs(id),
 budget_id text NOT NULL REFERENCES nevo_robinhood.standard_budgets(budget_id),
 usage_day bigint NOT NULL CHECK(usage_day>=0),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>0),
 maximum_gas_wei numeric(78,0) NOT NULL CHECK(maximum_gas_wei>0),
 deadline bigint NOT NULL CHECK(deadline>0),
 voucher_digest text NOT NULL CHECK(voucher_digest ~ '^0x[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_budget_immutable() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 RAISE EXCEPTION 'standard budget journal immutable';
END $guard$;
DO $triggers$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['standard_budgets','standard_budget_revocations','standard_budget_reservations'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS guard_budget_immutable ON nevo_robinhood.%I',t);
 EXECUTE format('CREATE TRIGGER guard_budget_immutable BEFORE UPDATE OR DELETE ON nevo_robinhood.%I FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_budget_immutable()',t);
 END LOOP;
END $triggers$;
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_budget_reservation() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE b nevo_robinhood.standard_budgets%ROWTYPE; j nevo_robinhood.jobs%ROWTYPE; n bigint; tr numeric; tg numeric; dr numeric; dg numeric;
BEGIN
 SELECT * INTO j FROM nevo_robinhood.jobs WHERE id=NEW.job_id FOR UPDATE;
 IF NOT FOUND OR j.status<>'pending' OR j.approval_signature IS NOT NULL THEN RAISE EXCEPTION 'budget job unavailable'; END IF;
 SELECT * INTO b FROM nevo_robinhood.standard_budgets WHERE budget_id=NEW.budget_id FOR UPDATE;
 IF NOT FOUND OR b.payer_agent<>j.payer_agent OR NEW.reward_wei<>j.reward_wei OR NOT (b.budget->'workers' ? j.worker_agent::text) OR NEW.deadline>(b.budget->>'expiresAt')::bigint OR NEW.usage_day<((b.budget->>'startsAt')::bigint/86400) OR NEW.usage_day>((b.budget->>'expiresAt')::bigint/86400) OR EXISTS(SELECT 1 FROM nevo_robinhood.standard_budget_revocations WHERE budget_id=NEW.budget_id) THEN RAISE EXCEPTION 'budget reservation binding mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM nevo_robinhood.router_intents WHERE job_id=NEW.job_id) OR EXISTS(SELECT 1 FROM nevo_robinhood.standard_job_consents WHERE job_id=NEW.job_id) THEN RAISE EXCEPTION 'existing job authorization'; END IF;
 SELECT count(*),coalesce(sum(reward_wei),0),coalesce(sum(maximum_gas_wei),0),coalesce(sum(reward_wei) FILTER(WHERE usage_day=NEW.usage_day),0),coalesce(sum(maximum_gas_wei) FILTER(WHERE usage_day=NEW.usage_day),0) INTO n,tr,tg,dr,dg FROM nevo_robinhood.standard_budget_reservations WHERE budget_id=NEW.budget_id;
 IF n>=(b.budget->>'maxJobs')::bigint OR NEW.reward_wei>(b.budget->>'maxRewardWei')::numeric OR NEW.maximum_gas_wei>(b.budget->>'maxGasWei')::numeric OR tr+NEW.reward_wei>(b.budget->>'totalRewardWei')::numeric OR tg+NEW.maximum_gas_wei>(b.budget->>'totalGasWei')::numeric OR dr+NEW.reward_wei>(b.budget->>'dailyRewardWei')::numeric OR dg+NEW.maximum_gas_wei>(b.budget->>'dailyGasWei')::numeric THEN RAISE EXCEPTION 'budget exhausted'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_budget_reservation ON nevo_robinhood.standard_budget_reservations;
CREATE TRIGGER guard_standard_budget_reservation BEFORE INSERT ON nevo_robinhood.standard_budget_reservations FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_budget_reservation();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_budget_revocation_insert() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 PERFORM 1 FROM nevo_robinhood.standard_budgets WHERE budget_id=NEW.budget_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'budget unavailable'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_budget_revocation_insert ON nevo_robinhood.standard_budget_revocations;
CREATE TRIGGER guard_budget_revocation_insert BEFORE INSERT ON nevo_robinhood.standard_budget_revocations FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_budget_revocation_insert();

-- Distinguish derived budget envelopes from independent owner-signed jobs.
ALTER TABLE nevo_robinhood.standard_job_consents ADD COLUMN IF NOT EXISTS budget_id text REFERENCES nevo_robinhood.standard_budgets(budget_id);
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_budget_consent() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE r nevo_robinhood.standard_budget_reservations%ROWTYPE; b nevo_robinhood.standard_budgets%ROWTYPE;
BEGIN
 SELECT * INTO r FROM nevo_robinhood.standard_budget_reservations WHERE job_id=NEW.job_id;
 IF NOT FOUND THEN
  IF NEW.budget_id IS NOT NULL THEN RAISE EXCEPTION 'budget reservation required'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO b FROM nevo_robinhood.standard_budgets WHERE budget_id=r.budget_id FOR UPDATE;
 IF NOT FOUND OR NEW.budget_id IS DISTINCT FROM r.budget_id OR NEW.payer_agent<>b.payer_agent OR NEW.signature<>b.signature OR NEW.expires_at<>r.deadline OR NEW.consent->>'rewardWei' IS DISTINCT FROM r.reward_wei::text OR NEW.consent->>'maxGasWei' IS DISTINCT FROM r.maximum_gas_wei::text OR EXISTS(SELECT 1 FROM nevo_robinhood.standard_budget_revocations WHERE budget_id=r.budget_id) THEN RAISE EXCEPTION 'budget consent mismatch'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_budget_consent ON nevo_robinhood.standard_job_consents;
CREATE TRIGGER guard_standard_budget_consent BEFORE INSERT ON nevo_robinhood.standard_job_consents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_budget_consent();
CREATE OR REPLACE FUNCTION nevo_robinhood.guard_standard_budget_voucher() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM nevo_robinhood.standard_budget_reservations WHERE job_id=NEW.job_id) AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.standard_budget_reservations r JOIN nevo_robinhood.standard_job_consents c ON c.job_id=r.job_id AND c.budget_id=r.budget_id WHERE r.job_id=NEW.job_id AND r.voucher_digest=NEW.voucher_digest AND r.deadline=(NEW.typed->'message'->>'deadline')::bigint AND NOT EXISTS(SELECT 1 FROM nevo_robinhood.standard_budget_revocations v WHERE v.budget_id=r.budget_id)) THEN RAISE EXCEPTION 'budget voucher mismatch'; END IF;
 RETURN NEW;
END $guard$;
DROP TRIGGER IF EXISTS guard_standard_budget_voucher ON nevo_robinhood.router_intents;
CREATE TRIGGER guard_standard_budget_voucher BEFORE INSERT ON nevo_robinhood.router_intents FOR EACH ROW EXECUTE FUNCTION nevo_robinhood.guard_standard_budget_voucher();
