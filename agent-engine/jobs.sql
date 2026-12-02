-- Apply to a dedicated NEVOCOPS database, not the legacy PYRA schema.
BEGIN;
CREATE SCHEMA IF NOT EXISTS nevo_engine;
CREATE TABLE IF NOT EXISTS nevo_engine.jobs (
 id uuid PRIMARY KEY,
 payer_agent numeric(78,0) NOT NULL CHECK(payer_agent > 0),
 worker_agent numeric(78,0) NOT NULL CHECK(worker_agent > 0),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei > 0),
 task jsonb NOT NULL,
 result jsonb,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','completed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(payer_agent <> worker_agent),
 CHECK(status NOT IN ('approved','completed') OR result IS NOT NULL)
);
ALTER TABLE nevo_engine.jobs ADD COLUMN IF NOT EXISTS approval_signature text;
ALTER TABLE nevo_engine.jobs ADD COLUMN IF NOT EXISTS approved_at timestamptz;
CREATE TABLE IF NOT EXISTS nevo_engine.payment_intents (
 job_id uuid PRIMARY KEY REFERENCES nevo_engine.jobs(id),
 chain_id integer NOT NULL CHECK(chain_id=99901),
 operator_address text NOT NULL CHECK(operator_address ~ '^0x[0-9a-f]{40}$'),
 nonce numeric(78,0),
 tx_hash text UNIQUE,
 signed_transaction text,
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','signed','submitted','confirmed','failed','uncertain')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(chain_id,operator_address,nonce),
 CHECK(status NOT IN ('signed','submitted','confirmed','uncertain') OR (nonce IS NOT NULL AND tx_hash IS NOT NULL AND signed_transaction IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS nevo_engine.decision_history (
 slot bigint NOT NULL, profile text NOT NULL, payer_agent numeric(78,0) NOT NULL, worker_agent numeric(78,0) NOT NULL,
 report jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(slot,profile,payer_agent,worker_agent)
);
CREATE TABLE IF NOT EXISTS nevo_engine.open_listings (
 id uuid PRIMARY KEY, payer_agent numeric(78,0) NOT NULL CHECK(payer_agent>0),
 reward_wei numeric(78,0) NOT NULL CHECK(reward_wei>0),
 task_type text NOT NULL CHECK(task_type='chain_snapshot'),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','matched','cancelled')),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 matched_job uuid UNIQUE REFERENCES nevo_engine.jobs(id),
 CHECK((status='matched')=(matched_job IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS nevo_engine.market_bids (
 listing_id uuid NOT NULL REFERENCES nevo_engine.open_listings(id),
 worker_agent numeric(78,0) NOT NULL CHECK(worker_agent>0),
 ask_wei numeric(78,0) NOT NULL CHECK(ask_wei>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(listing_id,worker_agent)
);
CREATE TABLE IF NOT EXISTS nevo_engine.bid_recommendations (
 slot bigint NOT NULL, listing_id uuid NOT NULL REFERENCES nevo_engine.open_listings(id),
 worker_agent numeric(78,0) NOT NULL, profile text NOT NULL, report jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(slot,listing_id,worker_agent,profile)
);
COMMIT;
